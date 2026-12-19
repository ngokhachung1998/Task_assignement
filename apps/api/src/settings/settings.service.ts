import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import * as nodemailer from 'nodemailer';
import { promises as fsp, existsSync, statSync } from 'fs';
import * as path from 'path';
import { PrismaService } from '../prisma/prisma.service';

export interface SettingsShape {
  org: { name: string; shortName: string; address: string; phone: string; email: string; taxCode: string; logoUrl: string };
  appearance: { primaryColor: string; defaultPageSize: number };
  files: { maxSizeMb: number; allowedExtensions: string[] };
  reminders: { defaultOffsetsDays: number[]; overdueHour: number };
  security: { maxFailedLogins: number; lockMinutes: number; sessionHours: number; rememberDays: number };
  smtp: { enabled: boolean; host: string; port: number; secure: boolean; user: string; password: string; fromName: string; fromEmail: string };
  /** Đơn hàng: phòng nhận đơn để xuất hóa đơn ('' = tự tìm phòng có tên "Kế toán"); tự chuyển khi công việc được duyệt hoàn thành */
  orders: { accountingDepartmentId: string; autoHandoverOnComplete: boolean; productionTaskTypeIds: string[] };
  /**
   * Thông báo qua Telegram: mã bot (mã hóa khi lưu), tên bot lấy tự động khi lưu mã;
   * groups: nhóm Telegram của từng phòng ban; groupTypes: loại thông báo gửi vào nhóm phòng ban
   */
  telegram: { enabled: boolean; botToken: string; botUsername: string; groups: { departmentId: string; chatId: string }[]; groupTypes: string[] };
}

export const DEFAULT_SETTINGS: SettingsShape = {
  org: {
    name: 'CÔNG TY TNHH QUẢNG BÁ VIỆT',
    shortName: 'Quảng Bá Việt',
    address: 'Tầng 1, số nhà 5A ngách 32/19 Phố Đông Tác, Phường Kim Liên, Thành phố Hà Nội',
    phone: '0901735500',
    email: 'vietbroadcast.vn@gmail.com',
    taxCode: '0109369980',
    logoUrl: '',
  },
  appearance: { primaryColor: '#1F3A5F', defaultPageSize: 20 },
  files: {
    maxSizeMb: 25,
    allowedExtensions: ['doc', 'docx', 'pdf', 'xls', 'xlsx', 'ppt', 'pptx', 'jpg', 'jpeg', 'png', 'zip', 'rar', '7z', 'txt', 'csv'],
  },
  reminders: { defaultOffsetsDays: [1, 3, 5], overdueHour: 8 },
  security: { maxFailedLogins: 5, lockMinutes: 15, sessionHours: 12, rememberDays: 30 },
  smtp: { enabled: false, host: '', port: 587, secure: false, user: '', password: '', fromName: 'Hệ thống giao việc', fromEmail: '' },
  orders: { accountingDepartmentId: '', autoHandoverOnComplete: false, productionTaskTypeIds: [] },
  telegram: { enabled: false, botToken: '', botUsername: '', groups: [], groupTypes: ['TASK_ASSIGNED', 'ORDER_HANDOVER'] },
};

type Key = keyof SettingsShape;
export const SECRET_MASK = '********';
/** Trường bí mật: mã hóa khi lưu, che khi trả về giao diện */
export const SECRET_FIELDS: Partial<Record<Key, string[]>> = { smtp: ['password'], telegram: ['botToken'] };

@Injectable()
export class SettingsService {
  private cache = new Map<Key, unknown>();
  private logger = new Logger('Settings');
  constructor(private prisma: PrismaService) {}

  private key() {
    return createHash('sha256').update(process.env.JWT_SECRET || 'dev-secret').digest();
  }
  private encrypt(plain: string) {
    if (!plain) return '';
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key(), iv);
    const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return `enc:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${enc.toString('base64')}`;
  }
  private decrypt(v: string) {
    if (!v?.startsWith('enc:')) return v;
    try {
      const [, iv, tag, data] = v.split(':');
      const d = createDecipheriv('aes-256-gcm', this.key(), Buffer.from(iv, 'base64'));
      d.setAuthTag(Buffer.from(tag, 'base64'));
      return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
    } catch {
      return '';
    }
  }

  async get<K extends Key>(key: K): Promise<SettingsShape[K]> {
    if (this.cache.has(key)) return this.cache.get(key) as SettingsShape[K];
    const row = await this.prisma.systemSetting.findUnique({ where: { key } });
    const value = { ...DEFAULT_SETTINGS[key], ...((row?.value as object) ?? {}) } as SettingsShape[K];
    for (const f of SECRET_FIELDS[key] ?? []) (value as any)[f] = this.decrypt((value as any)[f]);
    this.cache.set(key, value);
    return value;
  }

  /** Bản dùng để hiển thị: che mật khẩu SMTP */
  async getPublicAll() {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(DEFAULT_SETTINGS) as Key[]) {
      const v = { ...(await this.get(k)) } as any;
      for (const f of SECRET_FIELDS[k] ?? []) if (v[f]) v[f] = SECRET_MASK;
      out[k] = v;
    }
    return out;
  }

  // ---------- Logo đơn vị ----------
  private brandingDir() {
    return path.join(path.resolve(process.env.STORAGE_DIR || './storage'), 'branding');
  }
  /** Đường dẫn và kiểu tệp logo đang dùng: logo tải lên, nếu chưa có thì logo mặc định đi kèm */
  logoFile(): { file: string; mime: string } {
    for (const [ext, mime] of [['png', 'image/png'], ['jpg', 'image/jpeg'], ['webp', 'image/webp']] as const) {
      const f = path.join(this.brandingDir(), `logo.${ext}`);
      if (existsSync(f)) return { file: f, mime };
    }
    return { file: path.resolve('assets/logo-default.jpg'), mime: 'image/jpeg' };
  }
  private iconCache = new Map<string, Buffer>();
  /** Ảnh vuông PNG từ logo (nền trắng, chừa lề) để làm biểu tượng ứng dụng; null nếu không xử lý được ảnh */
  async appIcon(size: number): Promise<Buffer | null> {
    const { file } = this.logoFile();
    const key = `${file}:${statSync(file).mtimeMs}:${size}`;
    const hit = this.iconCache.get(key);
    if (hit) return hit;
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const sharp = require('sharp');
      const inner = Math.round(size * 0.86);
      const logo = await sharp(file).resize(inner, inner, { fit: 'contain', background: '#ffffff' }).flatten({ background: '#ffffff' }).png().toBuffer();
      const out: Buffer = await sharp({ create: { width: size, height: size, channels: 4, background: '#ffffff' } })
        .composite([{ input: logo, gravity: 'center' }])
        .png()
        .toBuffer();
      this.iconCache.clear();
      this.iconCache.set(key, out);
      return out;
    } catch (e) {
      this.logger.warn(`Không tạo được biểu tượng ứng dụng từ logo: ${(e as Error).message}`);
      return null;
    }
  }

  async saveLogo(buf: Buffer, ext: 'png' | 'jpg' | 'webp', userId: string) {
    await fsp.mkdir(this.brandingDir(), { recursive: true });
    for (const e of ['png', 'jpg', 'webp']) await fsp.rm(path.join(this.brandingDir(), `logo.${e}`), { force: true });
    await fsp.writeFile(path.join(this.brandingDir(), `logo.${ext}`), buf);
    return this.set('org', { logoUrl: `/api/v1/settings/logo?v=${Date.now()}` }, userId);
  }
  async resetLogo(userId: string) {
    for (const e of ['png', 'jpg', 'webp']) await fsp.rm(path.join(this.brandingDir(), `logo.${e}`), { force: true });
    return this.set('org', { logoUrl: '' }, userId);
  }

  async set<K extends Key>(key: K, patch: Partial<SettingsShape[K]>, userId: string) {
    const current = await this.get(key);
    const next = { ...current, ...patch } as any;
    const stored = { ...next };
    for (const f of SECRET_FIELDS[key] ?? []) {
      if ((patch as any)?.[f] === SECRET_MASK) next[f] = (current as any)[f];
      stored[f] = this.encrypt(next[f]);
    }
    await this.prisma.systemSetting.upsert({
      where: { key },
      update: { value: stored as Prisma.InputJsonValue, updatedBy: userId },
      create: { key, value: stored as Prisma.InputJsonValue, updatedBy: userId },
    });
    this.cache.delete(key);
    return next as SettingsShape[K];
  }

  /**
   * Loại công việc sản xuất (được chọn khách hàng, hàng hóa khi giao việc) gồm:
   *  - loại tích trong cấu hình "Đơn hàng và xuất hóa đơn"
   *  - loại có hàng chính đang dùng (Cấu hình > Hàng hóa và phụ kiện)
   *  - loại được chọn trong mẫu đơn hàng của khách hàng
   *  - loại có tên chứa "Sản xuất" (ví dụ "Kinh doanh/Sản xuất")
   */
  async productionTypeIds(): Promise<Set<string>> {
    const cfg = await this.get('orders');
    const ids = await this.autoProductionTypeIds();
    for (const id of cfg.productionTaskTypeIds ?? []) ids.add(id);
    return ids;
  }

  /** Loại tự nhận là sản xuất (không do tích tay trong cấu hình): có hàng chính, có trong mẫu đơn của khách hàng, hoặc tên chứa "Sản xuất" */
  async autoProductionTypeIds(): Promise<Set<string>> {
    const [types, products, customers] = await Promise.all([
      this.prisma.taskType.findMany({ select: { id: true, name: true } }),
      this.prisma.product.findMany({ where: { parentId: null, isActive: true }, select: { taskTypeIds: true } }),
      this.prisma.customer.findMany({ where: { isActive: true, defaultTaskTypeId: { not: null } }, select: { defaultTaskTypeId: true } }),
    ]);
    const ids = new Set<string>();
    for (const p of products) for (const id of p.taskTypeIds) ids.add(id);
    for (const c of customers) ids.add(c.defaultTaskTypeId!);
    for (const t of types) if (normalizeName(t.name).includes('san xuat')) ids.add(t.id);
    return ids;
  }

  /** Bật/tắt một loại công việc trong danh sách được chọn khách hàng và chuyển phòng kế toán xuất hóa đơn */
  async setProductionType(typeId: string, on: boolean, userId: string) {
    const cur = (await this.get('orders')).productionTaskTypeIds ?? [];
    if (cur.includes(typeId) === on) return;
    await this.set('orders', { productionTaskTypeIds: on ? [...cur, typeId] : cur.filter((x) => x !== typeId) }, userId);
  }

  async smtpReady() {
    const s = await this.get('smtp');
    return s.enabled && !!s.host && !!s.fromEmail;
  }

  async sendMail(to: string, subject: string, html: string) {
    const s = await this.get('smtp');
    if (!s.enabled || !s.host) return false;
    const transport = nodemailer.createTransport({
      host: s.host,
      port: s.port,
      secure: s.secure,
      auth: s.user ? { user: s.user, pass: s.password } : undefined,
    });
    try {
      await transport.sendMail({ from: `"${s.fromName}" <${s.fromEmail}>`, to, subject, html });
      return true;
    } catch (e) {
      this.logger.error(`Gửi email tới ${to} thất bại: ${(e as Error).message}`);
      throw e;
    }
  }
}

export const normalizeName = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
