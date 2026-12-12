/**
 * Mã hóa đầu-cuối cho tin nhắn, chạy hoàn toàn trên trình duyệt.
 *
 * Dùng thư viện @noble (mã nguồn mở, đã được kiểm toán) thay cho Web Crypto API, vì trình duyệt tắt Web Crypto
 * khi trang được mở qua http (không có HTTPS). Thuật toán tương thích hoàn toàn với Web Crypto.
 *
 * - Mỗi người có một cặp khóa ECDH P-256. Khóa bí mật được bọc (AES-GCM) bằng khóa dẫn xuất từ mật khẩu
 *   đăng nhập (PBKDF2-SHA256, 310.000 vòng) rồi mới gửi lên máy chủ; máy chủ không có mật khẩu nên không mở được.
 * - Mỗi phòng có khóa AES-256 riêng (có phiên bản). Khóa phòng được mã hóa cho từng thành viên bằng ECDH
 *   với khóa tạm thời (ephemeral) và khóa công khai của thành viên đó.
 * - Nội dung tin nhắn được mã hóa AES-GCM bằng khóa phòng trước khi gửi.
 * - Trên máy này, khóa bí mật được lưu trong IndexedDB và bị xóa khi đăng xuất.
 */
import { gcm } from '@noble/ciphers/aes.js';
import { p256 } from '@noble/curves/nist.js';
import { pbkdf2Async } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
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
const b64url = (u: Uint8Array) => b64(u).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s: string) => unb64(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
const rand = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const uuid = () => {
  const b = rand(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

/** Lỗi riêng khi mật khẩu không mở được khóa bí mật đã lưu trên máy chủ */
export class WrongKeyPasswordError extends Error {}

// ---------- Khóa P-256 dạng JWK (giữ định dạng cũ trên máy chủ) ----------
const pubToJwk = (pub: Uint8Array): JsonWebKey => ({ kty: 'EC', crv: 'P-256', x: b64url(pub.slice(1, 33)), y: b64url(pub.slice(33, 65)), ext: true });
const jwkToPub = (j: JsonWebKey) => {
  const out = new Uint8Array(65);
  out[0] = 4;
  out.set(unb64url(j.x!), 1);
  out.set(unb64url(j.y!), 33);
  return out;
};
/** Khóa cũ được bọc ở dạng PKCS#8 (Web Crypto); khóa mới ở dạng 32 byte. Trả về 32 byte khóa bí mật. */
function secretFromWrapped(raw: Uint8Array) {
  if (raw.length === 32) return raw;
  for (let i = 0; i + 37 <= raw.length; i++) {
    if (raw[i] === 2 && raw[i + 1] === 1 && raw[i + 2] === 1 && raw[i + 3] === 4 && raw[i + 4] === 32) return raw.slice(i + 5, i + 37);
  }
  throw new Error('Khóa không hợp lệ');
}
/** Khóa chung ECDH: 32 byte tọa độ x, giống Web Crypto deriveKey(ECDH → AES-256) */
const sharedKey = (secret: Uint8Array, pubJwk: JsonWebKey) => p256.getSharedSecret(secret, jwkToPub(pubJwk)).slice(1, 33);
const aesEncrypt = (key: Uint8Array, data: Uint8Array) => {
  const iv = rand(12);
  return { iv, data: gcm(key, iv).encrypt(data) };
};
const aesDecrypt = (key: Uint8Array, iv: Uint8Array, data: Uint8Array) => gcm(key, iv).decrypt(data);

// ---------- IndexedDB ----------
interface StoredKey { userId: string; keyId: string; privateKey: Uint8Array; publicKey: JsonWebKey }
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

const kek = (password: string, salt: Uint8Array) => pbkdf2Async(sha256, enc.encode(password), salt, { c: PBKDF2_ROUNDS, dkLen: 32 });
async function wrapPrivate(secret: Uint8Array, password: string) {
  const salt = rand(16);
  const { iv, data } = aesEncrypt(await kek(password, salt), secret);
  return { wrappedPrivateKey: b64(data), salt: b64(salt), iv: b64(iv) };
}
async function unwrapPrivate(k: ServerKey, password: string): Promise<Uint8Array> {
  const key = await kek(password, unb64(k.salt!));
  try {
    return secretFromWrapped(aesDecrypt(key, unb64(k.iv!), unb64(k.wrappedPrivateKey!)));
  } catch {
    throw new WrongKeyPasswordError('Mật khẩu không mở được khóa tin nhắn');
  }
}

async function createAndUpload(userId: string, password: string) {
  const secret = p256.utils.randomSecretKey();
  const publicKey = pubToJwk(p256.getPublicKey(secret, false));
  const keyId = uuid();
  await api.put('/chat/keys/me', { keyId, publicKey, ...(await wrapPrivate(secret, password)) });
  await saveLocal({ userId, keyId, privateKey: secret, publicKey });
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
      const secret = await unwrapPrivate(k, password);
      await saveLocal({ userId, keyId: k.keyId, privateKey: secret, publicKey: k.publicKey! });
    } catch (e) {
      if (!(e instanceof WrongKeyPasswordError)) throw e;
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
  const secret = await unwrapPrivate(k, password);
  await saveLocal({ userId, keyId: k.keyId, privateKey: secret, publicKey: k.publicKey! });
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
  let secret: Uint8Array;
  try {
    secret = await unwrapPrivate(k, oldPassword);
  } catch {
    return; /* khóa đã bọc bằng mật khẩu khác (đã bị cấp lại): lần đăng nhập sau sẽ tạo khóa mới */
  }
  await api.put('/chat/keys/me', { keyId: k.keyId, publicKey: k.publicKey, ...(await wrapPrivate(secret, newPassword)) });
}

/** Nạp khóa đã lưu trên máy; trả null nếu chưa mở khóa hoặc khóa trên máy chủ đã đổi */
export async function loadKey(userId: string) {
  const local = await loadLocal(userId).catch(() => undefined);
  // Khóa lưu bởi bản cũ (Web Crypto) không dùng được nữa: yêu cầu mở khóa lại bằng mật khẩu
  if (!local || !(local.privateKey instanceof Uint8Array)) {
    current = null;
    changed();
    return null;
  }
  const k = await api.get<ServerKey>('/chat/keys/me');
  current = k.keyId === local.keyId ? local : null;
  changed();
  return current;
}

// ---------- Khóa phòng ----------
export interface WrappedRoomKey { userId: string; keyId: string; wrappedKey: string; iv: string; ephemeralPublicKey: JsonWebKey }
export type RoomKey = Uint8Array;
const roomKeys = new Map<string, RoomKey>();

export const newRoomKey = async (): Promise<RoomKey> => rand(32);

export async function wrapRoomKey(roomKey: RoomKey, recipient: { userId: string; keyId: string; publicKey: JsonWebKey }): Promise<WrappedRoomKey> {
  const eph = p256.utils.randomSecretKey();
  const { iv, data } = aesEncrypt(sharedKey(eph, recipient.publicKey), roomKey);
  return { userId: recipient.userId, keyId: recipient.keyId, wrappedKey: b64(data), iv: b64(iv), ephemeralPublicKey: pubToJwk(p256.getPublicKey(eph, false)) };
}

/** Giải khóa phòng của mình (theo phiên bản); có bộ nhớ đệm trong phiên làm việc */
export async function roomKey(roomId: string, row: { version: number; keyId: string; wrappedKey: string; iv: string; ephemeralPublicKey: unknown }) {
  const cacheKey = `${roomId}:${row.version}:${row.keyId}`;
  const hit = roomKeys.get(cacheKey);
  if (hit) return hit;
  if (!current || current.keyId !== row.keyId) throw new Error('NO_KEY');
  const key = aesDecrypt(sharedKey(current.privateKey, row.ephemeralPublicKey as JsonWebKey), unb64(row.iv), unb64(row.wrappedKey));
  roomKeys.set(cacheKey, key);
  return key;
}

/** Thông tin tệp đính kèm, nằm trong nội dung đã mã hóa (máy chủ không thấy tên, loại, khóa tệp) */
export interface FileMeta { id: string; name: string; type: string; size: number; key: string; iv: string; w?: number; h?: number }
export interface ChatPayload { t: string; f?: FileMeta[] }

export async function encryptPayload(key: RoomKey, payload: ChatPayload) {
  const { iv, data } = aesEncrypt(key, enc.encode(JSON.stringify(payload)));
  return { iv: b64(iv), ciphertext: b64(data) };
}
export async function decryptPayload(key: RoomKey, iv: string, ciphertext: string): Promise<ChatPayload> {
  const p = JSON.parse(dec.decode(aesDecrypt(key, unb64(iv), unb64(ciphertext)))) as ChatPayload;
  return { t: typeof p.t === 'string' ? p.t : '', f: Array.isArray(p.f) ? p.f : undefined };
}
export const encryptText = (key: RoomKey, text: string) => encryptPayload(key, { t: text });
export const decryptText = async (key: RoomKey, iv: string, ciphertext: string) => (await decryptPayload(key, iv, ciphertext)).t;

/** Mã hóa nội dung tệp bằng khóa ngẫu nhiên riêng cho từng tệp */
export function encryptBytes(bytes: Uint8Array) {
  const key = rand(32);
  const { iv, data } = aesEncrypt(key, bytes);
  return { key: b64(key), iv: b64(iv), data };
}
export function decryptBytes(key: string, iv: string, data: Uint8Array) {
  return aesDecrypt(unb64(key), unb64(iv), data);
}

/** Lấy khóa công khai của các thành viên (chỉ những người đã có khóa) */
export async function publicKeys(userIds: string[]) {
  if (!userIds.length) return [];
  return api.get<{ userId: string; keyId: string; publicKey: JsonWebKey }[]>('/chat/public-keys', { userIds: userIds.join(',') });
}
