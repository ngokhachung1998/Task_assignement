import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { EMAIL_DEFAULT_ON, NotificationType } from './notification-types';
import { NotificationsGateway } from './notifications.gateway';
import { PushService } from './push.service';
import { TelegramService } from './telegram.service';

export interface NotifyInput {
  type: NotificationType;
  title: string;
  body?: string | null;
  taskId?: string | null;
  actorId?: string | null;
  data?: Record<string, unknown>;
}

@Injectable()
export class NotificationsService {
  private logger = new Logger('Notifications');
  constructor(private prisma: PrismaService, private gateway: NotificationsGateway, private settings: SettingsService, private push: PushService, private telegram: TelegramService) {}

  /** Lưu thông báo vào database trước, sau đó đẩy realtime, gửi Telegram và email (nếu được bật). */
  async notify(recipientIds: string[], n: NotifyInput, opts: { excludeActor?: boolean } = { excludeActor: true }) {
    let ids = [...new Set(recipientIds.filter(Boolean))];
    if (opts.excludeActor !== false && n.actorId) ids = ids.filter((id) => id !== n.actorId);
    if (!ids.length) return;
    const prefs = await this.prisma.notificationPreference.findMany({ where: { userId: { in: ids }, type: n.type } });
    const prefMap = new Map(prefs.map((p) => [p.userId, p]));
    const inAppIds = ids.filter((id) => prefMap.get(id)?.inApp !== false);
    if (inAppIds.length) {
      await this.prisma.notification.createMany({
        data: inAppIds.map((recipientId) => ({
          recipientId,
          type: n.type,
          title: n.title,
          body: n.body ?? null,
          taskId: n.taskId ?? null,
          actorId: n.actorId ?? null,
          data: (n.data ?? undefined) as Prisma.InputJsonValue | undefined,
        })),
      });
      const counts = await this.prisma.notification.groupBy({
        by: ['recipientId'],
        where: { recipientId: { in: inAppIds }, readAt: null },
        _count: { _all: true },
      });
      const countMap = new Map(counts.map((c) => [c.recipientId, c._count._all]));
      for (const id of inAppIds) this.gateway.emitToUser(id, 'notification', { type: n.type, title: n.title, taskId: n.taskId, unread: countMap.get(id) ?? 0 });
      this.push.send(inAppIds, { title: n.title, body: n.body ?? undefined, url: n.taskId ? `/tasks/${n.taskId}` : '/notifications', tag: n.taskId ? `task-${n.taskId}` : undefined });
    }
    // Telegram: người đã liên kết (trừ khi tắt loại này) và nhóm Telegram của phòng ban người nhận
    this.telegram.send(ids.filter((id) => prefMap.get(id)?.telegram !== false), ids, n);
    // Email: chạy nền, không làm hỏng thao tác chính nếu lỗi
    void this.sendEmails(ids, n, prefMap).catch((e) => this.logger.warn(`Email thông báo lỗi: ${e.message}`));
  }

  private async sendEmails(ids: string[], n: NotifyInput, prefMap: Map<string, { email: boolean }>) {
    if (!(await this.settings.smtpReady())) return;
    const emailIds = ids.filter((id) => {
      const p = prefMap.get(id);
      return p ? p.email : EMAIL_DEFAULT_ON.includes(n.type);
    });
    if (!emailIds.length) return;
    const users = await this.prisma.user.findMany({ where: { id: { in: emailIds }, email: { not: null }, accountStatus: 'ACTIVE' } });
    const link = n.taskId ? `${process.env.APP_URL || ''}/tasks/${n.taskId}` : process.env.APP_URL || '';
    for (const u of users) {
      await this.settings.sendMail(u.email!, n.title, `<p>${n.title}</p>${n.body ? `<p>${escapeHtml(n.body)}</p>` : ''}<p><a href="${link}">Mở trên hệ thống</a></p>`);
    }
  }

  async unreadCount(userId: string) {
    return this.prisma.notification.count({ where: { recipientId: userId, readAt: null } });
  }
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
