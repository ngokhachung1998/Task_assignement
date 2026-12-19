/* eslint-disable no-console */
import { PrismaClient } from '@prisma/client';
import { hashPassword } from '../src/auth/password';
import { PERMISSIONS, ROLE_DEFAULTS } from '../src/common/permissions';

const prisma = new PrismaClient();

/** Dữ liệu nền bắt buộc: quyền, vai trò, trạng thái, mức ưu tiên, loại công việc, quy trình, tài khoản quản trị */
export async function seedBase() {
  for (const p of Object.values(PERMISSIONS)) {
    await prisma.permission.upsert({ where: { code: p.code }, update: { module: p.module, description: p.description }, create: p });
  }
  const perms = await prisma.permission.findMany();
  const permId = new Map(perms.map((p) => [p.code, p.id]));
  for (const [code, def] of Object.entries(ROLE_DEFAULTS)) {
    const role = await prisma.role.upsert({ where: { code }, update: { isSystem: true }, create: { code, name: def.name, isSystem: true } });
    if (code === 'ADMIN' || !(await prisma.rolePermission.count({ where: { roleId: role.id } }))) {
      await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
      await prisma.rolePermission.createMany({ data: def.permissions.map((c) => ({ roleId: role.id, permissionId: permId.get(c)! })) });
    }
  }

  const statuses = [
    ['TODO', 'Việc cần làm', '#5B6675'],
    ['IN_PROGRESS', 'Đang thực hiện', '#2563A8'],
    ['PENDING_APPROVAL', 'Chờ phê duyệt', '#A86A12'],
    ['COMPLETED', 'Hoàn thành', '#2E7D5B'],
    ['REJECTED', 'Từ chối nghiệm thu', '#B3261E'],
    ['ON_HOLD', 'Tạm dừng', '#6B5B95'],
    ['CANCELLED', 'Đã hủy', '#8A9099'],
  ] as const;
  for (const [i, [code, name, color]] of statuses.entries())
    await prisma.taskStatusConfig.upsert({ where: { code }, update: {}, create: { code, name, color, sortOrder: i } });

  const priorities = [
    ['LOW', 'Thấp', '#5B6675'],
    ['NORMAL', 'Bình thường', '#2563A8'],
    ['HIGH', 'Cao', '#A86A12'],
    ['URGENT', 'Khẩn cấp', '#B3261E'],
  ];
  for (const [i, [code, name, color]] of priorities.entries())
    await prisma.priority.upsert({ where: { code }, update: {}, create: { code, name, color, sortOrder: i } });

  let simple = await prisma.approvalWorkflow.findFirst({ where: { name: 'Người giao việc phê duyệt' } });
  if (!simple)
    simple = await prisma.approvalWorkflow.create({
      data: { name: 'Người giao việc phê duyệt', description: 'Một cấp: người giao việc nghiệm thu', steps: { create: [{ stepOrder: 1, name: 'Người giao việc nghiệm thu', approverType: 'ASSIGNER' }] } },
    });
  let twoLevel = await prisma.approvalWorkflow.findFirst({ where: { name: 'Hai cấp: trưởng phòng và người giao' } });
  if (!twoLevel)
    twoLevel = await prisma.approvalWorkflow.create({
      data: {
        name: 'Hai cấp: trưởng phòng và người giao',
        description: 'Trưởng phòng kiểm tra trước, người giao việc phê duyệt cuối',
        steps: { create: [{ stepOrder: 1, name: 'Trưởng phòng kiểm tra', approverType: 'DEPT_MANAGER' }, { stepOrder: 2, name: 'Người giao việc phê duyệt', approverType: 'ASSIGNER' }] },
      },
    });

  const types: [string, string, string, Partial<{ isRecurring: boolean; requiresProgressReport: boolean }>, string][] = [
    ['THUONG_XUYEN', 'Công việc thường xuyên', 'Việc lặp lại trong chức năng nhiệm vụ', {}, simple.id],
    ['DOT_XUAT', 'Công việc đột xuất', 'Phát sinh ngoài kế hoạch', {}, simple.id],
    ['KE_HOACH', 'Công việc theo kế hoạch', 'Thuộc kế hoạch tháng/quý/năm', { requiresProgressReport: true }, simple.id],
    ['DU_AN', 'Công việc theo dự án', 'Thuộc một dự án cụ thể', { requiresProgressReport: true }, simple.id],
    ['CO_THOI_HAN', 'Công việc có thời hạn', 'Có mốc hoàn thành bắt buộc', {}, simple.id],
    ['DINH_KY', 'Công việc định kỳ', 'Tự động sinh theo chu kỳ', { isRecurring: true }, simple.id],
    ['CAN_BAO_CAO', 'Công việc cần báo cáo', 'Bắt buộc báo cáo tiến độ và nộp báo cáo kết quả', { requiresProgressReport: true }, simple.id],
    ['DUYET_NHIEU_CAP', 'Công việc cần phê duyệt nhiều cấp', 'Trưởng phòng và người giao cùng nghiệm thu', {}, twoLevel.id],
  ];
  for (const [code, name, description, flags, workflowId] of types) {
    const exists = await prisma.taskType.findUnique({ where: { code } });
    if (exists) continue;
    const t = await prisma.taskType.create({ data: { code, name, description, workflowId, ...flags } });
    if (code === 'DU_AN')
      await prisma.taskTypeField.create({ data: { taskTypeId: t.id, fieldKey: 'ten_du_an', label: 'Tên dự án', fieldType: 'TEXT', isRequired: true, sortOrder: 0 } });
    if (code === 'CAN_BAO_CAO')
      await prisma.taskTypeRequiredDocument.create({ data: { taskTypeId: t.id, category: 'ACCEPTANCE', name: 'Báo cáo kết quả thực hiện', isRequired: true } });
  }

  const adminRole = await prisma.role.findUniqueOrThrow({ where: { code: 'ADMIN' } });
  const adminUser = process.env.ADMIN_USERNAME || 'admin';
  if (!(await prisma.user.findUnique({ where: { username: adminUser } }))) {
    const pwd = process.env.ADMIN_PASSWORD || 'Admin@123';
    await prisma.user.create({
      data: {
        username: adminUser,
        fullName: 'Quản trị hệ thống',
        passwordHash: await hashPassword(pwd),
        mustChangePassword: !process.env.ADMIN_PASSWORD,
        roles: { create: [{ roleId: adminRole.id }] },
      },
    });
    console.log(`Đã tạo tài khoản quản trị: ${adminUser} / ${process.env.ADMIN_PASSWORD ? '(theo ADMIN_PASSWORD)' : pwd}`);
  }
}

/** Dữ liệu mẫu để dùng thử (SEED_DEMO=true) */
export async function seedDemo() {
  if (await prisma.department.findUnique({ where: { code: 'BGD' } })) return;
  const roles = Object.fromEntries((await prisma.role.findMany()).map((r) => [r.code, r.id]));
  const pos = {
    gd: await prisma.position.create({ data: { name: 'Giám đốc', level: 10 } }),
    tp: await prisma.position.create({ data: { name: 'Trưởng phòng', level: 7 } }),
    nv: await prisma.position.create({ data: { name: 'Chuyên viên', level: 3 } }),
  };
  const pwd = await hashPassword('Demo@123');
  const mk = (username: string, fullName: string, role: string, departmentId: string | null, positionId: string, managerId?: string) =>
    prisma.user.create({ data: { username, fullName, email: `${username}@example.com`, passwordHash: pwd, departmentId, positionId, managerId, roles: { create: [{ roleId: roles[role] }] } } });

  const bgd = await prisma.department.create({ data: { code: 'BGD', name: 'Ban Giám đốc' } });
  const gd = await mk('giamdoc', 'Nguyễn Văn An', 'MANAGER', bgd.id, pos.gd.id);
  await prisma.department.update({ where: { id: bgd.id }, data: { managerId: gd.id } });
  const depts = [
    ['HCNS', 'Phòng Hành chính - Nhân sự', 'tp.hcns', 'Trần Thị Bình', [['nv.hoa', 'Lê Thị Hoa'], ['nv.minh', 'Phạm Văn Minh']]],
    ['KT', 'Phòng Kế toán', 'tp.ketoan', 'Hoàng Văn Cường', [['nv.lan', 'Đỗ Thị Lan'], ['nv.tuan', 'Vũ Anh Tuấn']]],
    ['KD', 'Phòng Kinh doanh', 'tp.kinhdoanh', 'Đặng Thu Hà', [['nv.nam', 'Bùi Hoài Nam'], ['nv.linh', 'Ngô Khánh Linh'], ['nv.duc', 'Trịnh Minh Đức']]],
  ] as const;
  for (const [code, name, tpUser, tpName, staff] of depts) {
    const d = await prisma.department.create({ data: { code, name, parentId: bgd.id } });
    const tp = await mk(tpUser, tpName, 'MANAGER', d.id, pos.tp.id, gd.id);
    await prisma.department.update({ where: { id: d.id }, data: { managerId: tp.id } });
    for (const [u, n] of staff) await mk(u, n, 'EMPLOYEE', d.id, pos.nv.id, tp.id);
  }
  console.log('Đã tạo dữ liệu mẫu. Mật khẩu các tài khoản mẫu: Demo@123 (giamdoc, tp.hcns, tp.ketoan, tp.kinhdoanh, nv.hoa, nv.minh, ...)');
}

if (require.main === module) {
  (async () => {
    await seedBase();
    if (process.env.SEED_DEMO === 'true') await seedDemo();
  })()
    .catch((e) => {
      console.error(e);
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
}
