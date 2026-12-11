import { Global, Injectable, Module } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from './auth-user';
import { P } from './permissions';

export interface UserScope {
  all: boolean;
  deptIds: string[]; // phòng ban quản lý + phòng ban con
  userIds: string[]; // nhân viên thuộc phạm vi quản lý (không gồm bản thân)
}

/**
 * Tính phạm vi dữ liệu:
 *  - Admin (task.view.all): toàn bộ
 *  - Manager: phòng ban mình quản lý + các phòng ban con, và cấp dưới trực tiếp/gián tiếp
 *  - Nhân viên: chỉ công việc mình tham gia
 */
@Injectable()
export class ScopeService {
  constructor(private prisma: PrismaService) {}

  async managedDeptIds(userId: string): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      WITH RECURSIVE tree AS (
        SELECT id FROM departments WHERE manager_id = ${userId}::uuid
        UNION
        SELECT d.id FROM departments d JOIN tree t ON d.parent_id = t.id
      ) SELECT id::text AS id FROM tree`;
    return rows.map((r) => r.id);
  }

  async subordinateIds(userId: string): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      WITH RECURSIVE sub AS (
        SELECT id FROM users WHERE manager_id = ${userId}::uuid
        UNION
        SELECT u.id FROM users u JOIN sub s ON u.manager_id = s.id
      ) SELECT id::text AS id FROM sub`;
    return rows.map((r) => r.id);
  }

  async scopeOf(user: AuthUser): Promise<UserScope> {
    if (user.permissions.has(P.TASK_VIEW_ALL)) return { all: true, deptIds: [], userIds: [] };
    const deptIds = await this.managedDeptIds(user.id);
    const subs = await this.subordinateIds(user.id);
    const deptUsers = deptIds.length
      ? await this.prisma.user.findMany({ where: { departmentId: { in: deptIds } }, select: { id: true } })
      : [];
    const userIds = [...new Set([...subs, ...deptUsers.map((u) => u.id)])].filter((id) => id !== user.id);
    return { all: false, deptIds, userIds };
  }

  /** Điều kiện lọc công việc mà người dùng được phép xem */
  async taskWhere(user: AuthUser): Promise<Prisma.TaskWhereInput> {
    const s = await this.scopeOf(user);
    if (s.all) return { deletedAt: null };
    const or: Prisma.TaskWhereInput[] = [
      { assignerId: user.id },
      { participants: { some: { userId: user.id } } },
      { watchers: { some: { userId: user.id } } },
    ];
    if (s.deptIds.length) or.push({ departmentId: { in: s.deptIds } });
    if (s.userIds.length) or.push({ participants: { some: { userId: { in: s.userIds }, role: { in: ['OWNER', 'COLLABORATOR'] } } } });
    return { deletedAt: null, OR: or };
  }

  /** Người dùng có quản lý công việc này theo phạm vi (không tính việc mình tham gia) */
  async managesTask(user: AuthUser, task: { departmentId: string | null; participants: { userId: string; role: string }[] }) {
    const s = await this.scopeOf(user);
    if (s.all) return true;
    if (task.departmentId && s.deptIds.includes(task.departmentId)) return true;
    return task.participants.some((p) => (p.role === 'OWNER' || p.role === 'COLLABORATOR') && s.userIds.includes(p.userId));
  }

  /** Danh sách người mà user được phép giao việc */
  async assignableUserIds(user: AuthUser): Promise<'all' | string[]> {
    if (user.permissions.has(P.TASK_ASSIGN_ANY)) return 'all';
    if (!user.permissions.has(P.TASK_ASSIGN_SCOPE)) return [];
    const s = await this.scopeOf(user);
    return [...s.userIds, user.id];
  }
}

@Global()
@Module({ providers: [ScopeService], exports: [ScopeService] })
export class ScopeModule {}
