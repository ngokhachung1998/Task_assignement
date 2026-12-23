import { Controller, Get, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IsDateString, IsOptional, IsString, IsUUID } from 'class-validator';
import { RequirePermission } from '../common/decorators';
import { PageQuery, paged } from '../common/pagination';
import { P } from '../common/permissions';
import { PrismaService } from '../prisma/prisma.service';

class AuditQuery extends PageQuery {
  @IsOptional() @IsString() entityType?: string;
  @IsOptional() @IsString() action?: string;
  @IsOptional() @IsUUID() actorId?: string;
  @IsOptional() @IsUUID() taskId?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
}

/** Nhật ký kiểm toán: chỉ đọc. Không có API sửa hoặc xóa; database cũng chặn UPDATE/DELETE. */
@Controller('audit-logs')
export class AuditController {
  constructor(private prisma: PrismaService) {}

  @RequirePermission(P.AUDIT_VIEW_ALL)
  @Get()
  async list(@Query() q: AuditQuery) {
    const where: Prisma.AuditLogWhereInput = {
      ...(q.entityType ? { entityType: q.entityType } : {}),
      ...(q.action ? { action: { startsWith: q.action } } : {}),
      ...(q.actorId ? { actorId: q.actorId } : {}),
      ...(q.taskId ? { taskId: q.taskId } : {}),
      ...(q.from || q.to ? { createdAt: { gte: q.from ? new Date(q.from) : undefined, lte: q.to ? new Date(q.to) : undefined } } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      this.prisma.auditLog.count({ where }),
    ]);
    const names = new Map(
      (await this.prisma.user.findMany({ where: { id: { in: items.map((i) => i.actorId).filter(Boolean) as string[] } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]),
    );
    return paged(items.map((i) => ({ ...i, id: i.id.toString(), actorName: i.actorId ? names.get(i.actorId) : 'Hệ thống' })), total, q);
  }
}
