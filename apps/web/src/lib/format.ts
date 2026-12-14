import { format, formatDistanceToNowStrict, isToday, isTomorrow } from 'date-fns';
import { vi } from 'date-fns/locale';
import type { OrderStage, TaskStatus } from './types';

export const STATUS: Record<TaskStatus, { label: string; tone: string; dot: string }> = {
  TODO: { label: 'Chờ tiếp nhận', tone: 'bg-ink-50 text-muted', dot: 'bg-muted' },
  IN_PROGRESS: { label: 'Đang thực hiện', tone: 'bg-sky-50 text-sky', dot: 'bg-sky' },
  PENDING_APPROVAL: { label: 'Chờ phê duyệt', tone: 'bg-amber-50 text-amber', dot: 'bg-amber' },
  COMPLETED: { label: 'Hoàn thành', tone: 'bg-jade-50 text-jade', dot: 'bg-jade' },
  REJECTED: { label: 'Từ chối nghiệm thu', tone: 'bg-seal-50 text-seal', dot: 'bg-seal' },
  ON_HOLD: { label: 'Tạm dừng', tone: 'bg-plum-50 text-plum', dot: 'bg-plum' },
  CANCELLED: { label: 'Đã hủy', tone: 'bg-ink-50 text-muted line-through', dot: 'bg-muted/60' },
};
/** Giai đoạn đơn hàng: sản xuất → kế toán xuất hóa đơn */
export const ORDER_STAGE: Record<OrderStage, { label: string; tone: string }> = {
  PRODUCTION: { label: 'Đang làm', tone: 'bg-sky-50 text-sky ring-sky/20' },
  AWAITING_INVOICE: { label: 'Chờ hóa đơn', tone: 'bg-amber-50 text-amber ring-amber/25' },
  INVOICED: { label: 'Đã xuất hóa đơn', tone: 'bg-jade-50 text-jade ring-jade/20' },
};

/** Các bước hóa đơn của một việc có khách hàng */
export type InvoiceStep = 'NO_DRAFT' | 'PENDING' | 'REJECTED' | 'READY' | 'DONE' | 'NOT_NEEDED';
export const INVOICE_STEP: Record<InvoiceStep, { label: string; tone: string }> = {
  NO_DRAFT: { label: 'Chờ hóa đơn nháp', tone: 'bg-amber-50 text-amber ring-amber/25' },
  PENDING: { label: 'Chờ duyệt nháp', tone: 'bg-amber-50 text-amber ring-amber/50' },
  REJECTED: { label: 'Cần sửa nháp', tone: 'bg-seal-50 text-seal ring-seal/30' },
  READY: { label: 'Sẵn sàng ký', tone: 'bg-sky-50 text-sky ring-sky/25' },
  DONE: { label: 'Đã xuất hóa đơn', tone: 'bg-jade-50 text-jade ring-jade/20' },
  NOT_NEEDED: { label: 'Không cần hóa đơn', tone: 'bg-ink-50 text-muted ring-line' },
};
type InvoiceLike = { orderStage?: OrderStage | null; hasDraftInvoice?: boolean; draftApprovedAt?: string | null; draftRejectedAt?: string | null; noInvoice?: boolean };
/** Bước hóa đơn hiện tại; null nếu việc chưa sang mục Hóa đơn */
export function invoiceStep(t: InvoiceLike): InvoiceStep | null {
  if (t.orderStage === 'INVOICED') return t.noInvoice ? 'NOT_NEEDED' : 'DONE';
  if (t.orderStage !== 'AWAITING_INVOICE') return null;
  if (!t.hasDraftInvoice) return 'NO_DRAFT';
  if (t.draftRejectedAt) return 'REJECTED';
  return t.draftApprovedAt ? 'READY' : 'PENDING';
}
/** Tên đơn hàng theo mẫu "Đơn hàng HTV 10/12/2026" */
export const orderTitle = (code: string, d = new Date()) => `Đơn hàng ${code} ${format(d, 'dd/MM/yyyy')}`;
export const OPEN: TaskStatus[] = ['TODO', 'IN_PROGRESS', 'PENDING_APPROVAL', 'ON_HOLD'];

export const fDate = (d?: string | Date | null) => (d ? format(new Date(d), 'dd/MM/yyyy', { locale: vi }) : '—');
export const fDateTime = (d?: string | Date | null) => (d ? format(new Date(d), 'HH:mm dd/MM/yyyy', { locale: vi }) : '—');
export const fRelative = (d: string | Date) => formatDistanceToNowStrict(new Date(d), { addSuffix: true, locale: vi });
export function fDue(d: string | Date) {
  const x = new Date(d);
  if (isToday(x)) return `Hôm nay ${format(x, 'HH:mm')}`;
  if (isTomorrow(x)) return `Ngày mai ${format(x, 'HH:mm')}`;
  return fDate(x);
}
export const fSize = (b: number) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`);
export const toLocalInput = (d?: string | Date | null) => {
  if (!d) return '';
  const x = new Date(d);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${pad(x.getHours())}:${pad(x.getMinutes())}`;
};
export const ACTION_LABEL: Record<string, string> = {
  'task.create': 'Tạo công việc',
  'task.assign': 'Giao việc',
  'task.update': 'Sửa nội dung',
  'task.status': 'Đổi trạng thái',
  'task.progress': 'Cập nhật tiến độ',
  'task.submit': 'Gửi phê duyệt',
  'task.approve': 'Phê duyệt',
  'task.reject': 'Từ chối nghiệm thu',
  'task.transfer': 'Chuyển giao',
  'task.transfer_request': 'Đề xuất chuyển giao',
  'task.comment': 'Bình luận',
  'task.delete': 'Xóa công việc',
  'comment.update': 'Sửa bình luận',
  'comment.delete': 'Xóa bình luận',
  'document.upload': 'Tải lên tài liệu',
  'document.download': 'Tải xuống tài liệu',
  'document.preview': 'Xem tài liệu',
  'document.delete': 'Xóa tài liệu',
  'order.handover': 'Chuyển kế toán xuất hóa đơn',
  'order.invoiced': 'Đã xuất hóa đơn',
  'order.undo_invoice': 'Hoàn tác xuất hóa đơn',
  'order.back_to_production': 'Đơn hàng quay lại sản xuất',
  'order.customer': 'Đổi khách hàng',
};
