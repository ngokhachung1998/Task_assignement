import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsOptional, IsString, ValidateNested } from 'class-validator';
import { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators';
import { PageQuery, paged } from '../common/pagination';
import { PrismaService } from '../prisma/prisma.service';
import { EMAIL_DEFAULT_ON, NOTIFICATION_TYPES, NotificationType } from './notification-types';
import { NotificationsService } from './notifications.service';

class NotifQuery extends PageQuery {
  @IsOptional() @IsIn(['all', 'unread']) filter?: 'all' | 'unread';
}
class PrefItem {
  @IsString() type: string;
  @IsBoolean() inApp: boolean;
  @IsBoolean() email: boolean;
}
class PrefsDto {
  @IsArray() @ValidateNested({ each: true }) @Type(() => PrefItem) items: PrefItem[];
}

@Controller('notifications')
export class NotificationsController {
  constructor(private prisma: PrismaService, private svc: NotificationsService) {}

  @Get()
  async list(@Query() q: NotifQuery, @CurrentUser() u: AuthUser) {
    const where = { recipientId: u.id, ...(q.filter === 'unread' ? { readAt: null } : {}) };
    const [items, total] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { task: { select: { id: true, code: true, title: true } } },
      }),
      this.prisma.notification.count({ where }),
    ]);
    return { ...paged(items, total, q), unread: await this.svc.unreadCount(u.id) };
  }

  @Get('unread-count')
  async unread(@CurrentUser() u: AuthUser) {
    return { unread: await this.svc.unreadCount(u.id) };
  }

  @Post(':id/read')
  @HttpCode(200)
  async read(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    await this.prisma.notification.updateMany({ where: { id, recipientId: u.id, readAt: null }, data: { readAt: new Date() } });
    return { unread: await this.svc.unreadCount(u.id) };
  }

  @Post('read-all')
  @HttpCode(200)
  async readAll(@CurrentUser() u: AuthUser) {
    await this.prisma.notification.updateMany({ where: { recipientId: u.id, readAt: null }, data: { readAt: new Date() } });
    return { unread: 0 };
  }

  @Get('preferences')
  async prefs(@CurrentUser() u: AuthUser) {
    const rows = await this.prisma.notificationPreference.findMany({ where: { userId: u.id } });
    const map = new Map(rows.map((r) => [r.type, r]));
    return Object.entries(NOTIFICATION_TYPES)
      .filter(([k]) => k !== 'PASSWORD_RESET_REQUEST')
      .map(([type, label]) => ({
        type,
        label,
        inApp: map.get(type)?.inApp ?? true,
        email: map.get(type)?.email ?? EMAIL_DEFAULT_ON.includes(type as NotificationType),
      }));
  }

  @Put('preferences')
  async savePrefs(@Body() dto: PrefsDto, @CurrentUser() u: AuthUser) {
    for (const it of dto.items) {
      if (!(it.type in NOTIFICATION_TYPES)) continue;
      await this.prisma.notificationPreference.upsert({
        where: { userId_type: { userId: u.id, type: it.type } },
        update: { inApp: it.inApp, email: it.email },
        create: { userId: u.id, type: it.type, inApp: it.inApp, email: it.email },
      });
    }
    return this.prefs(u);
  }
}
