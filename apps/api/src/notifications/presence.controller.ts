import { Controller, Get } from '@nestjs/common';
import { RequirePermission } from '../common/decorators';
import { P } from '../common/permissions';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsGateway } from './notifications.gateway';

/** Người đang trực tuyến: chỉ vai trò được cấp quyền user.view_online mới xem được */
@Controller('presence')
export class PresenceController {
  constructor(private gateway: NotificationsGateway, private prisma: PrismaService) {}

  @RequirePermission(P.USER_VIEW_ONLINE)
  @Get('online')
  async online() {
    const list = this.gateway.onlineUsers();
    const users = await this.prisma.user.findMany({
      where: { id: { in: list.map((x) => x.userId) }, accountStatus: 'ACTIVE' },
      select: { id: true, fullName: true, username: true, department: { select: { id: true, name: true } }, position: { select: { name: true } } },
    });
    const since = new Map(list.map((x) => [x.userId, x.since]));
    const items = users.map((u) => ({ ...u, onlineSince: since.get(u.id) })).sort((a, b) => a.fullName.localeCompare(b.fullName, 'vi'));
    return { total: items.length, items };
  }
}
