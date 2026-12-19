import { Global, Injectable, Module } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { RequestMeta } from '../common/decorators';

export interface AuditEntry {
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  taskId?: string | null;
  before?: unknown;
  after?: unknown;
  meta?: RequestMeta;
}

type Tx = Prisma.TransactionClient | PrismaService;

/** Ghi nhật ký kiểm toán. Bảng audit_logs chỉ cho phép INSERT (trigger ở database). */
@Injectable()
export class AuditService {
  constructor(private prisma: PrismaService) {}
  async log(e: AuditEntry, tx: Tx = this.prisma) {
    await tx.auditLog.create({
      data: {
        actorId: e.actorId ?? null,
        action: e.action,
        entityType: e.entityType,
        entityId: e.entityId ?? null,
        taskId: e.taskId ?? null,
        beforeData: e.before === undefined ? undefined : (JSON.parse(JSON.stringify(e.before)) as Prisma.InputJsonValue),
        afterData: e.after === undefined ? undefined : (JSON.parse(JSON.stringify(e.after)) as Prisma.InputJsonValue),
        ip: e.meta?.ip,
        userAgent: e.meta?.userAgent,
        requestId: e.meta?.requestId,
      },
    });
  }
}

@Global()
@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditCoreModule {}
