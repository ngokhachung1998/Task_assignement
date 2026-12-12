import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { openJson, sealJson } from '../chat/chat-crypto';
import { PrismaService } from '../prisma/prisma.service';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const webpush = require('web-push');

export interface PushPayload {
  title: string;
  body?: string;
  /** Trang mở khi bấm vào thông báo */
  url?: string;
  /** Thông báo cùng tag sẽ thay thế nhau (ví dụ cùng một cuộc trò chuyện) */
  tag?: string;
}

export interface PushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

type Sender = (sub: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string, opts: object) => Promise<unknown>;

const SETTING_KEY = 'push_vapid';

/**
 * Thông báo đẩy (Web Push) tới trình duyệt và ứng dụng đã cài, kể cả khi đã đóng.
 * Khóa VAPID tự tạo lần đầu và lưu (đã mã hóa) trong CSDL; có thể đặt cố định bằng VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY.
 */
@Injectable()
export class PushService implements OnModuleInit {
  private logger = new Logger('Push');
  private keys: { publicKey: string; privateKey: string } | null = null;
  /** Hàm gửi thật; kiểm thử có thể thay bằng hàm giả */
  sender: Sender = (sub, payload, opts) => webpush.sendNotification(sub, payload, opts);

  constructor(private prisma: PrismaService) {}

  async onModuleInit() {
    await this.loadKeys().catch((e) => this.logger.warn(`Không khởi tạo được khóa thông báo đẩy: ${e.message}`));
  }

  private async loadKeys() {
    if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
      this.keys = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
      return;
    }
    const row = await this.prisma.systemSetting.findUnique({ where: { key: SETTING_KEY } });
    const saved = row ? openJson<{ publicKey: string; privateKey: string }>((row.value as { sealed?: string }).sealed ?? null) : null;
    if (saved) {
      this.keys = saved;
      return;
    }
    const k = webpush.generateVAPIDKeys() as { publicKey: string; privateKey: string };
    const value = { sealed: sealJson(k) } as Prisma.InputJsonValue;
    await this.prisma.systemSetting.upsert({ where: { key: SETTING_KEY }, update: { value }, create: { key: SETTING_KEY, value } });
    this.keys = k;
  }

  private subject() {
    const url = process.env.APP_URL ?? '';
    return url.startsWith('https://') ? url : 'mailto:noreply@localhost';
  }

  publicKey() {
    return this.keys?.publicKey ?? null;
  }

  async subscribe(userId: string, s: PushSubscriptionInput, userAgent?: string) {
    const data = { userId, p256dh: s.keys.p256dh, auth: s.keys.auth, userAgent: userAgent?.slice(0, 300) ?? null };
    await this.prisma.pushSubscription.upsert({ where: { endpoint: s.endpoint }, update: data, create: { endpoint: s.endpoint, ...data } });
    return { ok: true };
  }

  async unsubscribe(userId: string, endpoint: string) {
    await this.prisma.pushSubscription.deleteMany({ where: { endpoint, userId } });
    return { ok: true };
  }

  /** Tổng số chưa đọc (thông báo + tin nhắn) để hiện trên biểu tượng ứng dụng */
  private async badge(userId: string) {
    const [n, chat] = await Promise.all([
      this.prisma.notification.count({ where: { recipientId: userId, readAt: null } }),
      this.prisma.$queryRaw<{ n: number }[]>`
        SELECT COUNT(*)::int AS n
        FROM chat_messages m JOIN chat_members cm ON cm.room_id = m.room_id AND cm.user_id = ${userId}::uuid
        WHERE m.created_at > cm.last_read_at AND (m.sender_id IS NULL OR m.sender_id <> ${userId}::uuid)`,
    ]);
    return n + (chat[0]?.n ?? 0);
  }

  /** Gửi thông báo đẩy tới mọi thiết bị của những người này. Chạy nền, lỗi không ảnh hưởng thao tác chính. */
  send(userIds: string[], p: PushPayload) {
    void this.sendNow(userIds, p).catch((e) => this.logger.warn(`Gửi thông báo đẩy lỗi: ${e.message}`));
  }

  async sendNow(userIds: string[], p: PushPayload) {
    if (!this.keys || !userIds.length) return 0;
    const subs = await this.prisma.pushSubscription.findMany({ where: { userId: { in: [...new Set(userIds)] } } });
    let sent = 0;
    const badges = new Map<string, number>();
    for (const s of subs) {
      if (!badges.has(s.userId)) badges.set(s.userId, await this.badge(s.userId));
      const payload = JSON.stringify({ title: p.title, body: p.body?.slice(0, 300) ?? '', url: p.url ?? '/', tag: p.tag, badge: badges.get(s.userId) });
      try {
        await this.sender({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, {
          TTL: 24 * 3600,
          urgency: 'high',
          vapidDetails: { subject: this.subject(), publicKey: this.keys.publicKey, privateKey: this.keys.privateKey },
        });
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        // Thiết bị đã hủy đăng ký hoặc hết hạn: xóa khỏi danh sách
        if (code === 404 || code === 410) await this.prisma.pushSubscription.delete({ where: { id: s.id } }).catch(() => undefined);
        else this.logger.warn(`Không gửi được tới một thiết bị (${code ?? (e as Error).message})`);
      }
    }
    return sent;
  }
}
