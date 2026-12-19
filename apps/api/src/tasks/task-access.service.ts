import { Injectable } from '@nestjs/common';
import { Prisma, TaskStatus } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { notFound } from '../common/errors';
import { P } from '../common/permissions';
import { ScopeService } from '../common/scope.service';
import { PrismaService } from '../prisma/prisma.service';

export const taskAccessInclude = {
  participants: { select: { userId: true, role: true } },
  watchers: { select: { userId: true } },
} satisfies Prisma.TaskInclude;

export type TaskForAccess = Prisma.TaskGetPayload<{ include: typeof taskAccessInclude }>;

export const OPEN_STATUSES: TaskStatus[] = ['TODO', 'IN_PROGRESS', 'PENDING_APPROVAL', 'ON_HOLD'];

export interface TaskCan {
  view: boolean;
  edit: boolean;
  delete: boolean;
  accept: boolean;
  updateProgress: boolean;
  submit: boolean;
  withdraw: boolean;
  approve: boolean;
  approveOnBehalf: boolean;
  hold: boolean;
  resume: boolean;
  cancel: boolean;
  reopen: boolean;
  transfer: boolean;
  requestTransfer: boolean;
  comment: boolean;
  seeInternalNote: boolean;
  uploadAssignment: boolean;
  uploadExecution: boolean;
  uploadAcceptance: boolean;
  /** Bổ sung hồ sơ dưới một tài liệu đã có (ví dụ khi được góp ý "thiếu hợp đồng") */
  supplement: boolean;
  /** Đề nghị xuất hóa đơn: việc có khách hàng chưa xong, hoặc việc đã đánh dấu không cần hóa đơn (kể cả đã xong) */
  handoverProduction: boolean;
  /** Kế toán tải hóa đơn nháp */
  uploadDraftInvoice: boolean;
  /** Duyệt hóa đơn nháp: người giao, người chịu trách nhiệm hoặc kế toán trưởng */
  approveDraft: boolean;
  /** Yêu cầu kế toán sửa hóa đơn nháp (cùng những người được duyệt) */
  rejectDraft: boolean;
  /** Đơn hàng: kế toán xác nhận đã xuất hóa đơn / hoàn tác */
  invoice: boolean;
  undoInvoice: boolean;
  reportWrongInvoice: boolean;
}

export interface TaskAccess {
  task: TaskForAccess;
  isAssigner: boolean;
  isOwner: boolean;
  isCollaborator: boolean;
  isSupervisor: boolean;
  isApprover: boolean; // người phê duyệt của bước hiện tại
  isWatcher: boolean;
  isAccountant: boolean;
  manages: boolean; // quản lý theo phạm vi
  can: TaskCan;
}

/**
 * Chính sách quyền trên từng công việc - lớp kiểm tra thứ 3 (sau xác thực và quyền chức năng).
 * Mọi thao tác ghi đều đi qua đây ở Backend; Frontend chỉ dùng kết quả `can` để ẩn/hiện nút.
 */
@Injectable()
export class TaskAccessService {
  constructor(private prisma: PrismaService, private scope: ScopeService) {}

  async evaluate(user: AuthUser, task: TaskForAccess): Promise<TaskAccess> {
    const has = (role: string) => task.participants.some((p) => p.userId === user.id && p.role === role);
    const isAssigner = task.assignerId === user.id;
    const isOwner = has('OWNER');
    const isCollaborator = has('COLLABORATOR');
    const isSupervisor = has('SUPERVISOR');
    const isApproverAny = has('APPROVER');
    const isApprover = task.status === 'PENDING_APPROVAL' && task.currentApproverId === user.id;
    const isWatcher = task.watchers.some((w) => w.userId === user.id);
    const viewAll = user.permissions.has(P.TASK_VIEW_ALL);
    const editAny = user.permissions.has(P.TASK_EDIT_ANY);
    const involved = isAssigner || isOwner || isCollaborator || isSupervisor || isApproverAny || isWatcher;
    const manages = viewAll || (await this.scope.managesTask(user, task));
    const isAccountant = !!task.customerId && !!task.orderStage && (await this.scope.isAccountant(user));
    const atAccounting = task.orderStage === 'AWAITING_INVOICE' || task.orderStage === 'INVOICED';
    const view = !task.deletedAt && (viewAll || involved || manages || isAccountant);
    const s = task.status;
    const open = OPEN_STATUSES.includes(s);
    const worker = isOwner || isCollaborator;
    const controller = isAssigner || editAny || (manages && user.permissions.has(P.TASK_ASSIGN_SCOPE));
    // Đơn hàng đã chuyển kế toán: thành viên phòng kế toán được đẩy tài liệu thực hiện (hóa đơn, chứng từ...)
    const accountingWork = isAccountant && atAccounting && s !== 'CANCELLED';

    const draftReviewer =
      !!task.orderStage && (isAssigner || isOwner || editAny || (isAccountant && (await this.scope.chiefAccountantId()) === user.id));

    const can: TaskCan = {
      view,
      edit: view && open && (isAssigner || editAny),
      delete: view && user.permissions.has(P.TASK_DELETE),
      accept: view && s === 'TODO' && isOwner,
      updateProgress: view && s === 'IN_PROGRESS' && worker,
      submit: view && s === 'IN_PROGRESS' && isOwner,
      withdraw: view && s === 'PENDING_APPROVAL' && isOwner,
      approve: view && isApprover,
      approveOnBehalf: view && s === 'PENDING_APPROVAL' && !isApprover && user.permissions.has(P.TASK_APPROVE_ANY),
      hold: view && (s === 'TODO' || s === 'IN_PROGRESS') && controller,
      resume: view && s === 'ON_HOLD' && controller,
      cancel: view && open && (isAssigner || editAny),
      reopen: view && s === 'COMPLETED' && user.permissions.has(P.TASK_REOPEN),
      transfer:
        view && open && s !== 'PENDING_APPROVAL' &&
        (isAssigner || editAny || (manages && user.permissions.has(P.TASK_TRANSFER))),
      requestTransfer: view && open && isOwner && !isAssigner,
      comment: view,
      seeInternalNote: view && (isAssigner || editAny || viewAll || isApproverAny || manages),
      uploadAssignment: view && open && (isAssigner || editAny),
      uploadExecution: view && (((s === 'IN_PROGRESS' || s === 'TODO') && worker) || accountingWork),
      uploadAcceptance: view && ((s === 'IN_PROGRESS' && worker) || isApprover),
      supplement: view && ((open && (isAssigner || editAny || worker)) || accountingWork),
      handoverProduction:
        view && !task.parentTaskId && !!task.customerId && s !== 'CANCELLED' && (worker || controller) &&
        ((task.orderStage === 'PRODUCTION' && s !== 'COMPLETED') || !task.orderStage),
      uploadDraftInvoice: view && !!task.orderStage && task.orderStage !== 'INVOICED' && s !== 'CANCELLED' && (isAccountant || editAny),
      approveDraft: view && task.orderStage === 'AWAITING_INVOICE' && s !== 'CANCELLED' && !task.draftApprovedAt && !task.draftRejectedAt && draftReviewer,
      rejectDraft: view && task.orderStage === 'AWAITING_INVOICE' && s !== 'CANCELLED' && !task.draftRejectedAt && draftReviewer,
      invoice: view && task.orderStage === 'AWAITING_INVOICE' && s !== 'CANCELLED' && (isAccountant || editAny),
      undoInvoice: view && task.orderStage === 'INVOICED' && (isAccountant || editAny),
      // Hóa đơn đã ký bị sai: người duyệt nháp hoặc kế toán báo để làm lại
      reportWrongInvoice: view && task.orderStage === 'INVOICED' && !task.noInvoice && (draftReviewer || isAccountant || editAny),
    };
    return { task, isAssigner, isOwner, isCollaborator, isSupervisor, isApprover, isWatcher, isAccountant, manages, can };
  }

  /** Nạp công việc và kiểm tra quyền xem. Công việc ngoài phạm vi trả 404 để không lộ sự tồn tại. */
  async load(user: AuthUser, taskId: string, tx: Prisma.TransactionClient | PrismaService = this.prisma): Promise<TaskAccess> {
    const task = await tx.task.findUnique({ where: { id: taskId }, include: taskAccessInclude });
    if (!task || task.deletedAt) throw notFound('Không tìm thấy công việc');
    const access = await this.evaluate(user, task);
    if (!access.can.view) throw notFound('Không tìm thấy công việc');
    return access;
  }
}
