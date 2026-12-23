import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'crypto';
import { badRequest } from '../common/errors';

export const hashPassword = (p: string) => argon2.hash(p, { type: argon2.argon2id });
export const verifyPassword = async (hash: string, p: string) => {
  try {
    return await argon2.verify(hash, p);
  } catch {
    return false;
  }
};
export const randomToken = (bytes = 48) => randomBytes(bytes).toString('base64url');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function assertStrongPassword(p: string) {
  if (!p || p.length < 8 || !/[A-Za-z]/.test(p) || !/\d/.test(p))
    throw badRequest('Mật khẩu phải có ít nhất 8 ký tự, gồm cả chữ và số', 'WEAK_PASSWORD');
}

/** Mật khẩu tạm thời dễ đọc cho quản trị viên cấp lại */
export function tempPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const b = randomBytes(10);
  let s = '';
  for (let i = 0; i < 10; i++) s += chars[b[i] % chars.length];
  return s.slice(0, 8) + String(b[0] % 10) + 'a';
}
