// Tạo dữ liệu công việc mẫu qua API (chạy sau `SEED_DEMO=true npm run seed`, khi API đang chạy)
// Lưu ý: API giới hạn số lần đăng nhập mỗi phút; nếu bị 429, chờ 1 phút rồi chạy lại.
// Cách dùng: API_URL=http://localhost:3000 node scripts/demo-tasks.mjs
const API = (process.env.API_URL || 'http://localhost:3000') + '/api/v1';
const PW = process.env.DEMO_PASSWORD || 'Demo@123';

const sessions = new Map();
async function login(username) {
  if (sessions.has(username)) return sessions.get(username);
  const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: PW }) });
  if (!r.ok) throw new Error(`Đăng nhập ${username} thất bại: ${r.status}`);
  const { accessToken } = await r.json();
  const call = async (method, url, body) => {
    const res = await fetch(API + url, { method, headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${method} ${url}: ${j.message}`);
    return j;
  };
  const api = { get: (u) => call('GET', u), post: (u, b) => call('POST', u, b ?? {}) };
  sessions.set(username, api);
  return api;
}

const days = (n) => new Date(Date.now() + n * 86400000).toISOString();

const main = async () => {
  const hcns = await login('tp.hcns');
  const kd = await login('tp.kinhdoanh');
  const types = await hcns.get('/config/task-types');
  const pr = Object.fromEntries((await hcns.get('/config/priorities')).map((p) => [p.code, p.id]));
  const type = (code) => types.find((t) => t.code === code)?.id ?? types[0].id;
  const users = Object.fromEntries((await hcns.get('/users/directory')).map((u) => [u.username, u.id]));

  const plan = [
    { by: hcns, title: 'Rà soát hồ sơ nhân sự quý IV', type: 'HANH_CHINH', p: 'NORMAL', due: 6, to: 'nv.hoa', flow: ['accept', 30] },
    { by: hcns, title: 'Chuẩn bị kế hoạch đào tạo năm 2027', type: 'HANH_CHINH', p: 'HIGH', due: 2, to: 'nv.minh', flow: ['accept', 60] },
    { by: hcns, title: 'Cập nhật nội quy lao động theo luật mới', type: 'HANH_CHINH', p: 'URGENT', due: 1, to: 'nv.hoa', collab: ['nv.minh'], flow: ['accept', 90, 'submit'] },
    { by: hcns, title: 'Tổng hợp bảng chấm công tháng 11', type: 'HANH_CHINH', p: 'NORMAL', due: 4, to: 'nv.minh', flow: ['accept', 100, 'submit', 'approve'] },
    { by: hcns, title: 'Tổ chức khám sức khỏe định kỳ', type: 'HANH_CHINH', p: 'NORMAL', due: 12, to: 'nv.hoa', flow: [] },
    { by: hcns, title: 'Soạn quy trình tiếp nhận nhân viên mới', type: 'HANH_CHINH', p: 'HIGH', due: 3, to: 'nv.minh', flow: ['accept', 80, 'submit', 'reject', 85] },
    { by: kd, title: 'Báo giá cho khách hàng Minh Phát', type: 'HANH_CHINH', p: 'URGENT', due: 1, to: 'nv.linh', flow: ['accept', 40] },
    { by: kd, title: 'Khảo sát thị trường khu vực miền Trung', type: 'HANH_CHINH', p: 'NORMAL', due: 15, to: 'nv.nam', flow: ['accept', 10] },
    { by: kd, title: 'Chăm sóc 20 khách hàng thân thiết', type: 'HANH_CHINH', p: 'LOW', due: 9, to: 'nv.linh', flow: ['accept', 50, 'submit', 'approve'] },
    { by: kd, title: 'Chuẩn bị hồ sơ dự thầu gói số 3', type: 'HANH_CHINH', p: 'HIGH', due: 5, to: 'nv.duc', flow: ['accept', 20] },
  ];
  const created = [];
  for (const t of plan) {
    const exist = await t.by.get(`/tasks?view=all&search=${encodeURIComponent(t.title)}`);
    if (exist.total) continue;
    const task = await t.by.post('/tasks', {
      title: t.title, taskTypeId: type(t.type), priorityId: pr[t.p], dueAt: days(t.due), assignMode: 'SHARED',
      description: `${t.title}. Thực hiện theo hướng dẫn của trưởng phòng, báo cáo tiến độ định kỳ.`,
      expectedOutput: 'Báo cáo kết quả và tài liệu kèm theo', targets: [{ type: 'USER', id: users[t.to] }], ownerId: users[t.to],
      collaboratorIds: (t.collab ?? []).map((u) => users[u]),
    });
    const id = task.id ?? task.tasks?.[0]?.id;
    const worker = await login(t.to);
    for (const step of t.flow) {
      if (typeof step === 'number') await worker.post(`/tasks/${id}/progress`, { percent: step, content: `Đã hoàn thành khoảng ${step}% khối lượng công việc.` });
      else if (step === 'accept') await worker.post(`/tasks/${id}/accept`);
      else if (step === 'submit') await worker.post(`/tasks/${id}/submit`, { summary: 'Đã hoàn thành, gửi anh/chị kiểm tra.' });
      else if (step === 'approve') await t.by.post(`/tasks/${id}/approve`, { comment: 'Đạt yêu cầu.' });
      else if (step === 'reject') await t.by.post(`/tasks/${id}/reject`, { reason: 'Cần bổ sung phần phân công trách nhiệm từng bộ phận.' });
    }
    created.push(t.title);
  }
  console.log(`Đã tạo ${created.length} công việc mẫu.`);
};
main().catch((e) => { console.error(e.message); process.exit(1); });
