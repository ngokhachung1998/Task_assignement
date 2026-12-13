import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { createReadStream } from 'fs';
import { memoryStorage } from 'multer';
import { IsEmail, IsOptional, IsString, Matches } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, Public, ReqMeta, RequestMeta, RequirePermission } from '../common/decorators';
import { badRequest } from '../common/errors';
import { P } from '../common/permissions';
import { PrismaService } from '../prisma/prisma.service';
import { TELEGRAM_GROUP_TYPE_KEYS, TelegramService } from '../notifications/telegram.service';
import { DEFAULT_SETTINGS, SECRET_FIELDS, SECRET_MASK, SettingsService } from './settings.service';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const FileType = require('file-type');

class TestMailDto {
  @IsOptional() @IsEmail() to?: string;
}
class TestTelegramDto {
  @IsOptional() @IsString() @Matches(/^-?\d{1,20}$/) chatId?: string;
}

@Controller('settings')
export class SettingsController {
  constructor(private settings: SettingsService, private audit: AuditService, private prisma: PrismaService, private telegram: TelegramService) {}

  /** Thông tin đơn vị và giao diện cho màn hình đăng nhập (công khai) */
  @Public()
  @Get('public')
  async publicInfo() {
    const org = await this.settings.get('org');
    const appearance = await this.settings.get('appearance');
    return { org, appearance, smtpEnabled: await this.settings.smtpReady() };
  }

  /** Logo đơn vị (công khai, dùng cho màn hình đăng nhập và favicon) */
  @Public()
  @Get('logo')
  logo(@Res() res: Response) {
    const { file, mime } = this.settings.logoFile();
    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    createReadStream(file).pipe(res);
  }

  /** Biểu tượng ứng dụng (khi cài trang thành ứng dụng hoặc tạo lối tắt) dựng từ logo đơn vị, ảnh vuông PNG */
  @Public()
  @Get('app-icon/:size')
  async appIcon(@Param('size') size: string, @Res() res: Response) {
    const n = Number(String(size).replace(/\.png$/, ''));
    if (![180, 192, 512].includes(n)) throw badRequest('Kích thước không hợp lệ');
    const png = await this.settings.appIcon(n);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (!png) {
      const { file, mime } = this.settings.logoFile();
      res.setHeader('Content-Type', mime);
      return createReadStream(file).pipe(res);
    }
    res.setHeader('Content-Type', 'image/png');
    res.end(png);
  }

  @RequirePermission(P.SETTINGS_MANAGE)
  @Post('logo')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } }))
  async uploadLogo(@UploadedFile() file: Express.Multer.File, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    if (!file) throw badRequest('Chưa chọn tệp logo');
    const t: { ext: string } | undefined = await FileType.fromBuffer(file.buffer);
    const ext = t?.ext === 'jpg' || t?.ext === 'png' || t?.ext === 'webp' ? t.ext : null;
    if (!ext) throw badRequest('Logo phải là ảnh PNG, JPG hoặc WEBP, tối đa 2 MB');
    const org = await this.settings.saveLogo(file.buffer, ext, u.id);
    await this.audit.log({ actorId: u.id, action: 'settings.logo', entityType: 'setting', entityId: 'org', after: { logoUrl: org.logoUrl }, meta });
    return org;
  }

  @RequirePermission(P.SETTINGS_MANAGE)
  @Delete('logo')
  async resetLogo(@CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const org = await this.settings.resetLogo(u.id);
    await this.audit.log({ actorId: u.id, action: 'settings.logo_reset', entityType: 'setting', entityId: 'org', meta });
    return org;
  }

  /** Cấu hình tệp đính kèm, dùng cho form tải lên */
  @Get('files')
  files() {
    return this.settings.get('files');
  }

  @RequirePermission(P.SETTINGS_MANAGE)
  @Get()
  all() {
    return this.settings.getPublicAll();
  }

  @RequirePermission(P.SETTINGS_MANAGE)
  @Put(':key')
  async update(@Param('key') key: string, @Body() body: Record<string, unknown>, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    if (!(key in DEFAULT_SETTINGS)) throw badRequest('Nhóm cấu hình không tồn tại');
    const k = key as keyof typeof DEFAULT_SETTINGS;
    const allowed = Object.keys(DEFAULT_SETTINGS[k]);
    const patch: Record<string, unknown> = {};
    for (const [field, v] of Object.entries(body)) {
      if (!allowed.includes(field)) continue;
      const def = (DEFAULT_SETTINGS[k] as any)[field];
      if (Array.isArray(def) && !Array.isArray(v)) throw badRequest(`Trường ${field} phải là danh sách`);
      if (!Array.isArray(def) && typeof def !== typeof v) throw badRequest(`Trường ${field} sai kiểu dữ liệu`);
      patch[field] = v;
    }
    if (k === 'files') {
      const f = patch as any;
      if (f.maxSizeMb !== undefined && (f.maxSizeMb < 1 || f.maxSizeMb > 500)) throw badRequest('Dung lượng tối đa từ 1 đến 500 MB');
      if (f.allowedExtensions) f.allowedExtensions = f.allowedExtensions.map((e: string) => String(e).toLowerCase().replace(/^\./, '')).filter(Boolean);
    }
    if (k === 'reminders' && (patch as any).defaultOffsetsDays) {
      const d = (patch as any).defaultOffsetsDays as number[];
      if (d.some((x) => !Number.isInteger(x) || x < 0 || x > 60)) throw badRequest('Số ngày nhắc phải từ 0 đến 60');
    }
    if (k === 'orders' && (patch as any).accountingDepartmentId) {
      const id = String((patch as any).accountingDepartmentId);
      if (!/^[0-9a-f-]{36}$/i.test(id) || !(await this.prisma.department.findUnique({ where: { id } }))) throw badRequest('Phòng ban không tồn tại');
    }
    if (k === 'orders' && (patch as any).productionTaskTypeIds) {
      const ids = [...new Set((patch as any).productionTaskTypeIds as unknown[])].map(String);
      if (ids.some((x) => !/^[0-9a-f-]{36}$/i.test(x)) || (await this.prisma.taskType.count({ where: { id: { in: ids } } })) !== ids.length) throw badRequest('Loại công việc không tồn tại');
      (patch as any).productionTaskTypeIds = ids;
    }
    if (k === 'telegram') await this.checkTelegram(patch as any);
    const result = await this.settings.set(k, patch as any, u.id);
    const logged = { ...patch };
    const masked = { ...result } as any;
    for (const f of SECRET_FIELDS[k] ?? []) {
      if (f in logged) logged[f] = '***';
      if (masked[f]) masked[f] = SECRET_MASK;
    }
    await this.audit.log({ actorId: u.id, action: 'settings.update', entityType: 'setting', entityId: key, after: logged, meta });
    return masked;
  }

  /** Kiểm tra và chuẩn hóa cấu hình Telegram trước khi lưu; mã bot mới được xác minh qua getMe để lấy tên bot */
  private async checkTelegram(p: { enabled?: boolean; botToken?: string; botUsername?: string; groups?: unknown[]; groupTypes?: unknown[] }) {
    delete p.botUsername;
    if (p.botToken !== undefined && p.botToken !== SECRET_MASK) {
      p.botToken = p.botToken.trim();
      if (!p.botToken) p.botUsername = '';
      else {
        try {
          p.botUsername = await this.telegram.verifyToken(p.botToken);
        } catch (e) {
          throw badRequest(`Mã bot không dùng được: ${(e as Error).message}`, 'TELEGRAM_TOKEN');
        }
      }
    }
    if (p.enabled && !(p.botToken && p.botToken !== SECRET_MASK) && !(await this.settings.get('telegram')).botToken) throw badRequest('Nhập mã bot trước khi bật Telegram');
    if (p.groups) {
      const groups = p.groups.map((g: any) => ({ departmentId: String(g?.departmentId ?? ''), chatId: String(g?.chatId ?? '').trim() })).filter((g) => g.chatId);
      if (groups.some((g) => !/^-?\d{1,20}$/.test(g.chatId))) throw badRequest('Mã nhóm Telegram chỉ gồm số (ví dụ -1001234567890)');
      const ids = [...new Set(groups.map((g) => g.departmentId))];
      if (ids.some((x) => !/^[0-9a-f-]{36}$/i.test(x)) || (await this.prisma.department.count({ where: { id: { in: ids } } })) !== ids.length) throw badRequest('Phòng ban không tồn tại');
      p.groups = groups;
    }
    if (p.groupTypes) p.groupTypes = [...new Set(p.groupTypes.map(String))].filter((t) => TELEGRAM_GROUP_TYPE_KEYS.includes(t));
  }

  /** Lỗi gửi Telegram gần nhất (kể từ khi API khởi động) */
  @RequirePermission(P.SETTINGS_MANAGE)
  @Get('telegram/status')
  telegramStatus() {
    return { lastError: this.telegram.lastError };
  }

  /** Gửi tin thử: tới một nhóm (chatId) hoặc tới Telegram của chính mình */
  @RequirePermission(P.SETTINGS_MANAGE)
  @Post('telegram/test')
  @HttpCode(200)
  async testTelegram(@Body() dto: TestTelegramDto, @CurrentUser() u: AuthUser) {
    if (!(await this.settings.get('telegram')).enabled) throw badRequest('Telegram chưa được bật');
    let chatId = dto.chatId;
    if (!chatId) {
      chatId = (await this.prisma.user.findUniqueOrThrow({ where: { id: u.id }, select: { telegramChatId: true } })).telegramChatId ?? undefined;
      if (!chatId) throw badRequest('Bạn chưa liên kết Telegram. Nhập mã nhóm hoặc liên kết tài khoản của mình trước.');
    }
    if (!(await this.telegram.sendTest(chatId, u.fullName))) throw badRequest('Không gửi được. Kiểm tra bot đã được thêm vào nhóm và mã nhóm đúng.', 'TELEGRAM_ERROR');
    return { ok: true };
  }

  @RequirePermission(P.SETTINGS_MANAGE)
  @Post('smtp/test')
  async testMail(@Body() dto: TestMailDto, @CurrentUser() u: AuthUser) {
    const to = dto.to;
    if (!to) throw badRequest('Vui lòng nhập email nhận thử');
    try {
      const ok = await this.settings.sendMail(to, 'Thử cấu hình email', `<p>Email thử từ hệ thống giao việc, gửi bởi ${u.fullName}.</p>`);
      if (!ok) throw badRequest('SMTP chưa được bật');
      return { ok: true };
    } catch (e: any) {
      if (e?.status) throw e;
      throw badRequest(`Không gửi được email: ${e.message}`, 'SMTP_ERROR');
    }
  }
}
