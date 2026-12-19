import { Injectable } from '@nestjs/common';
import { Prisma, TaskStatus } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { P } from '../common/permissions';
import { ScopeService } from '../common/scope.service';
import { PrismaService } from '../prisma/prisma.service';
import { OPEN_STATUSES } from '../tasks/task-access.service';
import { TasksService } from '../tasks/tasks.service';

const DAY = 86400000;
const attentionSelect = {
  id: true,
  code: true,
  title: true,
  status: true,
  dueAt: true,
  progressPercent: true,
  isRework: true,
  priority: { select: { name: true, color: true, code: true } },
  participants: { where: { role: 'OWNER' as const }, select: { user: { select: { id: true, fullName: true } } } },
} satisfies Prisma.TaskSelect;

function weekStart(d: Date) {
  const x = new Date(d);
  const day = (x.getDay() + 6) % 7; // thứ Hai
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - day);
  return x;
}

@Injectable()
export class DashboardService {
  constructor(private prisma: PrismaService, private scope: ScopeService, private tasks: TasksService) {}

  /** Dashboard tổng quan trong phạm vi của người dùng (Admin: toàn hệ thống, Manager: phòng ban quản lý) */
  async overview(user: AuthUser, range?: { from?: Date; to?: Date }) {
    const scoped = await this.scope.taskWhere(user);
    const where: Prisma.TaskWhereInput = {
      AND: [scoped, range?.from || range?.to ? { assignedAt: { gte: range.from, lte: range.to } } : {}, { parentTaskId: null }],
    };
    const rows = await this.prisma.task.findMany({
      where,
      select: {
        id: true, status: true, dueAt: true, completedAt: true, assignedAt: true, isRework: true, departmentId: true, priorityId: true,
        participants: { where: { role: 'OWNER' }, select: { userId: true } },
      },
    });
    const now = new Date();
    const isOverdue = (r: (typeof rows)[number]) => OPEN_STATUSES.includes(r.status) && r.dueAt < now;
    const byStatus = Object.fromEntries((Object.keys(TaskStatus) as TaskStatus[]).map((s) => [s, 0])) as Record<TaskStatus, number>;
    for (const r of rows) byStatus[r.status]++;
    const completed = rows.filter((r) => r.status === 'COMPLETED');
    const onTime = completed.filter((r) => r.completedAt && r.completedAt <= r.dueAt).length;

    const summary = {
      total: rows.length,
      newlyAssigned: rows.filter((r) => r.status === 'TODO' && now.getTime() - r.assignedAt.getTime() < 7 * DAY).length,
      todo: byStatus.TODO,
      inProgress: byStatus.IN_PROGRESS,
      completed: byStatus.COMPLETED,
      pendingApproval: byStatus.PENDING_APPROVAL,
      overdue: rows.filter(isOverdue).length,
      rejected: rows.filter((r) => r.isRework && OPEN_STATUSES.includes(r.status)).length,
      onHold: byStatus.ON_HOLD,
      cancelled: byStatus.CANCELLED,
      dueSoon: rows.filter((r) => OPEN_STATUSES.includes(r.status) && r.dueAt >= now && r.dueAt.getTime() - now.getTime() <= 3 * DAY).length,
      onTimeRate: completed.length ? Math.round((onTime / completed.length) * 1000) / 10 : null,
    };

    // Xu hướng 8 tuần: giao mới và hoàn thành
    const weeks: { week: string; assigned: number; completed: number }[] = [];
    const ws = weekStart(now);
    for (let i = 7; i >= 0; i--) {
      const s = new Date(ws.getTime() - i * 7 * DAY);
      const e = new Date(s.getTime() + 7 * DAY);
      weeks.push({
        week: s.toISOString().slice(0, 10),
        assigned: rows.filter((r) => r.assignedAt >= s && r.assignedAt < e).length,
        completed: rows.filter((r) => r.completedAt && r.completedAt >= s && r.completedAt < e).length,
      });
    }
    // Xu hướng 6 tháng
    const months: { month: string; assigned: number; completed: number }[] = [];
    for (let i = 5; i >= 0; i--) {
      const s = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const e = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
      months.push({
        month: `${s.getFullYear()}-${String(s.getMonth() + 1).padStart(2, '0')}`,
        assigned: rows.filter((r) => r.assignedAt >= s && r.assignedAt < e).length,
        completed: rows.filter((r) => r.completedAt && r.completedAt >= s && r.completedAt < e).length,
      });
    }

    // Theo phòng ban
    const depts = await this.prisma.department.findMany({ select: { id: true, name: true } });
    const deptMap = new Map(depts.map((d) => [d.id, d.name]));
    const byDept = new Map<string, { departmentId: string | null; name: string; total: number; open: number; completed: number; overdue: number }>();
    for (const r of rows) {
      const k = r.departmentId ?? 'none';
      const cur = byDept.get(k) ?? { departmentId: r.departmentId, name: r.departmentId ? deptMap.get(r.departmentId) ?? '—' : 'Chưa phân phòng ban', total: 0, open: 0, completed: 0, overdue: 0 };
      cur.total++;
      if (OPEN_STATUSES.includes(r.status)) cur.open++;
      if (r.status === 'COMPLETED') cur.completed++;
      if (isOverdue(r)) cur.overdue++;
      byDept.set(k, cur);
    }

    // Hiệu suất nhân viên (người chịu trách nhiệm chính)
    const byEmp = new Map<string, { userId: string; total: number; completed: number; onTime: number; overdue: number; open: number }>();
    for (const r of rows) {
      const uid = r.participants[0]?.userId;
      if (!uid) continue;
      const cur = byEmp.get(uid) ?? { userId: uid, total: 0, completed: 0, onTime: 0, overdue: 0, open: 0 };
      cur.total++;
      if (r.status === 'COMPLETED') {
        cur.completed++;
        if (r.completedAt && r.completedAt <= r.dueAt) cur.onTime++;
      }
      if (OPEN_STATUSES.includes(r.status)) cur.open++;
      if (isOverdue(r)) cur.overdue++;
      byEmp.set(uid, cur);
    }
    const users = await this.prisma.user.findMany({ where: { id: { in: [...byEmp.keys()] } }, select: { id: true, fullName: true } });
    const uname = new Map(users.map((u) => [u.id, u.fullName]));
    const employees = [...byEmp.values()]
      .map((e) => ({ ...e, fullName: uname.get(e.userId) ?? '—', onTimeRate: e.completed ? Math.round((e.onTime / e.completed) * 100) : null }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 15);

    // Theo mức ưu tiên
    const priorities = await this.prisma.priority.findMany({ orderBy: { sortOrder: 'asc' } });
    const byPriority = priorities.map((p) => ({
      priorityId: p.id,
      name: p.name,
      color: p.color,
      total: rows.filter((r) => r.priorityId === p.id).length,
      open: rows.filter((r) => r.priorityId === p.id && OPEN_STATUSES.includes(r.status)).length,
    }));

    return {
      scope: user.permissions.has(P.TASK_VIEW_ALL) ? 'all' : 'managed',
      summary,
      byStatus,
      trend: { weeks, months },
      byDepartment: [...byDept.values()].sort((a, b) => b.total - a.total),
      employees,
      byPriority,
      attention: await this.attention(scoped, user),
    };
  }

  private async attention(scoped: Prisma.TaskWhereInput, user: AuthUser) {
    const now = new Date();
    const open = { status: { in: OPEN_STATUSES } };
    const take = 8;
    const [dueSoon, overdue, pending, slowIds] = await Promise.all([
      this.prisma.task.findMany({ where: { AND: [scoped, open, { status: { in: ['TODO', 'IN_PROGRESS'] } }, { dueAt: { gte: now, lte: new Date(now.getTime() + 3 * DAY) } }] }, select: attentionSelect, orderBy: { dueAt: 'asc' }, take }),
      this.prisma.task.findMany({ where: { AND: [scoped, open, { dueAt: { lt: now } }] }, select: attentionSelect, orderBy: { dueAt: 'asc' }, take }),
      this.prisma.task.findMany({ where: { AND: [scoped, { status: 'PENDING_APPROVAL' }] }, select: attentionSelect, orderBy: { updatedAt: 'asc' }, take }),
      this.tasks.slowTaskIds(),
    ]);
    const slow = await this.prisma.task.findMany({ where: { AND: [scoped, { id: { in: slowIds } }] }, select: attentionSelect, orderBy: { dueAt: 'asc' }, take });
    return { dueSoon, overdue, pendingApproval: pending, slow };
  }

  /** Dashboard cá nhân: chỉ công việc người dùng là người thực hiện */
  async personal(user: AuthUser) {
    const now = new Date();
    const mine: Prisma.TaskWhereInput = { deletedAt: null, participants: { some: { userId: user.id, role: { in: ['OWNER', 'COLLABORATOR'] } } } };
    const rows = await this.prisma.task.findMany({ where: mine, select: { status: true, dueAt: true, completedAt: true, isRework: true, priority: { select: { code: true } } } });
    const open = (s: TaskStatus) => OPEN_STATUSES.includes(s);
    const completed = rows.filter((r) => r.status === 'COMPLETED');
    const summary = {
      total: rows.length,
      todo: rows.filter((r) => r.status === 'TODO').length,
      inProgress: rows.filter((r) => r.status === 'IN_PROGRESS').length,
      pendingApproval: rows.filter((r) => r.status === 'PENDING_APPROVAL').length,
      completed: completed.length,
      overdue: rows.filter((r) => open(r.status) && r.dueAt < now).length,
      highPriority: rows.filter((r) => open(r.status) && ['HIGH', 'URGENT'].includes(r.priority.code)).length,
      dueSoon: rows.filter((r) => open(r.status) && r.dueAt >= now && r.dueAt.getTime() - now.getTime() <= 3 * DAY).length,
      rework: rows.filter((r) => open(r.status) && r.isRework).length,
      onTimeRate: completed.length ? Math.round((completed.filter((r) => r.completedAt && r.completedAt <= r.dueAt).length / completed.length) * 100) : null,
      waitingMyApproval: await this.prisma.task.count({ where: { deletedAt: null, status: 'PENDING_APPROVAL', currentApproverId: user.id } }),
    };
    const today = await this.prisma.task.findMany({
      where: { AND: [mine, { status: { in: ['TODO', 'IN_PROGRESS'] } }, { dueAt: { lte: new Date(now.getTime() + 7 * DAY) } }] },
      select: attentionSelect,
      orderBy: [{ dueAt: 'asc' }],
      take: 20,
    });
    const highPriority = await this.prisma.task.findMany({
      where: { AND: [mine, { status: { in: OPEN_STATUSES } }, { priority: { code: { in: ['HIGH', 'URGENT'] } } }] },
      select: attentionSelect,
      orderBy: { dueAt: 'asc' },
      take: 10,
    });
    return { summary, upcoming: today, highPriority };
  }

  /** Lịch công việc: công việc theo khoảng ngày (theo hạn hoặc khoảng thực hiện) */
  async calendar(user: AuthUser, from: Date, to: Date, mineOnly: boolean) {
    const scoped = await this.scope.taskWhere(user);
    const mine: Prisma.TaskWhereInput = mineOnly ? { participants: { some: { userId: user.id, role: { in: ['OWNER', 'COLLABORATOR'] } } } } : {};
    return this.prisma.task.findMany({
      where: { AND: [scoped, mine, { status: { not: 'CANCELLED' } }, { OR: [{ dueAt: { gte: from, lte: to } }, { AND: [{ startDate: { lte: to } }, { dueAt: { gte: from } }] }] }] },
      select: { ...attentionSelect, startDate: true, assignedAt: true },
      orderBy: { dueAt: 'asc' },
      take: 1000,
    });
  }
}
