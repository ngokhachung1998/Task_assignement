export const NOTIFICATION_TYPES = {
  TASK_ASSIGNED: 'Có công việc mới',
  TASK_UPDATED: 'Thay đổi nội dung công việc',
  TASK_STATUS_CHANGED: 'Thay đổi trạng thái',
  TASK_TRANSFERRED: 'Chuyển giao công việc',
  TASK_DUE_SOON: 'Sắp đến hạn',
  TASK_OVERDUE: 'Quá hạn',
  TASK_PROGRESS: 'Cập nhật tiến độ',
  TASK_SUBMITTED: 'Gửi phê duyệt',
  TASK_APPROVED: 'Được phê duyệt',
  TASK_REJECTED: 'Bị từ chối',
  TASK_COMMENT: 'Bình luận mới',
  ORDER_HANDOVER: 'Việc chờ làm hóa đơn',
  ORDER_DRAFT_UPLOADED: 'Hóa đơn nháp cần duyệt',
  ORDER_DRAFT_APPROVED: 'Hóa đơn nháp đã duyệt, có thể ký',
  ORDER_DRAFT_REJECTED: 'Hóa đơn nháp cần sửa',
  ORDER_INVOICED: 'Đã xuất hóa đơn',
  PASSWORD_RESET_REQUEST: 'Yêu cầu cấp lại mật khẩu',
} as const;
export type NotificationType = keyof typeof NOTIFICATION_TYPES;
export const EMAIL_DEFAULT_ON: NotificationType[] = ['TASK_ASSIGNED', 'TASK_DUE_SOON', 'TASK_OVERDUE', 'TASK_REJECTED', 'TASK_SUBMITTED', 'ORDER_HANDOVER', 'ORDER_DRAFT_UPLOADED', 'ORDER_DRAFT_APPROVED', 'ORDER_DRAFT_REJECTED'];
