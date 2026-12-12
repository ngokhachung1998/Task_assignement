import { Logger } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

/**
 * Mã hóa nội dung tin nhắn và tệp đính kèm khi lưu (AES-256-GCM).
 * Khóa lấy từ CHAT_ENCRYPTION_KEY (nên đặt riêng và sao lưu); nếu chưa đặt thì suy ra từ JWT_SECRET.
 * Mục đích: dữ liệu trong CSDL, bản sao lưu và thư mục lưu trữ không đọc được nếu bị lộ riêng lẻ.
 */
let cached: Buffer | null = null;
function key(): Buffer {
  if (cached) return cached;
  const raw = process.env.CHAT_ENCRYPTION_KEY?.trim();
  if (raw && /^[0-9a-f]{64}$/i.test(raw)) cached = Buffer.from(raw, 'hex');
  else if (raw) cached = createHash('sha256').update(raw).digest();
  else {
    new Logger('Chat').warn('Chưa đặt CHAT_ENCRYPTION_KEY: đang dùng khóa suy ra từ JWT_SECRET. Đổi JWT_SECRET sẽ làm mất tin nhắn cũ.');
    cached = createHash('sha256').update(`chat-at-rest:${process.env.JWT_SECRET || 'dev-secret'}`).digest();
  }
  return cached;
}

const IV = 12;
const TAG = 16;

export function sealBytes(plain: Buffer): Buffer {
  const iv = randomBytes(IV);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]);
}

export function openBytes(sealed: Buffer): Buffer {
  const d = createDecipheriv('aes-256-gcm', key(), sealed.subarray(0, IV));
  d.setAuthTag(sealed.subarray(IV, IV + TAG));
  return Buffer.concat([d.update(sealed.subarray(IV + TAG)), d.final()]);
}

export function sealJson(v: unknown): string {
  return `v1:${sealBytes(Buffer.from(JSON.stringify(v), 'utf8')).toString('base64')}`;
}

export function openJson<T>(s: string | null): T | null {
  if (!s?.startsWith('v1:')) return null;
  try {
    return JSON.parse(openBytes(Buffer.from(s.slice(3), 'base64')).toString('utf8')) as T;
  } catch {
    return null;
  }
}
