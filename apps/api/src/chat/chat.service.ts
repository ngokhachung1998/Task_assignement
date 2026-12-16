import { Injectable, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { promises as fsp } from 'fs';
import * as path from 'path';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth-user';
import { RequestMeta } from '../common/decorators';
import { badRequest, forbidden, notFound } from '../common/errors';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { PushService } from '../notifications/push.service';
import { PrismaService } from '../prisma/prisma.service';
import { TaskAccessService } from '../tasks/task-access.service';
import { openBytes, openJson, sealBytes, sealJson } from './chat-crypto';
import { AddMembersDto, CreateRoomDto, LibraryQuery, MessagesQuery, SendMessageDto } from './chat.dto';

const userBrief = { id: true, fullName: true, department: { select: { name: true } }, position: { select: { name: true } } } satisfies Prisma.UserSelect;
const RECALL_HOURS = 24;
/** Dung lượng tối đa mỗi tệp đính kèm (MB), đặt qua biến môi trường CHAT_MAX_FILE_MB */
export const chatMaxFileBytes = () => Math.max(1, Number(process.env.CHAT_MAX_FILE_MB ?? 25)) * 1024 * 1024;
const ORPHAN_HOURS = 24;

export interface ChatFile { id: string; name: string; type: string; size: number; w?: number; h?: number }
export interface ChatTaskRef { id: string; code: string; title: string; status: string; dueAt: string | null }
export interface ChatPayload { t: string; f?: ChatFile[]; k?: ChatTaskRef }

const msgSelect = { id: true, senderId: true, body: true, legacy: true, systemText: true, recalledAt: true, createdAt: true } satisfies Prisma.ChatMessageSelect;
type MsgRow = Prisma.ChatMessageGetPayload<{ select: typeof msgSelect }>;

/** Ảnh xem trực tiếp được (giống giao diện); loại khác xếp vào mục "File" */
const MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const LINK_RE = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;
/** Các link trong một đoạn chữ (bỏ dấu câu dính ở cuối), không trùng */
export function extractLinks(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(LINK_RE)) {
    let url = m[0].replace(/[.,;:!?'"»”’]+$/, '');
    // Bỏ ngoặc đóng thừa khi link nằm trong ngoặc: (https://a.com)
    while (/[)\]}]$/.test(url)) {
      const close = url.slice(-1);
      const open = close === ')' ? '(' : close === ']' ? '[' : '{';
      if (url.split(open).length >= url.split(close).length) break;
      url = url.slice(0, -1);
    }
    if (url.length > 8) out.add(url);
  }
  return [...out];
}

export interface LibraryItem { messageId: string; senderId: string | null; createdAt: Date; file?: ChatFile; url?: string; text?: string }

/** Trả tin nhắn cho thành viên: giải mã nội dung, bỏ nội dung nếu đã thu hồi */
function present(r: MsgRow) {
  const { body, ...rest } = r;
  return { ...rest, payload: r.recalledAt || r.legacy ? null : openJson<ChatPayload>(body) };
}

/**
 * Tin nhắn nội bộ.
 * Nội dung và tệp đính kèm được máy chủ mã hóa khi lưu (AES-256-GCM, khóa CHAT_ENCRYPTION_KEY).
 * Mọi truy cập phòng chỉ dành cho thành viên của phòng; không có quyền nào (kể cả quản trị viên)
 * mở được phòng mình không tham gia, và không có API quản trị nào đọc nội dung trò chuyện.
 */
@Injectable()
export class ChatService implements OnModuleInit {
  constructor(private prisma: PrismaService, private audit: AuditService, private gateway: NotificationsGateway, private access: TaskAccessService, private push: PushService) {}

  /** Dọn tệp .bin của tính năng mã hóa đầu-cuối cũ (không còn mở được) */
  async onModuleInit() {
    const base = path.join(path.resolve(process.env.STORAGE_DIR || './storage'), 'chat');
    const rooms = await fsp.readdir(base).catch(() => [] as string[]);
    for (const r of rooms) {
      const files = await fsp.readdir(path.join(base, r)).catch(() => [] as string[]);
      for (const f of files) if (f.endsWith('.bin')) await fsp.rm(path.join(base, r, f), { force: true });
    }
  }

  // ---------- Tệp đính kèm (máy chủ mã hóa khi lưu) ----------
  private roomDir(roomId: string) {
    return path.join(path.resolve(process.env.STORAGE_DIR || './storage'), 'chat', roomId);
  }
  private attPath(roomId: string, id: string) {
    return path.join(this.roomDir(roomId), `${id}.enc`);
  }
  private async removeFiles(roomId: string, ids: string[]) {
    for (const id of ids) await fsp.rm(this.attPath(roomId, id), { force: true });
  }

  async uploadAttachment(u: AuthUser, roomId: string, file?: Express.Multer.File) {
    await this.member(u, roomId);
    if (!file?.buffer?.length) throw badRequest('Chưa chọn tệp');
    // Dọn tệp đã tải lên nhưng không gửi kèm tin nhắn nào sau 24 giờ
    const stale = await this.prisma.chatAttachment.findMany({
      where: { roomId, uploaderId: u.id, messageId: null, createdAt: { lt: new Date(Date.now() - ORPHAN_HOURS * 3600000) } },
      select: { id: true },
    });
    if (stale.length) {
      await this.prisma.chatAttachment.deleteMany({ where: { id: { in: stale.map((x) => x.id) } } });
      await this.removeFiles(roomId, stale.map((x) => x.id));
    }
    const att = await this.prisma.chatAttachment.create({ data: { roomId, uploaderId: u.id, size: file.buffer.length }, select: { id: true, size: true } });
    await fsp.mkdir(this.roomDir(roomId), { recursive: true });
    await fsp.writeFile(this.attPath(roomId, att.id), sealBytes(file.buffer));
    return att;
  }

  /** Nội dung tệp (đã giải mã); chỉ thành viên phòng, và tệp phải thuộc tin nhắn chưa thu hồi (hoặc là tệp mình vừa tải lên) */
  async attachmentFile(u: AuthUser, roomId: string, id: string) {
    await this.member(u, roomId);
    const att = await this.prisma.chatAttachment.findFirst({ where: { id, roomId }, include: { message: { select: { recalledAt: true } } } });
    if (!att || (!att.messageId && att.uploaderId !== u.id) || att.message?.recalledAt) throw notFound('Không tìm thấy tệp');
    try {
      return openBytes(await fsp.readFile(this.attPath(roomId, att.id)));
    } catch {
      throw notFound('Không tìm thấy tệp');
    }
  }

  // ---------- Phòng ----------
  private async member(u: AuthUser, roomId: string) {
    const m = await this.prisma.chatMember.findUnique({ where: { roomId_userId: { roomId, userId: u.id } }, include: { room: true } });
    if (!m) throw notFound('Không tìm thấy cuộc trò chuyện');
    return m;
  }

  private async notifyRoom(roomId: string, event: string, data: unknown, exceptUserId?: string) {
    const members = await this.prisma.chatMember.findMany({ where: { roomId }, select: { userId: true } });
    for (const m of members) if (m.userId !== exceptUserId) this.gateway.emitToUser(m.userId, event, data);
  }

  async listRooms(u: AuthUser) {
    const rows = await this.prisma.chatMember.findMany({
      where: { userId: u.id },
      include: {
        room: {
          include: {
            members: { include: { user: { select: userBrief } } },
            messages: { orderBy: { createdAt: 'desc' }, take: 1, select: msgSelect },
          },
        },
      },
      orderBy: { room: { lastMessageAt: { sort: 'desc', nulls: 'last' } } },
    });
    const unread = await this.prisma.$queryRaw<{ room_id: string; n: number }[]>`
      SELECT m.room_id, COUNT(*)::int AS n
      FROM chat_messages m JOIN chat_members cm ON cm.room_id = m.room_id AND cm.user_id = ${u.id}::uuid
      WHERE m.created_at > cm.last_read_at AND (m.sender_id IS NULL OR m.sender_id <> ${u.id}::uuid)
      GROUP BY m.room_id`;
    const un = new Map(unread.map((x) => [x.room_id, x.n]));
    return rows.map(({ room }) => ({
      id: room.id,
      type: room.type,
      name: room.name,
      lastMessageAt: room.lastMessageAt ?? room.createdAt,
      unread: un.get(room.id) ?? 0,
      members: room.members.map((m) => ({ ...m.user, role: m.role })),
      lastMessage: room.messages[0] ? present(room.messages[0]) : null,
    }));
  }

  async unreadTotal(u: AuthUser) {
    const r = await this.prisma.$queryRaw<{ n: number }[]>`
      SELECT COUNT(*)::int AS n
      FROM chat_messages m JOIN chat_members cm ON cm.room_id = m.room_id AND cm.user_id = ${u.id}::uuid
      WHERE m.created_at > cm.last_read_at AND (m.sender_id IS NULL OR m.sender_id <> ${u.id}::uuid)`;
    return { unread: r[0]?.n ?? 0 };
  }

  async createRoom(u: AuthUser, dto: CreateRoomDto, meta: RequestMeta) {
    const others = [...new Set(dto.memberIds.filter((id) => id !== u.id))];
    if (!others.length) throw badRequest('Hãy chọn ít nhất một người');
    const active = await this.prisma.user.count({ where: { id: { in: others }, accountStatus: 'ACTIVE' } });
    if (active !== others.length) throw badRequest('Có người không tồn tại hoặc đã ngừng hoạt động');
    const memberIds = [u.id, ...others];
    let directKey: string | null = null;
    if (dto.type === 'DIRECT') {
      if (others.length !== 1) throw badRequest('Trò chuyện riêng chỉ gồm hai người');
      directKey = [u.id, others[0]].sort().join(':');
      const existing = await this.prisma.chatRoom.findUnique({ where: { directKey } });
      if (existing) return { id: existing.id, existed: true };
    } else if (!dto.name?.trim()) throw badRequest('Vui lòng đặt tên nhóm');
    const room = await this.prisma.chatRoom.create({
      data: {
        type: dto.type,
        name: dto.type === 'GROUP' ? dto.name!.trim() : null,
        directKey,
        createdBy: u.id,
        lastMessageAt: new Date(),
        members: { create: memberIds.map((userId) => ({ userId, role: userId === u.id && dto.type === 'GROUP' ? 'OWNER' : 'MEMBER' })) },
        ...(dto.type === 'GROUP' ? { messages: { create: { systemText: `${u.fullName} đã tạo nhóm` } } } : {}),
      },
    });
    await this.audit.log({ actorId: u.id, action: 'chat.room_create', entityType: 'chat_room', entityId: room.id, after: { type: dto.type, memberCount: memberIds.length }, meta });
    this.notifyRoom(room.id, 'chat:room', { roomId: room.id });
    return { id: room.id, existed: false };
  }

  async getRoom(u: AuthUser, roomId: string) {
    const m = await this.member(u, roomId);
    const members = await this.prisma.chatMember.findMany({ where: { roomId }, include: { user: { select: userBrief } }, orderBy: { joinedAt: 'asc' } });
    return {
      id: m.room.id,
      type: m.room.type,
      name: m.room.name,
      myRole: m.role,
      members: members.map((x) => ({ id: x.user.id, fullName: x.user.fullName, department: x.user.department, position: x.user.position, role: x.role })),
    };
  }

  async rename(u: AuthUser, roomId: string, name: string) {
    const m = await this.member(u, roomId);
    if (m.room.type !== 'GROUP') throw badRequest('Chỉ đổi tên được nhóm');
    await this.prisma.chatRoom.update({ where: { id: roomId }, data: { name: name.trim() } });
    await this.systemMessage(roomId, `${u.fullName} đã đổi tên nhóm thành "${name.trim()}"`);
    return { ok: true };
  }

  async messages(u: AuthUser, roomId: string, q: MessagesQuery) {
    const m = await this.member(u, roomId);
    // Thành viên mới vào nhóm chỉ thấy tin nhắn từ lúc tham gia
    const createdAt = { gte: m.joinedAt, ...(q.before ? { lt: new Date(q.before) } : {}) };
    const rows = await this.prisma.chatMessage.findMany({
      where: { roomId, createdAt },
      orderBy: { createdAt: 'desc' },
      take: q.limit,
      select: msgSelect,
    });
    return rows.reverse().map(present);
  }

  /**
   * Kho lưu trữ của cuộc trò chuyện (giống Zalo): ảnh, tệp hoặc link, mới nhất trước.
   * Nội dung được mã hóa nên phải giải mã từng tin để lọc; mỗi lần quét tối đa một lượng tin nhất định
   * rồi trả "next" để giao diện tải tiếp.
   */
  async library(u: AuthUser, roomId: string, q: LibraryQuery) {
    const m = await this.member(u, roomId);
    const needle = q.q?.trim().toLowerCase() || '';
    const items: LibraryItem[] = [];
    const BATCH = 200;
    const MAX_SCAN = 3000;
    let cursor = q.before ? new Date(q.before) : undefined;
    let scanned = 0;
    let done = false;
    while (items.length < q.limit && scanned < MAX_SCAN) {
      const rows = await this.prisma.chatMessage.findMany({
        where: {
          roomId,
          recalledAt: null,
          legacy: false,
          body: { not: null },
          createdAt: { gte: m.joinedAt, ...(cursor ? { lt: cursor } : {}) },
          ...(q.senderId ? { senderId: q.senderId } : {}),
          ...(q.kind !== 'link' ? { attachments: { some: {} } } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: BATCH,
        select: { id: true, senderId: true, body: true, createdAt: true },
      });
      scanned += rows.length;
      let used = 0;
      for (const r of rows) {
        used++;
        cursor = r.createdAt;
        const p = openJson<ChatPayload>(r.body);
        if (!p) continue;
        const base = { messageId: r.id, senderId: r.senderId, createdAt: r.createdAt };
        if (q.kind === 'link') {
          const text = p.t ?? '';
          for (const url of extractLinks(text))
            if (!needle || url.toLowerCase().includes(needle) || text.toLowerCase().includes(needle)) items.push({ ...base, url, text: text.slice(0, 300) });
        } else {
          for (const f of p.f ?? [])
            if (MEDIA_TYPES.includes(f.type) === (q.kind === 'media') && (!needle || f.name.toLowerCase().includes(needle))) items.push({ ...base, file: f });
        }
        if (items.length >= q.limit) break;
      }
      // Hết tin nhắn để quét
      if (rows.length < BATCH && used === rows.length) {
        done = true;
        break;
      }
    }
    return { items, next: done ? null : cursor?.toISOString() ?? null };
  }

  async send(u: AuthUser, roomId: string, dto: SendMessageDto) {
    const me = await this.member(u, roomId);
    const text = (dto.text ?? '').trim();
    const refs = dto.attachments ?? [];
    const attIds = [...new Set(refs.map((a) => a.id))];
    if (attIds.length !== refs.length) throw badRequest('Tệp đính kèm bị trùng');
    let task: ChatTaskRef | undefined;
    if (dto.taskId) {
      // Người gửi phải xem được công việc; người nhận vẫn bị kiểm tra quyền riêng khi mở
      const t = (await this.access.load(u, dto.taskId)).task;
      task = { id: t.id, code: t.code, title: t.title, status: t.status, dueAt: t.dueAt?.toISOString() ?? null };
    }
    if (!text && !refs.length && !task) throw badRequest('Tin nhắn trống');
    const msg = await this.prisma.$transaction(async (tx) => {
      let files: ChatFile[] | undefined;
      if (attIds.length) {
        const rows = await tx.chatAttachment.findMany({ where: { id: { in: attIds }, roomId, uploaderId: u.id, messageId: null }, select: { id: true, size: true } });
        if (rows.length !== attIds.length) throw badRequest('Tệp đính kèm không hợp lệ hoặc đã được gửi');
        const size = new Map(rows.map((r) => [r.id, r.size]));
        files = refs.map((a) => ({ id: a.id, name: a.name.trim() || 'tep', type: a.type, size: size.get(a.id)!, ...(a.w && a.h ? { w: a.w, h: a.h } : {}) }));
      }
      const payload: ChatPayload = { t: text, ...(files ? { f: files } : {}), ...(task ? { k: task } : {}) };
      const x = await tx.chatMessage.create({ data: { roomId, senderId: u.id, body: sealJson(payload) }, select: msgSelect });
      if (attIds.length) await tx.chatAttachment.updateMany({ where: { id: { in: attIds } }, data: { messageId: x.id } });
      await tx.chatRoom.update({ where: { id: roomId }, data: { lastMessageAt: x.createdAt } });
      await tx.chatMember.update({ where: { roomId_userId: { roomId, userId: u.id } }, data: { lastReadAt: x.createdAt } });
      return present(x);
    });
    this.notifyRoom(roomId, 'chat:message', { roomId, message: msg, senderName: u.fullName });
    // Thông báo đẩy tới thiết bị của các thành viên khác (kể cả khi đã đóng ứng dụng)
    const others = (await this.prisma.chatMember.findMany({ where: { roomId, userId: { not: u.id } }, select: { userId: true } })).map((x) => x.userId);
    const p = msg.payload;
    const files = p?.f ?? [];
    const preview = p?.t || (p?.k ? `[Công việc] ${p.k.code} ${p.k.title}` : files.length ? (files.every((f) => f.type.startsWith('image/')) ? '[Ảnh]' : `[Tệp] ${files[0].name}`) : '');
    this.push.send(others, { title: me.room.type === 'GROUP' ? `${u.fullName} · ${me.room.name ?? 'Nhóm'}` : u.fullName, body: preview, url: `/chat/${roomId}`, tag: `chat-${roomId}` });
    return msg;
  }

  async recall(u: AuthUser, roomId: string, messageId: string) {
    await this.member(u, roomId);
    const msg = await this.prisma.chatMessage.findFirst({ where: { id: messageId, roomId } });
    if (!msg) throw notFound('Không tìm thấy tin nhắn');
    if (msg.senderId !== u.id) throw forbidden('Chỉ người gửi mới thu hồi được tin nhắn');
    if (Date.now() - msg.createdAt.getTime() > RECALL_HOURS * 3600000) throw badRequest(`Chỉ thu hồi được tin nhắn trong vòng ${RECALL_HOURS} giờ`);
    // Xóa hẳn nội dung, chỉ giữ dấu "đã thu hồi"
    await this.prisma.chatMessage.update({ where: { id: messageId }, data: { recalledAt: new Date(), body: null } });
    const atts = await this.prisma.chatAttachment.findMany({ where: { messageId }, select: { id: true } });
    if (atts.length) {
      await this.prisma.chatAttachment.deleteMany({ where: { messageId } });
      await this.removeFiles(roomId, atts.map((a) => a.id));
    }
    this.notifyRoom(roomId, 'chat:recall', { roomId, messageId });
    return { ok: true };
  }

  async markRead(u: AuthUser, roomId: string) {
    await this.member(u, roomId);
    await this.prisma.chatMember.update({ where: { roomId_userId: { roomId, userId: u.id } }, data: { lastReadAt: new Date() } });
    return this.unreadTotal(u);
  }

  private async systemMessage(roomId: string, text: string) {
    const x = await this.prisma.chatMessage.create({ data: { roomId, systemText: text }, select: msgSelect });
    await this.prisma.chatRoom.update({ where: { id: roomId }, data: { lastMessageAt: x.createdAt } });
    this.notifyRoom(roomId, 'chat:message', { roomId, message: present(x) });
  }

  // ---------- Thành viên ----------
  async addMembers(u: AuthUser, roomId: string, dto: AddMembersDto, meta: RequestMeta) {
    const m = await this.member(u, roomId);
    if (m.room.type !== 'GROUP') throw badRequest('Chỉ thêm thành viên vào nhóm');
    const existing = (await this.prisma.chatMember.findMany({ where: { roomId }, select: { userId: true } })).map((x) => x.userId);
    const add = [...new Set(dto.userIds)].filter((id) => !existing.includes(id));
    if (!add.length) throw badRequest('Những người này đã ở trong nhóm');
    const users = await this.prisma.user.findMany({ where: { id: { in: add }, accountStatus: 'ACTIVE' }, select: { id: true, fullName: true } });
    if (users.length !== add.length) throw badRequest('Có người không tồn tại hoặc đã ngừng hoạt động');
    await this.prisma.chatMember.createMany({ data: add.map((userId) => ({ roomId, userId })) });
    await this.audit.log({ actorId: u.id, action: 'chat.member_add', entityType: 'chat_room', entityId: roomId, after: { userIds: add }, meta });
    await this.systemMessage(roomId, `${u.fullName} đã thêm ${users.map((x) => x.fullName).join(', ')} vào nhóm`);
    this.notifyRoom(roomId, 'chat:room', { roomId });
    return { ok: true };
  }

  /** Mời ra khỏi nhóm (trưởng nhóm) hoặc tự rời nhóm. Người đã rời không còn truy cập được phòng. */
  async removeMember(u: AuthUser, roomId: string, userId: string, meta: RequestMeta) {
    const m = await this.member(u, roomId);
    if (m.room.type !== 'GROUP') throw badRequest('Không thể rời cuộc trò chuyện riêng');
    const self = userId === u.id;
    if (!self && m.role !== 'OWNER') throw forbidden('Chỉ trưởng nhóm mới mời thành viên ra khỏi nhóm');
    const target = await this.prisma.chatMember.findUnique({ where: { roomId_userId: { roomId, userId } }, include: { user: { select: { fullName: true } } } });
    if (!target) throw notFound('Người này không ở trong nhóm');
    await this.prisma.chatMember.delete({ where: { roomId_userId: { roomId, userId } } });
    const rest = await this.prisma.chatMember.findMany({ where: { roomId }, orderBy: { joinedAt: 'asc' } });
    if (!rest.length) {
      await this.prisma.chatRoom.delete({ where: { id: roomId } });
      await fsp.rm(this.roomDir(roomId), { recursive: true, force: true });
      return { ok: true, deleted: true };
    }
    if (target.role === 'OWNER' && !rest.some((r) => r.role === 'OWNER'))
      await this.prisma.chatMember.update({ where: { roomId_userId: { roomId, userId: rest[0].userId } }, data: { role: 'OWNER' } });
    await this.audit.log({ actorId: u.id, action: self ? 'chat.member_leave' : 'chat.member_remove', entityType: 'chat_room', entityId: roomId, after: { userId }, meta });
    await this.systemMessage(roomId, self ? `${target.user.fullName} đã rời nhóm` : `${u.fullName} đã mời ${target.user.fullName} ra khỏi nhóm`);
    this.gateway.emitToUser(userId, 'chat:room', { roomId, removed: true });
    this.notifyRoom(roomId, 'chat:room', { roomId });
    return { ok: true };
  }
}
