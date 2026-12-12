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

  await seedTaskTypeGroups(simple.id);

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

type TypeFlags = Partial<{ isRecurring: boolean; requiresProgressReport: boolean }>;
/** Nhóm công việc mặc định và các loại chi tiết. [mã, tên, mô tả, loại con: [mã, tên, cờ]] */
export const DEFAULT_TASK_TYPE_GROUPS: [string, string, string, [string, string, TypeFlags?][]][] = [
  ['SX', 'Sản xuất', 'Sản xuất, lắp ráp, gia công, sửa chữa, kiểm tra chất lượng sản phẩm.', [
    ['SX_LR', 'Sản xuất – Lắp ráp'], ['SX_GC', 'Gia công'], ['SX_SC', 'Sửa chữa – Bảo dưỡng'], ['SX_KCS', 'Kiểm tra chất lượng'],
  ]],
  ['MS', 'Mua sắm', 'Tìm nhà cung cấp, hỏi giá, đặt hàng, theo dõi giao hàng, nhập hàng.', [
    ['MS_NCC', 'Tìm nhà cung cấp – Hỏi giá'], ['MS_DH', 'Đặt hàng'], ['MS_GH', 'Theo dõi giao hàng – Nhập hàng'],
  ]],
  ['CT', 'Chứng từ – Hồ sơ', 'Soạn thảo, kiểm tra, lưu trữ hợp đồng, hóa đơn, biên bản, hồ sơ.', [
    ['CT_HD', 'Hợp đồng'], ['CT_HOADON', 'Hóa đơn – Chứng từ'], ['CT_BB', 'Biên bản'], ['CT_LT', 'Lưu trữ hồ sơ'],
  ]],
  ['HOP', 'Họp – Làm việc', 'Tổ chức họp, chuẩn bị nội dung, lập biên bản và theo dõi kết luận cuộc họp.', [
    ['HOP_TC', 'Tổ chức – Chuẩn bị họp'], ['HOP_BB', 'Lập biên bản họp'], ['HOP_KL', 'Theo dõi kết luận họp'],
  ]],
  ['HTKH', 'Hỗ trợ khách hàng', 'Tiếp nhận yêu cầu, tư vấn, xử lý sự cố, bảo hành và chăm sóc khách hàng.', [
    ['HTKH_TV', 'Tiếp nhận – Tư vấn'], ['HTKH_SC', 'Xử lý sự cố'], ['HTKH_BH', 'Bảo hành'], ['HTKH_CS', 'Chăm sóc khách hàng'],
  ]],
  ['KT', 'Kỹ thuật – Công nghệ', 'Nghiên cứu, thiết kế, lập trình, triển khai và bảo trì hệ thống kỹ thuật.', [
    ['KT_TK', 'Nghiên cứu – Thiết kế'], ['KT_LT', 'Lập trình – Phát triển', { requiresProgressReport: true }], ['KT_TRK', 'Triển khai – Cài đặt'], ['KT_BT', 'Bảo trì hệ thống'],
  ]],
  ['HCNS', 'Hành chính – Nhân sự', 'Tuyển dụng, chấm công, đào tạo, quản lý nhân sự và công việc hành chính.', [
    ['HCNS_TD', 'Tuyển dụng'], ['HCNS_CC', 'Chấm công – Tiền lương'], ['HCNS_DT', 'Đào tạo'], ['HCNS_NS', 'Quản lý nhân sự'], ['HCNS_HC', 'Hành chính văn phòng'],
  ]],
  ['TC', 'Tài chính – Kế toán', 'Thanh toán, công nợ, thu chi, báo cáo tài chính và quyết toán.', [
    ['TC_TT', 'Thanh toán – Thu chi'], ['TC_CN', 'Công nợ'], ['TC_BC', 'Báo cáo tài chính'], ['TC_QT', 'Quyết toán – Thuế'],
  ]],
  ['KD', 'Kinh doanh', 'Tìm kiếm khách hàng, báo giá, hợp đồng, phát triển thị trường.', [
    ['KD_KH', 'Tìm kiếm khách hàng'], ['KD_BG', 'Báo giá'], ['KD_HD', 'Đàm phán – Hợp đồng'], ['KD_TT', 'Phát triển thị trường'],
  ]],
  ['KH', 'Kế hoạch – Báo cáo', 'Lập kế hoạch, tổng hợp tiến độ, báo cáo tuần, tháng và đánh giá kết quả.', [
    ['KH_LKH', 'Lập kế hoạch', { requiresProgressReport: true }], ['KH_TH', 'Tổng hợp tiến độ'], ['KH_BCT', 'Báo cáo tuần', { isRecurring: true }], ['KH_BCTH', 'Báo cáo tháng', { isRecurring: true }], ['KH_DG', 'Đánh giá kết quả'],
  ]],
];

/**
 * Tạo các nhóm và loại công việc mặc định, chỉ một lần (lưu dấu trong system_settings).
 * Sau đó quản trị viên tự thêm, sửa, ngừng dùng; khởi động lại không tạo lại những gì đã bị xóa.
 */
async function seedTaskTypeGroups(workflowId: string) {
  const FLAG = 'seed.task_type_groups_v1';
  if (await prisma.systemSetting.findUnique({ where: { key: FLAG } })) return;
  for (const [gi, [code, name, description, children]] of DEFAULT_TASK_TYPE_GROUPS.entries()) {
    const group =
      (await prisma.taskType.findUnique({ where: { code } })) ??
      (await prisma.taskType.create({ data: { code, name, description, workflowId, sortOrder: (gi + 1) * 10 } }));
    for (const [ci, [cc, cn, flags]] of children.entries()) {
      if (await prisma.taskType.findUnique({ where: { code: cc } })) continue;
      await prisma.taskType.create({ data: { code: cc, name: cn, parentId: group.id, workflowId, sortOrder: (ci + 1) * 10, ...(flags ?? {}) } });
    }
  }
  await prisma.systemSetting.create({ data: { key: FLAG, value: { at: new Date().toISOString() } } });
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
