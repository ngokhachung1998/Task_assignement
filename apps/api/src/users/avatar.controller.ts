import { Controller, Delete, Get, Param, Post, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { createReadStream, promises as fsp } from 'fs';
import { memoryStorage } from 'multer';
import * as path from 'path';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, Public, ReqMeta, RequestMeta } from '../common/decorators';
import { badRequest, forbidden, notFound } from '../common/errors';
import { P } from '../common/permissions';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { PrismaService } from '../prisma/prisma.service';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const FileType = require('file-type');
const EXTS = ['png', 'jpg', 'webp'] as const;
const MIME = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' } as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ảnh đại diện người dùng. Lưu trong STORAGE_DIR/avatars/<userId>.<ext> */
@Controller('avatars')
export class AvatarController {
  constructor(private prisma: PrismaService, private audit: AuditService, private gateway: NotificationsGateway) {}

  private dir() {
    return path.join(path.resolve(process.env.STORAGE_DIR || './storage'), 'avatars');
  }
  private async clear(id: string) {
    for (const e of EXTS) await fsp.rm(path.join(this.dir(), `${id}.${e}`), { force: true });
  }
  private target(u: AuthUser, id: string) {
    const uid = id === 'me' ? u.id : id;
    if (!UUID.test(uid)) throw notFound();
    if (uid !== u.id && !u.permissions.has(P.USER_MANAGE)) throw forbidden('Bạn chỉ được đổi ảnh đại diện của mình');
    return uid;
  }

  /** Danh sách người đã có ảnh: { userId: phiên bản } (dùng để hiện ảnh ở mọi nơi) */
  @Get()
  async list() {
    const rows = await this.prisma.user.findMany({ where: { avatarVersion: { not: null } }, select: { id: true, avatarVersion: true } });
    return Object.fromEntries(rows.map((r) => [r.id, r.avatarVersion]));
  }

  /** Ảnh đại diện (thẻ <img> không gửi được token nên để công khai; đường dẫn là mã người dùng ngẫu nhiên) */
  @Public()
  @Get(':id')
  async file(@Param('id') id: string, @Res() res: Response) {
    if (!UUID.test(id)) throw notFound();
    for (const e of EXTS) {
      const f = path.join(this.dir(), `${id}.${e}`);
      try {
        await fsp.access(f);
      } catch {
        continue;
      }
      res.setHeader('Content-Type', MIME[e]);
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'");
      createReadStream(f).pipe(res);
      return;
    }
    throw notFound();
  }

  @Post(':id')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } }))
  async upload(@Param('id') id: string, @UploadedFile() file: Express.Multer.File, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const uid = this.target(u, id);
    if (!file) throw badRequest('Chưa chọn ảnh');
    const t: { ext: string } | undefined = await FileType.fromBuffer(file.buffer);
    const ext = (EXTS as readonly string[]).includes(t?.ext ?? '') ? (t!.ext as (typeof EXTS)[number]) : null;
    if (!ext) throw badRequest('Ảnh đại diện phải là PNG, JPG hoặc WEBP, tối đa 2 MB');
    const user = await this.prisma.user.findUnique({ where: { id: uid }, select: { id: true } });
    if (!user) throw notFound();
    await fsp.mkdir(this.dir(), { recursive: true });
    await this.clear(uid);
    await fsp.writeFile(path.join(this.dir(), `${uid}.${ext}`), file.buffer);
    const version = Date.now() % 2_000_000_000;
    await this.prisma.user.update({ where: { id: uid }, data: { avatarVersion: version } });
    await this.audit.log({ actorId: u.id, action: 'user.avatar', entityType: 'user', entityId: uid, meta });
    this.gateway.broadcast('avatar', { userId: uid, version });
    return { userId: uid, version };
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const uid = this.target(u, id);
    await this.clear(uid);
    await this.prisma.user.update({ where: { id: uid }, data: { avatarVersion: null } });
    await this.audit.log({ actorId: u.id, action: 'user.avatar_remove', entityType: 'user', entityId: uid, meta });
    this.gateway.broadcast('avatar', { userId: uid, version: null });
    return { userId: uid, version: null };
  }
}
