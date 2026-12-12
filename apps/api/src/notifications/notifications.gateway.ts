import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { OnGatewayConnection, OnGatewayDisconnect, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Đẩy thông báo realtime và theo dõi người đang trực tuyến.
 * Kết nối phải gửi access token qua handshake auth.token. Một người có thể mở nhiều tab: đếm số kết nối.
 */
@WebSocketGateway({ path: '/api/socket.io', cors: { origin: process.env.CORS_ORIGIN?.split(',') ?? true, credentials: true } })
export class NotificationsGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server: Server;
  private logger = new Logger('WS');
  private online = new Map<string, { sockets: number; since: Date }>();
  constructor(private jwt: JwtService, private prisma: PrismaService) {}

  async handleConnection(client: Socket) {
    try {
      const token = (client.handshake.auth?.token as string) || '';
      const payload = await this.jwt.verifyAsync<{ sub: string; sid: string }>(token);
      const s = await this.prisma.userSession.findUnique({ where: { id: payload.sid } });
      if (!s || s.revokedAt) throw new Error('revoked');
      client.data.userId = payload.sub;
      client.join(`user:${payload.sub}`);
      const cur = this.online.get(payload.sub);
      this.online.set(payload.sub, { sockets: (cur?.sockets ?? 0) + 1, since: cur?.since ?? new Date() });
      if (!cur) this.broadcastPresence();
    } catch {
      client.disconnect(true);
    }
  }

  async handleDisconnect(client: Socket) {
    const userId = client.data?.userId as string | undefined;
    if (!userId) return;
    const cur = this.online.get(userId);
    if (!cur) return;
    if (cur.sockets > 1) return void this.online.set(userId, { ...cur, sockets: cur.sockets - 1 });
    this.online.delete(userId);
    this.broadcastPresence();
    await this.prisma.user.update({ where: { id: userId }, data: { lastSeenAt: new Date() } }).catch(() => undefined);
  }

  /** Chỉ phát tín hiệu "có thay đổi"; danh sách chi tiết lấy qua API có kiểm tra quyền */
  private broadcastPresence() {
    this.server?.emit('presence', { online: this.online.size });
  }

  onlineUsers() {
    return [...this.online.entries()].map(([userId, v]) => ({ userId, since: v.since, connections: v.sockets }));
  }

  /** Ngắt kết nối realtime của một người (khi khóa tài khoản, đăng xuất mọi phiên) */
  disconnectUser(userId: string) {
    this.server?.in(`user:${userId}`).disconnectSockets(true);
  }

  /** Gửi tới mọi người đang kết nối (chỉ dữ liệu không nhạy cảm) */
  broadcast(event: string, data: unknown) {
    this.server?.emit(event, data);
  }

  emitToUser(userId: string, event: string, data: unknown) {
    this.server?.to(`user:${userId}`).emit(event, data);
  }
}
