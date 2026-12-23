import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { NOTIFICATION_TYPES } from './notification-types';

export interface TelegramMessage {
  type: string;
  title: string;
  body?: string | null;
  taskId?: string | null;
}

interface TgUpdate {
  update_id: number;
  message?: { text?: string; chat: { id: number; type: string; title?: string }; from?: { first_name?: string } };
}

/** Gọi Bot API; kiểm thử thay bằng hàm giả. Trả về `result` hoặc ném lỗi có `code` (mã lỗi Telegram). */
export type TelegramTransport = (token: string, method: string, body: Record<string, unknown>, signal?: AbortSignal) => Promise<any>;

interface TgButton {
  text: string;
  url: string;
}

export class TelegramError extends Error {
  constructor(message: string, public code: number, public retryAfter?: number) {
    super(message);
  }
}

const LINK_TTL_MS = 15 * 60_000;
const TOKEN_RE = /^\d{5,16}:[A-Za-z0-9_-]{30,64}$/;

export const hashCode = (code: string) => createHash('sha256').update(code).digest('hex');

export function escapeTgHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

const fetchTransport: TelegramTransport = async (token, method, body, signal) => {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: signal ?? AbortSignal.timeout(15_000),
  });
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: unknown; description?: string; error_code?: number; parameters?: { retry_after?: number } };
  if (!data.ok) throw new TelegramError(data.description || `HTTP ${res.status}`, data.error_code ?? res.status, data.parameters?.retry_after);
  return data.result;
};

/**
 * Gửi thông báo qua bot Telegram.
 * - Người dùng liên kết bằng cách mở đường dẫn t.me/<bot>?start=<mã dùng một lần> rồi bấm Start.
 * - Nhận lệnh từ Telegram bằng long polling (getUpdates), không cần mở cổng hay HTTPS cho webhook.
 * - Có thể gửi thêm vào nhóm Telegram của phòng ban (cấu hình trong Cấu hình > Telegram).
 */
@Injectable()
export class TelegramService implements OnModuleInit, OnApplicationShutdown {
  private logger = new Logger('Telegram');
  transport: TelegramTransport = fetchTransport;
  private running = false;
  private abort: AbortController | null = null;
  private offset = 0;
  private webhookClearedFor = '';

  constructor(private prisma: PrismaService, private settings: SettingsService) {}

  onModuleInit() {
    if (process.env.DISABLE_SCHEDULER === 'true' || process.env.TELEGRAM_POLLING === 'false') return;
    this.running = true;
    void this.pollLoop();
  }

  onApplicationShutdown() {
    this.running = false;
    this.abort?.abort();
  }

  private async config() {
    const s = await this.settings.get('telegram');
    return { ...s, ready: s.enabled && !!s.botToken };
  }

  /** Gọi Bot API với mã bot đang cấu hình */
  private async call(method: string, body: Record<string, unknown>, signal?: AbortSignal) {
    const s = await this.config();
    if (!s.ready) throw new TelegramError('Chưa bật Telegram', 0);
    return this.transport(s.botToken, method, body, signal);
  }

  /** Kiểm tra mã bot, trả về tên bot (dùng khi quản trị viên lưu cấu hình) */
  async verifyToken(token: string): Promise<string> {
    if (!TOKEN_RE.test(token)) throw new TelegramError('Mã bot không đúng định dạng (dạng 123456789:ABC...)', 400);
    const me = await this.transport(token, 'getMe', {});
    if (!me?.username) throw new TelegramError('Không đọc được thông tin bot', 400);
    return me.username as string;
  }

  // ---------- Liên kết tài khoản ----------
  async status(userId: string) {
    const s = await this.config();
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { telegramChatId: true, telegramLinkedAt: true } });
    return { enabled: s.ready && !!s.botUsername, botUsername: s.ready ? s.botUsername : '', linked: !!u.telegramChatId, linkedAt: u.telegramLinkedAt };
  }

  /** Tạo mã liên kết dùng một lần (15 phút) và đường dẫn mở bot */
  async createLink(userId: string) {
    const s = await this.config();
    if (!s.ready || !s.botUsername) return null;
    const code = randomBytes(18).toString('base64url');
    const expires = new Date(Date.now() + LINK_TTL_MS);
    await this.prisma.user.update({ where: { id: userId }, data: { telegramLinkCode: hashCode(code), telegramLinkExpires: expires } });
    return { url: `https://t.me/${s.botUsername}?start=${code}`, expiresAt: expires };
  }

  async unlink(userId: string) {
    await this.prisma.user.update({ where: { id: userId }, data: { telegramChatId: null, telegramLinkedAt: null, telegramLinkCode: null, telegramLinkExpires: null } });
  }

  // ---------- Nhận lệnh ----------
  private async pollLoop() {
    while (this.running) {
      try {
        const s = await this.config();
        if (!s.ready) {
          await sleep(15_000);
          continue;
        }
        if (this.webhookClearedFor !== s.botToken) {
          // getUpdates không chạy được khi bot đang đặt webhook
          await this.transport(s.botToken, 'deleteWebhook', {});
          this.webhookClearedFor = s.botToken;
          this.offset = 0;
        }
        this.abort = new AbortController();
        const timer = setTimeout(() => this.abort?.abort(), 65_000);
        let updates: TgUpdate[] = [];
        try {
          updates = await this.transport(s.botToken, 'getUpdates', { offset: this.offset, timeout: 50, allowed_updates: ['message'] }, this.abort.signal);
        } finally {
          clearTimeout(timer);
        }
        for (const u of updates ?? []) {
          this.offset = Math.max(this.offset, u.update_id + 1);
          await this.handleUpdate(u).catch((e) => this.logger.warn(`Xử lý lệnh Telegram lỗi: ${e.message}`));
        }
      } catch (e) {
        if (!this.running) break;
        const err = e as TelegramError;
        if (err.code === 409) this.logger.warn('Bot đang được một máy chủ khác nhận tin (getUpdates trùng). Chỉ chạy một bản API cho mỗi bot.');
        else if (err.code === 401 || err.code === 404) this.logger.warn('Mã bot Telegram không hợp lệ, hãy kiểm tra lại trong Cấu hình > Telegram');
        else if (err.name !== 'AbortError') this.logger.warn(`Nhận tin Telegram lỗi: ${err.message}`);
        await sleep(err.code === 401 || err.code === 404 ? 60_000 : 5_000);
      }
    }
  }

  /** Xử lý một tin nhắn gửi tới bot */
  async handleUpdate(u: TgUpdate) {
    const m = u.message;
    if (!m?.text) return;
    const chatId = String(m.chat.id);
    const [cmdRaw, ...args] = m.text.trim().split(/\s+/);
    const cmd = cmdRaw.toLowerCase().replace(/@.*$/, '');
    const isPrivate = m.chat.type === 'private';
    const reply = (text: string) => this.call('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true } }).catch(() => undefined);

    if (cmd === '/id' || cmd === '/chatid') {
      const where = isPrivate ? 'cuộc trò chuyện này' : `nhóm "${escapeTgHtml(m.chat.title ?? '')}"`;
      return reply(`Mã chat của ${where}: <code>${chatId}</code>\nDán mã này vào Cấu hình &gt; Telegram để gửi thông báo của phòng ban vào đây.`);
    }
    if (!isPrivate) return;
    if (cmd === '/start') {
      const code = args[0];
      if (!code) return reply('Chào bạn! Để nhận thông báo, hãy mở hệ thống giao việc, vào <b>Thông báo &gt; Tùy chọn nhận thông báo</b> và bấm <b>Liên kết Telegram</b>.');
      const user = await this.prisma.user.findUnique({ where: { telegramLinkCode: hashCode(code) }, select: { id: true, fullName: true, telegramLinkExpires: true, accountStatus: true } });
      if (!user || !user.telegramLinkExpires || user.telegramLinkExpires < new Date() || user.accountStatus !== 'ACTIVE') {
        return reply('Đường dẫn liên kết không hợp lệ hoặc đã hết hạn. Hãy bấm <b>Liên kết Telegram</b> trên hệ thống để lấy đường dẫn mới.');
      }
      await this.prisma.$transaction([
        // Mỗi tài khoản Telegram chỉ gắn với một người dùng
        this.prisma.user.updateMany({ where: { telegramChatId: chatId, id: { not: user.id } }, data: { telegramChatId: null, telegramLinkedAt: null } }),
        this.prisma.user.update({ where: { id: user.id }, data: { telegramChatId: chatId, telegramLinkedAt: new Date(), telegramLinkCode: null, telegramLinkExpires: null } }),
      ]);
      return reply(`Đã liên kết với tài khoản <b>${escapeTgHtml(user.fullName)}</b>. Từ giờ bạn sẽ nhận thông báo công việc tại đây.\nGõ /stop để ngừng nhận.`);
    }
    if (cmd === '/stop') {
      const n = await this.prisma.user.updateMany({ where: { telegramChatId: chatId }, data: { telegramChatId: null, telegramLinkedAt: null } });
      return reply(n.count ? 'Đã hủy liên kết. Bạn sẽ không nhận thông báo qua Telegram nữa.' : 'Tài khoản Telegram này chưa liên kết với hệ thống.');
    }
    return reply('Bot chỉ dùng để gửi thông báo. Lệnh: /stop để ngừng nhận, /id để xem mã chat.');
  }

  // ---------- Gửi thông báo ----------
  private format(n: TelegramMessage, extra?: string) {
    const lines = [`<b>${escapeTgHtml(n.title)}</b>`];
    if (n.body) lines.push(escapeTgHtml(n.body.slice(0, 3000)));
    if (extra) lines.push(extra);
    return lines.join('\n');
  }

  /** Nút bấm mở thẳng công việc (hoặc trang thông báo) trên hệ thống */
  private button(n: { taskId?: string | null }): TgButton | null {
    const url = this.link(n);
    return url ? { text: n.taskId ? 'Mở công việc' : 'Mở hệ thống', url } : null;
  }

  private link(n: { taskId?: string | null }) {
    const base = (process.env.APP_URL || '').replace(/\/+$/, '');
    try {
      const host = new URL(base).hostname;
      // Telegram không nhận liên kết tới máy cục bộ
      if (!base || host === 'localhost' || host.startsWith('127.')) return null;
    } catch {
      return null;
    }
    return n.taskId ? `${base}/tasks/${n.taskId}` : `${base}/notifications`;
  }

  /** Lỗi gửi gần nhất, hiện ở Cấu hình > Telegram để dễ tìm nguyên nhân */
  lastError: { at: Date; chatId: string; message: string } | null = null;

  private async sendTo(chatId: string, text: string, button: TgButton | null = null, plain = false): Promise<'ok' | 'gone' | 'error'> {
    try {
      const body = plain
        ? { text: htmlToPlain(text) + (button ? `\n\n${button.text}: ${button.url}` : '') }
        : { text, parse_mode: 'HTML', ...(button ? { reply_markup: { inline_keyboard: [[button]] } } : {}) };
      await this.call('sendMessage', { chat_id: chatId, ...body, link_preview_options: { is_disabled: true } });
      return 'ok';
    } catch (e) {
      const err = e as TelegramError;
      if (err.code === 429 && err.retryAfter && err.retryAfter <= 5) {
        await sleep(err.retryAfter * 1000);
        return this.sendTo(chatId, text, button, plain);
      }
      // Người dùng chặn bot hoặc xóa chat: bỏ liên kết để không gửi nữa
      if (err.code === 403 || (err.code === 400 && /chat not found/i.test(err.message))) {
        this.lastError = { at: new Date(), chatId, message: err.message };
        return 'gone';
      }
      // Telegram từ chối định dạng hoặc nút (ví dụ địa chỉ không hợp lệ): gửi lại dạng chữ thường, kèm đường dẫn
      if (err.code === 400 && !plain) {
        this.logger.warn(`Telegram từ chối tin định dạng (${err.message}), gửi lại dạng chữ thường`);
        return this.sendTo(chatId, text, button, true);
      }
      this.lastError = { at: new Date(), chatId, message: err.message };
      this.logger.warn(`Gửi Telegram lỗi (${err.code}): ${err.message}`);
      return 'error';
    }
  }

  /** Gửi tới người dùng đã liên kết và vào nhóm phòng ban (nếu cấu hình). Trả về số tin đã gửi. */
  async sendNow(userIds: string[], groupRecipientIds: string[], n: TelegramMessage) {
    const s = await this.config();
    if (!s.ready) return 0;
    let sent = 0;
    if (userIds.length) {
      const users = await this.prisma.user.findMany({
        where: { id: { in: [...new Set(userIds)] }, telegramChatId: { not: null }, accountStatus: 'ACTIVE' },
        select: { id: true, telegramChatId: true },
      });
      const text = this.format(n);
      for (const u of users) {
        const r = await this.sendTo(u.telegramChatId!, text, this.button(n));
        if (r === 'ok') sent++;
        if (r === 'gone') await this.prisma.user.updateMany({ where: { id: u.id, telegramChatId: u.telegramChatId }, data: { telegramChatId: null, telegramLinkedAt: null } });
      }
    }
    if (groupRecipientIds.length && s.groups.length && s.groupTypes.includes(n.type)) {
      const recips = await this.prisma.user.findMany({ where: { id: { in: [...new Set(groupRecipientIds)] }, departmentId: { not: null } }, select: { fullName: true, departmentId: true } });
      const byChat = new Map<string, string[]>();
      for (const g of s.groups) {
        const names = recips.filter((r) => r.departmentId === g.departmentId).map((r) => r.fullName);
        if (names.length && g.chatId) byChat.set(g.chatId, [...(byChat.get(g.chatId) ?? []), ...names]);
      }
      for (const [chatId, names] of byChat) {
        if ((await this.sendTo(chatId, this.format(n, `Người nhận: ${escapeTgHtml([...new Set(names)].join(', '))}`), this.button(n))) === 'ok') sent++;
      }
    }
    return sent;
  }

  /** Chạy nền, lỗi không ảnh hưởng thao tác chính */
  send(userIds: string[], groupRecipientIds: string[], n: TelegramMessage) {
    void this.sendNow(userIds, groupRecipientIds, n).catch((e) => this.logger.warn(`Gửi Telegram lỗi: ${e.message}`));
  }

  /** Tin thử cho một người dùng hoặc một nhóm */
  async sendTest(chatId: string, who: string) {
    const r = await this.sendTo(chatId, `<b>Thông báo thử</b>\nTelegram đã nhận được thông báo từ hệ thống giao việc (${escapeTgHtml(who)}).`, this.button({}));
    return r === 'ok';
  }
}

export const TELEGRAM_GROUP_TYPE_KEYS = Object.keys(NOTIFICATION_TYPES).filter((k) => k !== 'PASSWORD_RESET_REQUEST');

/** Bỏ thẻ HTML, giữ địa chỉ liên kết dạng chữ */
export function htmlToPlain(html: string) {
  return html
    .replace(/<a href="([^"]*)">([^<]*)<\/a>/g, '$2: $1')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
