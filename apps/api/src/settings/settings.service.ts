import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import * as nodemailer from 'nodemailer';
import { PrismaService } from '../prisma/prisma.service';

export interface SettingsShape {
  org: { name: string; shortName: string; address: string; phone: string; email: string; logoUrl: string };
  appearance: { primaryColor: string; defaultPageSize: number };
  files: { maxSizeMb: number; allowedExtensions: string[] };
  reminders: { defaultOffsetsDays: number[]; overdueHour: number };
  security: { maxFailedLogins: number; lockMinutes: number; sessionHours: number; rememberDays: number };
  smtp: { enabled: boolean; host: string; port: number; secure: boolean; user: string; password: string; fromName: string; fromEmail: string };
}

export const DEFAULT_SETTINGS: SettingsShape = {
  org: { name: 'Đơn vị của bạn', shortName: 'TMS', address: '', phone: '', email: '', logoUrl: '' },
  appearance: { primaryColor: '#1F3A5F', defaultPageSize: 20 },
  files: {
    maxSizeMb: 25,
    allowedExtensions: ['doc', 'docx', 'pdf', 'xls', 'xlsx', 'ppt', 'pptx', 'jpg', 'jpeg', 'png', 'zip', 'txt', 'csv'],
  },
  reminders: { defaultOffsetsDays: [1, 3, 5], overdueHour: 8 },
  security: { maxFailedLogins: 5, lockMinutes: 15, sessionHours: 12, rememberDays: 30 },
  smtp: { enabled: false, host: '', port: 587, secure: false, user: '', password: '', fromName: 'Hệ thống giao việc', fromEmail: '' },
};

type Key = keyof SettingsShape;
const SECRET_MASK = '********';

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
    if (key === 'smtp') (value as SettingsShape['smtp']).password = this.decrypt((value as SettingsShape['smtp']).password);
    this.cache.set(key, value);
    return value;
  }

  /** Bản dùng để hiển thị: che mật khẩu SMTP */
  async getPublicAll() {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(DEFAULT_SETTINGS) as Key[]) {
      const v = { ...(await this.get(k)) } as any;
      if (k === 'smtp' && v.password) v.password = SECRET_MASK;
      out[k] = v;
    }
    return out;
  }

  async set<K extends Key>(key: K, patch: Partial<SettingsShape[K]>, userId: string) {
    const current = await this.get(key);
    const next = { ...current, ...patch } as any;
    if (key === 'smtp') {
      if (patch && (patch as any).password === SECRET_MASK) next.password = (current as any).password;
    }
    const stored = { ...next };
    if (key === 'smtp') stored.password = this.encrypt(next.password);
    await this.prisma.systemSetting.upsert({
      where: { key },
      update: { value: stored as Prisma.InputJsonValue, updatedBy: userId },
      create: { key, value: stored as Prisma.InputJsonValue, updatedBy: userId },
    });
    this.cache.delete(key);
    return next as SettingsShape[K];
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
