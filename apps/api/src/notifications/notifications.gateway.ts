import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { OnGatewayConnection, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { PrismaService } from '../prisma/prisma.service';

/** Đẩy thông báo realtime. Kết nối phải gửi access token qua handshake auth.token */
@WebSocketGateway({ path: '/api/socket.io', cors: { origin: process.env.CORS_ORIGIN?.split(',') ?? true, credentials: true } })
export class NotificationsGateway implements OnGatewayConnection {
  @WebSocketServer() server: Server;
  private logger = new Logger('WS');
  constructor(private jwt: JwtService, private prisma: PrismaService) {}

  async handleConnection(client: Socket) {
    try {
      const token = (client.handshake.auth?.token as string) || '';
      const payload = await this.jwt.verifyAsync<{ sub: string; sid: string }>(token);
      const s = await this.prisma.userSession.findUnique({ where: { id: payload.sid } });
      if (!s || s.revokedAt) throw new Error('revoked');
      client.join(`user:${payload.sub}`);
    } catch {
      client.disconnect(true);
    }
  }

  emitToUser(userId: string, event: string, data: unknown) {
    this.server?.to(`user:${userId}`).emit(event, data);
  }
}
