import { Injectable } from '@nestjs/common';
import { Prisma, TaskStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth-user';
import { RequestMeta } from '../common/decorators';
import { badRequest, conflict, forbidden, notFound } from '../common/errors';
import { ScopeService } from '../common/scope.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RemindersService } from '../notifications/reminders.service';
import { OrdersService } from '../orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';
import { ApproveDto, CommentDto, ProgressDto, ResumeDto, SubmitDto, TransferDto } from './dto';
import { TaskAccess, TaskAccessService } from './task-access.service';
import { ApprovalStepSnapshot, STATUS_LABEL, TasksService } from './tasks.service';

type Tx = Prisma.TransactionClient;

/**
 * Quy trình trạng thái công việc. Mọi lần chuyển trạng thái:
 *  - chạy trong transaction, khóa dòng (SELECT ... FOR UPDATE) để chống thao tác đồng thời
 *  - kiểm tra lại quyền trên dữ liệu mới nhất
 *  - ghi task_status_history + audit_logs, sau đó gửi thông báo
 */
@Injectable()
export class WorkflowService {
  constructor(
    private prisma: PrismaService,
    private access: TaskAccessService,
    private tasks: TasksService,
    private audit: AuditService,
    private notifications: NotificationsService,
    private reminders: RemindersService,
    private scope: ScopeService,
    private orders: OrdersService,
  ) {}

  private async locked<T>(user: AuthUser, taskId: string, fn: (tx: Tx, acc: TaskAccess) => Promise<T>): Promise<T> {
    await this.tasks.assertExists(taskId);
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${taskId}::uuid FOR UPDATE`;
        const acc = await this.access.load(user, taskId, tx);
        return fn(tx, acc);
      },
      { timeout: 15000 },
    );
  }

  private async changeStatus(tx: Tx, taskId: string, from: TaskStatus, to: TaskStatus, userId: string, reason: string | undefined, extra: Prisma.TaskUncheckedUpdateInput, meta: RequestMeta) {
    await tx.task.update({ where: { id: taskId }, data: { ...extra, status: to, updatedBy: userId, rowVersion: { increment: 1 } } });
    await tx.taskStatusHistory.create({ data: { taskId, fromStatus: from, toStatus: to, reason, changedBy: userId } });
    await this.audit.log({ actorId: userId, action: 'task.status', entityType: 'task', entityId: taskId, taskId, before: { status: from }, after: { status: to, reason }, meta }, tx);
  }

  private async linkAttachments(tx: Tx, taskId: string, versionIds: string[] | undefined, userId: string, link: { progressUpdateId?: string; submissionId?: string }) {
    if (!versionIds?.length) return;
    const versions = await tx.documentVersion.findMany({ where: { id: { in: versionIds } }, include: { document: true } });
    if (versions.length !== new Set(versionIds).size || versions.some((v) => v.document.taskId !== taskId || v.uploadedBy !== userId || v.submissionId || v.progressUpdateId))
      throw badRequest('Tệp đính kèm không hợp lệ');
    await tx.documentVersion.updateMany({ where: { id: { in: versionIds } }, data: link });
  }

  // ---------- Tiếp nhận ----------
  async accept(user: AuthUser, taskId: string, meta: RequestMeta) {
    const t = await this.locked(user, taskId, async (tx, acc) => {
      this.tasks.ensure(acc, 'accept', 'Chỉ người chịu trách nhiệm chính được tiếp nhận công việc đang ở trạng thái Chờ tiếp nhận');
      await this.changeStatus(tx, taskId, 'TODO', 'IN_PROGRESS', user.id, undefined, { startDate: acc.task.startDate ?? new Date() }, meta);
      await tx.taskParticipant.updateMany({ where: { taskId, userId: user.id }, data: { acceptedAt: new Date() } });
      return acc.task;
    });
    await this.notifyStatus(user, t, 'IN_PROGRESS', `${user.fullName} đã tiếp nhận ${t.code}`);
    return this.tasks.get(user, taskId);
  }

  // ---------- Cập nhật tiến độ ----------
  async progress(user: AuthUser, taskId: string, dto: ProgressDto, meta: RequestMeta) {
    const t = await this.locked(user, taskId, async (tx, acc) => {
      this.tasks.ensure(acc, 'updateProgress', 'Chỉ người thực hiện được cập nhật tiến độ khi công việc đang thực hiện');
      let itemsUpdate: Prisma.InputJsonValue | undefined;
      if (dto.itemsDone?.length) {
        const items = (acc.task.items as unknown as { productId: string; quantity: number; doneQuantity?: number }[]) ?? [];
        const done = new Map(dto.itemsDone.map((d) => [d.productId, d.doneQuantity]));
        if ([...done.keys()].some((id) => !items.some((i) => i.productId === id))) throw badRequest('Mục hàng hóa không thuộc công việc này');
        const next = items.map((i) => (done.has(i.productId) ? { ...i, doneQuantity: Math.min(done.get(i.productId)!, i.quantity) } : i));
        const total = next.reduce((s, i) => s + i.quantity, 0);
        // % tiến độ = tổng số lượng đã xong / tổng số lượng
        if (total) dto.percent = Math.round((next.reduce((s, i) => s + (i.doneQuantity ?? 0), 0) / total) * 100);
        itemsUpdate = next as unknown as Prisma.InputJsonValue;
      }
      const pu = await tx.taskProgressUpdate.create({
        data: { taskId, userId: user.id, percent: dto.percent, content: dto.content, difficulties: dto.difficulties, supportRequest: dto.supportRequest, result: dto.result },
      });
      await this.linkAttachments(tx, taskId, dto.attachmentVersionIds, user.id, { progressUpdateId: pu.id });
      await tx.task.update({ where: { id: taskId }, data: { progressPercent: dto.percent, ...(itemsUpdate ? { items: itemsUpdate } : {}), updatedBy: user.id, rowVersion: { increment: 1 } } });
      await this.audit.log({ actorId: user.id, action: 'task.progress', entityType: 'task', entityId: taskId, taskId, before: { percent: acc.task.progressPercent }, after: { ...dto }, meta }, tx);
      return acc.task;
    });
    await this.refreshParentProgress(t.parentTaskId);
    const rec = await this.tasks.recipients(taskId, ['OWNER', 'COLLABORATOR', 'SUPERVISOR'], true);
    await this.notifications.notify(rec, {
      type: 'TASK_PROGRESS',
      title: `${user.fullName} cập nhật tiến độ ${t.code}: ${dto.percent}%`,
      body: dto.supportRequest ? `Đề xuất hỗ trợ: ${dto.supportRequest}` : dto.content.slice(0, 200),
      taskId,
      actorId: user.id,
    });
    return this.tasks.get(user, taskId);
  }

  async refreshParentProgress(parentId: string | null) {
    if (!parentId) return;
    const kids = await this.prisma.task.findMany({ where: { parentTaskId: parentId, deletedAt: null, status: { not: 'CANCELLED' } }, select: { progressPercent: true, status: true } });
    if (!kids.length) return;
    const avg = Math.round(kids.reduce((s, k) => s + (k.status === 'COMPLETED' ? 100 : k.progressPercent), 0) / kids.length);
    await this.prisma.task.update({ where: { id: parentId }, data: { progressPercent: avg } });
  }

  async progressList(user: AuthUser, taskId: string) {
    await this.access.load(user, taskId);
    const rows = await this.prisma.taskProgressUpdate.findMany({
      where: { taskId },
      orderBy: { createdAt: 'desc' },
      include: { attachments: { select: { id: true, originalName: true, mimeType: true, sizeBytes: true, documentId: true } } },
    });
    const names = await this.names(rows.map((r) => r.userId));
    return rows.map((r) => ({ ...r, userName: names.get(r.userId) }));
  }

  // ---------- Gửi phê duyệt ----------
  async submit(user: AuthUser, taskId: string, dto: SubmitDto, meta: RequestMeta) {
    const { t, approverId } = await this.locked(user, taskId, async (tx, acc) => {
      this.tasks.ensure(acc, 'submit', 'Chỉ người chịu trách nhiệm chính được gửi kết quả khi công việc đang thực hiện');
      const task = await tx.task.findUniqueOrThrow({ where: { id: taskId }, include: { taskType: { include: { requiredDocuments: true } }, documents: { where: { deletedAt: null } }, children: { where: { deletedAt: null } } } });
      if (task.children.some((c) => !['COMPLETED', 'CANCELLED'].includes(c.status))) throw badRequest('Còn công việc con chưa hoàn thành', 'CHILDREN_OPEN');
      // Tài liệu bắt buộc
      const missing = task.taskType.requiredDocuments
        .filter((r) => r.isRequired && r.category !== 'ASSIGNMENT')
        .filter((r) => !task.documents.some((d) => d.requirementId === r.id));
      if (missing.length) throw badRequest(`Thiếu tài liệu bắt buộc: ${missing.map((m) => m.name).join(', ')}`, 'MISSING_DOCUMENTS');
      if (task.taskType.requiresProgressReport && !(await tx.taskProgressUpdate.count({ where: { taskId } })))
        throw badRequest('Loại công việc này yêu cầu có ít nhất một báo cáo tiến độ trước khi gửi phê duyệt', 'PROGRESS_REQUIRED');
      const steps = task.approvalSteps as unknown as ApprovalStepSnapshot[];
      if (!steps.length) throw badRequest('Công việc chưa có người phê duyệt');
      const no = (await tx.taskSubmission.count({ where: { taskId } })) + 1;
      const sub = await tx.taskSubmission.create({ data: { taskId, submissionNo: no, submittedBy: user.id, summary: dto.summary } });
      await this.linkAttachments(tx, taskId, dto.attachmentVersionIds, user.id, { submissionId: sub.id });
      // Khóa các phiên bản tài liệu nghiệm thu đang có vào lần nộp này
      await tx.documentVersion.updateMany({ where: { document: { taskId, category: 'ACCEPTANCE' }, submissionId: null, uploadedBy: user.id }, data: { submissionId: sub.id } });
      await this.changeStatus(tx, taskId, 'IN_PROGRESS', 'PENDING_APPROVAL', user.id, undefined, { currentApprovalStep: 1, currentApproverId: steps[0].approverId }, meta);
      await this.audit.log({ actorId: user.id, action: 'task.submit', entityType: 'submission', entityId: sub.id, taskId, after: { submissionNo: no, summary: dto.summary }, meta }, tx);
      return { t: task, approverId: steps[0].approverId };
    });
    await this.notifications.notify([approverId], {
      type: 'TASK_SUBMITTED',
      title: `${user.fullName} gửi kết quả ${t.code} chờ bạn phê duyệt`,
      body: dto.summary.slice(0, 300),
      taskId,
      actorId: user.id,
    });
    await this.notifications.notify([t.assignerId], { type: 'TASK_STATUS_CHANGED', title: `${t.code} chuyển sang Chờ phê duyệt`, taskId, actorId: user.id });
    return this.tasks.get(user, taskId);
  }

  async withdraw(user: AuthUser, taskId: string, meta: RequestMeta) {
    const t = await this.locked(user, taskId, async (tx, acc) => {
      this.tasks.ensure(acc, 'withdraw', 'Chỉ người chịu trách nhiệm chính được rút lại kết quả');
      const sub = await tx.taskSubmission.findFirst({ where: { taskId, status: 'PENDING' }, include: { decisions: true }, orderBy: { submissionNo: 'desc' } });
      if (!sub) throw badRequest('Không có lần nộp nào đang chờ');
      if (sub.decisions.length) throw badRequest('Đã có người phê duyệt một bước, không thể rút lại');
      await tx.taskSubmission.update({ where: { id: sub.id }, data: { status: 'WITHDRAWN', closedAt: new Date() } });
      await tx.documentVersion.updateMany({ where: { submissionId: sub.id }, data: { submissionId: null } });
      await this.changeStatus(tx, taskId, 'PENDING_APPROVAL', 'IN_PROGRESS', user.id, 'Rút lại kết quả', { currentApprovalStep: 0, currentApproverId: null }, meta);
      return acc.task;
    });
    if (t.currentApproverId) await this.notifications.notify([t.currentApproverId], { type: 'TASK_STATUS_CHANGED', title: `${user.fullName} đã rút lại kết quả ${t.code}`, taskId, actorId: user.id });
    return this.tasks.get(user, taskId);
  }

  // ---------- Phê duyệt ----------
  async approve(user: AuthUser, taskId: string, dto: ApproveDto, meta: RequestMeta) {
    const res = await this.locked(user, taskId, async (tx, acc) => {
      if (!acc.can.approve && !acc.can.approveOnBehalf) throw forbidden('Bạn không phải người phê duyệt của bước hiện tại');
      const task = await tx.task.findUniqueOrThrow({ where: { id: taskId } });
      const steps = task.approvalSteps as unknown as ApprovalStepSnapshot[];
      const sub = await tx.taskSubmission.findFirst({ where: { taskId, status: 'PENDING' }, orderBy: { submissionNo: 'desc' } });
      if (!sub) throw conflict('Không có kết quả nào đang chờ phê duyệt');
      const step = task.currentApprovalStep;
      await tx.approvalDecision.create({ data: { submissionId: sub.id, stepOrder: step, approverId: user.id, decision: 'APPROVED', reason: dto.comment, onBehalf: !acc.can.approve } });
      await this.audit.log({ actorId: user.id, action: 'task.approve', entityType: 'submission', entityId: sub.id, taskId, after: { step, comment: dto.comment, onBehalf: !acc.can.approve }, meta }, tx);
      if (step < steps.length) {
        const next = steps[step];
        await tx.task.update({ where: { id: taskId }, data: { currentApprovalStep: step + 1, currentApproverId: next.approverId, rowVersion: { increment: 1 } } });
        return { task, final: false, nextApprover: next.approverId };
      }
      await tx.taskSubmission.update({ where: { id: sub.id }, data: { status: 'APPROVED', closedAt: new Date() } });
      await this.changeStatus(tx, taskId, 'PENDING_APPROVAL', 'COMPLETED', user.id, dto.comment, { completedAt: new Date(), progressPercent: 100, isRework: false, currentApproverId: null }, meta);
      await tx.scheduledReminder.deleteMany({ where: { taskId, sentAt: null } });
      return { task, final: true, nextApprover: null };
    });
    const t = res.task;
    if (!res.final) {
      await this.notifications.notify([res.nextApprover!], { type: 'TASK_SUBMITTED', title: `${t.code} đã qua bước duyệt, chờ bạn phê duyệt bước tiếp theo`, taskId, actorId: user.id });
    } else {
      await this.refreshParentProgress(t.parentTaskId);
      // Đơn hàng: duyệt hoàn thành nghĩa là sản xuất xong, tự chuyển phòng kế toán
      if (t.orderStage === 'PRODUCTION') await this.orders.autoHandoverOnComplete(taskId);
      const rec = await this.tasks.recipients(taskId, ['OWNER', 'COLLABORATOR', 'SUPERVISOR'], true);
      await this.notifications.notify(rec, { type: 'TASK_APPROVED', title: `${t.code} đã được phê duyệt hoàn thành`, body: dto.comment, taskId, actorId: user.id });
    }
    return this.tasks.get(user, taskId);
  }

  /** Từ chối: bắt buộc lý do; công việc quay về Đang thực hiện và gắn nhãn cần bổ sung */
  async reject(user: AuthUser, taskId: string, reason: string, meta: RequestMeta) {
    if (!reason || reason.trim().length < 3) throw badRequest('Bắt buộc ghi lý do từ chối', 'REASON_REQUIRED');
    const t = await this.locked(user, taskId, async (tx, acc) => {
      if (!acc.can.approve && !acc.can.approveOnBehalf) throw forbidden('Bạn không phải người phê duyệt của bước hiện tại');
      const task = await tx.task.findUniqueOrThrow({ where: { id: taskId } });
      const sub = await tx.taskSubmission.findFirst({ where: { taskId, status: 'PENDING' }, orderBy: { submissionNo: 'desc' } });
      if (!sub) throw conflict('Không có kết quả nào đang chờ phê duyệt');
      await tx.approvalDecision.create({ data: { submissionId: sub.id, stepOrder: task.currentApprovalStep, approverId: user.id, decision: 'REJECTED', reason, onBehalf: !acc.can.approve } });
      await tx.taskSubmission.update({ where: { id: sub.id }, data: { status: 'REJECTED', closedAt: new Date() } });
      await this.changeStatus(tx, taskId, 'PENDING_APPROVAL', 'REJECTED', user.id, reason, {}, meta);
      await this.changeStatus(tx, taskId, 'REJECTED', 'IN_PROGRESS', user.id, 'Quay lại thực hiện để bổ sung', { isRework: true, currentApprovalStep: 0, currentApproverId: null }, meta);
      await this.audit.log({ actorId: user.id, action: 'task.reject', entityType: 'submission', entityId: sub.id, taskId, after: { reason, step: task.currentApprovalStep }, meta }, tx);
      return task;
    });
    const rec = await this.tasks.recipients(taskId, ['OWNER', 'COLLABORATOR'], false);
    await this.notifications.notify([...rec, t.assignerId], { type: 'TASK_REJECTED', title: `${t.code} bị từ chối nghiệm thu, cần bổ sung`, body: `Lý do: ${reason}`, taskId, actorId: user.id });
    return this.tasks.get(user, taskId);
  }

  // ---------- Tạm dừng / tiếp tục / hủy / mở lại ----------
  async hold(user: AuthUser, taskId: string, reason: string, meta: RequestMeta) {
    const t = await this.locked(user, taskId, async (tx, acc) => {
      this.tasks.ensure(acc, 'hold', 'Bạn không có quyền tạm dừng công việc này');
      await this.changeStatus(tx, taskId, acc.task.status, 'ON_HOLD', user.id, reason, { statusBeforeHold: acc.task.status }, meta);
      return acc.task;
    });
    await this.notifyStatus(user, t, 'ON_HOLD', `${t.code} tạm dừng`, `Lý do: ${reason}`);
    return this.tasks.get(user, taskId);
  }

  async resume(user: AuthUser, taskId: string, dto: ResumeDto, meta: RequestMeta) {
    const t = await this.locked(user, taskId, async (tx, acc) => {
      this.tasks.ensure(acc, 'resume', 'Bạn không có quyền tiếp tục công việc này');
      const to = acc.task.statusBeforeHold ?? 'IN_PROGRESS';
      const extra: Prisma.TaskUncheckedUpdateInput = { statusBeforeHold: null };
      if (dto.dueAt) {
        if (new Date(dto.dueAt) < new Date()) throw badRequest('Thời hạn mới phải ở tương lai');
        extra.dueAt = new Date(dto.dueAt);
      }
      await this.changeStatus(tx, taskId, 'ON_HOLD', to, user.id, dto.reason, extra, meta);
      return { ...acc.task, status: to };
    });
    await this.reminders.schedule(taskId);
    await this.notifyStatus(user, t, t.status, `${t.code} tiếp tục thực hiện`, dto.reason);
    return this.tasks.get(user, taskId);
  }

  async cancel(user: AuthUser, taskId: string, reason: string, meta: RequestMeta) {
    const t = await this.locked(user, taskId, async (tx, acc) => {
      this.tasks.ensure(acc, 'cancel', 'Chỉ người giao việc hoặc quản trị viên được hủy công việc');
      await tx.taskSubmission.updateMany({ where: { taskId, status: 'PENDING' }, data: { status: 'WITHDRAWN', closedAt: new Date() } });
      await this.changeStatus(tx, taskId, acc.task.status, 'CANCELLED', user.id, reason, { currentApproverId: null }, meta);
      await tx.scheduledReminder.deleteMany({ where: { taskId, sentAt: null } });
      return acc.task;
    });
    await this.refreshParentProgress(t.parentTaskId);
    await this.notifyStatus(user, t, 'CANCELLED', `${t.code} đã bị hủy`, `Lý do: ${reason}`);
    return this.tasks.get(user, taskId);
  }

  async reopen(user: AuthUser, taskId: string, reason: string, meta: RequestMeta) {
    const t = await this.locked(user, taskId, async (tx, acc) => {
      this.tasks.ensure(acc, 'reopen', 'Chỉ quản trị viên được mở lại công việc đã hoàn thành');
      await this.changeStatus(tx, taskId, 'COMPLETED', 'IN_PROGRESS', user.id, reason, { completedAt: null, isRework: true }, meta);
      await this.orders.backToProductionInTx(tx, taskId, user.id, meta);
      return acc.task;
    });
    await this.reminders.schedule(taskId);
    await this.notifyStatus(user, t, 'IN_PROGRESS', `${t.code} được mở lại`, `Lý do: ${reason}`);
    return this.tasks.get(user, taskId);
  }

  // ---------- Chuyển giao ----------
  async transfer(user: AuthUser, taskId: string, dto: TransferDto, meta: RequestMeta) {
    const allowed = await this.scope.assignableUserIds(user);
    const res = await this.locked(user, taskId, async (tx, acc) => {
      this.tasks.ensure(acc, 'transfer', 'Bạn không có quyền chuyển giao công việc này');
      const target = await tx.user.findUnique({ where: { id: dto.toUserId } });
      if (!target || target.accountStatus !== 'ACTIVE' || target.employmentStatus !== 'WORKING') throw badRequest('Người nhận không hợp lệ');
      if (allowed !== 'all' && !allowed.includes(dto.toUserId) && !acc.isAssigner) throw forbidden('Người nhận không thuộc phạm vi quản lý của bạn');
      const owner = await tx.taskParticipant.findFirst({ where: { taskId, role: 'OWNER' } });
      if (!owner) throw notFound();
      if (owner.userId === dto.toUserId) throw badRequest('Người nhận đang là người chịu trách nhiệm chính');
      await tx.taskParticipant.delete({ where: { taskId_userId_role: { taskId, userId: owner.userId, role: 'OWNER' } } });
      await tx.taskParticipant.deleteMany({ where: { taskId, userId: dto.toUserId, role: 'COLLABORATOR' } });
      await tx.taskParticipant.create({ data: { taskId, userId: dto.toUserId, role: 'OWNER' } });
      await tx.taskTransfer.create({ data: { taskId, fromUserId: owner.userId, toUserId: dto.toUserId, reason: dto.reason, transferredBy: user.id } });
      await tx.task.update({ where: { id: taskId }, data: { rowVersion: { increment: 1 }, updatedBy: user.id } });
      await this.audit.log({ actorId: user.id, action: 'task.transfer', entityType: 'task', entityId: taskId, taskId, before: { ownerId: owner.userId }, after: { ownerId: dto.toUserId, reason: dto.reason }, meta }, tx);
      return { task: acc.task, from: owner.userId };
    });
    await this.reminders.schedule(taskId);
    await this.notifications.notify([dto.toUserId], { type: 'TASK_ASSIGNED', title: `Bạn được chuyển giao ${res.task.code} ${res.task.title}`, body: `Lý do: ${dto.reason}`, taskId, actorId: user.id });
    await this.notifications.notify([res.from], { type: 'TASK_TRANSFERRED', title: `${res.task.code} đã được chuyển giao cho người khác`, body: `Lý do: ${dto.reason}`, taskId, actorId: user.id });
    return this.tasks.get(user, taskId);
  }

  /** Nhân viên đề xuất chuyển giao: gửi thông báo cho người giao việc */
  async requestTransfer(user: AuthUser, taskId: string, reason: string, meta: RequestMeta) {
    const acc = await this.access.load(user, taskId);
    this.tasks.ensure(acc, 'requestTransfer', 'Chỉ người chịu trách nhiệm chính được đề xuất chuyển giao');
    await this.prisma.taskComment.create({ data: { taskId, userId: user.id, content: `[Đề xuất chuyển giao] ${reason}` } });
    await this.audit.log({ actorId: user.id, action: 'task.transfer_request', entityType: 'task', entityId: taskId, taskId, after: { reason }, meta });
    await this.notifications.notify([acc.task.assignerId], { type: 'TASK_COMMENT', title: `${user.fullName} đề xuất chuyển giao ${acc.task.code}`, body: reason, taskId, actorId: user.id });
    return { ok: true };
  }

  // ---------- Trao đổi ----------
  async comments(user: AuthUser, taskId: string) {
    await this.access.load(user, taskId);
    const rows = await this.prisma.taskComment.findMany({ where: { taskId }, orderBy: { createdAt: 'asc' } });
    const names = await this.names(rows.map((r) => r.userId));
    return rows.map((r) => ({ ...r, content: r.deletedAt ? '' : r.content, userName: names.get(r.userId) }));
  }

  async addComment(user: AuthUser, taskId: string, dto: CommentDto, meta: RequestMeta) {
    const acc = await this.access.load(user, taskId);
    this.tasks.ensure(acc, 'comment', 'Bạn không thể bình luận công việc này');
    let documentId = dto.documentId;
    if (dto.parentId) {
      const p = await this.prisma.taskComment.findUnique({ where: { id: dto.parentId } });
      if (!p || p.taskId !== taskId) throw badRequest('Bình luận gốc không hợp lệ');
      documentId = p.documentId ?? undefined; // trả lời nằm cùng chỗ với bình luận gốc
    }
    const doc = documentId ? await this.prisma.document.findUnique({ where: { id: documentId } }) : null;
    if (documentId && (!doc || doc.taskId !== taskId || doc.deletedAt)) throw notFound('Không tìm thấy tài liệu');
    const c = await this.prisma.taskComment.create({ data: { taskId, userId: user.id, content: dto.content, parentId: dto.parentId, documentId } });
    await this.audit.log({ actorId: user.id, action: 'task.comment', entityType: 'comment', entityId: c.id, taskId, after: { content: dto.content, ...(doc ? { document: doc.title } : {}) }, meta });
    const rec = await this.tasks.recipients(taskId, ['OWNER', 'COLLABORATOR', 'SUPERVISOR', 'APPROVER'], true);
    if (doc) rec.push(doc.createdBy);
    await this.notifications.notify(rec, {
      type: 'TASK_COMMENT',
      title: doc ? `${user.fullName} góp ý tài liệu "${doc.title}" trong ${acc.task.code}` : `${user.fullName} bình luận trong ${acc.task.code}`,
      body: dto.content.slice(0, 200),
      taskId,
      actorId: user.id,
    });
    return { ...c, userName: user.fullName };
  }

  async editComment(user: AuthUser, taskId: string, commentId: string, content: string, meta: RequestMeta) {
    await this.access.load(user, taskId);
    const c = await this.prisma.taskComment.findUnique({ where: { id: commentId } });
    if (!c || c.taskId !== taskId || c.deletedAt) throw notFound('Không tìm thấy bình luận');
    if (c.userId !== user.id) throw forbidden('Chỉ được sửa bình luận của chính mình');
    const r = await this.prisma.taskComment.update({ where: { id: commentId }, data: { content, editedAt: new Date() } });
    await this.audit.log({ actorId: user.id, action: 'comment.update', entityType: 'comment', entityId: commentId, taskId, before: { content: c.content }, after: { content }, meta });
    return r;
  }

  async deleteComment(user: AuthUser, taskId: string, commentId: string, meta: RequestMeta) {
    const acc = await this.access.load(user, taskId);
    const c = await this.prisma.taskComment.findUnique({ where: { id: commentId } });
    if (!c || c.taskId !== taskId || c.deletedAt) throw notFound('Không tìm thấy bình luận');
    if (c.userId !== user.id && !acc.can.edit) throw forbidden('Chỉ được xóa bình luận của chính mình');
    await this.prisma.taskComment.update({ where: { id: commentId }, data: { deletedAt: new Date() } });
    await this.audit.log({ actorId: user.id, action: 'comment.delete', entityType: 'comment', entityId: commentId, taskId, before: { content: c.content }, meta });
    return { ok: true };
  }

  // ---------- Lịch sử ----------
  async history(user: AuthUser, taskId: string) {
    await this.access.load(user, taskId);
    const logs = await this.prisma.auditLog.findMany({ where: { taskId }, orderBy: { createdAt: 'desc' }, take: 500 });
    const names = await this.names(logs.map((l) => l.actorId).filter(Boolean) as string[]);
    return logs.map((l) => ({
      id: l.id.toString(),
      action: l.action,
      actorId: l.actorId,
      actorName: l.actorId ? names.get(l.actorId) : 'Hệ thống',
      before: l.beforeData,
      after: l.afterData,
      createdAt: l.createdAt,
    }));
  }

  async watch(user: AuthUser, taskId: string, on: boolean) {
    await this.access.load(user, taskId);
    if (on) await this.prisma.taskWatcher.upsert({ where: { taskId_userId: { taskId, userId: user.id } }, update: {}, create: { taskId, userId: user.id } });
    else await this.prisma.taskWatcher.deleteMany({ where: { taskId, userId: user.id } });
    return { watching: on };
  }

  private async names(ids: string[]) {
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, fullName: true } });
    return new Map(users.map((u) => [u.id, u.fullName]));
  }

  private async notifyStatus(user: AuthUser, t: { id: string; code: string; assignerId: string }, to: TaskStatus, title: string, body?: string) {
    const rec = await this.tasks.recipients(t.id, ['OWNER', 'COLLABORATOR', 'SUPERVISOR'], true);
    await this.notifications.notify(rec, { type: 'TASK_STATUS_CHANGED', title, body: body ?? `Trạng thái mới: ${STATUS_LABEL[to]}`, taskId: t.id, actorId: user.id });
  }
}
