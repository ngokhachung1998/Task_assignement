/**
 * Kiểm thử API đầu-cuối trên database thật (DATABASE_URL trỏ tới database kiểm thử).
 * Chạy: npm run test:e2e  (script tự tạo lại database tms_test)
 */
import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import request from 'supertest';
import { seedBase, seedDemo } from '../prisma/seed';
import { createApp } from '../src/main';
import { SchedulerService } from '../src/tasks/scheduler.service';

jest.setTimeout(120000);

let app: INestApplication;
let http: any;
const prisma = new PrismaClient();
const tokens: Record<string, string> = {};
const ids: Record<string, string> = {};
const future = (days: number) => new Date(Date.now() + days * 86400000).toISOString();

async function login(username: string, password = 'Demo@123') {
  const r = await request(http).post('/api/v1/auth/login').send({ username, password });
  expect(r.status).toBe(200);
  return r.body.accessToken as string;
}
const as = (who: string) => ({
  get: (url: string) => request(http).get(`/api/v1${url}`).set('Authorization', `Bearer ${tokens[who]}`),
  post: (url: string, body?: object) => request(http).post(`/api/v1${url}`).set('Authorization', `Bearer ${tokens[who]}`).send(body ?? {}),
  put: (url: string, body?: object) => request(http).put(`/api/v1${url}`).set('Authorization', `Bearer ${tokens[who]}`).send(body ?? {}),
  del: (url: string) => request(http).delete(`/api/v1${url}`).set('Authorization', `Bearer ${tokens[who]}`),
});

beforeAll(async () => {
  process.env.DISABLE_SCHEDULER = 'true';
  process.env.STORAGE_DIR = await fs.mkdtemp(path.join(os.tmpdir(), 'tms-storage-'));
  await seedBase();
  await seedDemo();
  // Loại công việc dùng riêng cho kiểm thử (một cấp, có báo cáo bắt buộc, phê duyệt hai cấp)
  const wf = Object.fromEntries((await prisma.approvalWorkflow.findMany()).map((w) => [w.name, w.id]));
  await prisma.taskType.create({ data: { code: 'THUONG_XUYEN', name: 'Công việc thường xuyên', workflowId: wf['Người giao việc phê duyệt'] } });
  await prisma.taskType.create({
    data: { code: 'CAN_BAO_CAO', name: 'Công việc cần báo cáo', requiresProgressReport: true, workflowId: wf['Người giao việc phê duyệt'], requiredDocuments: { create: [{ category: 'ACCEPTANCE', name: 'Báo cáo kết quả thực hiện', isRequired: true }] } },
  });
  await prisma.taskType.create({ data: { code: 'DUYET_NHIEU_CAP', name: 'Công việc cần phê duyệt nhiều cấp', workflowId: wf['Hai cấp: trưởng phòng và người giao'] } });
  // tài khoản admin seed bắt buộc đổi mật khẩu nhưng vẫn đăng nhập được
  app = await createApp();
  await app.init();
  http = app.getHttpServer();
  tokens.admin = await login('admin', 'Admin@123');
  for (const u of ['giamdoc', 'tp.kinhdoanh', 'tp.ketoan', 'nv.nam', 'nv.linh', 'nv.lan']) tokens[u] = await login(u);
  for (const u of await prisma.user.findMany()) ids[u.username] = u.id;
  for (const d of await prisma.department.findMany()) ids[d.code] = d.id;
  for (const t of await prisma.taskType.findMany()) ids[`type:${t.code}`] = t.id;
  for (const c of ['THUONG_XUYEN', 'CAN_BAO_CAO', 'DUYET_NHIEU_CAP']) ids[c] = ids[`type:${c}`];
  for (const p of await prisma.priority.findMany()) ids[p.code] = p.id;
});

afterAll(async () => {
  await app?.close();
  await prisma.$disconnect();
});

const baseTask = (over: Record<string, unknown> = {}) => ({
  title: 'Lập báo cáo doanh số quý',
  taskTypeId: ids.THUONG_XUYEN,
  priorityId: ids.HIGH,
  description: 'Tổng hợp doanh số',
  dueAt: future(5),
  assignMode: 'SHARED',
  targets: [{ type: 'USER', id: ids['nv.nam'] }],
  ...over,
});

describe('Đăng nhập và phiên', () => {
  it('sai mật khẩu trả 401 và ghi lịch sử đăng nhập', async () => {
    const r = await request(http).post('/api/v1/auth/login').send({ username: 'nv.linh', password: 'sai' });
    expect(r.status).toBe(401);
    expect(r.body.code).toBe('INVALID_CREDENTIALS');
    const h = await prisma.loginHistory.findFirst({ where: { usernameAttempt: 'nv.linh', success: false } });
    expect(h).toBeTruthy();
  });

  it('khóa tạm thời sau 5 lần sai', async () => {
    for (let i = 0; i < 5; i++) await request(http).post('/api/v1/auth/login').send({ username: 'nv.duc', password: 'sai' });
    const r = await request(http).post('/api/v1/auth/login').send({ username: 'nv.duc', password: 'Demo@123' });
    expect(r.status).toBe(401);
    expect(r.body.code).toBe('TEMP_LOCKED');
    await prisma.user.update({ where: { username: 'nv.duc' }, data: { lockedUntil: null } });
  });

  it('không có token thì 401', async () => {
    const r = await request(http).get('/api/v1/tasks');
    expect(r.status).toBe(401);
  });

  it('refresh token xoay vòng qua cookie httpOnly, token cũ bị vô hiệu', async () => {
    const r = await request(http).post('/api/v1/auth/login').send({ username: 'nv.lan', password: 'Demo@123', rememberMe: true });
    const cookie = r.headers['set-cookie'][0] as string;
    expect(cookie).toMatch(/HttpOnly/);
    const r2 = await request(http).post('/api/v1/auth/refresh').set('Cookie', cookie.split(';')[0]);
    expect(r2.status).toBe(200);
    const r3 = await request(http).post('/api/v1/auth/refresh').set('Cookie', cookie.split(';')[0]);
    expect(r3.status).toBe(401);
  });

  it('khóa tài khoản thì token hiện tại mất hiệu lực ngay', async () => {
    const t = await login('nv.minh');
    expect((await as('admin').post(`/users/${ids['nv.minh']}/status`, { accountStatus: 'LOCKED' })).status).toBe(200);
    const r = await request(http).get('/api/v1/auth/me').set('Authorization', `Bearer ${t}`);
    expect(r.status).toBe(401);
    await as('admin').post(`/users/${ids['nv.minh']}/status`, { accountStatus: 'ACTIVE' });
  });

  it('quên mật khẩu khi chưa có SMTP: tạo yêu cầu cho quản trị viên', async () => {
    const r = await request(http).post('/api/v1/auth/forgot-password').send({ username: 'nv.hoa', note: 'Quên mật khẩu' });
    expect(r.status).toBe(200);
    expect(r.body.message).toMatch(/quản trị viên/);
    const reqs = await as('admin').get('/users/password-reset-requests');
    expect(reqs.body.some((x: any) => x.username === 'nv.hoa')).toBe(true);
    const reset = await as('admin').post(`/users/${ids['nv.hoa']}/reset-password`);
    expect(reset.body.temporaryPassword).toBeTruthy();
    const t = await login('nv.hoa', reset.body.temporaryPassword);
    const me = await request(http).get('/api/v1/auth/me').set('Authorization', `Bearer ${t}`);
    expect(me.body.mustChangePassword).toBe(true);
  });
});

describe('Phân quyền chức năng', () => {
  it('nhân viên không được quản lý người dùng, cấu hình, nhật ký', async () => {
    expect((await as('nv.nam').get('/users')).status).toBe(403);
    expect((await as('nv.nam').put('/settings/smtp', { host: 'x' })).status).toBe(403);
    expect((await as('nv.nam').get('/audit-logs')).status).toBe(403);
    expect((await as('nv.nam').post('/roles', { code: 'X', name: 'X', permissions: [] })).status).toBe(403);
  });

  it('nhân viên không được tạo công việc', async () => {
    const r = await as('nv.nam').post('/tasks', baseTask());
    expect(r.status).toBe(403);
  });

  it('trưởng phòng không được giao việc cho nhân viên phòng khác', async () => {
    const r = await as('tp.kinhdoanh').post('/tasks', baseTask({ targets: [{ type: 'USER', id: ids['nv.lan'] }] }));
    expect(r.status).toBe(403);
  });

  it('admin cấu hình SMTP, mật khẩu được che khi đọc lại', async () => {
    const r = await as('admin').put('/settings/smtp', { host: 'smtp.example.com', port: 587, password: 'secret', fromEmail: 'noreply@example.com', enabled: false });
    expect(r.status).toBe(200);
    const all = await as('admin').get('/settings');
    expect(all.body.smtp.password).toBe('********');
    expect(all.body.smtp.host).toBe('smtp.example.com');
  });
});

describe('Giao việc và quy trình phê duyệt', () => {
  let taskId: string;

  it('trưởng phòng giao việc cho nhân viên trong phòng, có mã tự động và thông báo', async () => {
    const r = await as('tp.kinhdoanh').post('/tasks', baseTask({ collaboratorIds: [ids['nv.linh']], internalNote: 'Ghi chú nội bộ' }));
    expect(r.status).toBe(201);
    expect(r.body.code).toMatch(/^CV-\d{4}-\d{6}$/);
    expect(r.body.status).toBe('TODO');
    taskId = r.body.id;
    const n = await prisma.notification.findFirst({ where: { recipientId: ids['nv.nam'], taskId, type: 'TASK_ASSIGNED' } });
    expect(n).toBeTruthy();
    const rem = await prisma.scheduledReminder.count({ where: { taskId } });
    expect(rem).toBeGreaterThan(0);
  });

  it('nhân viên ngoài công việc không xem được (404)', async () => {
    expect((await as('nv.lan').get(`/tasks/${taskId}`)).status).toBe(404);
    expect((await as('tp.ketoan').get(`/tasks/${taskId}`)).status).toBe(404);
    const list = await as('nv.lan').get('/tasks?view=all');
    expect(list.body.items.find((t: any) => t.id === taskId)).toBeUndefined();
  });

  it('cấp trên của trưởng phòng (giám đốc) xem được theo phạm vi phòng ban con', async () => {
    expect((await as('giamdoc').get(`/tasks/${taskId}`)).status).toBe(200);
  });

  it('nhân viên không thấy ghi chú nội bộ, người giao thấy', async () => {
    const e = await as('nv.nam').get(`/tasks/${taskId}`);
    expect(e.body.internalNote).toBeUndefined();
    const m = await as('tp.kinhdoanh').get(`/tasks/${taskId}`);
    expect(m.body.internalNote).toBe('Ghi chú nội bộ');
  });

  it('người phối hợp không được tiếp nhận hoặc gửi phê duyệt', async () => {
    expect((await as('nv.linh').post(`/tasks/${taskId}/accept`)).status).toBe(403);
  });

  it('nhân viên không được tự chuyển sang Hoàn thành', async () => {
    await as('nv.nam').post(`/tasks/${taskId}/accept`).expect(200);
    expect((await as('nv.nam').post(`/tasks/${taskId}/approve`, {})).status).toBe(403);
  });

  it('cập nhật tiến độ có đính kèm, lưu lịch sử', async () => {
    const up = await request(http)
      .post(`/api/v1/tasks/${taskId}/documents`)
      .set('Authorization', `Bearer ${tokens['nv.nam']}`)
      .field('category', 'EXECUTION')
      .attach('file', Buffer.from('%PDF-1.4\n%âãÏÓ\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF'), 'tien-do.pdf');
    expect(up.status).toBe(201);
    const r = await as('nv.nam').post(`/tasks/${taskId}/progress`, { percent: 60, content: 'Đã tổng hợp 2/3 khu vực', difficulties: 'Thiếu số liệu miền Nam', attachmentVersionIds: [up.body.versionId] });
    expect(r.status).toBe(201);
    expect(r.body.progressPercent).toBe(60);
    const list = await as('tp.kinhdoanh').get(`/tasks/${taskId}/progress`);
    expect(list.body[0].attachments).toHaveLength(1);
  });

  it('từ chối tệp giả mạo định dạng và tệp không được phép', async () => {
    const fake = await request(http).post(`/api/v1/tasks/${taskId}/documents`).set('Authorization', `Bearer ${tokens['nv.nam']}`).field('category', 'EXECUTION').attach('file', Buffer.from('MZ fake exe content'), 'bao-cao.pdf');
    expect(fake.status).toBe(400);
    const exe = await request(http).post(`/api/v1/tasks/${taskId}/documents`).set('Authorization', `Bearer ${tokens['nv.nam']}`).field('category', 'EXECUTION').attach('file', Buffer.from('abc'), 'virus.exe');
    expect(exe.status).toBe(400);
  });

  it('người ngoài không tải được tài liệu của công việc', async () => {
    const docs = await as('nv.nam').get(`/tasks/${taskId}/documents`);
    const vid = docs.body[0].versions[0].id;
    expect((await as('nv.lan').get(`/documents/versions/${vid}/download`)).status).toBe(404);
    expect((await as('tp.kinhdoanh').get(`/documents/versions/${vid}/download`)).status).toBe(200);
  });

  it('gửi phê duyệt -> từ chối bắt buộc lý do -> quay lại Đang thực hiện', async () => {
    await as('nv.nam').post(`/tasks/${taskId}/submit`, { summary: 'Đã hoàn thành báo cáo' }).expect(200);
    const t = await as('tp.kinhdoanh').get(`/tasks/${taskId}`);
    expect(t.body.status).toBe('PENDING_APPROVAL');
    expect(t.body.can.approve).toBe(true);
    expect((await as('tp.kinhdoanh').post(`/tasks/${taskId}/reject`, { reason: '' })).status).toBe(400);
    const rej = await as('tp.kinhdoanh').post(`/tasks/${taskId}/reject`, { reason: 'Thiếu số liệu miền Nam' });
    expect(rej.status).toBe(200);
    expect(rej.body.status).toBe('IN_PROGRESS');
    expect(rej.body.isRework).toBe(true);
    const hist = await prisma.taskStatusHistory.findMany({ where: { taskId }, orderBy: { createdAt: 'asc' } });
    expect(hist.map((h) => h.toStatus)).toEqual(['TODO', 'IN_PROGRESS', 'PENDING_APPROVAL', 'REJECTED', 'IN_PROGRESS']);
    const n = await prisma.notification.findFirst({ where: { recipientId: ids['nv.nam'], taskId, type: 'TASK_REJECTED' } });
    expect(n?.body).toMatch(/Thiếu số liệu/);
  });

  it('nộp lại lần 2 -> phê duyệt -> Hoàn thành, lưu đủ lịch sử các lần nộp', async () => {
    await as('nv.nam').post(`/tasks/${taskId}/submit`, { summary: 'Đã bổ sung miền Nam' }).expect(200);
    const ok = await as('tp.kinhdoanh').post(`/tasks/${taskId}/approve`, { comment: 'Đạt' });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('COMPLETED');
    expect(ok.body.progressPercent).toBe(100);
    expect(ok.body.submissions).toHaveLength(2);
    expect(ok.body.submissions[1].status).toBe('REJECTED');
    expect(ok.body.submissions[0].status).toBe('APPROVED');
  });

  it('không ai sửa được công việc đã hoàn thành; chỉ admin mở lại', async () => {
    const t = await as('tp.kinhdoanh').get(`/tasks/${taskId}`);
    expect((await as('tp.kinhdoanh').put(`/tasks/${taskId}`, { rowVersion: t.body.rowVersion, title: 'Đổi tên' })).status).toBe(403);
    expect((await as('tp.kinhdoanh').post(`/tasks/${taskId}/reopen`, { reason: 'Mở lại' })).status).toBe(403);
    expect((await as('admin').post(`/tasks/${taskId}/reopen`, { reason: 'Cần chỉnh số liệu' })).status).toBe(200);
  });

  it('nhật ký không thể sửa hoặc xóa ở mức database', async () => {
    await expect(prisma.auditLog.deleteMany({ where: { taskId } })).rejects.toThrow();
    await expect(prisma.$executeRawUnsafe('UPDATE audit_logs SET action = $1', 'x')).rejects.toThrow();
  });

  it('lịch sử công việc ghi nhận ai làm gì', async () => {
    const h = await as('tp.kinhdoanh').get(`/tasks/${taskId}/history`);
    const actions = h.body.map((x: any) => x.action);
    for (const a of ['task.create', 'task.assign', 'task.progress', 'document.upload', 'task.submit', 'task.reject', 'task.approve', 'task.status']) expect(actions).toContain(a);
  });
});

describe('Phê duyệt nhiều cấp, chuyển giao, tạm dừng, sửa đồng thời', () => {
  it('quy trình 2 cấp: trưởng phòng kiểm tra rồi người giao phê duyệt', async () => {
    const r = await as('giamdoc').post('/tasks', baseTask({ taskTypeId: ids.DUYET_NHIEU_CAP, targets: [{ type: 'USER', id: ids['nv.linh'] }] }));
    expect(r.status).toBe(201);
    const id = r.body.id;
    expect(r.body.approvalSteps.map((s: any) => s.approverId)).toEqual([ids['tp.kinhdoanh'], ids.giamdoc]);
    await as('nv.linh').post(`/tasks/${id}/accept`).expect(200);
    await as('nv.linh').post(`/tasks/${id}/submit`, { summary: 'Xong' }).expect(200);
    expect((await as('giamdoc').post(`/tasks/${id}/approve`, {})).status).toBe(403); // chưa tới bước của giám đốc
    const s1 = await as('tp.kinhdoanh').post(`/tasks/${id}/approve`, {});
    expect(s1.body.status).toBe('PENDING_APPROVAL');
    expect(s1.body.currentApprovalStep).toBe(2);
    const s2 = await as('giamdoc').post(`/tasks/${id}/approve`, {});
    expect(s2.body.status).toBe('COMPLETED');
  });

  it('giao cho phòng ban: trưởng phòng là người chịu trách nhiệm chính', async () => {
    const r = await as('admin').post('/tasks', baseTask({ targets: [{ type: 'DEPARTMENT', id: ids.KT }] }));
    expect(r.status).toBe(201);
    const owner = r.body.participants.find((p: any) => p.role === 'OWNER');
    expect(owner.userId).toBe(ids['tp.ketoan']);
    expect(r.body.departmentId).toBe(ids.KT);
  });

  it('giao riêng cho từng người: tạo công việc cha và công việc con', async () => {
    const r = await as('tp.kinhdoanh').post('/tasks', baseTask({ assignMode: 'SPLIT', targets: [{ type: 'USER', id: ids['nv.nam'] }, { type: 'USER', id: ids['nv.linh'] }] }));
    expect(r.status).toBe(201);
    expect(r.body.children).toHaveLength(2);
  });

  it('chuyển giao, tạm dừng và tiếp tục; sửa đồng thời bị chặn', async () => {
    const r = await as('tp.kinhdoanh').post('/tasks', baseTask());
    const id = r.body.id;
    const tr = await as('tp.kinhdoanh').post(`/tasks/${id}/transfer`, { toUserId: ids['nv.linh'], reason: 'Nam đi công tác' });
    expect(tr.status).toBe(200);
    expect(tr.body.participants.find((p: any) => p.role === 'OWNER').userId).toBe(ids['nv.linh']);
    expect((await as('nv.nam').get(`/tasks/${id}`)).status).toBe(404);
    expect((await as('nv.linh').post(`/tasks/${id}/hold`, { reason: 'x tạm dừng' })).status).toBe(403);
    await as('tp.kinhdoanh').post(`/tasks/${id}/hold`, { reason: 'Chờ ngân sách' }).expect(200);
    const res = await as('tp.kinhdoanh').post(`/tasks/${id}/resume`, {});
    expect(res.body.status).toBe('TODO');
    const v = res.body.rowVersion;
    await as('tp.kinhdoanh').put(`/tasks/${id}`, { rowVersion: v, title: 'Bản sửa 1' }).expect(200);
    const stale = await as('tp.kinhdoanh').put(`/tasks/${id}`, { rowVersion: v, title: 'Bản sửa 2' });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('STALE_VERSION');
  });

  it('loại công việc có tài liệu bắt buộc: chặn gửi phê duyệt khi thiếu', async () => {
    const r = await as('tp.kinhdoanh').post('/tasks', baseTask({ taskTypeId: ids.CAN_BAO_CAO }));
    const id = r.body.id;
    await as('nv.nam').post(`/tasks/${id}/accept`).expect(200);
    await as('nv.nam').post(`/tasks/${id}/progress`, { percent: 90, content: 'Gần xong' }).expect(201);
    const s = await as('nv.nam').post(`/tasks/${id}/submit`, { summary: 'Xong' });
    expect(s.status).toBe(400);
    expect(s.body.code).toBe('MISSING_DOCUMENTS');
    const reqDoc = r.body.taskType.requiredDocuments[0];
    await request(http)
      .post(`/api/v1/tasks/${id}/documents`)
      .set('Authorization', `Bearer ${tokens['nv.nam']}`)
      .field('category', 'ACCEPTANCE')
      .field('requirementId', reqDoc.id)
      .attach('file', Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF'), 'bao-cao-ket-qua.pdf')
      .expect(201);
    await as('nv.nam').post(`/tasks/${id}/submit`, { summary: 'Xong' }).expect(200);
    const docs = await as('nv.nam').get(`/tasks/${id}/documents`);
    const acc = docs.body.find((d: any) => d.category === 'ACCEPTANCE');
    expect(acc.versions[0].locked).toBe(true);
    expect((await as('nv.nam').del(`/documents/${acc.id}`)).status).toBe(403);
  });
});

describe('Dashboard, báo cáo, nhắc việc', () => {
  it('dashboard theo vai trò: nhân viên chỉ thấy số liệu của mình', async () => {
    const adminDash = await as('admin').get('/dashboard/overview');
    const empDash = await as('nv.lan').get('/dashboard/overview');
    expect(adminDash.body.scope).toBe('all');
    expect(empDash.body.summary.total).toBeLessThan(adminDash.body.summary.total);
    const personal = await as('nv.nam').get('/dashboard/personal');
    expect(personal.status).toBe(200);
    expect(personal.body.summary.total).toBeGreaterThan(0);
  });

  it('báo cáo theo nhân viên và xuất Excel, PDF', async () => {
    const r = await as('tp.kinhdoanh').get('/reports/tasks?period=year&groupBy=employee');
    expect(r.status).toBe(200);
    expect(r.body.summary.total).toBeGreaterThan(0);
    const x = await as('tp.kinhdoanh').get('/reports/tasks/export?period=year&format=xlsx').buffer(true);
    expect(x.status).toBe(200);
    expect(x.headers['content-type']).toMatch(/spreadsheetml/);
    const p = await as('admin').get('/reports/tasks/export?period=year&format=pdf').buffer(true);
    expect(p.status).toBe(200);
    expect(p.headers['content-type']).toBe('application/pdf');
  });

  it('gửi nhắc việc đến hạn và cảnh báo quá hạn', async () => {
    const r = await as('tp.kinhdoanh').post('/tasks', baseTask({ dueAt: future(0.5), reminderDays: [0] }));
    const id = r.body.id;
    const sched = app.get(SchedulerService);
    await prisma.scheduledReminder.updateMany({ where: { taskId: id }, data: { remindAt: new Date(Date.now() - 1000) } });
    await sched.sendDueReminders();
    expect(await prisma.notification.count({ where: { taskId: id, type: 'TASK_DUE_SOON' } })).toBeGreaterThan(0);
    await prisma.$executeRaw`UPDATE tasks SET due_at = now() - interval '2 days', start_date = NULL WHERE id = ${id}::uuid`;
    await sched.overdueDaily(new Date(), true);
    expect(await prisma.notification.count({ where: { taskId: id, type: 'TASK_OVERDUE' } })).toBeGreaterThan(0);
    const before = await prisma.notification.count({ where: { taskId: id, type: 'TASK_OVERDUE' } });
    await sched.overdueDaily(new Date(), true); // không gửi trùng trong ngày
    expect(await prisma.notification.count({ where: { taskId: id, type: 'TASK_OVERDUE' } })).toBe(before);
  });

  it('thông báo: đếm chưa đọc và đánh dấu đã đọc', async () => {
    const c = await as('nv.nam').get('/notifications/unread-count');
    expect(c.body.unread).toBeGreaterThan(0);
    await as('nv.nam').post('/notifications/read-all').expect(200);
    expect((await as('nv.nam').get('/notifications/unread-count')).body.unread).toBe(0);
  });
});

describe('Người trực tuyến và logo đơn vị', () => {
  it('nhân viên không có quyền xem người trực tuyến, quản lý và quản trị viên thì có', async () => {
    expect((await as('nv.nam').get('/presence/online')).status).toBe(403);
    const r = await as('admin').get('/presence/online');
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.items)).toBe(true);
    expect((await as('tp.kinhdoanh').get('/presence/online')).status).toBe(200);
  });

  it('logo công khai; chỉ nhận ảnh thật; thông tin đơn vị mặc định có mã số thuế', async () => {
    const up = (who: string) => request(http).post('/api/v1/settings/logo').set('Authorization', `Bearer ${tokens[who]}`);
    const pub = await request(http).get('/api/v1/settings/logo');
    expect(pub.status).toBe(200);
    expect(pub.headers['content-type']).toContain('image/');
    const fake = await up('admin').attach('file', Buffer.from('không phải ảnh'), 'logo.png');
    expect(fake.status).toBe(400);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    expect((await up('nv.nam').attach('file', png, 'logo.png')).status).toBe(403);
    const ok = await up('admin').attach('file', png, 'logo.png');
    expect(ok.status).toBe(201);
    expect(ok.body.logoUrl).toContain('/api/v1/settings/logo?v=');
    expect((await request(http).get('/api/v1/settings/logo')).headers['content-type']).toBe('image/png');
    const info = await request(http).get('/api/v1/settings/public');
    expect(info.body.org.taxCode).toBe('0109369980');
  });

  it('ảnh đại diện: tự đổi của mình, không đổi được của người khác (trừ người quản lý tài khoản), chỉ nhận ảnh thật', async () => {
    const up = (who: string, id: string) => request(http).post(`/api/v1/avatars/${id}`).set('Authorization', `Bearer ${tokens[who]}`);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    expect((await up('nv.nam', 'me').attach('file', Buffer.from('<svg onload=alert(1)>'), 'a.png')).status).toBe(400);
    const mine = await up('nv.nam', 'me').attach('file', png, 'a.png');
    expect(mine.status).toBe(201);
    expect(mine.body.userId).toBe(ids['nv.nam']);
    expect((await up('nv.nam', ids['nv.linh']).attach('file', png, 'a.png')).status).toBe(403);
    expect((await up('admin', ids['nv.linh']).attach('file', png, 'a.png')).status).toBe(201);
    const list = await as('nv.lan').get('/avatars');
    expect(list.body[ids['nv.nam']]).toBe(mine.body.version);
    const img = await request(http).get(`/api/v1/avatars/${ids['nv.nam']}`);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect((await as('nv.nam').del('/avatars/me')).status).toBe(200);
    expect((await request(http).get(`/api/v1/avatars/${ids['nv.nam']}`)).status).toBe(404);
    expect((await request(http).get('/api/v1/avatars/..%2F..%2Fetc')).status).toBe(404);
  });
});

describe('Nhóm và loại công việc 2 cấp', () => {
  const base = { requiresProgressReport: false, isRecurring: false, allowCustomApprover: true, isActive: true, fields: [], requiredDocuments: [] };
  it('có sẵn 10 nhóm mặc định kèm loại con; chỉ chọn được loại chi tiết; lọc theo nhóm gồm cả loại con', async () => {
    const all = (await as('admin').get('/config/task-types?all=1')).body as any[];
    const groups = all.filter((t) => !t.parentId && ['SX', 'MS', 'CT', 'HOP', 'HTKH', 'KT', 'HCNS', 'TC', 'KD', 'KH'].includes(t.code));
    expect(groups).toHaveLength(10);
    const kd = all.find((t) => t.code === 'KD');
    expect(kd.selectable).toBe(false);
    expect(all.find((t) => t.code === 'KD_BG').parentId).toBe(kd.id);
    // giao việc vào nhóm có loại con -> từ chối
    const task = baseTask({ title: 'Báo giá khách A', targets: [{ type: 'USER', id: ids['nv.nam'] }] });
    expect((await as('tp.kinhdoanh').post('/tasks', { ...task, taskTypeId: kd.id })).status).toBe(400);
    const ok = await as('tp.kinhdoanh').post('/tasks', { ...task, taskTypeId: ids['type:KD_BG'] });
    expect(ok.status).toBe(201);
    const byGroup = await as('tp.kinhdoanh').get(`/tasks?view=created&taskTypeId=${kd.id}`);
    expect(byGroup.body.items.some((t: any) => t.title === 'Báo giá khách A')).toBe(true);
    const rep = await as('admin').get('/reports/tasks?groupBy=taskGroup');
    expect(rep.status).toBe(200);
    expect(JSON.stringify(rep.body)).toContain('Kinh doanh');
  });

  it('mã không đổi được; tối đa 2 cấp; nhóm còn loại con hoặc loại đã dùng thì không xóa được; ngừng dùng nhóm ẩn cả loại con', async () => {
    const g = await as('admin').post('/config/task-types', { ...base, code: 'NHOM_THU', name: 'Nhóm thử' });
    expect(g.status).toBe(201);
    const c = await as('admin').post('/config/task-types', { ...base, code: 'NHOM_THU_CON', name: 'Loại con', parentId: g.body.id, departmentIds: [ids.KD] });
    expect(c.status).toBe(201);
    expect((await as('admin').post('/config/task-types', { ...base, code: 'CHAU', name: 'Cấp 3', parentId: c.body.id })).status).toBe(400);
    expect((await as('admin').put(`/config/task-types/${c.body.id}`, { ...base, code: 'DOI_MA', name: 'Loại con', parentId: g.body.id })).status).toBe(400);
    expect((await as('admin').del(`/config/task-types/${g.body.id}`)).status).toBe(409);
    const list = (await as('nv.nam').get('/config/task-types')).body as any[];
    expect(list.find((t) => t.id === c.body.id).departmentIds).toEqual([ids.KD]);
    expect((await as('admin').put(`/config/task-types/${g.body.id}`, { ...base, code: 'NHOM_THU', name: 'Nhóm thử', isActive: false })).status).toBe(200);
    const after = (await as('nv.nam').get('/config/task-types')).body as any[];
    expect(after.some((t) => t.id === c.body.id || t.id === g.body.id)).toBe(false);
  });
});

describe('Tin nhắn mã hóa đầu-cuối', () => {
  const fakeKey = (keyId: string) => ({ keyId, publicKey: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' }, wrappedPrivateKey: 'wrapped', salt: 'salt', iv: 'iv' });
  const wrap = (userId: string, keyId: string) => ({ userId, keyId, wrappedKey: 'bản-mã-khóa', iv: 'iv', ephemeralPublicKey: { kty: 'EC' } });
  const K = { nam: '11111111-1111-4111-8111-111111111111', linh: '22222222-2222-4222-8222-222222222222', kd: '33333333-3333-4333-8333-333333333333' };
  let direct = '';
  let group = '';

  it('trò chuyện riêng: tạo một lần, máy chủ chỉ lưu bản mã, người ngoài kể cả quản trị viên không xem được', async () => {
    expect((await as('nv.nam').put('/chat/keys/me', fakeKey(K.nam))).status).toBe(200);
    expect((await as('nv.linh').put('/chat/keys/me', fakeKey(K.linh))).status).toBe(200);
    // thiếu khóa cho người nhận -> từ chối
    const bad = await as('nv.nam').post('/chat/rooms', { type: 'DIRECT', memberIds: [ids['nv.linh']], keys: [wrap(ids['nv.nam'], K.nam)] });
    expect(bad.status).toBe(409);
    const r = await as('nv.nam').post('/chat/rooms', { type: 'DIRECT', memberIds: [ids['nv.linh']], keys: [wrap(ids['nv.nam'], K.nam), wrap(ids['nv.linh'], K.linh)] });
    expect(r.status).toBe(201);
    direct = r.body.id;
    const again = await as('nv.linh').post('/chat/rooms', { type: 'DIRECT', memberIds: [ids['nv.nam']], keys: [] });
    expect(again.body).toEqual({ id: direct, existed: true });
    const m = await as('nv.nam').post(`/chat/rooms/${direct}/messages`, { keyVersion: 1, iv: 'abc', ciphertext: 'BAN_MA_KHONG_DOC_DUOC' });
    expect(m.status).toBe(201);
    const row = await prisma.chatMessage.findUniqueOrThrow({ where: { id: m.body.id } });
    expect(row.ciphertext).toBe('BAN_MA_KHONG_DOC_DUOC');
    expect((await as('nv.linh').get(`/chat/rooms/${direct}/messages`)).body).toHaveLength(1);
    expect((await as('nv.linh').get('/chat/unread')).body.unread).toBe(1);
    for (const who of ['admin', 'tp.kinhdoanh']) {
      expect((await as(who).get(`/chat/rooms/${direct}`)).status).toBe(404);
      expect((await as(who).get(`/chat/rooms/${direct}/messages`)).status).toBe(404);
      expect((await as(who).get('/chat/rooms')).body.some((x: any) => x.id === direct)).toBe(false);
    }
    expect((await as('nv.linh').post(`/chat/rooms/${direct}/messages/${m.body.id}/recall`)).status).toBe(403);
    expect((await as('nv.nam').post(`/chat/rooms/${direct}/messages/${m.body.id}/recall`)).status).toBe(200);
    expect((await prisma.chatMessage.findUniqueOrThrow({ where: { id: m.body.id } })).ciphertext).toBeNull();
  });

  it('tệp đính kèm: chỉ lưu dữ liệu đã mã hóa, chỉ thành viên tải được, gửi một lần, thu hồi thì xóa tệp', async () => {
    const upload = (who: string) => request(http).post(`/api/v1/chat/rooms/${direct}/attachments`).set('Authorization', `Bearer ${tokens[who]}`);
    const blob = Buffer.from('DU_LIEU_DA_MA_HOA_' + 'x'.repeat(100));
    const up = await upload('nv.nam').attach('file', blob, 'blob');
    expect(up.status).toBe(201);
    expect(up.body.size).toBe(blob.length);
    expect((await upload('admin').attach('file', blob, 'blob')).status).toBe(404);
    const url = `/chat/rooms/${direct}/attachments/${up.body.id}`;
    // chưa gửi: người nhận chưa tải được, người tải lên thì được
    expect((await as('nv.linh').get(url)).status).toBe(404);
    expect((await as('nv.nam').get(url)).status).toBe(200);
    // không gửi được tệp của người khác
    expect((await as('nv.linh').post(`/chat/rooms/${direct}/messages`, { keyVersion: 1, iv: 'a', ciphertext: 'c', attachmentIds: [up.body.id] })).status).toBe(400);
    const m = await as('nv.nam').post(`/chat/rooms/${direct}/messages`, { keyVersion: 1, iv: 'a', ciphertext: 'c', attachmentIds: [up.body.id] });
    expect(m.status).toBe(201);
    expect((await as('nv.nam').post(`/chat/rooms/${direct}/messages`, { keyVersion: 1, iv: 'a', ciphertext: 'c', attachmentIds: [up.body.id] })).status).toBe(400);
    const got = await as('nv.linh').get(url).buffer(true).parse((res, cb) => { const d: Buffer[] = []; res.on('data', (c: Buffer) => d.push(c)); res.on('end', () => cb(null, Buffer.concat(d))); });
    expect(got.status).toBe(200);
    expect(Buffer.compare(got.body, blob)).toBe(0);
    for (const who of ['admin', 'tp.kinhdoanh']) expect((await as(who).get(url)).status).toBe(404);
    expect((await as('nv.nam').post(`/chat/rooms/${direct}/messages/${m.body.id}/recall`)).status).toBe(200);
    expect((await as('nv.linh').get(url)).status).toBe(404);
    expect(await prisma.chatAttachment.count({ where: { id: up.body.id } })).toBe(0);
  });

  it('nhóm: chia sẻ lại khóa cho thành viên mới có khóa, mời ra thì bắt buộc đổi khóa', async () => {
    const g = await as('nv.nam').post('/chat/rooms', {
      type: 'GROUP', name: 'Nhóm kinh doanh', memberIds: [ids['nv.linh'], ids['tp.kinhdoanh']], keys: [wrap(ids['nv.nam'], K.nam), wrap(ids['nv.linh'], K.linh)],
    });
    expect(g.status).toBe(201);
    group = g.body.id;
    expect((await as('tp.kinhdoanh').put('/chat/keys/me', fakeKey(K.kd))).status).toBe(200);
    const req = await as('nv.linh').get(`/chat/rooms/${group}/key-requests`);
    expect(req.body).toEqual([expect.objectContaining({ userId: ids['tp.kinhdoanh'], version: 1 })]);
    const share = await as('nv.linh').post(`/chat/rooms/${group}/keys`, { keys: [{ ...wrap(ids['tp.kinhdoanh'], K.kd), version: 1 }] });
    expect(share.body.saved).toBe(1);
    expect((await as('nv.linh').get(`/chat/rooms/${group}/key-requests`)).body).toHaveLength(0);

    expect((await as('nv.linh').del(`/chat/rooms/${group}/members/${ids['tp.kinhdoanh']}`)).status).toBe(403);
    expect((await as('nv.nam').del(`/chat/rooms/${group}/members/${ids['tp.kinhdoanh']}`)).status).toBe(200);
    const blocked = await as('nv.nam').post(`/chat/rooms/${group}/messages`, { keyVersion: 1, iv: 'a', ciphertext: 'x' });
    expect(blocked.status).toBe(409);
    const rot = await as('nv.linh').post(`/chat/rooms/${group}/rotate`, { version: 2, keys: [wrap(ids['nv.nam'], K.nam), wrap(ids['nv.linh'], K.linh)] });
    expect(rot.status).toBe(200);
    expect((await as('nv.nam').post(`/chat/rooms/${group}/messages`, { keyVersion: 2, iv: 'a', ciphertext: 'x' })).status).toBe(201);
    expect((await as('tp.kinhdoanh').get(`/chat/rooms/${group}/messages`)).status).toBe(404);
    // đổi cặp khóa (quên mật khẩu): khóa phòng cũ bị xóa, chờ thành viên khác chia sẻ lại
    await as('nv.linh').put('/chat/keys/me', fakeKey('44444444-4444-4444-8444-444444444444'));
    const need = await as('nv.nam').get(`/chat/rooms/${group}/key-requests`);
    expect(need.body.filter((x: any) => x.userId === ids['nv.linh']).map((x: any) => x.version).sort()).toEqual([1, 2]);
  });

  it('nhật ký hệ thống không chứa nội dung tin nhắn', async () => {
    const logs = await prisma.auditLog.findMany({ where: { entityType: 'chat_room' } });
    expect(logs.length).toBeGreaterThan(0);
    expect(JSON.stringify(logs.map(({ id, ...l }) => l))).not.toContain('BAN_MA');
  });
});
