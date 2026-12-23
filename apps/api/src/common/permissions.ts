/** Danh mục quyền chức năng. Phạm vi dữ liệu được xét riêng trong TaskScopeService. */
export const PERMISSIONS = {
  USER_MANAGE: { code: 'user.manage', module: 'users', description: 'Quản lý tài khoản người dùng' },
  USER_VIEW_ONLINE: { code: 'user.view_online', module: 'users', description: 'Xem danh sách người đang trực tuyến' },
  ROLE_MANAGE: { code: 'role.manage', module: 'roles', description: 'Quản lý vai trò và quyền' },
  ORG_MANAGE: { code: 'org.manage', module: 'org', description: 'Quản lý phòng ban, nhóm, chức vụ' },
  SETTINGS_MANAGE: { code: 'settings.manage', module: 'settings', description: 'Cấu hình hệ thống' },
  TASKTYPE_MANAGE: { code: 'tasktype.manage', module: 'task-config', description: 'Cấu hình loại công việc, quy trình, mức ưu tiên' },
  TASK_CREATE: { code: 'task.create', module: 'tasks', description: 'Tạo công việc' },
  TASK_ASSIGN_ANY: { code: 'task.assign.any', module: 'tasks', description: 'Giao việc cho bất kỳ ai' },
  TASK_ASSIGN_SCOPE: { code: 'task.assign', module: 'tasks', description: 'Giao việc cho nhân viên trong phạm vi quản lý' },
  TASK_VIEW_ALL: { code: 'task.view.all', module: 'tasks', description: 'Xem toàn bộ công việc' },
  TASK_EDIT_ANY: { code: 'task.edit.any', module: 'tasks', description: 'Sửa, hủy, tạm dừng mọi công việc' },
  TASK_DELETE: { code: 'task.delete', module: 'tasks', description: 'Xóa công việc' },
  TASK_TRANSFER: { code: 'task.transfer', module: 'tasks', description: 'Chuyển giao công việc trong phạm vi' },
  TASK_APPROVE_ANY: { code: 'task.approve.any', module: 'tasks', description: 'Phê duyệt thay mọi công việc' },
  TASK_REOPEN: { code: 'task.reopen', module: 'tasks', description: 'Mở lại công việc đã hoàn thành' },
  REPORT_VIEW: { code: 'report.view', module: 'reports', description: 'Xem báo cáo trong phạm vi' },
  REPORT_EXPORT: { code: 'report.export', module: 'reports', description: 'Xuất báo cáo Excel/PDF' },
  BUSINESS_VIEW: { code: 'business.view', module: 'reports', description: 'Xem thống kê kinh doanh (hàng hóa đã làm, đang làm, sẽ làm)' },
  AUDIT_VIEW_ALL: { code: 'audit.view.all', module: 'audit', description: 'Xem toàn bộ nhật ký' },
  BACKUP_MANAGE: { code: 'backup.manage', module: 'backup', description: 'Sao lưu và khôi phục dữ liệu' },
} as const;

export type PermissionCode = (typeof PERMISSIONS)[keyof typeof PERMISSIONS]['code'];
export const P = Object.fromEntries(Object.entries(PERMISSIONS).map(([k, v]) => [k, v.code])) as {
  [K in keyof typeof PERMISSIONS]: (typeof PERMISSIONS)[K]['code'];
};

export const ROLE_DEFAULTS: Record<string, { name: string; permissions: PermissionCode[] }> = {
  ADMIN: { name: 'Quản trị viên', permissions: Object.values(PERMISSIONS).map((p) => p.code) },
  MANAGER: {
    name: 'Lãnh đạo / Quản lý',
    permissions: [P.TASK_CREATE, P.TASK_ASSIGN_SCOPE, P.TASK_TRANSFER, P.REPORT_VIEW, P.REPORT_EXPORT, P.USER_VIEW_ONLINE],
  },
  EMPLOYEE: { name: 'Nhân viên', permissions: [] },
};
