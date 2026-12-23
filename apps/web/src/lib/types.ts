export type OrderStage = 'PRODUCTION' | 'AWAITING_INVOICE' | 'INVOICED';
export interface CustomerLite { id: string; code: string; name: string; taxCode?: string | null }
export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'PENDING_APPROVAL' | 'COMPLETED' | 'REJECTED' | 'ON_HOLD' | 'CANCELLED';

export interface Me {
  id: string;
  username: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  department: { id: string; name: string } | null;
  position: { id: string; name: string } | null;
  roles: { code: string; name: string }[];
  permissions: string[];
  isManager: boolean;
  /** Thuộc phòng nhận đơn hàng để xuất hóa đơn */
  isAccountant: boolean;
  managedDepartments: { id: string; name: string }[];
  mustChangePassword: boolean;
  lastLoginAt: string | null;
}

export interface Priority { id: string; code: string; name: string; color: string; sortOrder: number }
export interface UserLite { id: string; fullName: string; username?: string; department?: { id: string; name: string } | null; position?: { name: string } | null }

export interface TaskListItem {
  id: string;
  code: string;
  title: string;
  status: TaskStatus;
  progressPercent: number;
  dueAt: string;
  assignedAt: string;
  completedAt: string | null;
  isRework: boolean;
  isOverdue: boolean;
  priority: Priority;
  taskType: { id: string; name: string };
  department: { id: string; name: string } | null;
  assigner: { id: string; fullName: string };
  customer: CustomerLite | null;
  orderStage: OrderStage | null;
  /** Đã có hóa đơn nháp */
  hasDraftInvoice?: boolean;
  draftApprovedAt?: string | null;
  draftRejectedAt?: string | null;
  invoiceNo?: string | null;
  invoiceDocumentId?: string | null;
  invoicedAt?: string | null;
  noInvoice?: boolean;
  productionDoneAt?: string | null;
  items?: { productId: string; parentProductId?: string; name: string; unit: string; quantity: number }[];
  participants: { userId: string; role: string; user: { id: string; fullName: string } }[];
  _count: { children: number; comments: number; documents: number };
}

export interface Paged<T> { items: T[]; total: number; page: number; pageSize: number; totalPages: number }

export const PERM = {
  USER_MANAGE: 'user.manage',
  USER_VIEW_ONLINE: 'user.view_online',
  ROLE_MANAGE: 'role.manage',
  ORG_MANAGE: 'org.manage',
  SETTINGS_MANAGE: 'settings.manage',
  TASKTYPE_MANAGE: 'tasktype.manage',
  TASK_CREATE: 'task.create',
  TASK_VIEW_ALL: 'task.view.all',
  REPORT_VIEW: 'report.view',
  REPORT_EXPORT: 'report.export',
  BUSINESS_VIEW: 'business.view',
  AUDIT_VIEW_ALL: 'audit.view.all',
  BACKUP_MANAGE: 'backup.manage',
  TASK_APPROVE_ANY: 'task.approve.any',
  TASK_EDIT_ANY: 'task.edit.any',
} as const;

export interface Customer extends CustomerLite {
  taxCode: string | null;
  address: string | null;
  representative: string | null;
  email: string | null;
  defaultTaskTypeId: string | null;
  defaultTaskType?: { id: string; name: string } | null;
  defaultOwnerId: string | null;
  defaultOwner?: { id: string; fullName: string } | null;
  defaultCollaboratorIds: string[];
  isActive: boolean;
  createdBy: string | null;
  orders: Record<OrderStage, number>;
}

export interface Product {
  id: string;
  name: string;
  model: string | null;
  unit: string;
  parentId: string | null;
  taskTypeIds: string[];
  sortOrder: number;
  isActive: boolean;
  accessories?: Product[];
}
export interface TaskItem { productId: string; parentProductId: string | null; name: string; model: string | null; unit: string; quantity: number; custom?: boolean }
