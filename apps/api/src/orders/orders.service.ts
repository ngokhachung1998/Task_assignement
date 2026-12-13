import { Injectable } from '@nestjs/common';
import { OrderStage, Prisma, TaskStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth-user';
import { RequestMeta } from '../common/decorators';
import { badRequest, conflict, forbidden } from '../common/errors';
import { P } from '../common/permissions';
import { normalizeVi, ScopeService } from '../common/scope.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { TaskAccessService } from '../tasks/task-access.service';
import { TasksService } from '../tasks/tasks.service';

type Tx = Prisma.TransactionClient;

export const ORDER_STAGE_LABEL: Record<OrderStage, string> = {
  PRODUCTION: 'Đang sản xuất',
  AWAITING_INVOICE: 'Chờ xuất hóa đơn',
  INVOICED: 'Đã xuất hóa đơn',
};

/** Giai đoạn ban đầu khi gắn khách hàng cho một công việc (việc cũ đã hoàn thành thì coi như đã sản xuất xong) */
export function initialStage(status: TaskStatus): OrderStage {
  return status === 'COMPLETED' ? 'AWAITING_INVOICE' : 'PRODUCTION';
}

const ORDER_PREFIXES = [['don', 'dat', 'hang'], ['don', 'hang'], ['dat', 'hang'], ['dh']];

/**
 * Tách tên khách hàng từ tên công việc kiểu "Đơn hàng công ty CT 12/12/2026", "Đơn hàng TTO đặt 05/12/2026".
 * Trả null nếu tên không có dạng đơn hàng.
 */
export function extractCustomerName(title: string): string | null {
  let words = title
    .normalize('NFC')
    .replace(/\b\d{1,2}[/.-]\d{1,2}([/.-]\d{2,4})?\b/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const norm = words.map((w) => normalizeVi(w).replace(/[^a-z0-9]/g, ''));
  const prefix = ORDER_PREFIXES.find((p) => p.every((x, i) => norm[i] === x));
  if (!prefix) return null;
  words = words.slice(prefix.length);
  const drop = new Set(['', 'cong', 'ty', 'cty', 'dat', 'ngay', 'thang', 'nam', 'cua', 'cho', 'kh', 'khach', 'hang', 'tnhh', 'cp']);
  const key = (w: string) => normalizeVi(w).replace(/[^a-z0-9]/g, '');
  // Bỏ các từ thừa ở đầu và cuối (giữ nguyên từ ở giữa tên)
  while (words.length && drop.has(key(words[0]))) words.shift();
  while (words.length && drop.has(key(words[words.length - 1]))) words.pop();
  const name = words.join(' ').replace(/^[-:–,.\s]+|[-:–,.\s]+$/g, '');
  return name.length >= 2 ? name : null;
}

/** Gợi ý mã viết tắt: tên viết hoa ngắn giữ nguyên, còn lại lấy chữ cái đầu ("Đa Phương Tiện" → "DPT") */
export function suggestCode(name: string) {
  const plain = normalizeVi(name).toUpperCase().replace(/[^A-Z0-9 ]/g, '');
  if (/^[A-Z0-9]{2,8}$/.test(name.trim())) return plain;
  const parts = plain.split(' ').filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 8);
  return parts.map((p) => p[0]).join('').slice(0, 8);
}

/** Khách hàng có khớp tên công việc không: trùng mã (cả từ) hoặc chứa tên */
export function customerMatches(c: { code: string; name: string }, title: string, extracted: string | null) {
  const t = ` ${normalizeVi(title).replace(/[^a-z0-9]+/g, ' ')} `;
  const code = normalizeVi(c.code).replace(/[^a-z0-9]+/g, ' ').trim();
  const name = normalizeVi(c.name).replace(/[^a-z0-9]+/g, ' ').trim();
  if (extracted) {
    const e = normalizeVi(extracted).replace(/[^a-z0-9]+/g, ' ').trim();
    if (e === code || e === name) return true;
  }
  if (code && t.includes(` ${code} `)) return true;
  return name.length >= 3 && t.includes(` ${name} `);
}

@Injectable()
export class OrdersService {
  constructor(
    private prisma: PrismaService,
    private access: TaskAccessService,
    private tasks: TasksService,
    private audit: AuditService,
    private notifications: NotificationsService,
    private scope: ScopeService,
    private settings: SettingsService,
  ) {}

  private async locked<T>(user: AuthUser, taskId: string, fn: (tx: Tx, acc: Awaited<ReturnType<TaskAccessService['load']>>) => Promise<T>) {
    await this.tasks.assertExists(taskId);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${taskId}::uuid FOR UPDATE`;
      const acc = await this.access.load(user, taskId, tx);
      return fn(tx, acc);
    });
  }

  private async customerLabel(customerId: string | null) {
    if (!customerId) return '';
    const c = await this.prisma.customer.findUnique({ where: { id: customerId }, select: { code: true, name: true } });
    return c ? `${c.name}` : '';
  }

  /** Chuyển đơn sang kế toán trong transaction có sẵn (dùng chung cho thao tác tay và tự động khi được duyệt) */
  async handoverInTx(tx: Tx, taskId: string, actorId: string | null, meta: RequestMeta | undefined, auto: boolean) {
    const r = await tx.task.updateMany({
      where: { id: taskId, orderStage: 'PRODUCTION' },
      data: { orderStage: 'AWAITING_INVOICE', productionDoneAt: new Date(), productionDoneBy: actorId, rowVersion: { increment: 1 } },
    });
    if (!r.count) return false;
    const added = await this.addAccountantsInTx(tx, taskId);
    await this.audit.log(
      {
        actorId, action: 'order.handover', entityType: 'task', entityId: taskId, taskId,
        before: { stage: 'PRODUCTION' }, after: { stage: 'AWAITING_INVOICE', auto, ...(added.length ? { addedCollaborators: added } : {}) }, meta,
      },
      tx,
    );
    return true;
  }

  /** Thêm cả phòng kế toán làm người phối hợp để họ thấy đơn trong "Việc của tôi" và được báo khi có thay đổi */
  private async addAccountantsInTx(tx: Tx, taskId: string) {
    const ids = await this.scope.accountantUserIds();
    if (!ids.length) return [];
    const existing = await tx.taskParticipant.findMany({ where: { taskId, role: { in: ['OWNER', 'COLLABORATOR'] } }, select: { userId: true } });
    const have = new Set(existing.map((p) => p.userId));
    const add = ids.filter((id) => !have.has(id));
    if (add.length) await tx.taskParticipant.createMany({ data: add.map((userId) => ({ taskId, userId, role: 'COLLABORATOR' as const })), skipDuplicates: true });
    return add;
  }

  /** Báo cho kế toán (và người giao việc) rằng đơn hàng đã sản xuất xong, chờ xuất hóa đơn */
  async notifyHandover(taskId: string, actor: { id: string; fullName: string } | null) {
    const t = await this.prisma.task.findUnique({ where: { id: taskId }, select: { code: true, title: true, assignerId: true, customerId: true } });
    if (!t) return;
    const accountants = await this.scope.accountantUserIds();
    const customer = await this.customerLabel(t.customerId);
    await this.notifications.notify(accountants, {
      type: 'ORDER_HANDOVER',
      title: `Đơn hàng ${t.code} sản xuất xong, chờ xuất hóa đơn`,
      body: `${t.title}${customer ? ` · Khách hàng: ${customer}` : ''}${actor ? ` · Chuyển bởi ${actor.fullName}` : ''}`,
      taskId,
      actorId: actor?.id ?? null,
    });
  }

  async handover(user: AuthUser, taskId: string, meta: RequestMeta) {
    await this.locked(user, taskId, async (tx, acc) => {
      this.tasks.ensure(acc, 'handoverProduction', 'Đơn hàng không ở giai đoạn sản xuất hoặc bạn không phụ trách đơn này');
      if (!(await this.scope.accountantUserIds()).length)
        throw badRequest('Chưa xác định được phòng kế toán (hoặc phòng chưa có thành viên). Vào Cài đặt > Đơn hàng để chọn phòng kế toán.', 'NO_ACCOUNTING_DEPT');
      await this.handoverInTx(tx, taskId, user.id, meta, false);
    });
    await this.notifyHandover(taskId, user);
    // Kế toán đã nhận thông báo riêng ở trên
    const accountants = new Set(await this.scope.accountantUserIds());
    const rec = (await this.tasks.recipients(taskId, ['OWNER', 'COLLABORATOR', 'SUPERVISOR'], true)).filter((id) => !accountants.has(id));
    const t = await this.prisma.task.findUniqueOrThrow({ where: { id: taskId }, select: { code: true } });
    await this.notifications.notify(rec, { type: 'TASK_STATUS_CHANGED', title: `${t.code} đã chuyển phòng kế toán xuất hóa đơn`, taskId, actorId: user.id });
    return this.tasks.get(user, taskId);
  }

  /** Gọi sau khi công việc được duyệt hoàn thành: tự chuyển kế toán nếu cấu hình bật */
  async autoHandoverOnComplete(taskId: string) {
    const cfg = await this.settings.get('orders');
    if (!cfg.autoHandoverOnComplete) return;
    const moved = await this.prisma.$transaction((tx) => this.handoverInTx(tx, taskId, null, undefined, true));
    if (moved) await this.notifyHandover(taskId, null);
  }

  /** Mở lại công việc khi đơn chưa xuất hóa đơn: đưa về giai đoạn sản xuất */
  async backToProductionInTx(tx: Tx, taskId: string, actorId: string, meta: RequestMeta) {
    const r = await tx.task.updateMany({ where: { id: taskId, orderStage: 'AWAITING_INVOICE' }, data: { orderStage: 'PRODUCTION', productionDoneAt: null, productionDoneBy: null } });
    if (r.count)
      await this.audit.log({ actorId, action: 'order.back_to_production', entityType: 'task', entityId: taskId, taskId, before: { stage: 'AWAITING_INVOICE' }, after: { stage: 'PRODUCTION' }, meta }, tx);
  }

  async markInvoiced(user: AuthUser, taskId: string, dto: { invoiceNo?: string; invoicedAt?: string }, meta: RequestMeta) {
    const t = await this.locked(user, taskId, async (tx, acc) => {
      this.tasks.ensure(acc, 'invoice', 'Chỉ phòng kế toán được xác nhận xuất hóa đơn cho đơn đang chờ');
      const at = dto.invoicedAt ? new Date(dto.invoicedAt) : new Date();
      if (Number.isNaN(at.getTime()) || at.getTime() > Date.now() + 86400_000) throw badRequest('Ngày xuất hóa đơn không hợp lệ');
      await tx.task.update({
        where: { id: taskId },
        data: { orderStage: 'INVOICED', invoicedAt: at, invoicedBy: user.id, invoiceNo: dto.invoiceNo?.trim() || null, rowVersion: { increment: 1 } },
      });
      await this.audit.log({ actorId: user.id, action: 'order.invoiced', entityType: 'task', entityId: taskId, taskId, before: { stage: 'AWAITING_INVOICE' }, after: { stage: 'INVOICED', invoiceNo: dto.invoiceNo, invoicedAt: at }, meta }, tx);
      return acc.task;
    });
    const rec = await this.tasks.recipients(taskId, ['OWNER', 'SUPERVISOR'], true);
    await this.notifications.notify(rec, {
      type: 'ORDER_INVOICED',
      title: `Đơn hàng ${t.code} đã xuất hóa đơn${dto.invoiceNo ? ` số ${dto.invoiceNo.trim()}` : ''}`,
      body: t.title,
      taskId,
      actorId: user.id,
    });
    return this.tasks.get(user, taskId);
  }

  async undoInvoice(user: AuthUser, taskId: string, reason: string, meta: RequestMeta) {
    await this.locked(user, taskId, async (tx, acc) => {
      this.tasks.ensure(acc, 'undoInvoice', 'Chỉ phòng kế toán được hoàn tác xuất hóa đơn');
      await tx.task.update({ where: { id: taskId }, data: { orderStage: 'AWAITING_INVOICE', invoicedAt: null, invoicedBy: null, invoiceNo: null, rowVersion: { increment: 1 } } });
      await this.audit.log({ actorId: user.id, action: 'order.undo_invoice', entityType: 'task', entityId: taskId, taskId, before: { stage: 'INVOICED', invoiceNo: acc.task.invoiceNo }, after: { stage: 'AWAITING_INVOICE', reason }, meta }, tx);
    });
    return this.tasks.get(user, taskId);
  }

  // ======================= GÁN KHÁCH HÀNG CHO VIỆC CŨ =======================
  private canReassign(user: AuthUser, acc: { isAssigner: boolean; manages: boolean }) {
    return acc.isAssigner || user.permissions.has(P.TASK_EDIT_ANY) || (acc.manages && user.permissions.has(P.TASK_ASSIGN_SCOPE));
  }

  /** Gán (hoặc bỏ) khách hàng cho nhiều công việc. Giai đoạn đơn hàng đặt theo trạng thái hiện tại, không gửi thông báo. */
  async assignCustomer(user: AuthUser, taskIds: string[], customerId: string | null, meta: RequestMeta) {
    if (customerId) {
      const c = await this.prisma.customer.findUnique({ where: { id: customerId } });
      if (!c || !c.isActive) throw badRequest('Khách hàng không tồn tại hoặc đã ngừng sử dụng');
    }
    let updated = 0;
    for (const id of [...new Set(taskIds)]) {
      const acc = await this.access.load(user, id);
      if (!this.canReassign(user, acc)) throw forbidden(`Bạn không có quyền đổi khách hàng của ${acc.task.code}`);
      const t = acc.task;
      if (t.customerId === customerId) continue;
      const data: Prisma.TaskUncheckedUpdateInput = customerId
        ? { customerId, orderStage: t.orderStage ?? initialStage(t.status), rowVersion: { increment: 1 } }
        : { customerId: null, orderStage: null, productionDoneAt: null, productionDoneBy: null, invoicedAt: null, invoicedBy: null, invoiceNo: null, rowVersion: { increment: 1 } };
      await this.prisma.$transaction(async (tx) => {
        await tx.task.update({ where: { id }, data });
        await this.audit.log({ actorId: user.id, action: 'order.customer', entityType: 'task', entityId: id, taskId: id, before: { customerId: t.customerId }, after: { customerId }, meta }, tx);
      });
      updated++;
    }
    return { updated };
  }

  /**
   * Gợi ý khách hàng cho công việc chưa gắn khách hàng (trong phạm vi người dùng được xem):
   *  - matched: việc có tên khớp khách hàng đã có
   *  - unknown: tên khách hàng tách được từ tên việc nhưng chưa có trong danh mục (gợi ý tạo mới)
   */
  async suggestions(user: AuthUser) {
    const base = await this.scope.taskWhere(user);
    const tasks = await this.prisma.task.findMany({
      where: { AND: [base, { customerId: null, parentTaskId: null, status: { not: 'CANCELLED' } }] },
      select: { id: true, code: true, title: true, status: true, createdAt: true, assignerId: true, departmentId: true, participants: { select: { userId: true, role: true } } },
      orderBy: { createdAt: 'desc' },
      take: 1000,
    });
    const customers = await this.prisma.customer.findMany({ where: { isActive: true }, select: { id: true, code: true, name: true } });
    const matched = new Map<string, { customer: (typeof customers)[number]; tasks: { id: string; code: string; title: string; status: TaskStatus }[] }>();
    const unknown = new Map<string, { name: string; suggestedCode: string; tasks: { id: string; code: string; title: string; status: TaskStatus }[] }>();
    const editAny = user.permissions.has(P.TASK_EDIT_ANY);
    const scope = editAny ? null : await this.scope.scopeOf(user);
    for (const t of tasks) {
      // Chỉ gợi ý việc người dùng được phép đổi khách hàng
      const manages = !scope || scope.all || (t.departmentId && scope.deptIds.includes(t.departmentId)) || t.participants.some((p) => (p.role === 'OWNER' || p.role === 'COLLABORATOR') && scope.userIds.includes(p.userId));
      if (!(editAny || t.assignerId === user.id || (manages && user.permissions.has(P.TASK_ASSIGN_SCOPE)))) continue;
      const item = { id: t.id, code: t.code, title: t.title, status: t.status };
      const extracted = extractCustomerName(t.title);
      const c = customers.find((x) => customerMatches(x, t.title, extracted));
      if (c) {
        if (!matched.has(c.id)) matched.set(c.id, { customer: c, tasks: [] });
        matched.get(c.id)!.tasks.push(item);
      } else if (extracted) {
        const key = normalizeVi(extracted);
        if (!unknown.has(key)) unknown.set(key, { name: extracted, suggestedCode: suggestCode(extracted), tasks: [] });
        unknown.get(key)!.tasks.push(item);
      }
    }
    return { matched: [...matched.values()], unknown: [...unknown.values()].sort((a, b) => b.tasks.length - a.tasks.length) };
  }

  /** Mã khách hàng chưa dùng: thêm số nếu trùng */
  async uniqueCode(code: string) {
    let c = code;
    for (let i = 2; await this.prisma.customer.findUnique({ where: { code: c } }); i++) {
      c = `${code}${i}`;
      if (i > 99) throw conflict('Mã khách hàng bị trùng');
    }
    return c;
  }
}
