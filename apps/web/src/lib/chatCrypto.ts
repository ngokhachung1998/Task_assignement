/**
 * Mã hóa đầu-cuối cho tin nhắn, chạy hoàn toàn trên trình duyệt (Web Crypto API).
 *
 * - Mỗi người có một cặp khóa ECDH P-256. Khóa bí mật được bọc (AES-GCM) bằng khóa dẫn xuất từ mật khẩu
 *   đăng nhập (PBKDF2-SHA256, 310.000 vòng) rồi mới gửi lên máy chủ; máy chủ không có mật khẩu nên không mở được.
 * - Mỗi phòng có khóa AES-256 riêng (có phiên bản). Khóa phòng được mã hóa cho từng thành viên bằng ECDH
 *   với khóa tạm thời (ephemeral) và khóa công khai của thành viên đó.
 * - Nội dung tin nhắn được mã hóa AES-GCM bằng khóa phòng trước khi gửi.
 * - Trên máy này, khóa bí mật được lưu trong IndexedDB ở dạng không xuất được, và bị xóa khi đăng xuất.
 */
import { api } from './api';

const enc = new TextEncoder();
const dec = new TextDecoder();
const PBKDF2_ROUNDS = 310000;

export const b64 = (buf: ArrayBuffer | Uint8Array) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
};
export const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const rand = (n: number) => crypto.getRandomValues(new Uint8Array(n));

// ---------- IndexedDB ----------
interface StoredKey { userId: string; keyId: string; privateKey: CryptoKey; publicKey: JsonWebKey }
function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('tms-chat', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('keys', { keyPath: 'userId' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction('keys', mode);
    const req = fn(tx.objectStore('keys'));
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
  });
}
const saveLocal = (k: StoredKey) => idb('readwrite', (s) => s.put(k));
const loadLocal = (userId: string) => idb<StoredKey | undefined>('readonly', (s) => s.get(userId));
export const clearLocalKeys = () => idb('readwrite', (s) => s.clear()).catch(() => undefined);

// ---------- Khóa người dùng ----------
interface ServerKey { keyId: string | null; publicKey?: JsonWebKey; wrappedPrivateKey?: string; salt?: string; iv?: string }

async function kek(password: string, salt: Uint8Array) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: PBKDF2_ROUNDS }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function wrapPrivate(pkcs8: ArrayBuffer, password: string) {
  const salt = rand(16);
  const iv = rand(12);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, await kek(password, salt), pkcs8);
  return { wrappedPrivateKey: b64(data), salt: b64(salt), iv: b64(iv) };
}
async function unwrapPrivate(k: ServerKey, password: string): Promise<ArrayBuffer> {
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(k.iv!) as BufferSource }, await kek(password, unb64(k.salt!)), unb64(k.wrappedPrivateKey!) as BufferSource);
}
const importPrivate = (pkcs8: ArrayBuffer) => crypto.subtle.importKey('pkcs8', pkcs8, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey']);

async function createAndUpload(userId: string, password: string) {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey'])) as CryptoKeyPair;
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey);
  const publicKey = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const keyId = crypto.randomUUID();
  await api.put('/chat/keys/me', { keyId, publicKey, ...(await wrapPrivate(pkcs8, password)) });
  await saveLocal({ userId, keyId, privateKey: await importPrivate(pkcs8), publicKey });
}

let current: StoredKey | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((f) => f());
export const onKeyChange = (f: () => void) => (listeners.add(f), () => void listeners.delete(f));
export const currentKey = () => current;

/**
 * Gọi ngay sau khi đăng nhập thành công (máy chủ đã xác nhận mật khẩu).
 * Mở khóa bằng mật khẩu; nếu mật khẩu đã bị cấp lại (không mở được) thì tạo cặp khóa mới.
 */
export async function unlockAfterLogin(userId: string, password: string) {
  const k = await api.get<ServerKey>('/chat/keys/me');
  if (!k.keyId) await createAndUpload(userId, password);
  else {
    try {
      const pkcs8 = await unwrapPrivate(k, password);
      await saveLocal({ userId, keyId: k.keyId, privateKey: await importPrivate(pkcs8), publicKey: k.publicKey! });
    } catch {
      await createAndUpload(userId, password);
    }
  }
  current = (await loadLocal(userId)) ?? null;
  changed();
}

/** Mở khóa trên máy mới khi phiên được ghi nhớ (không có mật khẩu). Sai mật khẩu thì báo lỗi, không tạo khóa mới. */
export async function unlockWithPassword(userId: string, password: string) {
  const k = await api.get<ServerKey>('/chat/keys/me');
  if (!k.keyId) return unlockAfterLogin(userId, password);
  let pkcs8: ArrayBuffer;
  try {
    pkcs8 = await unwrapPrivate(k, password);
  } catch {
    throw new Error('Mật khẩu không đúng');
  }
  await saveLocal({ userId, keyId: k.keyId, privateKey: await importPrivate(pkcs8), publicKey: k.publicKey! });
  current = (await loadLocal(userId)) ?? null;
  changed();
}

/** Tạo cặp khóa mới khi không còn mật khẩu cũ. Tin nhắn cũ chỉ đọc lại được khi thành viên khác chia sẻ lại khóa phòng. */
export async function resetKeys(userId: string, password: string) {
  await createAndUpload(userId, password);
  current = (await loadLocal(userId)) ?? null;
  changed();
}

/** Đổi mật khẩu: bọc lại khóa bí mật bằng mật khẩu mới, giữ nguyên cặp khóa */
export async function rewrapOnPasswordChange(oldPassword: string, newPassword: string) {
  const k = await api.get<ServerKey>('/chat/keys/me');
  if (!k.keyId) return;
  try {
    const pkcs8 = await unwrapPrivate(k, oldPassword);
    await api.put('/chat/keys/me', { keyId: k.keyId, publicKey: k.publicKey, ...(await wrapPrivate(pkcs8, newPassword)) });
  } catch {
    /* khóa đã bọc bằng mật khẩu khác (đã bị cấp lại): lần đăng nhập sau sẽ tạo khóa mới */
  }
}

/** Nạp khóa đã lưu trên máy; trả null nếu chưa mở khóa hoặc khóa trên máy chủ đã đổi */
export async function loadKey(userId: string) {
  const local = await loadLocal(userId).catch(() => undefined);
  if (!local) return (current = null);
  const k = await api.get<ServerKey>('/chat/keys/me');
  current = k.keyId === local.keyId ? local : null;
  changed();
  return current;
}

// ---------- Khóa phòng ----------
export interface WrappedRoomKey { userId: string; keyId: string; wrappedKey: string; iv: string; ephemeralPublicKey: JsonWebKey }
const roomKeys = new Map<string, CryptoKey>();

export const newRoomKey = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']) as Promise<CryptoKey>;

export async function wrapRoomKey(roomKey: CryptoKey, recipient: { userId: string; keyId: string; publicKey: JsonWebKey }): Promise<WrappedRoomKey> {
  const raw = await crypto.subtle.exportKey('raw', roomKey);
  const eph = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey'])) as CryptoKeyPair;
  const pub = await crypto.subtle.importKey('jwk', recipient.publicKey, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = await crypto.subtle.deriveKey({ name: 'ECDH', public: pub }, eph.privateKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const iv = rand(12);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, shared, raw);
  return { userId: recipient.userId, keyId: recipient.keyId, wrappedKey: b64(data), iv: b64(iv), ephemeralPublicKey: await crypto.subtle.exportKey('jwk', eph.publicKey) };
}

/** Giải khóa phòng của mình (theo phiên bản); có bộ nhớ đệm trong phiên làm việc */
export async function roomKey(roomId: string, row: { version: number; keyId: string; wrappedKey: string; iv: string; ephemeralPublicKey: unknown }) {
  const cacheKey = `${roomId}:${row.version}:${row.keyId}`;
  const hit = roomKeys.get(cacheKey);
  if (hit) return hit;
  if (!current || current.keyId !== row.keyId) throw new Error('NO_KEY');
  const eph = await crypto.subtle.importKey('jwk', row.ephemeralPublicKey as JsonWebKey, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = await crypto.subtle.deriveKey({ name: 'ECDH', public: eph }, current.privateKey, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(row.iv) as BufferSource }, shared, unb64(row.wrappedKey) as BufferSource);
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', true, ['encrypt', 'decrypt']);
  roomKeys.set(cacheKey, key);
  return key;
}

export async function encryptText(key: CryptoKey, text: string) {
  const iv = rand(12);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, enc.encode(JSON.stringify({ t: text })));
  return { iv: b64(iv), ciphertext: b64(data) };
}
export async function decryptText(key: CryptoKey, iv: string, ciphertext: string) {
  const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) as BufferSource }, key, unb64(ciphertext) as BufferSource);
  return (JSON.parse(dec.decode(data)) as { t: string }).t;
}

/** Lấy khóa công khai của các thành viên (chỉ những người đã có khóa) */
export async function publicKeys(userIds: string[]) {
  if (!userIds.length) return [];
  return api.get<{ userId: string; keyId: string; publicKey: JsonWebKey }[]>('/chat/public-keys', { userIds: userIds.join(',') });
}
