import { Injectable } from '@nestjs/common';
import { OrderStage, ParticipantRole, Prisma, TaskStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth-user';
import { RequestMeta } from '../common/decorators';
import { badRequest, conflict, forbidden, notFound } from '../common/errors';
import { paged } from '../common/pagination';
import { P } from '../common/permissions';
import { ScopeService } from '../common/scope.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RemindersService } from '../notifications/reminders.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { CreateTaskDto, TaskItemDto, TaskListQuery, UpdateTaskDto } from './dto';
import { OPEN_STATUSES, TaskAccess, TaskAccessService } from './task-access.service';

type Tx = Prisma.TransactionClient;

export interface ApprovalStepSnapshot {
  order: number;
  name: string;
  approverId: string;
}

/** Nhóm việc trong trang Công việc; mỗi việc thuộc đúng một nhóm */
const TASK_GROUPS = ['DOING', 'TODO', 'ACCOUNTING', 'DONE', 'CANCELLED'] as const;
const GROUP_WHERE: Record<(typeof TASK_GROUPS)[number], Prisma.TaskWhereInput> = {
  DOING: { status: { in: ['IN_PROGRESS', 'PENDING_APPROVAL', 'REJECTED', 'ON_HOLD'] } },
  TODO: { status: 'TODO' },
  ACCOUNTING: { status: 'COMPLETED', orderStage: 'AWAITING_INVOICE' },
  DONE: { status: 'COMPLETED', OR: [{ orderStage: null }, { orderStage: { in: ['PRODUCTION', 'INVOICED'] } }] },
  CANCELLED: { status: 'CANCELLED' },
};
const GROUP_ORDER: Record<(typeof TASK_GROUPS)[number], Prisma.TaskOrderByWithRelationInput[]> = {
  DOING: [{ dueAt: 'asc' }],
  TODO: [{ dueAt: 'asc' }],
  ACCOUNTING: [{ productionDoneAt: { sort: 'asc', nulls: 'last' } }],
  DONE: [{ completedAt: { sort: 'desc', nulls: 'last' } }],
  CANCELLED: [{ updatedAt: 'desc' }],
};

export const STATUS_LABEL: Record<TaskStatus, string> = {
  TODO: 'Chờ tiếp nhận',
  IN_PROGRESS: 'Đang thực hiện',
  PENDING_APPROVAL: 'Chờ phê duyệt',
  COMPLETED: 'Hoàn thành',
  REJECTED: 'Từ chối nghiệm thu',
  ON_HOLD: 'Tạm dừng',
  CANCELLED: 'Đã hủy',
};

const listInclude = {
  taskType: { select: { id: true, name: true } },
  priority: true,
  department: { select: { id: true, name: true } },
  assigner: { select: { id: true, fullName: true } },
  customer: { select: { id: true, code: true, name: true, taxCode: true } },
  participants: { where: { role: { in: ['OWNER', 'COLLABORATOR'] } }, include: { user: { select: { id: true, fullName: true } } } },
  _count: { select: { children: true, comments: true, documents: true } },
  documents: { where: { isDraftInvoice: true, deletedAt: null }, select: { id: true }, take: 1 },
} satisfies Prisma.TaskInclude;

@Injectable()
export class TasksService {
  constructor(
    private prisma: PrismaService,
    private access: TaskAccessService,
    private scope: ScopeService,
    private audit: AuditService,
    private notifications: NotificationsService,
    private reminders: RemindersService,
    private settings: SettingsService,
  ) {}

  // ======================= MÃ CÔNG VIỆC =======================
  async nextCode(tx: Tx) {
    const [{ nextval }] = await tx.$queryRaw<{ nextval: bigint }[]>`SELECT nextval('task_code_seq')`;
    return `CV-${new Date().getFullYear()}-${String(nextval).padStart(6, '0')}`;
  }

  // ======================= TẠO CÔNG VIỆC =======================
  private validateCustomFields(fields: { fieldKey: string; label: string; fieldType: string; isRequired: boolean; options: unknown }[], values: Record<string, unknown> = {}) {
    const out: Record<string, unknown> = {};
    for (const f of fields) {
      const v = values[f.fieldKey];
      const empty = v === undefined || v === null || v === '';
      if (empty) {
        if (f.isRequired) throw badRequest(`Vui lòng nhập "${f.label}"`, 'FIELD_REQUIRED');
        continue;
      }
      switch (f.fieldType) {
        case 'NUMBER':
          if (typeof v !== 'number' || Number.isNaN(v)) throw badRequest(`"${f.label}" phải là số`);
          break;
        case 'DATE':
          if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) throw badRequest(`"${f.label}" phải là ngày hợp lệ`);
          break;
        case 'CHECKBOX':
          if (typeof v !== 'boolean') throw badRequest(`"${f.label}" không hợp lệ`);
          break;
        case 'SELECT':
          if (!Array.isArray(f.options) || !(f.options as unknown[]).includes(v)) throw badRequest(`"${f.label}" không nằm trong danh sách lựa chọn`);
          break;
        default:
          if (typeof v !== 'string' || v.length > 5000) throw badRequest(`"${f.label}" không hợp lệ`);
      }
      out[f.fieldKey] = v;
    }
    return out;
  }

  /**
   * Kiểm tra hàng hóa khai báo: hàng chính phải đang dùng cho loại công việc, phụ kiện phải đi kèm hàng chính đã chọn.
   * Lưu bản chụp tên, model, đơn vị để danh mục đổi sau này không ảnh hưởng việc đã giao.
   */
  async resolveItems(taskTypeId: string, items?: TaskItemDto[]) {
    if (!items?.length) return [];
    const ids = [...new Set(items.map((i) => i.productId))];
    if (ids.length !== items.length) throw badRequest('Hàng hóa bị trùng');
    const products = await this.prisma.product.findMany({ where: { id: { in: ids } }, include: { parent: true } });
    const byId = new Map(products.map((p) => [p.id, p]));
    type Out = { productId: string; parentProductId: string | null; name: string; model: string | null; unit: string; quantity: number; custom?: true };
    const out: Out[] = [];
    for (const it of items) {
      if (it.custom) {
        // Hàng ngoài danh mục: chỉ lưu tên, đơn vị người giao nhập
        const name = it.name?.trim();
        if (!name) throw badRequest('Nhập tên hàng hóa thêm ngoài danh mục');
        if (byId.has(it.productId)) throw badRequest('Mã hàng hóa thêm ngoài danh mục không hợp lệ');
        out.push({ productId: it.productId, parentProductId: it.parentProductId ?? null, name, model: null, unit: it.unit?.trim() || 'Cái', quantity: it.quantity, custom: true });
        continue;
      }
      const p = byId.get(it.productId);
      if (!p || !p.isActive) throw badRequest('Hàng hóa không tồn tại hoặc đã ngừng sử dụng');
      if (!p.parentId && !p.taskTypeIds.includes(taskTypeId)) throw badRequest(`"${p.name}" không dùng cho loại công việc này`);
      out.push({ productId: p.id, parentProductId: p.parentId, name: p.name, model: p.model, unit: p.unit, quantity: it.quantity });
    }
    // Hàng chính theo thứ tự gửi lên (cả hàng ngoài danh mục)
    const mains = out.filter((x) => !x.parentProductId).map((x) => x.productId);
    for (const x of out) {
      if (x.parentProductId && !mains.includes(x.parentProductId)) {
        const parentName = byId.get(x.productId)?.parent?.name;
        throw badRequest(`Phụ kiện "${x.name}" phải đi kèm hàng chính${parentName ? ` "${parentName}"` : ' đã chọn'}`);
      }
    }
    // Hàng chính trước, phụ kiện ngay sau hàng chính của nó
    const rank = (x: Out) => mains.indexOf(x.parentProductId ?? x.productId);
    return out.sort((a, b) => rank(a) - rank(b) || Number(!!a.parentProductId) - Number(!!b.parentProductId));
  }

  /** Mở rộng đối tượng được giao thành danh sách người */
  private async expandTargets(dto: CreateTaskDto) {
    const userIds: string[] = [];
    let defaultOwner: string | undefined;
    let deptFromTarget: string | undefined;
    for (const t of dto.targets) {
      if (t.type === 'USER') {
        userIds.push(t.id);
        defaultOwner ??= t.id;
      } else if (t.type === 'DEPARTMENT') {
        const d = await this.prisma.department.findUnique({ where: { id: t.id } });
        if (!d || !d.isActive) throw badRequest('Phòng ban không tồn tại hoặc đã ngừng hoạt động');
        if (!d.managerId) throw badRequest(`Phòng ban "${d.name}" chưa có trưởng phòng để nhận việc`);
        deptFromTarget ??= d.id;
        defaultOwner ??= d.managerId;
        userIds.push(d.managerId);
      } else {
        const team = await this.prisma.team.findUnique({ where: { id: t.id }, include: { members: true } });
        if (!team) throw badRequest('Nhóm không tồn tại');
        const leader = team.leaderId ?? team.members[0]?.userId;
        if (!leader) throw badRequest(`Nhóm "${team.name}" chưa có thành viên`);
        defaultOwner ??= leader;
        userIds.push(leader, ...team.members.map((m) => m.userId));
        deptFromTarget ??= team.departmentId ?? undefined;
      }
    }
    return { userIds: [...new Set(userIds)], defaultOwner, deptFromTarget };
  }

  private async assertAssignable(user: AuthUser, ids: string[]) {
    const allowed = await this.scope.assignableUserIds(user);
    if (allowed === 'all') return;
    const bad = ids.filter((id) => !allowed.includes(id));
    if (bad.length) throw forbidden('Bạn chỉ được giao việc cho nhân viên thuộc phạm vi quản lý của mình');
  }

  private async assertActiveUsers(ids: string[]) {
    if (!ids.length) return;
    const n = await this.prisma.user.count({ where: { id: { in: ids }, accountStatus: 'ACTIVE', employmentStatus: 'WORKING' } });
    if (n !== new Set(ids).size) throw badRequest('Có người dùng không tồn tại hoặc đã ngừng hoạt động');
  }

  /** Xác định người phê duyệt theo quy trình của loại công việc */
  async resolveApprovers(
    taskType: { allowCustomApprover: boolean; workflow: { steps: { stepOrder: number; name: string; approverType: string; approverUserId: string | null }[] } | null },
    assignerId: string,
    ownerId: string,
    departmentId: string | null,
    custom?: string[],
  ): Promise<ApprovalStepSnapshot[]> {
    if (custom?.length) {
      if (!taskType.allowCustomApprover && taskType.workflow) throw badRequest('Loại công việc này dùng quy trình phê duyệt cố định');
      await this.assertActiveUsers(custom);
      return custom.map((id, i) => ({ order: i + 1, name: `Phê duyệt cấp ${i + 1}`, approverId: id }));
    }
    if (!taskType.workflow?.steps.length) return [{ order: 1, name: 'Người giao việc phê duyệt', approverId: assignerId }];
    const steps: ApprovalStepSnapshot[] = [];
    for (const s of taskType.workflow.steps) {
      let approverId: string | null | undefined = null;
      if (s.approverType === 'ASSIGNER') approverId = assignerId;
      else if (s.approverType === 'SPECIFIC_USER') approverId = s.approverUserId;
      else if (s.approverType === 'DIRECT_MANAGER') {
        approverId = (await this.prisma.user.findUnique({ where: { id: ownerId }, select: { managerId: true } }))?.managerId;
      } else if (s.approverType === 'DEPT_MANAGER') {
        let deptId = departmentId ?? (await this.prisma.user.findUnique({ where: { id: ownerId } }))?.departmentId ?? null;
        while (deptId && !approverId) {
          const d = await this.prisma.department.findUnique({ where: { id: deptId } });
          approverId = d?.managerId && d.managerId !== ownerId ? d.managerId : null;
          deptId = d?.parentId ?? null;
        }
      }
      // Không xác định được (ví dụ chưa có cấp quản lý) thì người giao việc phê duyệt bước đó
      steps.push({ order: steps.length + 1, name: s.name, approverId: approverId || assignerId });
    }
    return steps;
  }

  async create(user: AuthUser, dto: CreateTaskDto, meta: RequestMeta, parentTaskId?: string) {
    if (!user.permissions.has(P.TASK_CREATE)) throw forbidden('Bạn không có quyền tạo công việc');
    const taskType = await this.prisma.taskType.findUnique({
      where: { id: dto.taskTypeId },
      include: { fields: true, workflow: { include: { steps: { orderBy: { stepOrder: 'asc' } } } } },
    });
    if (!taskType || !taskType.isActive) throw badRequest('Loại công việc không hợp lệ');
    const priority = await this.prisma.priority.findUnique({ where: { id: dto.priorityId } });
    if (!priority) throw badRequest('Mức độ ưu tiên không hợp lệ');
    const dueAt = new Date(dto.dueAt);
    const startDate = dto.startDate ? new Date(dto.startDate) : null;
    if (startDate && startDate > dueAt) throw badRequest('Ngày bắt đầu phải trước thời hạn hoàn thành');
    if (dueAt.getTime() < Date.now() - 60_000) throw badRequest('Thời hạn hoàn thành phải ở tương lai');
    const customFields = this.validateCustomFields(taskType.fields, dto.customFields);
    const items = parentTaskId ? [] : await this.resolveItems(dto.taskTypeId, dto.items);
    if (dto.customerId && !parentTaskId) {
      if (!(await this.settings.productionTypeIds()).has(taskType.id)) throw badRequest('Chỉ công việc sản xuất mới chọn khách hàng', 'NOT_PRODUCTION');
      const c = await this.prisma.customer.findUnique({ where: { id: dto.customerId } });
      if (!c || !c.isActive) throw badRequest('Khách hàng không tồn tại hoặc đã ngừng sử dụng');
    }

    const { userIds, defaultOwner, deptFromTarget } = await this.expandTargets(dto);
    const collaboratorIds = [...new Set(dto.collaboratorIds ?? [])];
    const workers = [...new Set([...userIds, ...collaboratorIds, ...(dto.ownerId ? [dto.ownerId] : [])])];
    await this.assertActiveUsers(workers);
    await this.assertAssignable(user, workers);
    await this.assertActiveUsers([...(dto.supervisorIds ?? []), ...(dto.watcherIds ?? [])]);
    if (dto.departmentId) {
      const s = await this.scope.scopeOf(user);
      if (!s.all && !s.deptIds.includes(dto.departmentId) && dto.departmentId !== user.departmentId)
        throw forbidden('Bạn không quản lý phòng ban này');
    }

    // Giao riêng cho từng người: tạo công việc cha + mỗi người một công việc con
    if (dto.assignMode === 'SPLIT' && userIds.length > 1 && !parentTaskId) {
      // Công việc cha do người giao theo dõi; tiến độ = trung bình các công việc con
      const parent = await this.createRecord(user, { ...dto, approverIds: dto.approverIds }, meta, {
        taskType,
        ownerId: user.id,
        collaborators: [],
        customFields,
        items,
        dueAt,
        startDate,
        departmentId: dto.departmentId ?? deptFromTarget ?? user.departmentId ?? null,
      });
      for (const uid of userIds) {
        await this.create(user, { ...dto, assignMode: 'SHARED', targets: [{ type: 'USER', id: uid }], ownerId: uid, collaboratorIds: [], recurrence: undefined, customerId: undefined, items: undefined }, meta, parent.id);
      }
      return this.get(user, parent.id);
    }

    const ownerId = dto.ownerId ?? defaultOwner!;
    if (!workers.includes(ownerId)) throw badRequest('Người chịu trách nhiệm chính phải nằm trong danh sách được giao');
    const owner = await this.prisma.user.findUnique({ where: { id: ownerId } });
    const departmentId = dto.departmentId ?? deptFromTarget ?? owner?.departmentId ?? null;
    const collaborators = workers.filter((id) => id !== ownerId);
    const task = await this.createRecord(user, dto, meta, { taskType, ownerId, collaborators, customFields, items, dueAt, startDate, departmentId, parentTaskId });
    if (dto.recurrence && taskType.isRecurring && !parentTaskId) await this.saveRecurrence(user, dto, task.id);
    return this.get(user, task.id);
  }

  private async createRecord(
    user: AuthUser,
    dto: CreateTaskDto,
    meta: RequestMeta,
    o: {
      taskType: Prisma.TaskTypeGetPayload<{ include: { fields: true; workflow: { include: { steps: true } } } }>;
      ownerId: string;
      collaborators: string[];
      customFields: Record<string, unknown>;
      items?: unknown[];
      dueAt: Date;
      startDate: Date | null;
      departmentId: string | null;
      parentTaskId?: string;
    },
  ) {
    const steps = await this.resolveApprovers(o.taskType, user.id, o.ownerId, o.departmentId, dto.approverIds);
    const task = await this.prisma.$transaction(async (tx) => {
      const code = await this.nextCode(tx);
      const t = await tx.task.create({
        data: {
          code,
          title: dto.title.trim(),
          taskTypeId: dto.taskTypeId,
          priorityId: dto.priorityId,
          description: dto.description,
          objective: dto.objective,
          expectedOutput: dto.expectedOutput,
          acceptanceCriteria: dto.acceptanceCriteria,
          internalNote: dto.internalNote,
          assignerId: user.id,
          departmentId: o.departmentId,
          dueAt: o.dueAt,
          startDate: o.startDate,
          parentTaskId: o.parentTaskId ?? null,
          // Đơn hàng: chỉ công việc gốc mang khách hàng và giai đoạn (công việc con theo công việc cha)
          customerId: !o.parentTaskId && dto.customerId ? dto.customerId : null,
          // Không cần xuất hóa đơn: giữ khách hàng để lọc, thống kê nhưng không vào luồng kế toán
          orderStage: !o.parentTaskId && dto.customerId && dto.needsInvoice !== false ? 'PRODUCTION' : null,
          customFields: o.customFields as Prisma.InputJsonValue,
          items: (o.items ?? []) as Prisma.InputJsonValue,
          approvalSteps: steps as unknown as Prisma.InputJsonValue,
          reminderOffsets: (dto.reminderDays ?? []).map((d) => d * 1440),
          createdBy: user.id,
        },
      });
      await tx.taskAssignmentTarget.createMany({ data: dto.targets.map((x) => ({ taskId: t.id, targetType: x.type, targetId: x.id })) });
      const parts: { userId: string; role: ParticipantRole }[] = [
        { userId: o.ownerId, role: 'OWNER' },
        ...o.collaborators.map((userId) => ({ userId, role: 'COLLABORATOR' as const })),
        ...[...new Set(dto.supervisorIds ?? [])].map((userId) => ({ userId, role: 'SUPERVISOR' as const })),
        ...[...new Set(steps.map((s) => s.approverId))].map((userId) => ({ userId, role: 'APPROVER' as const })),
      ];
      await tx.taskParticipant.createMany({ data: parts.map((p) => ({ ...p, taskId: t.id })), skipDuplicates: true });
      if (dto.watcherIds?.length) await tx.taskWatcher.createMany({ data: [...new Set(dto.watcherIds)].map((userId) => ({ taskId: t.id, userId })), skipDuplicates: true });
      await tx.taskStatusHistory.create({ data: { taskId: t.id, fromStatus: null, toStatus: 'TODO', changedBy: user.id } });
      await this.audit.log({ actorId: user.id, action: 'task.create', entityType: 'task', entityId: t.id, taskId: t.id, after: { ...dto, code }, meta }, tx);
      await this.audit.log(
        { actorId: user.id, action: 'task.assign', entityType: 'task', entityId: t.id, taskId: t.id, after: { ownerId: o.ownerId, collaborators: o.collaborators, targets: dto.targets }, meta },
        tx,
      );
      return t;
    });
    await this.reminders.schedule(task.id);
    await this.notifications.notify([o.ownerId, ...o.collaborators, ...(dto.supervisorIds ?? [])], {
      type: 'TASK_ASSIGNED',
      title: `${user.fullName} giao việc: ${task.code} ${task.title}`,
      body: `Hạn hoàn thành: ${task.dueAt.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`,
      taskId: task.id,
      actorId: user.id,
    });
    return task;
  }

  private async saveRecurrence(user: AuthUser, dto: CreateTaskDto, firstTaskId: string) {
    const r = dto.recurrence!;
    const next = this.addInterval(new Date(), r.frequency, r.interval);
    await this.prisma.taskTemplate.create({
      data: {
        taskTypeId: dto.taskTypeId,
        title: dto.title,
        payload: { ...dto, recurrence: undefined, firstTaskId } as unknown as Prisma.InputJsonValue,
        createdBy: user.id,
        recurrence: { create: { frequency: r.frequency, interval: r.interval, durationDays: r.durationDays, nextRunAt: next } },
      },
    });
  }

  addInterval(d: Date, freq: string, n: number) {
    const x = new Date(d);
    if (freq === 'DAILY') x.setDate(x.getDate() + n);
    else if (freq === 'WEEKLY') x.setDate(x.getDate() + 7 * n);
    else x.setMonth(x.getMonth() + n);
    return x;
  }

  // ======================= DANH SÁCH =======================
  async list(user: AuthUser, q: TaskListQuery) {
    const base = await this.scope.taskWhere(user);
    const and: Prisma.TaskWhereInput[] = [base];
    const now = new Date();
    switch (q.view) {
      case 'my':
        and.push({ participants: { some: { userId: user.id, role: { in: ['OWNER', 'COLLABORATOR'] } } }, status: { in: OPEN_STATUSES } });
        break;
      case 'assigned':
        and.push({ participants: { some: { userId: user.id, role: { in: ['OWNER', 'COLLABORATOR', 'SUPERVISOR'] } } } });
        break;
      case 'created':
        and.push({ assignerId: user.id });
        break;
      case 'invoice':
        and.push({ orderStage: 'AWAITING_INVOICE', status: { not: 'CANCELLED' } });
        break;
      case 'invoiced': {
        // Hóa đơn đã xong trong tháng này
        const start = new Date(now.getFullYear(), now.getMonth(), 1);
        and.push({ orderStage: 'INVOICED', invoicedAt: { gte: start } });
        break;
      }
      case 'approval':
        and.push(
          user.permissions.has(P.TASK_APPROVE_ANY)
            ? { status: 'PENDING_APPROVAL' }
            : { status: 'PENDING_APPROVAL', currentApproverId: user.id },
        );
        break;
    }
    if (q.status?.length) and.push({ status: { in: q.status } });
    if (q.priorityId) and.push({ priorityId: q.priorityId });
    if (q.departmentId) and.push({ departmentId: q.departmentId });
    if (q.assignerId) and.push({ assignerId: q.assignerId });
    if (q.customerId) and.push({ customerId: q.customerId });
    if (q.invoiceDraft) {
      // NONE: chưa có nháp · PENDING: có nháp chờ duyệt · APPROVED: nháp đã duyệt, sẵn sàng ký · HAS: có nháp (cũ)
      const draft: Prisma.TaskWhereInput = { documents: { some: { isDraftInvoice: true, deletedAt: null } } };
      if (q.invoiceDraft === 'NONE') and.push({ NOT: draft });
      else if (q.invoiceDraft === 'HAS') and.push(draft);
      else if (q.invoiceDraft === 'PENDING') and.push(draft, { draftApprovedAt: null, draftRejectedAt: null });
      else if (q.invoiceDraft === 'REJECTED') and.push(draft, { draftRejectedAt: { not: null } });
      else and.push(draft, { draftApprovedAt: { not: null } });
    }
    if (q.orderStage === 'ORDER') and.push({ customerId: { not: null } });
    else if (q.orderStage === 'NONE') and.push({ customerId: null });
    else if (q.orderStage === 'READY') and.push({ orderStage: 'PRODUCTION', status: 'COMPLETED' });
    else if (q.orderStage) and.push({ orderStage: q.orderStage as OrderStage });
    if (q.assigneeId) and.push({ participants: { some: { userId: q.assigneeId, role: { in: ['OWNER', 'COLLABORATOR'] } } } });
    if (q.dueFrom) and.push({ dueAt: { gte: new Date(q.dueFrom) } });
    if (q.dueTo) and.push({ dueAt: { lte: new Date(q.dueTo) } });
    if (q.overdue) and.push({ dueAt: { lt: now }, status: { in: OPEN_STATUSES } });
    if (q.dueSoon) and.push({ dueAt: { gte: now, lte: new Date(now.getTime() + 3 * 86400_000) }, status: { in: OPEN_STATUSES } });
    if (q.rework) and.push({ isRework: true, status: { in: OPEN_STATUSES } });
    if (q.slow) and.push({ id: { in: await this.slowTaskIds() } });
    if (q.search)
      and.push({
        OR: [
          { title: { contains: q.search, mode: 'insensitive' } },
          { code: { contains: q.search, mode: 'insensitive' } },
          { customer: { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { code: { equals: q.search.trim(), mode: 'insensitive' } }] } },
        ],
      });

    const sortMap: Record<string, Prisma.TaskOrderByWithRelationInput> = {
      dueAt: { dueAt: 'asc' },
      '-dueAt': { dueAt: 'desc' },
      createdAt: { createdAt: 'asc' },
      '-createdAt': { createdAt: 'desc' },
      priority: { priority: { sortOrder: 'asc' } },
      '-priority': { priority: { sortOrder: 'desc' } },
      code: { code: 'asc' },
      '-code': { code: 'desc' },
      progress: { progressPercent: 'asc' },
      '-progress': { progressPercent: 'desc' },
      // Mục Hóa đơn: việc chuyển sang lâu nhất lên đầu / hóa đơn mới xuất lên đầu
      handover: { productionDoneAt: { sort: 'asc', nulls: 'last' } },
      '-invoicedAt': { invoicedAt: { sort: 'desc', nulls: 'last' } },
    };
    // Trang Công việc chia nhóm; việc đã hủy chỉ hiện khi chọn nhóm/trạng thái Đã hủy
    const grouped = !!q.group || q.sort === 'group' || !!q.withGroupCounts;
    if (grouped && !q.status?.length && q.group !== 'CANCELLED') and.push({ status: { not: 'CANCELLED' } });
    const typeFilter: Prisma.TaskWhereInput[] = q.taskTypeId ? [{ taskTypeId: q.taskTypeId }] : [];
    const groupCounts = q.withGroupCounts
      ? Object.fromEntries(await Promise.all(TASK_GROUPS.map(async (g) => [g, await this.prisma.task.count({ where: { AND: [...and, ...typeFilter, GROUP_WHERE[g]] } })] as const)))
      : undefined;
    if (q.group) and.push(GROUP_WHERE[q.group]);
    // Đếm theo loại công việc với mọi bộ lọc khác (để hiện nhanh các loại kèm số lượng)
    const typeCounts = q.withTypeCounts
      ? (await this.prisma.task.groupBy({ by: ['taskTypeId'], where: { AND: [...and] }, _count: { _all: true } })).map((r) => ({ taskTypeId: r.taskTypeId, count: r._count._all }))
      : undefined;
    and.push(...typeFilter);
    const where: Prisma.TaskWhereInput = { AND: and };
    if (q.sort === 'group' || (q.group && !q.sort)) {
      // Xếp theo nhóm: Đang thực hiện → Chờ tiếp nhận → Chuyển phòng kế toán → Hoàn thành (→ Đã hủy); mỗi nhóm có thứ tự riêng
      const groups = q.group ? [q.group] : TASK_GROUPS;
      const counts = await Promise.all(groups.map((g) => this.prisma.task.count({ where: { AND: [...and, GROUP_WHERE[g]] } })));
      const total = counts.reduce((a, b) => a + b, 0);
      let skip = (q.page - 1) * q.pageSize;
      let take = q.pageSize;
      const items: any[] = [];
      for (let i = 0; i < groups.length && take > 0; i++) {
        if (skip >= counts[i]) { skip -= counts[i]; continue; }
        const rows = await this.prisma.task.findMany({ where: { AND: [...and, GROUP_WHERE[groups[i]]] }, include: listInclude, orderBy: [...GROUP_ORDER[groups[i]], { id: 'asc' }], skip, take });
        items.push(...rows);
        take -= rows.length;
        skip = 0;
      }
      return { ...paged(items.map((t) => this.decorateListItem(t)), total, q), typeCounts, groupCounts };
    }
    const [items, total] = await Promise.all([
      this.prisma.task.findMany({
        where,
        include: listInclude,
        orderBy: [sortMap[q.sort ?? '-createdAt'], { id: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      this.prisma.task.count({ where }),
    ]);
    return { ...paged(items.map((t) => this.decorateListItem(t)), total, q), typeCounts, groupCounts };
  }

  decorateListItem<T extends { dueAt: Date; status: TaskStatus; completedAt: Date | null; internalNote?: string | null; approvalSteps?: unknown; documents?: unknown[] }>(t: T) {
    const { internalNote, approvalSteps, documents, ...rest } = t;
    return { ...rest, isOverdue: OPEN_STATUSES.includes(t.status) && t.dueAt < new Date(), ...(documents ? { hasDraftInvoice: documents.length > 0 } : {}) };
  }

  /** Công việc có tiến độ chậm: thời gian đã trôi qua vượt tiến độ hơn 30 điểm phần trăm */
  async slowTaskIds() {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id::text FROM tasks
      WHERE deleted_at IS NULL AND status IN ('TODO','IN_PROGRESS') AND due_at > now()
        AND EXTRACT(EPOCH FROM (now() - COALESCE(start_date, assigned_at))) / NULLIF(EXTRACT(EPOCH FROM (due_at - COALESCE(start_date, assigned_at))), 0) * 100 - progress_percent > 30`;
    return rows.map((r) => r.id);
  }

  // ======================= CHI TIẾT =======================
  async get(user: AuthUser, id: string) {
    const acc = await this.access.load(user, id);
    const t = await this.prisma.task.findUniqueOrThrow({
      where: { id },
      include: {
        taskType: { include: { fields: { orderBy: { sortOrder: 'asc' } }, requiredDocuments: true } },
        priority: true,
        department: { select: { id: true, name: true } },
        customer: { select: { id: true, code: true, name: true, taxCode: true, representative: true, address: true, email: true } },
        assigner: { select: { id: true, fullName: true, position: { select: { name: true } } } },
        participants: { include: { user: { select: { id: true, fullName: true, department: { select: { name: true } } } } } },
        watchers: true,
        targets: true,
        parent: { select: { id: true, code: true, title: true } },
        children: {
          where: { deletedAt: null },
          select: { id: true, code: true, title: true, status: true, progressPercent: true, dueAt: true, participants: { where: { role: 'OWNER' }, include: { user: { select: { id: true, fullName: true } } } } },
        },
        submissions: { orderBy: { submissionNo: 'desc' }, include: { decisions: { orderBy: { decidedAt: 'asc' } }, attachments: { select: { id: true, originalName: true, documentId: true } } } },
        documents: { where: { isDraftInvoice: true, deletedAt: null }, select: { id: true }, take: 1 },
      },
    });
    const steps = (t.approvalSteps as unknown as ApprovalStepSnapshot[]) ?? [];
    const userIds = [
      ...new Set([...steps.map((s) => s.approverId), ...t.submissions.flatMap((s) => [s.submittedBy, ...s.decisions.map((d) => d.approverId)]), ...t.watchers.map((w) => w.userId), ...(t.productionDoneBy ? [t.productionDoneBy] : []), ...(t.invoicedBy ? [t.invoicedBy] : []), ...(t.draftApprovedBy ? [t.draftApprovedBy] : []), ...(t.draftRejectedBy ? [t.draftRejectedBy] : [])]),
    ];
    const names = new Map((await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));
    const targetNames = await this.targetNames(t.targets);
    const { internalNote, documents, ...rest } = t;
    return {
      ...rest,
      hasDraftInvoice: documents.length > 0,
      internalNote: acc.can.seeInternalNote ? internalNote : undefined,
      isOverdue: OPEN_STATUSES.includes(t.status) && t.dueAt < new Date(),
      approvalSteps: steps.map((s) => ({ ...s, approverName: names.get(s.approverId) })),
      watchers: t.watchers.map((w) => ({ userId: w.userId, fullName: names.get(w.userId) })),
      productionDoneByName: t.productionDoneBy ? names.get(t.productionDoneBy) : t.productionDoneAt ? 'Tự động khi được duyệt' : undefined,
      invoicedByName: t.invoicedBy ? names.get(t.invoicedBy) : undefined,
      draftApprovedByName: t.draftApprovedBy ? names.get(t.draftApprovedBy) : undefined,
      draftRejectedByName: t.draftRejectedBy ? names.get(t.draftRejectedBy) : undefined,
      targets: t.targets.map((x) => ({ ...x, name: targetNames.get(x.targetId) })),
      submissions: t.submissions.map((s) => ({
        ...s,
        submittedByName: names.get(s.submittedBy),
        decisions: s.decisions.map((d) => ({ ...d, approverName: names.get(d.approverId) })),
      })),
      myRoles: {
        isAssigner: acc.isAssigner,
        isOwner: acc.isOwner,
        isCollaborator: acc.isCollaborator,
        isSupervisor: acc.isSupervisor,
        isApprover: acc.isApprover,
        isWatcher: acc.isWatcher,
        isAccountant: acc.isAccountant,
      },
      can: acc.can,
    };
  }

  private async targetNames(targets: { targetType: string; targetId: string }[]) {
    const m = new Map<string, string>();
    const ids = (type: string) => targets.filter((t) => t.targetType === type).map((t) => t.targetId);
    for (const u of await this.prisma.user.findMany({ where: { id: { in: ids('USER') } }, select: { id: true, fullName: true } })) m.set(u.id, u.fullName);
    for (const d of await this.prisma.department.findMany({ where: { id: { in: ids('DEPARTMENT') } }, select: { id: true, name: true } })) m.set(d.id, d.name);
    for (const t of await this.prisma.team.findMany({ where: { id: { in: ids('TEAM') } }, select: { id: true, name: true } })) m.set(t.id, t.name);
    return m;
  }

  // ======================= CẬP NHẬT NỘI DUNG =======================
  async update(user: AuthUser, id: string, dto: UpdateTaskDto, meta: RequestMeta) {
    const acc = await this.access.load(user, id);
    if (!acc.can.edit) throw forbidden('Chỉ người giao việc hoặc quản trị viên được sửa công việc đang mở');
    const before = await this.prisma.task.findUniqueOrThrow({ where: { id }, include: { taskType: { include: { fields: true } }, participants: true, watchers: true } });
    if (before.rowVersion !== dto.rowVersion) throw conflict('Công việc vừa được người khác cập nhật. Vui lòng tải lại trước khi lưu.', 'STALE_VERSION');
    const data: Prisma.TaskUncheckedUpdateInput = { updatedBy: user.id, rowVersion: { increment: 1 } };
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    const simple = ['title', 'priorityId', 'description', 'objective', 'expectedOutput', 'acceptanceCriteria', 'internalNote'] as const;
    for (const k of simple) {
      if (dto[k] !== undefined && dto[k] !== before[k]) {
        (data as any)[k] = dto[k];
        changes[k] = { from: k === 'internalNote' ? '…' : before[k], to: k === 'internalNote' ? '…' : dto[k] };
      }
    }
    if (dto.priorityId && !(await this.prisma.priority.findUnique({ where: { id: dto.priorityId } }))) throw badRequest('Mức độ ưu tiên không hợp lệ');
    if (dto.dueAt !== undefined && new Date(dto.dueAt).getTime() !== before.dueAt.getTime()) {
      data.dueAt = new Date(dto.dueAt);
      changes.dueAt = { from: before.dueAt, to: data.dueAt };
    }
    if (dto.startDate !== undefined) data.startDate = dto.startDate ? new Date(dto.startDate) : null;
    const effDue = (data.dueAt as Date) ?? before.dueAt;
    const effStart = data.startDate === undefined ? before.startDate : (data.startDate as Date | null);
    if (effStart && effStart > effDue) throw badRequest('Ngày bắt đầu phải trước thời hạn hoàn thành');
    if (dto.customFields) {
      data.customFields = this.validateCustomFields(before.taskType.fields, dto.customFields) as Prisma.InputJsonValue;
      changes.customFields = { from: before.customFields, to: data.customFields };
    }
    if (dto.reminderDays) data.reminderOffsets = dto.reminderDays.map((d) => d * 1440);
    if (dto.items && !before.parentTaskId) {
      // Giữ số lượng đã hoàn thành của các mục còn giữ lại
      const prevDone = new Map(((before.items as unknown as { productId: string; doneQuantity?: number }[]) ?? []).map((i) => [i.productId, i.doneQuantity]));
      data.items = (await this.resolveItems(before.taskTypeId, dto.items)).map((i) =>
        prevDone.get(i.productId) ? { ...i, doneQuantity: Math.min(prevDone.get(i.productId)!, i.quantity) } : i,
      ) as Prisma.InputJsonValue;
      if (JSON.stringify(data.items) !== JSON.stringify(before.items)) changes.items = { from: before.items, to: data.items };
      else delete data.items;
    }
    if (dto.customerId !== undefined && dto.customerId !== before.customerId && !before.parentTaskId) {
      if (dto.customerId) {
        if (!(await this.settings.productionTypeIds()).has(before.taskTypeId)) throw badRequest('Chỉ công việc sản xuất mới chọn khách hàng', 'NOT_PRODUCTION');
        const c = await this.prisma.customer.findUnique({ where: { id: dto.customerId } });
        if (!c || !c.isActive) throw badRequest('Khách hàng không tồn tại hoặc đã ngừng sử dụng');
        data.customerId = dto.customerId;
        if (!before.orderStage) data.orderStage = before.status === 'COMPLETED' ? 'AWAITING_INVOICE' : 'PRODUCTION';
      } else {
        Object.assign(data, { customerId: null, orderStage: null, productionDoneAt: null, productionDoneBy: null, invoicedAt: null, invoicedBy: null, invoiceNo: null, invoiceDocumentId: null, draftApprovedAt: null, draftApprovedBy: null, noInvoice: false, draftRejectedAt: null, draftRejectedBy: null, draftRejectReason: null });
      }
      changes.customerId = { from: before.customerId, to: dto.customerId };
    }
    if (dto.needsInvoice !== undefined && !before.parentTaskId && (data.customerId !== undefined ? data.customerId : before.customerId)) {
      const stage = data.orderStage !== undefined ? (data.orderStage as OrderStage | null) : before.orderStage;
      if (!dto.needsInvoice && stage) {
        if (before.orderStage && before.orderStage !== 'PRODUCTION')
          throw badRequest('Việc đã chuyển phòng kế toán. Nhờ kế toán bấm "Không cần hóa đơn" trên việc này', 'ALREADY_HANDED_OVER');
        data.orderStage = null;
        changes.needsInvoice = { from: true, to: false };
      } else if (dto.needsInvoice && !stage) {
        data.orderStage = before.status === 'COMPLETED' ? 'AWAITING_INVOICE' : 'PRODUCTION';
        changes.needsInvoice = { from: false, to: true };
      }
    }

    const ownerId = before.participants.find((p) => p.role === 'OWNER')!.userId;
    const newCollabs = dto.collaboratorIds ? [...new Set(dto.collaboratorIds)].filter((x) => x !== ownerId) : undefined;
    if (newCollabs) {
      await this.assertActiveUsers(newCollabs);
      const current = before.participants.filter((p) => p.role === 'COLLABORATOR').map((p) => p.userId);
      const added = newCollabs.filter((x) => !current.includes(x));
      await this.assertAssignable(user, added);
      changes.collaborators = { from: current, to: newCollabs };
    }
    if (dto.supervisorIds) await this.assertActiveUsers(dto.supervisorIds);
    if (dto.watcherIds) await this.assertActiveUsers(dto.watcherIds);

    await this.prisma.$transaction(async (tx) => {
      const r = await tx.task.updateMany({ where: { id, rowVersion: dto.rowVersion }, data: data as Prisma.TaskUpdateManyMutationInput });
      if (!r.count) throw conflict('Công việc vừa được người khác cập nhật. Vui lòng tải lại trước khi lưu.', 'STALE_VERSION');
      if (newCollabs) {
        await tx.taskParticipant.deleteMany({ where: { taskId: id, role: 'COLLABORATOR' } });
        await tx.taskParticipant.createMany({ data: newCollabs.map((userId) => ({ taskId: id, userId, role: 'COLLABORATOR' as const })) });
      }
      if (dto.supervisorIds) {
        await tx.taskParticipant.deleteMany({ where: { taskId: id, role: 'SUPERVISOR' } });
        await tx.taskParticipant.createMany({ data: [...new Set(dto.supervisorIds)].map((userId) => ({ taskId: id, userId, role: 'SUPERVISOR' as const })) });
      }
      if (dto.watcherIds) {
        await tx.taskWatcher.deleteMany({ where: { taskId: id } });
        await tx.taskWatcher.createMany({ data: [...new Set(dto.watcherIds)].map((userId) => ({ taskId: id, userId })) });
      }
      await this.audit.log({ actorId: user.id, action: 'task.update', entityType: 'task', entityId: id, taskId: id, before: Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.from])), after: Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.to])), meta }, tx);
    });
    if (changes.dueAt || dto.reminderDays || newCollabs) await this.reminders.schedule(id);
    const recipients = await this.recipients(id, ['OWNER', 'COLLABORATOR', 'SUPERVISOR'], true);
    if (Object.keys(changes).length)
      await this.notifications.notify(recipients, {
        type: 'TASK_UPDATED',
        title: `${user.fullName} đã cập nhật nội dung ${before.code}`,
        body: changes.dueAt ? `Thời hạn mới: ${(changes.dueAt.to as Date).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}` : undefined,
        taskId: id,
        actorId: user.id,
      });
    if (newCollabs) {
      const added = newCollabs.filter((x) => !(changes.collaborators.from as string[]).includes(x));
      if (added.length) await this.notifications.notify(added, { type: 'TASK_ASSIGNED', title: `${user.fullName} thêm bạn phối hợp: ${before.code} ${before.title}`, taskId: id, actorId: user.id });
    }
    return this.get(user, id);
  }

  async remove(user: AuthUser, id: string, meta: RequestMeta) {
    const acc = await this.access.load(user, id);
    if (!acc.can.delete) throw forbidden('Chỉ quản trị viên được xóa công việc');
    await this.prisma.$transaction(async (tx) => {
      await tx.task.update({ where: { id }, data: { deletedAt: new Date(), updatedBy: user.id } });
      await tx.task.updateMany({ where: { parentTaskId: id }, data: { deletedAt: new Date() } });
      await tx.scheduledReminder.deleteMany({ where: { taskId: id, sentAt: null } });
      await this.audit.log({ actorId: user.id, action: 'task.delete', entityType: 'task', entityId: id, taskId: id, before: { code: acc.task.code, title: acc.task.title }, meta }, tx);
    });
    return { ok: true };
  }

  /** Danh sách người nhận thông báo của một công việc */
  async recipients(taskId: string, roles: ParticipantRole[], includeAssignerAndWatchers = false) {
    const t = await this.prisma.task.findUnique({ where: { id: taskId }, include: { participants: true, watchers: true } });
    if (!t) return [];
    const ids = t.participants.filter((p) => roles.includes(p.role)).map((p) => p.userId);
    if (includeAssignerAndWatchers) ids.push(t.assignerId, ...t.watchers.map((w) => w.userId));
    return [...new Set(ids)];
  }

  async assertExists(id: string) {
    const t = await this.prisma.task.findUnique({ where: { id }, select: { id: true, deletedAt: true } });
    if (!t || t.deletedAt) throw notFound('Không tìm thấy công việc');
  }

  ensure(acc: TaskAccess, key: keyof TaskAccess['can'], msg: string) {
    if (!acc.can[key]) throw forbidden(msg);
  }
}
