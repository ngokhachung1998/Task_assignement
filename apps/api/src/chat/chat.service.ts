import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { promises as fsp } from 'fs';
import * as path from 'path';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth-user';
import { RequestMeta } from '../common/decorators';
import { badRequest, conflict, forbidden, notFound } from '../common/errors';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { PrismaService } from '../prisma/prisma.service';
import { AddMembersDto, CreateRoomDto, MessagesQuery, MyKeyDto, RotateDto, SendMessageDto, ShareKeysDto, VersionedKeyDto, WrappedKeyDto } from './chat.dto';

const userBrief = { id: true, fullName: true, department: { select: { name: true } }, position: { select: { name: true } } } satisfies Prisma.UserSelect;
const RECALL_HOURS = 24;
/** Dung lượng tối đa mỗi tệp đính kèm (MB), đặt qua biến môi trường CHAT_MAX_FILE_MB */
export const chatMaxFileBytes = () => Math.max(1, Number(process.env.CHAT_MAX_FILE_MB ?? 25)) * 1024 * 1024;
const ORPHAN_HOURS = 24;

/**
 * Tin nhắn nội bộ mã hóa đầu-cuối.
 * Nguyên tắc: máy chủ chỉ nhận và trả bản mã; mọi truy cập phòng chỉ dành cho thành viên của phòng.
 * Không có quyền nào (kể cả quản trị viên) mở được phòng mình không tham gia.
 */
@Injectable()
export class ChatService {
  constructor(private prisma: PrismaService, private audit: AuditService, private gateway: NotificationsGateway) {}

  // ---------- Tệp đính kèm (đã mã hóa trên trình duyệt) ----------
  private roomDir(roomId: string) {
    return path.join(path.resolve(process.env.STORAGE_DIR || './storage'), 'chat', roomId);
  }
  private attPath(roomId: string, id: string) {
    return path.join(this.roomDir(roomId), `${id}.bin`);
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
    await fsp.writeFile(this.attPath(roomId, att.id), file.buffer);
    return att;
  }

  /** Đường dẫn tệp đã mã hóa; chỉ thành viên phòng, và tệp phải thuộc tin nhắn chưa thu hồi (hoặc là tệp mình vừa tải lên) */
  async attachmentFile(u: AuthUser, roomId: string, id: string) {
    await this.member(u, roomId);
    const att = await this.prisma.chatAttachment.findFirst({ where: { id, roomId }, include: { message: { select: { recalledAt: true } } } });
    if (!att || (!att.messageId && att.uploaderId !== u.id) || att.message?.recalledAt) throw notFound('Không tìm thấy tệp');
    return this.attPath(roomId, att.id);
  }

  // ---------- Khóa người dùng ----------
  myKey(u: AuthUser) {
    return this.prisma.chatUserKey.findUnique({ where: { userId: u.id }, select: { keyId: true, publicKey: true, wrappedPrivateKey: true, salt: true, iv: true } });
  }

  /** Lưu khóa của chính mình. Đổi keyId nghĩa là tạo cặp khóa mới: khóa phòng cũ không còn mở được nên bị xóa để thành viên khác chia sẻ lại. */
  async saveMyKey(u: AuthUser, dto: MyKeyDto) {
    const cur = await this.prisma.chatUserKey.findUnique({ where: { userId: u.id } });
    if (cur && cur.keyId !== dto.keyId) {
      await this.prisma.chatRoomKey.deleteMany({ where: { userId: u.id } });
      const rooms = await this.prisma.chatMember.findMany({ where: { userId: u.id }, select: { roomId: true } });
      for (const r of rooms) this.notifyRoom(r.roomId, 'chat:room', { roomId: r.roomId });
    }
    const data = { keyId: dto.keyId, publicKey: dto.publicKey as Prisma.InputJsonValue, wrappedPrivateKey: dto.wrappedPrivateKey, salt: dto.salt, iv: dto.iv };
    await this.prisma.chatUserKey.upsert({ where: { userId: u.id }, update: data, create: { userId: u.id, ...data } });
    return { ok: true };
  }

  publicKeys(userIds: string[]) {
    return this.prisma.chatUserKey.findMany({ where: { userId: { in: userIds } }, select: { userId: true, keyId: true, publicKey: true } });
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

  /** Khóa gửi kèm phải đúng người, đúng khóa hiện hành của người đó */
  private async validateKeys(keys: WrappedKeyDto[], allowedUserIds: string[]) {
    const pub = await this.prisma.chatUserKey.findMany({ where: { userId: { in: allowedUserIds } }, select: { userId: true, keyId: true } });
    const current = new Map(pub.map((p) => [p.userId, p.keyId]));
    for (const k of keys) {
      if (!allowedUserIds.includes(k.userId)) throw badRequest('Khóa gửi cho người không thuộc cuộc trò chuyện');
      if (current.get(k.userId) !== k.keyId) throw conflict('Khóa của thành viên đã thay đổi, vui lòng thử lại', 'STALE_KEY');
    }
    // Mọi thành viên đã có khóa đều phải nhận khóa phòng
    for (const [userId] of current) if (!keys.some((k) => k.userId === userId)) throw conflict('Thiếu khóa cho một thành viên, vui lòng thử lại', 'STALE_KEY');
  }

  async listRooms(u: AuthUser) {
    const rows = await this.prisma.chatMember.findMany({
      where: { userId: u.id },
      include: {
        room: {
          include: {
            members: { include: { user: { select: userBrief } } },
            messages: { orderBy: { createdAt: 'desc' }, take: 1 },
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
    const myKeys = await this.prisma.chatRoomKey.findMany({ where: { userId: u.id, roomId: { in: rows.map((r) => r.roomId) } } });
    return rows.map(({ room }) => ({
      id: room.id,
      type: room.type,
      name: room.name,
      currentKeyVersion: room.currentKeyVersion,
      lastMessageAt: room.lastMessageAt ?? room.createdAt,
      unread: un.get(room.id) ?? 0,
      members: room.members.map((m) => ({ ...m.user, role: m.role })),
      lastMessage: room.messages[0] ?? null,
      keys: myKeys.filter((k) => k.roomId === room.id),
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
    await this.validateKeys(dto.keys, memberIds);
    const room = await this.prisma.chatRoom.create({
      data: {
        type: dto.type,
        name: dto.type === 'GROUP' ? dto.name!.trim() : null,
        directKey,
        createdBy: u.id,
        lastMessageAt: new Date(),
        members: { create: memberIds.map((userId) => ({ userId, role: userId === u.id && dto.type === 'GROUP' ? 'OWNER' : 'MEMBER' })) },
        keys: { create: dto.keys.map((k) => ({ version: 1, userId: k.userId, keyId: k.keyId, wrappedKey: k.wrappedKey, iv: k.iv, ephemeralPublicKey: k.ephemeralPublicKey as Prisma.InputJsonValue })) },
        ...(dto.type === 'GROUP' ? { messages: { create: { systemText: `${u.fullName} đã tạo nhóm` } } } : {}),
      },
    });
    await this.audit.log({ actorId: u.id, action: 'chat.room_create', entityType: 'chat_room', entityId: room.id, after: { type: dto.type, memberCount: memberIds.length }, meta });
    this.notifyRoom(room.id, 'chat:room', { roomId: room.id });
    return { id: room.id, existed: false };
  }

  async getRoom(u: AuthUser, roomId: string) {
    const m = await this.member(u, roomId);
    const [members, keys] = await Promise.all([
      this.prisma.chatMember.findMany({ where: { roomId }, include: { user: { select: { ...userBrief, chatKey: { select: { keyId: true } } } } }, orderBy: { joinedAt: 'asc' } }),
      this.prisma.chatRoomKey.findMany({ where: { roomId, userId: u.id } }),
    ]);
    return {
      id: m.room.id,
      type: m.room.type,
      name: m.room.name,
      currentKeyVersion: m.room.currentKeyVersion,
      needsRotation: m.room.needsRotation,
      myRole: m.role,
      members: members.map((x) => ({ id: x.user.id, fullName: x.user.fullName, department: x.user.department, position: x.user.position, role: x.role, hasKey: !!x.user.chatKey })),
      keys,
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
    await this.member(u, roomId);
    const rows = await this.prisma.chatMessage.findMany({
      where: { roomId, ...(q.before ? { createdAt: { lt: new Date(q.before) } } : {}) },
      orderBy: { createdAt: 'desc' },
      take: q.limit,
      select: { id: true, senderId: true, keyVersion: true, iv: true, ciphertext: true, systemText: true, recalledAt: true, createdAt: true },
    });
    return rows.reverse().map((r) => (r.recalledAt ? { ...r, iv: null, ciphertext: null } : r));
  }

  async send(u: AuthUser, roomId: string, dto: SendMessageDto) {
    const m = await this.member(u, roomId);
    if (m.room.needsRotation || dto.keyVersion !== m.room.currentKeyVersion) throw conflict('Khóa phòng đã thay đổi, vui lòng thử lại', 'ROTATE_REQUIRED');
    const attIds = [...new Set(dto.attachmentIds ?? [])];
    const msg = await this.prisma.$transaction(async (tx) => {
      const x = await tx.chatMessage.create({
        data: { roomId, senderId: u.id, keyVersion: dto.keyVersion, iv: dto.iv, ciphertext: dto.ciphertext },
        select: { id: true, senderId: true, keyVersion: true, iv: true, ciphertext: true, systemText: true, recalledAt: true, createdAt: true },
      });
      if (attIds.length) {
        const r = await tx.chatAttachment.updateMany({ where: { id: { in: attIds }, roomId, uploaderId: u.id, messageId: null }, data: { messageId: x.id } });
        if (r.count !== attIds.length) throw badRequest('Tệp đính kèm không hợp lệ hoặc đã được gửi');
      }
      await tx.chatRoom.update({ where: { id: roomId }, data: { lastMessageAt: x.createdAt } });
      await tx.chatMember.update({ where: { roomId_userId: { roomId, userId: u.id } }, data: { lastReadAt: x.createdAt } });
      return x;
    });
    this.notifyRoom(roomId, 'chat:message', { roomId, message: msg, senderName: u.fullName });
    return msg;
  }

  async recall(u: AuthUser, roomId: string, messageId: string) {
    await this.member(u, roomId);
    const msg = await this.prisma.chatMessage.findFirst({ where: { id: messageId, roomId } });
    if (!msg) throw notFound('Không tìm thấy tin nhắn');
    if (msg.senderId !== u.id) throw forbidden('Chỉ người gửi mới thu hồi được tin nhắn');
    if (Date.now() - msg.createdAt.getTime() > RECALL_HOURS * 3600000) throw badRequest(`Chỉ thu hồi được tin nhắn trong vòng ${RECALL_HOURS} giờ`);
    // Xóa hẳn bản mã, chỉ giữ dấu "đã thu hồi"
    await this.prisma.chatMessage.update({ where: { id: messageId }, data: { recalledAt: new Date(), ciphertext: null, iv: null } });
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
    const x = await this.prisma.chatMessage.create({ data: { roomId, systemText: text }, select: { id: true, senderId: true, keyVersion: true, iv: true, ciphertext: true, systemText: true, recalledAt: true, createdAt: true } });
    await this.prisma.chatRoom.update({ where: { id: roomId }, data: { lastMessageAt: x.createdAt } });
    this.notifyRoom(roomId, 'chat:message', { roomId, message: x });
  }

  // ---------- Thành viên ----------
  async addMembers(u: AuthUser, roomId: string, dto: AddMembersDto, meta: RequestMeta) {
    const m = await this.member(u, roomId);
    if (m.room.type !== 'GROUP') throw badRequest('Chỉ thêm thành viên vào nhóm');
    if (m.room.needsRotation) throw conflict('Khóa phòng đang được đổi, vui lòng thử lại', 'ROTATE_REQUIRED');
    const existing = (await this.prisma.chatMember.findMany({ where: { roomId }, select: { userId: true } })).map((x) => x.userId);
    const add = [...new Set(dto.userIds)].filter((id) => !existing.includes(id));
    if (!add.length) throw badRequest('Những người này đã ở trong nhóm');
    const users = await this.prisma.user.findMany({ where: { id: { in: add }, accountStatus: 'ACTIVE' }, select: { id: true, fullName: true } });
    if (users.length !== add.length) throw badRequest('Có người không tồn tại hoặc đã ngừng hoạt động');
    await this.validateKeys(dto.keys, add);
    const v = m.room.currentKeyVersion;
    await this.prisma.$transaction([
      this.prisma.chatMember.createMany({ data: add.map((userId) => ({ roomId, userId, fromKeyVersion: v })) }),
      this.prisma.chatRoomKey.createMany({
        data: dto.keys.map((k) => ({ roomId, version: v, userId: k.userId, keyId: k.keyId, wrappedKey: k.wrappedKey, iv: k.iv, ephemeralPublicKey: k.ephemeralPublicKey as Prisma.InputJsonValue })),
      }),
    ]);
    await this.audit.log({ actorId: u.id, action: 'chat.member_add', entityType: 'chat_room', entityId: roomId, after: { userIds: add }, meta });
    await this.systemMessage(roomId, `${u.fullName} đã thêm ${users.map((x) => x.fullName).join(', ')} vào nhóm`);
    this.notifyRoom(roomId, 'chat:room', { roomId });
    return { ok: true };
  }

  /** Mời ra khỏi nhóm (trưởng nhóm) hoặc tự rời nhóm. Sau đó phòng phải đổi khóa để người đã rời không đọc được tin mới. */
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
    await this.prisma.chatRoom.update({ where: { id: roomId }, data: { needsRotation: true } });
    await this.audit.log({ actorId: u.id, action: self ? 'chat.member_leave' : 'chat.member_remove', entityType: 'chat_room', entityId: roomId, after: { userId }, meta });
    await this.systemMessage(roomId, self ? `${target.user.fullName} đã rời nhóm` : `${u.fullName} đã mời ${target.user.fullName} ra khỏi nhóm`);
    this.gateway.emitToUser(userId, 'chat:room', { roomId, removed: true });
    this.notifyRoom(roomId, 'chat:room', { roomId });
    return { ok: true };
  }

  async rotate(u: AuthUser, roomId: string, dto: RotateDto) {
    const m = await this.member(u, roomId);
    if (dto.version !== m.room.currentKeyVersion + 1) throw conflict('Khóa phòng đã được đổi bởi người khác', 'STALE_ROTATION');
    const members = (await this.prisma.chatMember.findMany({ where: { roomId }, select: { userId: true } })).map((x) => x.userId);
    await this.validateKeys(dto.keys, members);
    const ok = await this.prisma.$transaction(async (tx) => {
      const r = await tx.chatRoom.updateMany({ where: { id: roomId, currentKeyVersion: m.room.currentKeyVersion }, data: { currentKeyVersion: dto.version, needsRotation: false } });
      if (!r.count) return false;
      await tx.chatRoomKey.createMany({
        data: dto.keys.map((k) => ({ roomId, version: dto.version, userId: k.userId, keyId: k.keyId, wrappedKey: k.wrappedKey, iv: k.iv, ephemeralPublicKey: k.ephemeralPublicKey as Prisma.InputJsonValue })),
      });
      return true;
    });
    if (!ok) throw conflict('Khóa phòng đã được đổi bởi người khác', 'STALE_ROTATION');
    this.notifyRoom(roomId, 'chat:room', { roomId });
    return { ok: true };
  }

  /** Thành viên còn thiếu khóa phòng (mới tạo khóa, hoặc đổi máy/quên mật khẩu): bất kỳ thành viên nào đang giữ khóa có thể chia sẻ lại */
  async keyRequests(u: AuthUser, roomId: string) {
    const m = await this.member(u, roomId);
    const members = await this.prisma.chatMember.findMany({ where: { roomId }, include: { user: { select: { chatKey: { select: { keyId: true, publicKey: true } } } } } });
    const have = await this.prisma.chatRoomKey.findMany({ where: { roomId }, select: { userId: true, version: true, keyId: true } });
    const out: { userId: string; keyId: string; publicKey: unknown; version: number }[] = [];
    for (const mem of members) {
      const k = mem.user.chatKey;
      if (!k) continue;
      for (let v = mem.fromKeyVersion; v <= m.room.currentKeyVersion; v++)
        if (!have.some((h) => h.userId === mem.userId && h.version === v && h.keyId === k.keyId)) out.push({ userId: mem.userId, keyId: k.keyId, publicKey: k.publicKey, version: v });
    }
    return out;
  }

  async shareKeys(u: AuthUser, roomId: string, dto: ShareKeysDto) {
    const m = await this.member(u, roomId);
    const mine = await this.prisma.chatRoomKey.findMany({ where: { roomId, userId: u.id }, select: { version: true } });
    let saved = 0;
    for (const k of dto.keys as VersionedKeyDto[]) {
      if (!mine.some((x) => x.version === k.version)) continue; // chỉ chia sẻ được phiên bản khóa mình đang giữ
      const target = await this.prisma.chatMember.findUnique({ where: { roomId_userId: { roomId, userId: k.userId } }, include: { user: { select: { chatKey: { select: { keyId: true } } } } } });
      if (!target || target.user.chatKey?.keyId !== k.keyId || k.version < target.fromKeyVersion || k.version > m.room.currentKeyVersion) continue;
      const cur = await this.prisma.chatRoomKey.findUnique({ where: { roomId_version_userId: { roomId, version: k.version, userId: k.userId } } });
      if (cur && cur.keyId === k.keyId) continue; // không ghi đè khóa còn hiệu lực
      const data = { keyId: k.keyId, wrappedKey: k.wrappedKey, iv: k.iv, ephemeralPublicKey: k.ephemeralPublicKey as Prisma.InputJsonValue };
      await this.prisma.chatRoomKey.upsert({ where: { roomId_version_userId: { roomId, version: k.version, userId: k.userId } }, update: data, create: { roomId, version: k.version, userId: k.userId, ...data } });
      saved++;
      this.gateway.emitToUser(k.userId, 'chat:room', { roomId });
    }
    return { saved };
  }
}
