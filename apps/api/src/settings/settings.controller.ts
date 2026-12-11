import { Body, Controller, Get, Param, Post, Put } from '@nestjs/common';
import { IsEmail, IsOptional } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, Public, ReqMeta, RequestMeta, RequirePermission } from '../common/decorators';
import { badRequest } from '../common/errors';
import { P } from '../common/permissions';
import { DEFAULT_SETTINGS, SettingsService } from './settings.service';

class TestMailDto {
  @IsOptional() @IsEmail() to?: string;
}

@Controller('settings')
export class SettingsController {
  constructor(private settings: SettingsService, private audit: AuditService) {}

  /** Thông tin đơn vị và giao diện cho màn hình đăng nhập (công khai) */
  @Public()
  @Get('public')
  async publicInfo() {
    const org = await this.settings.get('org');
    const appearance = await this.settings.get('appearance');
    return { org, appearance, smtpEnabled: await this.settings.smtpReady() };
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
    const result = await this.settings.set(k, patch as any, u.id);
    const logged = { ...patch };
    if ('password' in logged) logged.password = '***';
    await this.audit.log({ actorId: u.id, action: 'settings.update', entityType: 'setting', entityId: key, after: logged, meta });
    if (k === 'smtp') return { ...result, password: (result as any).password ? '********' : '' };
    return result;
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
