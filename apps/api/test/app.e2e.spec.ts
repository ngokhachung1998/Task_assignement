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
import { PushService } from '../src/notifications/push.service';
import { TelegramService } from '../src/notifications/telegram.service';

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
  // tài khoản admin seed bắt buộc đổi mật khẩu nhưng vẫn đăng nhập được
  app = await createApp();
  await app.init();
  http = app.getHttpServer();
  tokens.admin = await login('admin', 'Admin@123');
  for (const u of ['giamdoc', 'tp.kinhdoanh', 'tp.ketoan', 'nv.nam', 'nv.linh', 'nv.lan']) tokens[u] = await login(u);
  for (const u of await prisma.user.findMany()) ids[u.username] = u.id;
  for (const d of await prisma.department.findMany()) ids[d.code] = d.id;
  for (const t of await prisma.taskType.findMany()) ids[t.code] = t.id;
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

  it('nhận tệp nén zip (kể cả zip chứa thư mục tài liệu Office), rar và 7z', async () => {
    const zip = (entries: [string, string][]) => {
      // Tạo tệp zip không nén tối giản: local header + central directory + end record
      const locals: Buffer[] = [];
      const centrals: Buffer[] = [];
      let offset = 0;
      for (const [name, data] of entries) {
        const n = Buffer.from(name);
        const d = Buffer.from(data);
        const h = Buffer.alloc(30);
        h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(n.length, 26);
        locals.push(h, n, d);
        const c = Buffer.alloc(46);
        c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
        centrals.push(c, n);
        offset += 30 + n.length + d.length;
      }
      const cd = Buffer.concat(centrals);
      const end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
      return Buffer.concat([...locals, cd, end]);
    };
    const up = (buf: Buffer, name: string) => request(http).post(`/api/v1/tasks/${taskId}/documents`).set('Authorization', `Bearer ${tokens['nv.nam']}`).field('category', 'EXECUTION').attach('file', buf, name);
    expect((await up(zip([['Hop dong.docx', 'x'.repeat(50)], ['ghi chu.txt', 'abc']]), 'Hồ sơ.zip')).status).toBe(201);
    expect((await up(zip([['[Content_Types].xml', '<x/>'], ['word/document.xml', '<w/>']]), 'ban-giai-nen.zip')).status).toBe(201);
    expect((await up(Buffer.concat([Buffer.from('Rar!\x1a\x07\x00', 'latin1'), Buffer.alloc(64)]), 'ho-so.rar')).status).toBe(201);
    expect((await up(Buffer.concat([Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]), Buffer.alloc(64)]), 'ho-so.7z')).status).toBe(201);
    // vẫn chặn tệp không phải zip đổi đuôi thành .zip
    expect((await up(Buffer.from('MZ fake exe content'), 'virus.zip')).status).toBe(400);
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

describe('Góp ý và bổ sung hồ sơ theo từng tài liệu', () => {
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF');
  const up = (who: string, taskId: string) => request(http).post(`/api/v1/tasks/${taskId}/documents`).set('Authorization', `Bearer ${tokens[who]}`);
  let taskId = '';
  let docId = '';

  it('góp ý vào một tài liệu: người tải tài liệu được thông báo, không lẫn vào trao đổi chung', async () => {
    const t = await as('tp.kinhdoanh').post('/tasks', baseTask({ title: 'Thanh toán đặt cọc mua tủ' }));
    taskId = t.body.id;
    const d = await up('tp.kinhdoanh', taskId).field('category', 'ASSIGNMENT').attach('file', pdf, 'DNTT dat coc mua tu 184.pdf');
    expect(d.status).toBe(201);
    docId = d.body.documentId;
    const c = await as('nv.nam').post(`/tasks/${taskId}/comments`, { content: 'Thiếu hợp đồng', documentId: docId });
    expect(c.status).toBe(201);
    expect(c.body.documentId).toBe(docId);
    const reply = await as('tp.kinhdoanh').post(`/tasks/${taskId}/comments`, { content: 'Anh gửi bổ sung ngay', parentId: c.body.id });
    expect(reply.body.documentId).toBe(docId);
    const n = await prisma.notification.findFirst({ where: { recipientId: ids['tp.kinhdoanh'], taskId, title: { contains: 'góp ý tài liệu' } } });
    expect(n?.body).toBe('Thiếu hợp đồng');
    const list = (await as('nv.nam').get(`/tasks/${taskId}/comments`)).body;
    expect(list.filter((x: any) => x.documentId === docId)).toHaveLength(2);
    // tài liệu của công việc khác không nhận góp ý ở đây
    const other = await as('tp.kinhdoanh').post('/tasks', baseTask());
    expect((await as('nv.nam').post(`/tasks/${other.body.id}/comments`, { content: 'x', documentId: docId })).status).toBe(404);
    // người không xem được công việc thì không góp ý được
    expect((await as('nv.lan').post(`/tasks/${taskId}/comments`, { content: 'x', documentId: docId })).status).toBe(404);
  });

  it('bổ sung hồ sơ nằm dưới tài liệu gốc: người thực hiện được phép, người góp ý được thông báo', async () => {
    const t = (await as('nv.nam').get(`/tasks/${taskId}`)).body;
    expect(t.can.uploadAssignment).toBe(false);
    expect(t.can.supplement).toBe(true);
    // không có tài liệu gốc thì vẫn không được tải tài liệu giao việc
    expect((await up('nv.nam', taskId).field('category', 'ASSIGNMENT').attach('file', pdf, 'x.pdf')).status).toBe(403);
    const s = await up('nv.nam', taskId).field('category', 'EXECUTION').field('parentId', docId).attach('file', pdf, 'Hop dong mua tu.pdf');
    expect(s.status).toBe(201);
    // bổ sung của bổ sung vẫn gắn vào tài liệu gốc
    const s2 = await up('tp.kinhdoanh', taskId).field('category', 'ASSIGNMENT').field('parentId', s.body.documentId).attach('file', pdf, 'Phu luc.pdf');
    expect(s2.status).toBe(201);
    const docs = (await as('nv.nam').get(`/tasks/${taskId}/documents`)).body;
    const sup = docs.filter((d: any) => d.parentId === docId);
    expect(sup.map((d: any) => d.title).sort()).toEqual(['Hop dong mua tu.pdf', 'Phu luc.pdf']);
    expect(sup.every((d: any) => d.category === 'ASSIGNMENT')).toBe(true);
    const n = await prisma.notification.findFirst({ where: { recipientId: ids['tp.kinhdoanh'], taskId, title: { contains: 'bổ sung hồ sơ' } } });
    expect(n?.body).toBe('Hop dong mua tu.pdf');
    // người ngoài công việc không bổ sung được
    expect((await up('nv.lan', taskId).field('category', 'ASSIGNMENT').field('parentId', docId).attach('file', pdf, 'y.pdf')).status).toBe(404);
    // xóa tài liệu gốc thì hồ sơ bổ sung cũng bị xóa
    expect((await as('tp.kinhdoanh').del(`/documents/${docId}`)).status).toBe(200);
    expect((await as('nv.nam').get(`/tasks/${taskId}/documents`)).body).toHaveLength(0);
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

describe('Tin nhắn nội bộ', () => {
  let direct = '';
  let group = '';
  const send = (who: string, room: string, body: object) => as(who).post(`/chat/rooms/${room}/messages`, body);

  it('trò chuyện riêng: người nhận đọc được ngay, CSDL chỉ lưu bản mã, người ngoài kể cả quản trị viên không xem được', async () => {
    const r = await as('nv.nam').post('/chat/rooms', { type: 'DIRECT', memberIds: [ids['nv.linh']] });
    expect(r.status).toBe(201);
    direct = r.body.id;
    const again = await as('nv.linh').post('/chat/rooms', { type: 'DIRECT', memberIds: [ids['nv.nam']] });
    expect(again.body).toEqual({ id: direct, existed: true });
    expect((await send('nv.nam', direct, {})).status).toBe(400);
    const m = await send('nv.nam', direct, { text: 'BAN_MA chào Linh' });
    expect(m.status).toBe(201);
    expect(m.body.payload).toEqual({ t: 'BAN_MA chào Linh' });
    const row = await prisma.chatMessage.findUniqueOrThrow({ where: { id: m.body.id } });
    expect(row.body).toMatch(/^v1:/);
    expect(row.body).not.toContain('chào');
    const list = await as('nv.linh').get(`/chat/rooms/${direct}/messages`);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].payload.t).toBe('BAN_MA chào Linh');
    expect(list.body[0].body).toBeUndefined();
    const rooms = await as('nv.linh').get('/chat/rooms');
    expect(rooms.body.find((x: any) => x.id === direct).lastMessage.payload.t).toBe('BAN_MA chào Linh');
    expect((await as('nv.linh').get('/chat/unread')).body.unread).toBe(1);
    for (const who of ['admin', 'tp.kinhdoanh']) {
      expect((await as(who).get(`/chat/rooms/${direct}`)).status).toBe(404);
      expect((await as(who).get(`/chat/rooms/${direct}/messages`)).status).toBe(404);
      expect((await send(who, direct, { text: 'x' })).status).toBe(404);
      expect((await as(who).get('/chat/rooms')).body.some((x: any) => x.id === direct)).toBe(false);
    }
    expect((await as('nv.linh').post(`/chat/rooms/${direct}/messages/${m.body.id}/recall`)).status).toBe(403);
    expect((await as('nv.nam').post(`/chat/rooms/${direct}/messages/${m.body.id}/recall`)).status).toBe(200);
    expect((await prisma.chatMessage.findUniqueOrThrow({ where: { id: m.body.id } })).body).toBeNull();
    expect((await as('nv.linh').get(`/chat/rooms/${direct}/messages`)).body[0].payload).toBeNull();
  });

  it('tin nhắn cũ mã hóa đầu-cuối hiển thị là không còn xem được', async () => {
    const old = await prisma.chatMessage.create({ data: { roomId: direct, senderId: ids['nv.nam'], legacy: true, createdAt: new Date() } });
    const got = (await as('nv.linh').get(`/chat/rooms/${direct}/messages`)).body.find((x: any) => x.id === old.id);
    expect(got).toMatchObject({ legacy: true, payload: null });
    await prisma.chatMessage.delete({ where: { id: old.id } });
  });

  it('tệp đính kèm: máy chủ mã hóa khi lưu, chỉ thành viên tải được, gửi một lần, thu hồi thì xóa tệp', async () => {
    const upload = (who: string) => request(http).post(`/api/v1/chat/rooms/${direct}/attachments`).set('Authorization', `Bearer ${tokens[who]}`);
    const blob = Buffer.from('NOI_DUNG_TEP_' + 'x'.repeat(100));
    const up = await upload('nv.nam').attach('file', blob, 'bao-cao.txt');
    expect(up.status).toBe(201);
    expect(up.body.size).toBe(blob.length);
    expect((await upload('admin').attach('file', blob, 'a.txt')).status).toBe(404);
    const onDisk = await fs.readFile(path.join(process.env.STORAGE_DIR!, 'chat', direct, `${up.body.id}.enc`));
    expect(onDisk.includes(Buffer.from('NOI_DUNG_TEP'))).toBe(false);
    const url = `/chat/rooms/${direct}/attachments/${up.body.id}`;
    const ref = { id: up.body.id, name: 'bao-cao.txt', type: 'text/plain' };
    // chưa gửi: người nhận chưa tải được, người tải lên thì được
    expect((await as('nv.linh').get(url)).status).toBe(404);
    expect((await as('nv.nam').get(url)).status).toBe(200);
    // không gửi được tệp của người khác
    expect((await send('nv.linh', direct, { attachments: [ref] })).status).toBe(400);
    const m = await send('nv.nam', direct, { attachments: [ref] });
    expect(m.status).toBe(201);
    expect(m.body.payload.f).toEqual([{ ...ref, size: blob.length }]);
    expect((await send('nv.nam', direct, { attachments: [ref] })).status).toBe(400);
    const got = await as('nv.linh').get(url).buffer(true).parse((res, cb) => { const d: Buffer[] = []; res.on('data', (c: Buffer) => d.push(c)); res.on('end', () => cb(null, Buffer.concat(d))); });
    expect(got.status).toBe(200);
    expect(got.headers['content-type']).toBe('application/octet-stream');
    expect(Buffer.compare(got.body, blob)).toBe(0);
    for (const who of ['admin', 'tp.kinhdoanh']) expect((await as(who).get(url)).status).toBe(404);
    expect((await as('nv.nam').post(`/chat/rooms/${direct}/messages/${m.body.id}/recall`)).status).toBe(200);
    expect((await as('nv.linh').get(url)).status).toBe(404);
    expect(await prisma.chatAttachment.count({ where: { id: up.body.id } })).toBe(0);
  });

  it('gửi nhanh công việc: máy chủ lấy thông tin công việc, người nhận vẫn cần quyền xem để mở', async () => {
    const t = await as('tp.kinhdoanh').post('/tasks', baseTask({ title: 'Việc gửi qua tin nhắn' }));
    expect(t.status).toBe(201);
    const room = (await as('nv.nam').post('/chat/rooms', { type: 'DIRECT', memberIds: [ids['nv.lan']] })).body.id;
    const m = await send('nv.nam', room, { text: 'Chị xem giúp em', taskId: t.body.id });
    expect(m.status).toBe(201);
    expect(m.body.payload.k).toMatchObject({ id: t.body.id, code: t.body.code, title: 'Việc gửi qua tin nhắn', status: 'TODO' });
    const seen = (await as('nv.lan').get(`/chat/rooms/${room}/messages`)).body.at(-1);
    expect(seen.payload.k.code).toBe(t.body.code);
    // người nhận ở phòng khác không có quyền xem công việc: mở ra vẫn bị chặn
    expect((await as('nv.lan').get(`/tasks/${t.body.id}`)).status).toBe(404);
    // không gửi được công việc mình không có quyền xem
    expect((await send('nv.lan', room, { taskId: t.body.id })).status).toBe(404);
  });

  it('nhóm: thành viên đọc được ngay, thành viên mới chỉ thấy tin từ lúc vào, người bị mời ra không truy cập được', async () => {
    const g = await as('nv.nam').post('/chat/rooms', { type: 'GROUP', name: 'Nhóm kinh doanh', memberIds: [ids['nv.linh']] });
    expect(g.status).toBe(201);
    group = g.body.id;
    expect((await send('nv.nam', group, { text: 'trước khi thêm' })).status).toBe(201);
    expect((await as('nv.linh').post(`/chat/rooms/${group}/members`, { userIds: [ids['tp.kinhdoanh']] })).status).toBe(201);
    const kd = (await as('tp.kinhdoanh').get(`/chat/rooms/${group}/messages`)).body;
    expect(kd.some((x: any) => x.payload?.t === 'trước khi thêm')).toBe(false);
    expect((await send('nv.linh', group, { text: 'sau khi thêm' })).status).toBe(201);
    const kd2 = (await as('tp.kinhdoanh').get(`/chat/rooms/${group}/messages`)).body;
    expect(kd2.some((x: any) => x.payload?.t === 'sau khi thêm')).toBe(true);

    expect((await as('nv.linh').del(`/chat/rooms/${group}/members/${ids['tp.kinhdoanh']}`)).status).toBe(403);
    expect((await as('nv.nam').del(`/chat/rooms/${group}/members/${ids['tp.kinhdoanh']}`)).status).toBe(200);
    expect((await as('tp.kinhdoanh').get(`/chat/rooms/${group}/messages`)).status).toBe(404);
    expect((await send('nv.nam', group, { text: 'tiếp tục' })).status).toBe(201);
  });

  it('kho lưu trữ: ảnh, tệp, link đã gửi; lọc theo người gửi và tên; chỉ thành viên xem được', async () => {
    const room = (await as('nv.nam').post('/chat/rooms', { type: 'GROUP', name: 'Kho lưu trữ', memberIds: [ids['nv.linh']] })).body.id;
    const upload = async (who: string, name: string) =>
      (await request(http).post(`/api/v1/chat/rooms/${room}/attachments`).set('Authorization', `Bearer ${tokens[who]}`).attach('file', Buffer.from('x'.repeat(20)), name)).body.id as string;
    const img = await upload('nv.nam', 'anh.png');
    const doc = await upload('nv.linh', 'hop-dong.pdf');
    expect((await send('nv.nam', room, { text: 'ảnh nè', attachments: [{ id: img, name: 'anh.png', type: 'image/png', w: 10, h: 10 }] })).status).toBe(201);
    expect((await send('nv.linh', room, { attachments: [{ id: doc, name: 'hop-dong.pdf', type: 'application/pdf' }] })).status).toBe(201);
    expect((await send('nv.linh', room, { text: 'Xem (https://example.com/a?b=1) và www.test.vn/x, https://example.com/a?b=1.' })).status).toBe(201);
    const recalled = await send('nv.nam', room, { text: 'https://bi-thu-hoi.vn' });
    await as('nv.nam').post(`/chat/rooms/${room}/messages/${recalled.body.id}/recall`);
    const lib = (who: string, q: object) => as(who).get(`/chat/rooms/${room}/library`).query(q);

    const media = await lib('nv.linh', { kind: 'media' });
    expect(media.status).toBe(200);
    expect(media.body.items.map((x: any) => x.file.name)).toEqual(['anh.png']);
    expect(media.body.next).toBeNull();
    expect((await lib('nv.linh', { kind: 'file' })).body.items.map((x: any) => x.file.name)).toEqual(['hop-dong.pdf']);
    expect((await lib('nv.linh', { kind: 'file', q: 'HOP' })).body.items).toHaveLength(1);
    expect((await lib('nv.linh', { kind: 'file', q: 'khong-co' })).body.items).toHaveLength(0);
    expect((await lib('nv.linh', { kind: 'file', senderId: ids['nv.nam'] })).body.items).toHaveLength(0);
    const links = (await lib('nv.nam', { kind: 'link' })).body.items;
    expect(links.map((x: any) => x.url)).toEqual(['https://example.com/a?b=1', 'www.test.vn/x']);
    // tìm theo địa chỉ hoặc nội dung tin nhắn chứa link
    expect((await lib('nv.nam', { kind: 'link', q: 'test.vn' })).body.items).toHaveLength(2);
    expect((await lib('nv.nam', { kind: 'link', q: 'zzz' })).body.items).toHaveLength(0);
    expect((await lib('nv.nam', { kind: 'nope' })).status).toBe(400);
    // phân trang
    const p1 = await lib('nv.nam', { kind: 'link', limit: 1 });
    expect(p1.body.items).toHaveLength(2);
    for (const who of ['admin', 'tp.kinhdoanh']) expect((await lib(who, { kind: 'media' })).status).toBe(404);
  });

  it('nhật ký hệ thống không chứa nội dung tin nhắn', async () => {
    const logs = await prisma.auditLog.findMany({ where: { entityType: 'chat_room' } });
    expect(logs.length).toBeGreaterThan(0);
    expect(JSON.stringify(logs.map(({ id, ...l }) => l))).not.toContain('BAN_MA');
  });
});

describe('Biểu tượng ứng dụng và thông báo đẩy', () => {
  it('biểu tượng ứng dụng là ảnh PNG vuông dựng từ logo, công khai', async () => {
    const r = await request(http).get('/api/v1/settings/app-icon/192.png').buffer(true).parse((res, cb) => { const d: Buffer[] = []; res.on('data', (c: Buffer) => d.push(c)); res.on('end', () => cb(null, Buffer.concat(d))); });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('image/png');
    // kích thước nằm trong khối IHDR của PNG
    expect([r.body.readUInt32BE(16), r.body.readUInt32BE(20)]).toEqual([192, 192]);
    expect((await request(http).get('/api/v1/settings/app-icon/999.png')).status).toBe(400);
  });

  it('đăng ký thiết bị, nhận thông báo đẩy khi có việc mới và tin nhắn mới, kèm số chưa đọc', async () => {
    const push = app.get(PushService);
    const sent: { endpoint: string; data: any }[] = [];
    push.sender = async (sub, payload) => void sent.push({ endpoint: sub.endpoint, data: JSON.parse(payload) });
    expect((await as('nv.linh').get('/notifications/push/key')).body.publicKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);
    const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/thiet-bi-cua-linh', keys: { p256dh: 'BPx'.padEnd(87, 'a'), auth: 'abcdefghijklmnopqrstuv' } };
    expect((await as('nv.linh').post('/notifications/push/subscribe', { ...sub, endpoint: 'http://evil.example/x' })).status).toBe(400);
    expect((await as('nv.linh').post('/notifications/push/subscribe', sub)).status).toBe(200);
    // giao việc cho Linh -> có thông báo đẩy mở đúng công việc
    const t = await as('tp.kinhdoanh').post('/tasks', baseTask({ title: 'Việc kiểm tra thông báo đẩy', targets: [{ type: 'USER', id: ids['nv.linh'] }] }));
    await new Promise((r) => setTimeout(r, 300));
    const taskPush = sent.find((x) => x.data.url === `/tasks/${t.body.id}`);
    expect(taskPush?.endpoint).toBe(sub.endpoint);
    expect(taskPush?.data.badge).toBeGreaterThan(0);
    // tin nhắn mới -> thông báo đẩy mở cuộc trò chuyện, người gửi không nhận
    const room = (await as('nv.nam').post('/chat/rooms', { type: 'DIRECT', memberIds: [ids['nv.linh']] })).body.id;
    await as('nv.nam').post(`/chat/rooms/${room}/messages`, { text: 'Chiều nay họp nhé' });
    await new Promise((r) => setTimeout(r, 300));
    const chatPush = sent.find((x) => x.data.url === `/chat/${room}`);
    expect(chatPush?.data).toMatchObject({ title: 'Bùi Hoài Nam', body: 'Chiều nay họp nhé', tag: `chat-${room}` });
    // gửi thử tới chính mình
    expect((await as('nv.linh').post('/notifications/push/test')).body.sent).toBe(1);
    // thiết bị hết hạn (410) thì bị xóa
    push.sender = async () => { throw Object.assign(new Error('gone'), { statusCode: 410 }); };
    await as('nv.linh').post('/notifications/push/test');
    expect(await prisma.pushSubscription.count({ where: { endpoint: sub.endpoint } })).toBe(0);
  });

  it('Telegram: quản trị viên cấu hình bot, nhân viên liên kết bằng /start và nhận thông báo, nhóm phòng ban nhận việc mới', async () => {
    const tg = app.get(TelegramService);
    const calls: { token: string; method: string; body: any }[] = [];
    const TOKEN = '123456789:AAEabcdefghijklmnopqrstuvwxyz0123456';
    tg.transport = async (token, method, body) => {
      calls.push({ token, method, body });
      if (token !== TOKEN) throw Object.assign(new Error('Unauthorized'), { code: 401 });
      if (method === 'getMe') return { id: 1, username: 'congty_tms_bot' };
      if (method === 'sendMessage' && body.chat_id === '-100') throw Object.assign(new Error('Bad Request: chat not found'), { code: 400 });
      if (method === 'sendMessage' && body.chat_id === '999') throw Object.assign(new Error('Forbidden: bot was blocked by the user'), { code: 403 });
      return { message_id: 1 };
    };
    const sentTo = (chatId: string) => calls.filter((c) => c.method === 'sendMessage' && c.body.chat_id === chatId);
    // chưa bật: nhân viên không lấy được đường dẫn
    expect((await as('nv.lan').get('/me/telegram')).body).toMatchObject({ enabled: false, linked: false });
    expect((await as('nv.lan').post('/me/telegram/link')).status).toBe(400);
    // chỉ quản trị viên cấu hình; mã sai bị từ chối; bật khi chưa có mã bị từ chối
    expect((await as('nv.lan').put('/settings/telegram', { enabled: true, botToken: TOKEN })).status).toBe(403);
    expect((await as('admin').put('/settings/telegram', { enabled: true })).status).toBe(400);
    expect((await as('admin').put('/settings/telegram', { enabled: true, botToken: '123456789:BBBabcdefghijklmnopqrstuvwxyz0123456' })).body.code).toBe('TELEGRAM_TOKEN');
    const saved = await as('admin').put('/settings/telegram', { enabled: true, botToken: TOKEN, botUsername: 'gia-mao', groups: [{ departmentId: ids.KT, chatId: '-100200300' }], groupTypes: ['TASK_ASSIGNED', 'KHONG_CO'] });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ enabled: true, botToken: '********', botUsername: 'congty_tms_bot', groupTypes: ['TASK_ASSIGNED'] });
    // mã bot được mã hóa khi lưu, không lộ qua API
    const row = await prisma.systemSetting.findUniqueOrThrow({ where: { key: 'telegram' } });
    expect(JSON.stringify(row.value)).not.toContain('AAEabcdef');
    expect((await as('admin').get('/settings')).body.telegram.botToken).toBe('********');
    expect((await as('admin').put('/settings/telegram', { botToken: '********', groups: [{ departmentId: ids.KT, chatId: 'abc' }] })).status).toBe(400);
    // lưu lại với mã che giữ nguyên mã cũ
    expect((await as('admin').put('/settings/telegram', { botToken: '********', groups: [{ departmentId: ids.KT, chatId: '-100200300' }] })).body.botUsername).toBe('congty_tms_bot');

    // nhân viên lấy đường dẫn liên kết rồi bấm Start trên Telegram
    const link = await as('nv.lan').post('/me/telegram/link');
    expect(link.status).toBe(200);
    const code = link.body.url.match(/^https:\/\/t\.me\/congty_tms_bot\?start=([A-Za-z0-9_-]{20,64})$/)?.[1];
    expect(code).toBeTruthy();
    // mã sai hoặc trong nhóm thì không liên kết
    await tg.handleUpdate({ update_id: 1, message: { text: '/start saima', chat: { id: 555, type: 'private' } } });
    await tg.handleUpdate({ update_id: 2, message: { text: `/start ${code}`, chat: { id: -100200300, type: 'supergroup', title: 'Phòng KT' } } });
    expect((await as('nv.lan').get('/me/telegram')).body.linked).toBe(false);
    expect(sentTo('555')[0].body.text).toContain('không hợp lệ');
    await tg.handleUpdate({ update_id: 3, message: { text: `/start ${code}`, chat: { id: 555, type: 'private' } } });
    expect((await as('nv.lan').get('/me/telegram')).body).toMatchObject({ enabled: true, linked: true, botUsername: 'congty_tms_bot' });
    expect(sentTo('555').at(-1)!.body.text).toContain('Đã liên kết');
    // mã chỉ dùng một lần
    await tg.handleUpdate({ update_id: 4, message: { text: `/start ${code}`, chat: { id: 777, type: 'private' } } });
    expect(await prisma.user.count({ where: { telegramChatId: '777' } })).toBe(0);
    // /id trong nhóm trả về mã nhóm
    await tg.handleUpdate({ update_id: 5, message: { text: '/id@congty_tms_bot', chat: { id: -100200300, type: 'supergroup', title: 'Phòng KT' } } });
    expect(sentTo('-100200300').at(-1)!.body.text).toContain('<code>-100200300</code>');

    // giao việc cho Lan (phòng KT) -> Lan nhận qua Telegram, nhóm phòng KT nhận kèm tên người nhận
    calls.length = 0;
    await as('tp.ketoan').post('/tasks', baseTask({ title: 'Việc <gửi> qua Telegram', targets: [{ type: 'USER', id: ids['nv.lan'] }] }));
    await new Promise((r) => setTimeout(r, 300));
    expect(sentTo('555')[0].body).toMatchObject({ parse_mode: 'HTML' });
    expect(sentTo('555')[0].body.text).toContain('&lt;gửi&gt;');
    expect(sentTo('-100200300')[0].body.text).toContain('Người nhận: Đỗ Thị Lan');
    // tắt loại "Có công việc mới" qua Telegram -> không nhận riêng nữa (nhóm vẫn nhận)
    const prefs = (await as('nv.lan').get('/notifications/preferences')).body;
    expect(prefs.find((p: any) => p.type === 'TASK_ASSIGNED').telegram).toBe(true);
    await as('nv.lan').put('/notifications/preferences', { items: [{ type: 'TASK_ASSIGNED', inApp: true, email: false, telegram: false }] });
    calls.length = 0;
    await as('tp.ketoan').post('/tasks', baseTask({ title: 'Việc thứ hai', targets: [{ type: 'USER', id: ids['nv.lan'] }] }));
    await new Promise((r) => setTimeout(r, 300));
    expect(sentTo('555')).toHaveLength(0);
    expect(sentTo('-100200300')).toHaveLength(1);
    await as('nv.lan').put('/notifications/preferences', { items: [{ type: 'TASK_ASSIGNED', inApp: true, email: false, telegram: true }] });

    // Telegram từ chối nút (ví dụ địa chỉ không hợp lệ) -> gửi lại dạng chữ thường kèm đường dẫn, vẫn tới nơi
    const oldUrl = process.env.APP_URL;
    process.env.APP_URL = 'http://192.168.1.10:8080';
    const base = tg.transport;
    // bình thường: nút "Mở công việc" mở thẳng công việc
    calls.length = 0;
    await tg.sendNow([ids['nv.lan']], [], { type: 'TASK_COMMENT', title: 'Bình luận', taskId: 'abc' });
    expect(sentTo('555')[0].body.reply_markup).toEqual({ inline_keyboard: [[{ text: 'Mở công việc', url: 'http://192.168.1.10:8080/tasks/abc' }]] });
    tg.transport = async (token, method, body) => {
      if (method === 'sendMessage' && body.reply_markup) throw Object.assign(new Error('Bad Request: BUTTON_URL_INVALID'), { code: 400 });
      return base(token, method, body);
    };
    calls.length = 0;
    expect(await tg.sendNow([ids['nv.lan']], [], { type: 'TASK_COMMENT', title: 'Bình luận <mới>', taskId: 'abc' })).toBe(1);
    expect(calls.filter((c) => c.method === 'sendMessage' && c.body.chat_id === '555')).toHaveLength(1);
    expect(sentTo('555')[0].body.parse_mode).toBeUndefined();
    expect(sentTo('555')[0].body.text).toContain('Bình luận <mới>');
    expect(sentTo('555')[0].body.text).toContain('Mở công việc: http://192.168.1.10:8080/tasks/abc');
    tg.transport = base;
    process.env.APP_URL = oldUrl;
    // nhóm sai mã -> ghi lỗi gần nhất cho quản trị viên xem
    expect((await as('admin').post('/settings/telegram/test', { chatId: '-100' })).status).toBe(400);
    expect((await as('admin').get('/settings/telegram/status')).body.lastError).toMatchObject({ chatId: '-100', message: 'Bad Request: chat not found' });

    // gửi thử, hủy liên kết bằng /stop
    expect((await as('nv.lan').post('/me/telegram/test')).body.ok).toBe(true);
    expect((await as('admin').post('/settings/telegram/test', { chatId: '-100200300' })).body.ok).toBe(true);
    await tg.handleUpdate({ update_id: 6, message: { text: '/stop', chat: { id: 555, type: 'private' } } });
    expect((await as('nv.lan').get('/me/telegram')).body.linked).toBe(false);

    // người dùng chặn bot (403) -> tự bỏ liên kết
    await prisma.user.update({ where: { id: ids['nv.lan'] }, data: { telegramChatId: '999' } });
    await tg.sendNow([ids['nv.lan']], [], { type: 'TASK_COMMENT', title: 'Bình luận' });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: ids['nv.lan'] } })).telegramChatId).toBeNull();
    // hủy liên kết từ hệ thống
    await prisma.user.update({ where: { id: ids['nv.lan'] }, data: { telegramChatId: '555' } });
    expect((await as('nv.lan').del('/me/telegram')).body.linked).toBe(false);
    await as('admin').put('/settings/telegram', { enabled: false });
  });
});


const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF');
const upDoc = (user: string, taskId: string, fields: Record<string, string>, name = 'hoa-don-nhap.pdf') => {
  let q = request(http).post(`/api/v1/tasks/${taskId}/documents`).set('Authorization', `Bearer ${tokens[user]}`);
  for (const [k, v] of Object.entries(fields)) q = q.field(k, v);
  return q.attach('file', pdf, name);
};
/** Kế toán tải hóa đơn đã ký, trả về mã tài liệu */
const signed = async (user: string, taskId: string): Promise<string> => (await upDoc(user, taskId, { category: 'EXECUTION', signedInvoice: 'true' }, 'hoa-don-da-ky.pdf').expect(201)).body.documentId;

describe('Đơn hàng theo khách hàng: sản xuất → kế toán xuất hóa đơn', () => {
  let htv: string;
  let orderId: string;

  it('chỉ loại công việc sản xuất mới có cờ isProduction (cấu hình được)', async () => {
    const before = await as('tp.kinhdoanh').get('/config/task-types');
    expect(before.body.every((t: any) => t.isProduction === false)).toBe(true);
    await as('admin').put('/settings/orders', { productionTaskTypeIds: [ids.THUONG_XUYEN] }).expect(200);
    const after = await as('tp.kinhdoanh').get('/config/task-types');
    expect(after.body.filter((t: any) => t.isProduction).map((t: any) => t.id)).toEqual([ids.THUONG_XUYEN]);
  });

  it('bật/tắt chuyển kế toán xuất hóa đơn ngay trong form loại công việc', async () => {
    const list = (await as('admin').get('/config/task-types')).body;
    const t = list.find((x: any) => x.id !== ids.THUONG_XUYEN && !x.isProductionAuto);
    const body = (on: boolean) => ({
      code: t.code, name: t.name, description: t.description ?? undefined, workflowId: t.workflowId, requiresProgressReport: t.requiresProgressReport, isRecurring: t.isRecurring,
      allowCustomApprover: t.allowCustomApprover, isActive: t.isActive, reminderDays: t.reminderDays ?? undefined, sendToAccounting: on,
      fields: t.fields.map((f: any) => ({ fieldKey: f.fieldKey, label: f.label, fieldType: f.fieldType, isRequired: f.isRequired, options: f.options ?? undefined })),
      requiredDocuments: t.requiredDocuments.map((d: any) => ({ category: d.category, name: d.name, isRequired: d.isRequired })),
    });
    await as('admin').put(`/config/task-types/${t.id}`, body(true)).expect(200);
    const on = (await as('admin').get('/config/task-types')).body;
    expect(on.find((x: any) => x.id === t.id).isProduction).toBe(true);
    expect(on.find((x: any) => x.id === ids.THUONG_XUYEN).isProduction).toBe(true);
    await as('admin').put(`/config/task-types/${t.id}`, body(false)).expect(200);
    const off = (await as('admin').get('/config/task-types')).body;
    expect(off.filter((x: any) => x.isProduction).map((x: any) => x.id)).toEqual([ids.THUONG_XUYEN]);
  });

  it('thêm khách hàng; mã viết tắt không được trùng', async () => {
    const r = await as('tp.kinhdoanh').post('/customers', { code: 'htv', name: 'Đài truyền hình HTV', defaultOwnerId: ids['nv.nam'], defaultCollaboratorIds: [ids['nv.linh'], ids['nv.nam']] });
    expect(r.status).toBe(201);
    expect(r.body.code).toBe('HTV');
    expect(r.body.defaultCollaboratorIds).toEqual([ids['nv.linh']]);
    htv = r.body.id;
    expect((await as('tp.kinhdoanh').post('/customers', { code: 'HTV', name: 'Trùng mã' })).status).toBe(409);
    expect((await as('nv.nam').post('/customers', { code: 'ABC', name: 'Nhân viên không tạo được' })).status).toBe(403);
  });

  it('tạo đơn hàng gắn khách hàng: giai đoạn Đang sản xuất, lọc được theo khách hàng', async () => {
    const r = await as('tp.kinhdoanh').post('/tasks', baseTask({ title: 'Đơn hàng HTV 10/12/2026', customerId: htv }));
    expect(r.status).toBe(201);
    orderId = r.body.id;
    expect(r.body.customer.code).toBe('HTV');
    expect(r.body.orderStage).toBe('PRODUCTION');
    await as('tp.kinhdoanh').post('/tasks', baseTask({ title: 'Việc không phải đơn hàng' })).expect(201);
    const notProd = await as('tp.kinhdoanh').post('/tasks', baseTask({ taskTypeId: ids.CAN_BAO_CAO, customerId: htv }));
    expect(notProd.body.code).toBe('NOT_PRODUCTION');
    const l = await as('tp.kinhdoanh').get(`/tasks?view=all&customerId=${htv}`);
    expect(l.body.items.map((x: any) => x.id)).toEqual([orderId]);
    expect(l.body.items[0].customer.name).toBe('Đài truyền hình HTV');
    const tc = await as('tp.kinhdoanh').get(`/tasks?view=all&customerId=${htv}&taskTypeId=${ids.CAN_BAO_CAO}&withTypeCounts=1`);
    expect(tc.body.items).toHaveLength(0);
    expect(tc.body.typeCounts).toEqual([{ taskTypeId: ids.THUONG_XUYEN, count: 1 }]);
    const s = await as('tp.kinhdoanh').get('/tasks?view=all&search=HTV');
    expect(s.body.items.some((x: any) => x.id === orderId)).toBe(true);
    // kế toán xem được mọi việc có khách hàng (để làm hóa đơn nháp sớm) nhưng chưa xác nhận hóa đơn được
    const lan = await as('nv.lan').get(`/tasks/${orderId}`);
    expect(lan.status).toBe(200);
    expect(lan.body.can.invoice).toBe(false);
    expect(lan.body.can.uploadDraftInvoice).toBe(true);
    // việc không có khách hàng thì kế toán vẫn không thấy
    const plain = await as('tp.kinhdoanh').get('/tasks?view=all&orderStage=NONE');
    expect((await as('nv.lan').get(`/tasks/${plain.body.items[0].id}`)).status).toBe(404);
  });

  it('duyệt hoàn thành không tự sang kế toán; bấm Đề nghị xuất hóa đơn mới sang mục Hóa đơn và báo phòng kế toán', async () => {
    await as('nv.nam').post(`/tasks/${orderId}/accept`).expect(200);
    await as('nv.nam').post(`/tasks/${orderId}/submit`, { summary: 'Đã sản xuất xong' }).expect(200);
    const ok = await as('tp.kinhdoanh').post(`/tasks/${orderId}/approve`, {});
    expect(ok.status).toBe(200);
    let t = await as('tp.kinhdoanh').get(`/tasks/${orderId}`);
    expect(t.body.status).toBe('COMPLETED');
    expect(t.body.orderStage).toBe('PRODUCTION');
    expect(await prisma.notification.count({ where: { taskId: orderId, type: 'ORDER_HANDOVER' } })).toBe(0);
    expect(t.body.can.handoverProduction).toBe(true);
    await as('nv.nam').post(`/tasks/${orderId}/order/handover`).expect(200);
    t = await as('tp.kinhdoanh').get(`/tasks/${orderId}`);
    expect(t.body.orderStage).toBe('AWAITING_INVOICE');
    expect(t.body.productionDoneAt).toBeTruthy();
    expect(t.body.can.handoverProduction).toBe(false);
    for (const u of ['nv.lan', 'tp.ketoan']) {
      const n = await prisma.notification.findFirst({ where: { recipientId: ids[u], taskId: orderId, type: 'ORDER_HANDOVER' } });
      expect(n).toBeTruthy();
    }
    // kế toán không bị thêm làm người phối hợp (không nhận nhắc hạn của người làm)
    expect(await prisma.taskParticipant.count({ where: { taskId: orderId, userId: { in: [ids['nv.lan'], ids['tp.ketoan']] } } })).toBe(0);
    // nhân sự phòng kế toán được thêm vào công việc ở vai trò Theo dõi
    const w = await prisma.taskWatcher.findMany({ where: { taskId: orderId } });
    expect(w.map((x) => x.userId)).toEqual(expect.arrayContaining([ids['nv.lan'], ids['nv.tuan'], ids['tp.ketoan']]));
    const me = await as('nv.lan').get('/auth/me');
    expect(me.body.isAccountant).toBe(true);
    const inbox = await as('nv.lan').get('/tasks?view=invoice');
    expect(inbox.body.items.map((x: any) => x.id)).toContain(orderId);
    const lan = await as('nv.lan').get(`/tasks/${orderId}`);
    expect(lan.body.can.invoice).toBe(true);
    expect(lan.body.can.edit).toBe(false);
  });

  it('có khách hàng nhưng bỏ tích "Cần xuất hóa đơn": không chuyển kế toán; bật lại được khi sửa', async () => {
    const r = await as('tp.kinhdoanh').post('/tasks', baseTask({ title: 'Hồ sơ năng lực gửi HTV', customerId: htv, needsInvoice: false }));
    expect(r.status).toBe(201);
    const id = r.body.id;
    let t = await as('tp.kinhdoanh').get(`/tasks/${id}`);
    expect(t.body.customerId).toBe(htv);
    expect(t.body.orderStage).toBeNull();
    // kế toán không thấy việc không cần hóa đơn
    expect((await as('nv.lan').get(`/tasks/${id}`)).status).toBeGreaterThanOrEqual(403);
    // duyệt hoàn thành cũng không sang mục Hóa đơn
    await as('nv.nam').post(`/tasks/${id}/accept`).expect(200);
    await as('nv.nam').post(`/tasks/${id}/submit`, { summary: 'Đã gửi' }).expect(200);
    await as('tp.kinhdoanh').post(`/tasks/${id}/approve`, {}).expect(200);
    t = await as('tp.kinhdoanh').get(`/tasks/${id}`);
    expect(t.body.status).toBe('COMPLETED');
    expect(t.body.orderStage).toBeNull();
    expect(await prisma.notification.count({ where: { taskId: id, type: 'ORDER_HANDOVER' } })).toBe(0);
    // việc đã xong vẫn bấm Đề nghị xuất hóa đơn được: sang kế toán và báo kế toán
    expect(t.body.can.handoverProduction).toBe(true);
    await as('tp.kinhdoanh').post(`/tasks/${id}/order/handover`).expect(200);
    t = await as('tp.kinhdoanh').get(`/tasks/${id}`);
    expect(t.body.orderStage).toBe('AWAITING_INVOICE');
    expect(t.body.can.handoverProduction).toBe(false);
    expect(await prisma.notification.count({ where: { taskId: id, type: 'ORDER_HANDOVER' } })).toBeGreaterThan(0);
    expect((await as('nv.lan').get(`/tasks/${id}`)).status).toBe(200);
    // việc chưa sang kế toán thì bỏ tích được
    const r2 = await as('tp.kinhdoanh').post('/tasks', baseTask({ title: 'Hồ sơ thầu HTV', customerId: htv }));
    // đã sang kế toán thì không bỏ tích được nữa (thử trên việc chưa xong, đã đề nghị xuất hóa đơn)
    const r3 = await as('tp.kinhdoanh').post('/tasks', baseTask({ title: 'Hồ sơ quyết toán HTV', customerId: htv }));
    await as('tp.kinhdoanh').post(`/tasks/${r3.body.id}/order/handover`).expect(200);
    const t3 = await as('tp.kinhdoanh').get(`/tasks/${r3.body.id}`);
    const back = await as('tp.kinhdoanh').put(`/tasks/${r3.body.id}`, { rowVersion: t3.body.rowVersion, needsInvoice: false });
    expect(back.status).toBe(400);
    expect(back.body.code).toBe('ALREADY_HANDED_OVER');
    expect(r2.body.orderStage ?? (await as('tp.kinhdoanh').get(`/tasks/${r2.body.id}`)).body.orderStage).toBe('PRODUCTION');
    const t2 = await as('tp.kinhdoanh').get(`/tasks/${r2.body.id}`);
    await as('tp.kinhdoanh').put(`/tasks/${r2.body.id}`, { rowVersion: t2.body.rowVersion, needsInvoice: false }).expect(200);
    expect((await as('tp.kinhdoanh').get(`/tasks/${r2.body.id}`)).body.orderStage).toBeNull();
    await prisma.task.updateMany({ where: { id: { in: [id, r2.body.id] } }, data: { deletedAt: new Date() } });
    await prisma.task.updateMany({ where: { id: r3.body.id }, data: { deletedAt: new Date() } });
  });

  it('hóa đơn nháp: kế toán tải lên, một người (giao / chịu trách nhiệm / kế toán trưởng) duyệt là đủ', async () => {
    // chưa có nháp thì chưa xác nhận xuất hóa đơn được
    const early = await as('nv.lan').post(`/tasks/${orderId}/order/invoiced`, { invoiceNo: '0000123' });
    expect(early.status).toBe(400);
    expect(early.body.code).toBe('DRAFT_NOT_APPROVED');
    expect((await as('nv.nam').post(`/tasks/${orderId}/order/approve-draft`)).status).toBe(400);
    // người ngoài kế toán không đánh dấu nháp được
    expect((await upDoc('nv.nam', orderId, { category: 'EXECUTION', draftInvoice: 'true' })).status).toBe(403);
    const d = await upDoc('nv.lan', orderId, { category: 'EXECUTION', draftInvoice: 'true' });
    expect(d.status).toBe(201);
    const n = await prisma.notification.findFirst({ where: { taskId: orderId, recipientId: ids['nv.nam'], type: 'ORDER_DRAFT_UPLOADED' } });
    expect(n).toBeTruthy();
    expect((await as('nv.lan').get('/tasks?view=invoice&invoiceDraft=PENDING')).body.items.map((x: any) => x.id)).toContain(orderId);
    // nháp chưa duyệt thì chưa ký được
    expect((await as('nv.lan').post(`/tasks/${orderId}/order/invoiced`, { invoiceNo: '0000123' })).status).toBe(400);
    // kế toán thường không duyệt được, kế toán trưởng thì được
    expect((await as('nv.lan').get(`/tasks/${orderId}`)).body.can.approveDraft).toBe(false);
    expect((await as('nv.lan').post(`/tasks/${orderId}/order/approve-draft`)).status).toBe(403);
    expect((await as('tp.ketoan').get(`/tasks/${orderId}`)).body.can.approveDraft).toBe(true);
    const a = await as('nv.nam').post(`/tasks/${orderId}/order/approve-draft`);
    expect(a.status).toBe(200);
    expect(a.body.draftApprovedByName).toBe('Bùi Hoài Nam');
    expect(a.body.can.approveDraft).toBe(false);
    expect(await prisma.notification.count({ where: { taskId: orderId, recipientId: ids['nv.lan'], type: 'ORDER_DRAFT_APPROVED' } })).toBe(1);
    expect((await as('nv.lan').get('/tasks?view=invoice&invoiceDraft=APPROVED')).body.items.map((x: any) => x.id)).toContain(orderId);
    // tải phiên bản nháp mới thì phải duyệt lại
    expect((await upDoc('nv.lan', orderId, { category: 'EXECUTION', documentId: d.body.documentId })).status).toBe(201);
    let t = await as('nv.lan').get(`/tasks/${orderId}`);
    expect(t.body.draftApprovedAt).toBeNull();
    await as('tp.ketoan').post(`/tasks/${orderId}/order/approve-draft`).expect(200);
    t = await as('nv.lan').get(`/tasks/${orderId}`);
    expect(t.body.draftApprovedByName).toBe('Hoàng Văn Cường');
  });

  it('nháp sai: yêu cầu kế toán sửa (ghi lý do), kế toán tải bản mới thì chờ duyệt lại', async () => {
    expect((await as('nv.lan').post(`/tasks/${orderId}/order/reject-draft`, { reason: 'Sai mã số thuế' })).status).toBe(403);
    expect((await as('tp.kinhdoanh').post(`/tasks/${orderId}/order/reject-draft`, {})).status).toBe(400);
    const r = await as('tp.kinhdoanh').post(`/tasks/${orderId}/order/reject-draft`, { reason: 'Sai mã số thuế' });
    expect(r.status).toBe(200);
    expect(r.body.draftApprovedAt).toBeNull();
    expect(r.body.draftRejectReason).toBe('Sai mã số thuế');
    expect(r.body.draftRejectedByName).toBe('Đặng Thu Hà');
    expect(r.body.can.approveDraft).toBe(false);
    expect(r.body.can.rejectDraft).toBe(false);
    const n = await prisma.notification.findFirst({ where: { taskId: orderId, recipientId: ids['nv.lan'], type: 'ORDER_DRAFT_REJECTED' } });
    expect(n?.body).toMatch(/Sai mã số thuế/);
    expect(await prisma.taskComment.count({ where: { taskId: orderId, content: { contains: 'Sai mã số thuế' }, documentId: { not: null } } })).toBe(1);
    expect((await as('nv.lan').get('/tasks?view=invoice&invoiceDraft=REJECTED')).body.items.map((x: any) => x.id)).toContain(orderId);
    expect((await as('nv.lan').get('/tasks?view=invoice&invoiceDraft=PENDING')).body.items.map((x: any) => x.id)).not.toContain(orderId);
    expect((await as('nv.lan').post(`/tasks/${orderId}/order/invoiced`, { invoiceNo: '0000123' })).status).toBe(400);
    const docs = await as('nv.lan').get(`/tasks/${orderId}/documents`);
    const draft = docs.body.find((x: any) => x.isDraftInvoice);
    await upDoc('nv.lan', orderId, { category: 'EXECUTION', documentId: draft.id }).expect(201);
    const t = await as('nv.lan').get(`/tasks/${orderId}`);
    expect(t.body.draftRejectedAt).toBeNull();
    expect(t.body.draftRejectReason).toBeNull();
    expect((await as('nv.lan').get('/tasks?view=invoice&invoiceDraft=PENDING')).body.items.map((x: any) => x.id)).toContain(orderId);
    await as('nv.nam').post(`/tasks/${orderId}/order/approve-draft`).expect(200);
  });

  it('chỉ kế toán xác nhận đã xuất hóa đơn (bắt buộc số hóa đơn và file đã ký); có thể hoàn tác', async () => {
    expect((await upDoc('nv.nam', orderId, { category: 'EXECUTION', signedInvoice: 'true' })).status).toBe(403);
    const noFile = await as('nv.lan').post(`/tasks/${orderId}/order/invoiced`, { invoiceNo: '0000123' });
    expect(noFile.status).toBe(400);
    expect(noFile.body.code).toBe('SIGNED_INVOICE_REQUIRED');
    const sid = await signed('nv.lan', orderId);
    expect((await as('nv.nam').post(`/tasks/${orderId}/order/invoiced`, { invoiceNo: '0000123', signedDocumentId: sid })).status).toBe(403);
    expect((await as('nv.lan').post(`/tasks/${orderId}/order/invoiced`, { signedDocumentId: sid })).status).toBe(400);
    const r = await as('nv.lan').post(`/tasks/${orderId}/order/invoiced`, { invoiceNo: '0000123', signedDocumentId: sid });
    expect(r.status).toBe(200);
    expect(r.body.invoiceDocumentId).toBe(sid);
    expect((await as('nv.lan').del(`/documents/${sid}`)).status).toBe(403);
    expect(r.body.orderStage).toBe('INVOICED');
    expect(r.body.invoiceNo).toBe('0000123');
    expect(r.body.invoicedByName).toBe('Đỗ Thị Lan');
    const n = await prisma.notification.findFirst({ where: { recipientId: ids['tp.kinhdoanh'], taskId: orderId, type: 'ORDER_INVOICED' } });
    expect(n?.title).toMatch(/0000123/);
    const inbox = await as('nv.lan').get('/tasks?view=invoice');
    expect(inbox.body.items.map((x: any) => x.id)).not.toContain(orderId);
    const done = await as('nv.lan').get('/tasks?view=invoiced');
    expect(done.body.items.map((x: any) => x.id)).toContain(orderId);
    const u = await as('tp.ketoan').post(`/tasks/${orderId}/order/undo-invoice`, { reason: 'Nhập nhầm số' });
    expect(u.body.orderStage).toBe('AWAITING_INVOICE');
    expect(u.body.invoiceNo).toBeNull();
    const counts = await as('tp.kinhdoanh').get('/customers');
    expect(counts.body.find((c: any) => c.id === htv).orders.AWAITING_INVOICE).toBe(1);
  });

  it('hóa đơn đã ký bị sai: người giao/chịu trách nhiệm báo, việc quay lại Cần sửa nháp để làm lại', async () => {
    await as('nv.lan').post(`/tasks/${orderId}/order/invoiced`, { invoiceNo: '0000124', signedDocumentId: await signed('nv.lan', orderId) }).expect(200);
    expect((await as('nv.linh').post(`/tasks/${orderId}/order/report-wrong-invoice`, { reason: 'Sai đơn giá' })).status).toBe(404);
    expect((await as('nv.nam').post(`/tasks/${orderId}/order/report-wrong-invoice`, {})).status).toBe(400);
    const r = await as('nv.nam').post(`/tasks/${orderId}/order/report-wrong-invoice`, { reason: 'Sai đơn giá' });
    expect(r.status).toBe(200);
    expect(r.body.orderStage).toBe('AWAITING_INVOICE');
    expect(r.body.invoiceNo).toBeNull();
    expect(r.body.draftApprovedAt).toBeNull();
    expect(r.body.draftRejectReason).toMatch(/0000124.*Sai đơn giá/);
    expect(r.body.can.reportWrongInvoice).toBe(false);
    const n = await prisma.notification.findFirst({ where: { taskId: orderId, recipientId: ids['nv.lan'], type: 'ORDER_DRAFT_REJECTED' }, orderBy: { createdAt: 'desc' } });
    expect(n?.title).toMatch(/bị sai/);
    expect((await as('nv.lan').get('/tasks?view=invoice&invoiceDraft=REJECTED')).body.items.map((x: any) => x.id)).toContain(orderId);
    expect((await as('nv.lan').post(`/tasks/${orderId}/order/invoiced`, { invoiceNo: '0000125' })).status).toBe(400);
    const draft = (await as('nv.lan').get(`/tasks/${orderId}/documents`)).body.find((x: any) => x.isDraftInvoice);
    await upDoc('nv.lan', orderId, { category: 'EXECUTION', documentId: draft.id }).expect(201);
    await as('tp.kinhdoanh').post(`/tasks/${orderId}/order/approve-draft`).expect(200);
    const ok = await as('nv.lan').post(`/tasks/${orderId}/order/invoiced`, { invoiceNo: '0000125', signedDocumentId: await signed('nv.lan', orderId) });
    expect(ok.body.invoiceNo).toBe('0000125');
    await as('tp.ketoan').post(`/tasks/${orderId}/order/undo-invoice`, { reason: 'Đưa về trạng thái cho ca sau' }).expect(200);
  });

  it('trang Công việc chia nhóm: Đang thực hiện → Chờ tiếp nhận → Chuyển phòng kế toán → Hoàn thành', async () => {
    const r = await as('tp.kinhdoanh').get('/tasks?view=created&sort=group&withGroupCounts=1&pageSize=100');
    expect(r.status).toBe(200);
    const rank = (t: any) => (t.status === 'CANCELLED' ? 9 : t.status === 'TODO' ? 1 : t.status === 'COMPLETED' ? (t.orderStage === 'AWAITING_INVOICE' ? 2 : 3) : 0);
    const ranks = r.body.items.map(rank);
    expect(ranks).toEqual([...ranks].sort((a: number, b: number) => a - b));
    expect(ranks).not.toContain(9);
    const gc = r.body.groupCounts;
    expect(gc.DOING + gc.TODO + gc.ACCOUNTING + gc.DONE).toBe(r.body.total);
    expect(r.body.items.find((x: any) => x.id === orderId)).toBeTruthy();
    const acc = await as('tp.kinhdoanh').get('/tasks?view=created&group=ACCOUNTING');
    expect(acc.body.total).toBe(gc.ACCOUNTING);
    expect(acc.body.items.every((x: any) => x.status === 'COMPLETED' && x.orderStage === 'AWAITING_INVOICE')).toBe(true);
    const p2 = await as('tp.kinhdoanh').get('/tasks?view=created&sort=group&pageSize=2&page=2');
    expect(p2.body.items.map((x: any) => x.id)).toEqual(r.body.items.slice(2, 4).map((x: any) => x.id));
  });

  it('đề nghị xuất hóa đơn khi việc chưa xong; kế toán tải nháp sớm cũng đưa việc vào mục Hóa đơn', async () => {
    const r = await as('tp.kinhdoanh').post('/tasks', baseTask({ title: 'Đơn hàng HTV 11/12/2026', customerId: htv }));
    expect((await as('nv.linh').post(`/tasks/${r.body.id}/order/handover`)).status).toBe(404);
    const h = await as('nv.nam').post(`/tasks/${r.body.id}/order/handover`);
    expect(h.status).toBe(200);
    expect(h.body.orderStage).toBe('AWAITING_INVOICE');
    expect(h.body.status).toBe('TODO');
    expect(h.body.productionDoneByName).toBe('Bùi Hoài Nam');
    expect((await as('nv.nam').post(`/tasks/${r.body.id}/order/handover`)).status).toBe(403);

    const r2 = await as('tp.kinhdoanh').post('/tasks', baseTask({ title: 'Đơn hàng HTV nháp sớm', customerId: htv }));
    expect((await upDoc('nv.lan', r2.body.id, { category: 'EXECUTION', draftInvoice: 'true' })).status).toBe(201);
    const t = await as('nv.lan').get(`/tasks/${r2.body.id}`);
    expect(t.body.orderStage).toBe('AWAITING_INVOICE');
    expect(t.body.hasDraftInvoice).toBe(true);
    expect(t.body.status).toBe('TODO');
    // kế toán chưa đẩy được tài liệu thường khi việc chưa sang hóa đơn
    const r3 = await as('tp.kinhdoanh').post('/tasks', baseTask({ title: 'Đơn hàng HTV chưa chuyển', customerId: htv }));
    expect((await upDoc('nv.lan', r3.body.id, { category: 'EXECUTION' }, 'chung-tu.pdf')).status).toBe(403);
    expect((await upDoc('nv.lan', r3.body.id, { category: 'ASSIGNMENT', draftInvoice: 'true' })).status).toBe(403);
    const p = await as('tp.kinhdoanh').post('/tasks', baseTask({ title: 'Việc thường có hóa đơn' }));
    expect((await upDoc('tp.kinhdoanh', p.body.id, { category: 'EXECUTION', draftInvoice: 'true' })).status).toBe(403);
  });

  it('xuất một hóa đơn cho nhiều việc cùng khách; việc không thu tiền bấm "Không cần hóa đơn"', async () => {
    const mk = async (title: string, customerId = htv) => {
      const r = await as('tp.kinhdoanh').post('/tasks', baseTask({ title, customerId }));
      await as('nv.nam').post(`/tasks/${r.body.id}/order/handover`).expect(200);
      return r.body.id as string;
    };
    const a = await mk('Đơn hàng HTV gộp A');
    const b = await mk('Đơn hàng HTV gộp B');
    const other = await as('tp.kinhdoanh').post('/customers', { code: 'KXV', name: 'Kim Xuân Việt' });
    const c = await mk('Đơn hàng KXV', other.body.id);
    // cần một nháp đã duyệt trong nhóm
    expect((await as('nv.lan').post('/tasks/invoice-batch', { taskIds: [a, b], invoiceNo: '0000777' })).status).toBe(400);
    await upDoc('nv.lan', a, { category: 'EXECUTION', draftInvoice: 'true' }).expect(201);
    await as('tp.kinhdoanh').post(`/tasks/${a}/order/approve-draft`).expect(200);
    // không gộp khác khách hàng
    expect((await as('nv.lan').post('/tasks/invoice-batch', { taskIds: [a, c], invoiceNo: '0000777' })).status).toBe(400);
    expect((await as('nv.nam').post('/tasks/invoice-batch', { taskIds: [a, b], invoiceNo: '0000777' })).status).toBe(403);
    const ok = await as('nv.lan').post('/tasks/invoice-batch', { taskIds: [a, b], invoiceNo: '0000777' });
    expect(ok.status).toBe(200);
    expect(ok.body.updated).toBe(2);
    for (const id of [a, b]) {
      const t = await as('nv.lan').get(`/tasks/${id}`);
      expect(t.body.orderStage).toBe('INVOICED');
      expect(t.body.invoiceNo).toBe('0000777');
    }
    const nc = await as('nv.lan').post(`/tasks/${c}/order/no-invoice`);
    expect(nc.status).toBe(200);
    expect(nc.body.orderStage).toBe('INVOICED');
    expect(nc.body.noInvoice).toBe(true);
    expect(nc.body.invoiceNo).toBeNull();
    expect((await as('nv.nam').post(`/tasks/${c}/order/no-invoice`)).status).toBe(403);
    const u = await as('nv.lan').post(`/tasks/${c}/order/undo-invoice`, { reason: 'Có thu phí' });
    expect(u.body.noInvoice).toBe(false);
  });

  it('kế toán đẩy chứng từ khi việc ở mục Hóa đơn; xóa nháp thì bỏ duyệt', async () => {
    const r = await as('tp.kinhdoanh').post('/tasks', baseTask({ title: 'Đơn hàng HTV tài liệu kế toán', customerId: htv }));
    const id = r.body.id;
    await as('nv.nam').post(`/tasks/${id}/order/handover`).expect(200);
    const lan = await as('nv.lan').get(`/tasks/${id}`);
    expect(lan.body.can.uploadExecution).toBe(true);
    expect(lan.body.can.supplement).toBe(true);
    expect(lan.body.can.uploadAssignment).toBe(false);
    expect(lan.body.can.uploadAcceptance).toBe(false);
    const doc = await upDoc('nv.lan', id, { category: 'EXECUTION' }, 'chung-tu.pdf');
    expect(doc.status).toBe(201);
    expect((await upDoc('tp.ketoan', id, { category: 'EXECUTION', parentId: doc.body.documentId }, 'bo-sung.pdf')).status).toBe(201);
    const d = await upDoc('nv.lan', id, { category: 'EXECUTION', draftInvoice: 'true' });
    await as('tp.kinhdoanh').post(`/tasks/${id}/order/approve-draft`).expect(200);
    const sign = await as('nv.lan').get('/tasks?view=invoice&invoiceDraft=HAS');
    expect(sign.body.items.map((x: any) => x.id)).toContain(id);
    expect((await as('nv.lan').get('/tasks?view=invoice&invoiceDraft=X')).status).toBe(400);
    expect((await as('nv.lan').del(`/documents/${d.body.documentId}`)).status).toBeLessThan(300);
    const t = await as('nv.lan').get(`/tasks/${id}`);
    expect(t.body.hasDraftInvoice).toBe(false);
    expect(t.body.draftApprovedAt).toBeNull();
    // người ngoài phòng kế toán, không tham gia đơn vẫn không tải lên được
    expect((await upDoc('nv.linh', id, { category: 'EXECUTION' }, 'x.pdf')).status).toBe(404);
  });

  it('gợi ý khách hàng cho việc cũ theo tên và gán hàng loạt', async () => {
    const a = await as('tp.kinhdoanh').post('/tasks', baseTask({ title: 'Đơn hàng TTO đặt 05/12/2026' }));
    const b = await as('tp.kinhdoanh').post('/tasks', baseTask({ title: 'Đơn hàng công ty CT 12/12/2026' }));
    const c = await as('tp.kinhdoanh').post('/tasks', baseTask({ title: 'đơn hàng htv bổ sung' }));
    const d = await as('tp.kinhdoanh').post('/tasks', baseTask({ title: 'Đơn hàng Đa Phương Tiện Đặt 10/12/2026' }));
    const s = await as('tp.kinhdoanh').get('/customers/suggestions');
    expect(s.status).toBe(200);
    const m = s.body.matched.find((x: any) => x.customer.id === htv);
    expect(m.tasks.map((x: any) => x.id)).toContain(c.body.id);
    const names = Object.fromEntries(s.body.unknown.map((x: any) => [x.name, x]));
    expect(names.TTO.tasks.map((x: any) => x.id)).toEqual([a.body.id]);
    expect(names.CT.tasks.map((x: any) => x.id)).toEqual([b.body.id]);
    expect(names['Đa Phương Tiện'].suggestedCode).toBe('DPT');
    expect(names['Đa Phương Tiện'].tasks.map((x: any) => x.id)).toEqual([d.body.id]);
    // nhân viên không có quyền đổi khách hàng nên không thấy gợi ý
    expect((await as('nv.nam').get('/customers/suggestions')).body.matched).toHaveLength(0);

    const cr = await as('tp.kinhdoanh').post('/customers/create-and-assign', { code: 'TTO', name: 'TTO', taskIds: [a.body.id] });
    expect(cr.status).toBe(201);
    expect(cr.body.updated).toBe(1);
    expect((await as('nv.nam').post('/customers/assign', { customerId: htv, taskIds: [c.body.id] })).status).toBe(403);
    await as('tp.kinhdoanh').post('/customers/assign', { customerId: htv, taskIds: [c.body.id] }).expect(200);
    const t = await as('tp.kinhdoanh').get(`/tasks/${c.body.id}`);
    expect(t.body.customer.id).toBe(htv);
    expect(t.body.orderStage).toBe('PRODUCTION');
  });

  it('khách hàng đã có đơn thì không xóa được', async () => {
    expect((await as('admin').del(`/customers/${htv}`)).status).toBe(409);
  });
});

describe('Khách hàng tối giản và danh mục hàng hóa theo loại công việc', () => {
  it('loại có tên chứa "Sản xuất" là loại sản xuất', async () => {
    const tt = await prisma.taskType.create({ data: { code: 'KD_SX', name: 'Kinh doanh/Sản xuất' } });
    const types = await as('tp.kinhdoanh').get('/config/task-types');
    expect(types.body.find((x: any) => x.id === tt.id).isProduction).toBe(true);
    await prisma.taskType.delete({ where: { id: tt.id } });
  });

  it('khách hàng chỉ bắt buộc tên; mã viết tắt tự tạo', async () => {
    const r = await as('admin').post('/customers', { name: 'Công ty Viễn thông Nam Á', representative: 'Nguyễn Văn B', address: 'Hà Nội', taxCode: '0101234567', email: 'ketoan@nama.vn' });
    expect(r.status).toBe(201);
    expect(r.body.code).toBe('CTVTNA');
    expect(r.body.representative).toBe('Nguyễn Văn B');
    expect((await as('admin').post('/customers', { name: '' })).status).toBe(400);
  });

  it('hàng chính và phụ kiện chỉ khai báo được ở loại công việc đã cấu hình', async () => {
    expect((await as('nv.nam').post('/products', { name: 'X' })).status).toBe(403);
    const main = await as('admin').post('/products', { name: 'Cụm thu', model: 'VNA-1101', unit: 'Bộ', taskTypeIds: [ids.THUONG_XUYEN] });
    expect(main.status).toBe(201);
    const tu = await as('admin').post('/products', { name: 'Tủ bảo vệ', parentId: main.body.id });
    const anten = await as('admin').post('/products', { name: 'Anten 4G', parentId: main.body.id });
    const other = await as('admin').post('/products', { name: 'Hàng loại khác', taskTypeIds: [ids.CAN_BAO_CAO] });
    const l = await as('tp.kinhdoanh').get(`/products?taskTypeId=${ids.THUONG_XUYEN}`);
    expect(l.body.map((p: any) => p.name)).toEqual(['Cụm thu']);
    expect(l.body[0].accessories.map((a: any) => a.name).sort()).toEqual(['Anten 4G', 'Tủ bảo vệ']);

    const items = [{ productId: anten.body.id, quantity: 2 }, { productId: main.body.id, quantity: 2 }, { productId: tu.body.id, quantity: 1 }];
    const t = await as('tp.kinhdoanh').post('/tasks', baseTask({ title: 'Lắp đặt cụm thu', items }));
    expect(t.status).toBe(201);
    expect(t.body.items.map((i: any) => [i.name, i.quantity])).toEqual([['Cụm thu', 2], ['Anten 4G', 2], ['Tủ bảo vệ', 1]]);
    expect(t.body.items[0].model).toBe('VNA-1101');
    // loại có cấu hình hàng hóa được coi là loại sản xuất (chọn được khách hàng)
    const types = await as('tp.kinhdoanh').get('/config/task-types');
    expect(types.body.find((x: any) => x.id === ids.CAN_BAO_CAO).isProduction).toBe(true);
    // phụ kiện thiếu hàng chính, hàng không thuộc loại công việc
    expect((await as('tp.kinhdoanh').post('/tasks', baseTask({ items: [{ productId: tu.body.id, quantity: 1 }] }))).status).toBe(400);
    expect((await as('tp.kinhdoanh').post('/tasks', baseTask({ items: [{ productId: other.body.id, quantity: 1 }] }))).status).toBe(400);
    // sửa số lượng
    const u = await as('tp.kinhdoanh').put(`/tasks/${t.body.id}`, { rowVersion: t.body.rowVersion, items: [{ productId: main.body.id, quantity: 5 }] });
    expect(u.status).toBe(200);
    expect(u.body.items).toEqual([expect.objectContaining({ name: 'Cụm thu', quantity: 5, unit: 'Bộ' })]);
    // tiến độ theo số lượng từng mục
    await as('tp.kinhdoanh').put(`/tasks/${t.body.id}`, { rowVersion: u.body.rowVersion, items: [{ productId: main.body.id, quantity: 4 }, { productId: anten.body.id, quantity: 4 }] }).expect(200);
    await as('nv.nam').post(`/tasks/${t.body.id}/accept`).expect(200);
    const p = await as('nv.nam').post(`/tasks/${t.body.id}/progress`, { percent: 0, content: 'Đã lắp 2 cụm, xong anten', itemsDone: [{ productId: main.body.id, doneQuantity: 2 }, { productId: anten.body.id, doneQuantity: 99 }] });
    expect(p.status).toBe(201);
    expect(p.body.progressPercent).toBe(75);
    expect(p.body.items.map((i: any) => i.doneQuantity)).toEqual([2, 4]);
    expect((await as('nv.nam').post(`/tasks/${t.body.id}/progress`, { percent: 0, content: 'x x x', itemsDone: [{ productId: tu.body.id, doneQuantity: 1 }] })).status).toBe(400);

    // Hàng ngoài danh mục: hàng chính tự thêm (Loa) kèm phụ kiện tự thêm, và phụ kiện tự thêm dưới hàng trong danh mục
    const loa = '5b7c8d9e-0000-4000-8000-000000000001', day = '5b7c8d9e-0000-4000-8000-000000000002', jack = '5b7c8d9e-0000-4000-8000-000000000003';
    const c = await as('tp.kinhdoanh').post('/tasks', baseTask({ title: 'Lắp loa', items: [
      { productId: loa, custom: true, name: ' Loa ', unit: 'Chiếc', quantity: 3 },
      { productId: main.body.id, quantity: 1 },
      { productId: jack, custom: true, name: 'Jack nối', quantity: 2, parentProductId: main.body.id },
      { productId: day, custom: true, name: 'Dây loa', unit: 'Mét', quantity: 50, parentProductId: loa },
    ] }));
    expect(c.status).toBe(201);
    expect(c.body.items.map((i: any) => [i.name, i.unit, i.quantity, !!i.custom])).toEqual([
      ['Loa', 'Chiếc', 3, true], ['Dây loa', 'Mét', 50, true], ['Cụm thu', 'Bộ', 1, false], ['Jack nối', 'Cái', 2, true],
    ]);
    // Tiến độ theo hàng ngoài danh mục
    await as('nv.nam').post(`/tasks/${c.body.id}/accept`).expect(200);
    const cp = await as('nv.nam').post(`/tasks/${c.body.id}/progress`, { percent: 0, content: 'Đã lắp 1 loa', itemsDone: [{ productId: loa, doneQuantity: 1 }] });
    expect(cp.status).toBe(201);
    expect(cp.body.items[0].doneQuantity).toBe(1);
    // Thiếu tên, phụ kiện không có hàng chính, dùng trùng id sản phẩm thật
    expect((await as('tp.kinhdoanh').post('/tasks', baseTask({ items: [{ productId: loa, custom: true, name: '  ', quantity: 1 }] }))).status).toBe(400);
    expect((await as('tp.kinhdoanh').post('/tasks', baseTask({ items: [{ productId: day, custom: true, name: 'Dây', quantity: 1, parentProductId: loa }] }))).status).toBe(400);
    expect((await as('tp.kinhdoanh').post('/tasks', baseTask({ items: [{ productId: tu.body.id, custom: true, name: 'Giả', quantity: 1 }] }))).status).toBe(400);
  });
  it('thống kê kinh doanh: chỉ người có quyền xem, cộng hàng chính theo đã làm/đang làm/chưa làm, phụ kiện nằm dưới hàng chính', async () => {
    expect((await as('tp.kinhdoanh').get('/reports/business')).status).toBe(403);
    expect((await as('nv.nam').get('/reports/business')).status).toBe(403);
    const r = await as('admin').get('/reports/business');
    expect(r.status).toBe(200);
    const cum = r.body.rows.find((x: any) => x.name === 'Cụm thu');
    // "Lắp đặt cụm thu" (4, đã tích 2) và "Lắp loa" (1) đều đã tiếp nhận: phần đã tích tính vào Đã làm
    expect(cum).toEqual(expect.objectContaining({ done: 2, doing: 3, todo: 0, tasks: 2 }));
    expect(cum.accessories.map((a: any) => [a.name, a.done, a.doing]).sort()).toEqual([['Anten 4G', 4, 0], ['Jack nối', 0, 2]]);
    const loa = r.body.rows.find((x: any) => x.name === 'Loa');
    expect(loa.custom).toBe(true);
    expect(loa).toEqual(expect.objectContaining({ done: 1, doing: 2 }));
    expect(loa.accessories.map((a: any) => [a.name, a.unit, a.doing])).toEqual([['Dây loa', 'Mét', 50]]);
    // Việc chưa tiếp nhận tính vào Chưa làm
    const todo = await as('tp.kinhdoanh').post('/tasks', baseTask({ title: 'Đơn chưa nhận', items: [{ productId: (await as('admin').get('/products?all=1')).body.find((p: any) => p.name === 'Cụm thu').id, quantity: 7 }] }));
    expect(todo.status).toBe(201);
    const r2 = await as('admin').get('/reports/business');
    expect(r2.body.rows.find((x: any) => x.name === 'Cụm thu')).toEqual(expect.objectContaining({ done: 2, doing: 3, todo: 7 }));
    // Thẻ tổng chỉ tính hàng chính
    expect(r.body.summary.doing).toBe(r.body.rows.reduce((s: number, x: any) => s + x.doing, 0));
    expect(r.body.taskTypes.map((t: any) => t.id)).toEqual(expect.arrayContaining([ids.THUONG_XUYEN, ids.CAN_BAO_CAO]));
    // Gán quyền cho vai trò khác thì xem được
    const perms = await as('admin').get('/roles/permissions');
    expect(perms.body.some((p: any) => p.code === 'business.view')).toBe(true);
  });
});
