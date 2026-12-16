import { promises as fs } from 'fs';
import { Injectable } from '@nestjs/common';
import { Prisma, TaskStatus } from '@prisma/client';
import * as ExcelJS from 'exceljs';
import { AuthUser } from '../common/auth-user';
import { badRequest } from '../common/errors';
import { P } from '../common/permissions';
import { ScopeService } from '../common/scope.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { OPEN_STATUSES } from '../tasks/task-access.service';
import { STATUS_LABEL } from '../tasks/tasks.service';
import { aggregateBusiness } from './business-stats';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const PdfPrinter = require('pdfmake/src/printer');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const vfs = require('pdfmake/build/vfs_fonts.js');

export interface ReportFilter {
  period?: 'day' | 'week' | 'month' | 'quarter' | 'year' | 'custom';
  from?: string;
  to?: string;
  dateField?: 'assignedAt' | 'dueAt' | 'completedAt';
  departmentId?: string;
  assigneeId?: string;
  assignerId?: string;
  taskTypeId?: string;
  status?: TaskStatus;
  priorityId?: string;
  timeliness?: 'onTime' | 'late' | 'overdue';
  groupBy?: 'employee' | 'department' | 'taskType' | 'assigner' | 'priority' | 'status';
}

const fmt = (d?: Date | null) => (d ? d.toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : '');

@Injectable()
export class ReportsService {
  constructor(private prisma: PrismaService, private scope: ScopeService, private settings: SettingsService) {}

  resolveRange(f: ReportFilter): { from?: Date; to?: Date; label: string } {
    const now = new Date();
    if (!f.period || f.period === 'custom') {
      const from = f.from ? new Date(f.from) : undefined;
      const to = f.to ? new Date(f.to) : undefined;
      if (to) to.setHours(23, 59, 59, 999);
      return { from, to, label: from || to ? `${fmt(from) || '...'} - ${fmt(to) || '...'}` : 'Toàn bộ thời gian' };
    }
    const s = new Date(now);
    s.setHours(0, 0, 0, 0);
    if (f.period === 'week') s.setDate(s.getDate() - ((s.getDay() + 6) % 7));
    if (f.period === 'month') s.setDate(1);
    if (f.period === 'quarter') { s.setMonth(Math.floor(s.getMonth() / 3) * 3); s.setDate(1); }
    if (f.period === 'year') { s.setMonth(0); s.setDate(1); }
    const labels = { day: 'Hôm nay', week: 'Tuần này', month: 'Tháng này', quarter: 'Quý này', year: 'Năm nay' } as const;
    return { from: s, to: now, label: `${labels[f.period]} (${fmt(s)} - ${fmt(now)})` };
  }

  private async where(user: AuthUser, f: ReportFilter): Promise<Prisma.TaskWhereInput> {
    const base: Prisma.TaskWhereInput = user.permissions.has(P.REPORT_VIEW) || user.permissions.has(P.TASK_VIEW_ALL)
      ? await this.scope.taskWhere(user)
      : { deletedAt: null, participants: { some: { userId: user.id, role: { in: ['OWNER', 'COLLABORATOR'] } } } };
    const and: Prisma.TaskWhereInput[] = [base];
    const r = this.resolveRange(f);
    const field = f.dateField ?? 'assignedAt';
    if (r.from || r.to) and.push({ [field]: { gte: r.from, lte: r.to } });
    if (f.departmentId) and.push({ departmentId: f.departmentId });
    if (f.assigneeId) and.push({ participants: { some: { userId: f.assigneeId, role: { in: ['OWNER', 'COLLABORATOR'] } } } });
    if (f.assignerId) and.push({ assignerId: f.assignerId });
    if (f.taskTypeId) and.push({ taskTypeId: f.taskTypeId });
    if (f.status) and.push({ status: f.status });
    if (f.priorityId) and.push({ priorityId: f.priorityId });
    if (f.timeliness === 'overdue') and.push({ status: { in: OPEN_STATUSES }, dueAt: { lt: new Date() } });
    if (f.timeliness === 'onTime' || f.timeliness === 'late') and.push({ status: 'COMPLETED' });
    return { AND: and };
  }

  async run(user: AuthUser, f: ReportFilter) {
    const rows = await this.prisma.task.findMany({
      where: await this.where(user, f),
      select: {
        id: true, code: true, title: true, status: true, assignedAt: true, dueAt: true, completedAt: true, progressPercent: true, isRework: true,
        taskType: { select: { id: true, name: true } },
        priority: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
        assigner: { select: { id: true, fullName: true } },
        participants: { where: { role: 'OWNER' }, select: { user: { select: { id: true, fullName: true } } } },
      },
      orderBy: { assignedAt: 'desc' },
      take: 10000,
    });
    const now = new Date();
    let items = rows.map((r) => {
      const overdue = OPEN_STATUSES.includes(r.status) && r.dueAt < now;
      const onTime = r.status === 'COMPLETED' ? !!r.completedAt && r.completedAt <= r.dueAt : null;
      return { ...r, owner: r.participants[0]?.user ?? null, overdue, onTime };
    });
    if (f.timeliness === 'onTime') items = items.filter((i) => i.onTime === true);
    if (f.timeliness === 'late') items = items.filter((i) => i.onTime === false);

    const completed = items.filter((i) => i.status === 'COMPLETED');
    const summary = {
      total: items.length,
      completed: completed.length,
      onTime: completed.filter((i) => i.onTime).length,
      late: completed.filter((i) => i.onTime === false).length,
      open: items.filter((i) => OPEN_STATUSES.includes(i.status)).length,
      overdue: items.filter((i) => i.overdue).length,
      cancelled: items.filter((i) => i.status === 'CANCELLED').length,
      onTimeRate: completed.length ? Math.round((completed.filter((i) => i.onTime).length / completed.length) * 1000) / 10 : null,
    };

    const groupBy = f.groupBy ?? 'employee';
    const keyOf = (i: (typeof items)[number]): [string, string] => {
      switch (groupBy) {
        case 'department': return [i.department?.id ?? '-', i.department?.name ?? 'Chưa phân phòng ban'];
        case 'taskType': return [i.taskType.id, i.taskType.name];
        case 'assigner': return [i.assigner.id, i.assigner.fullName];
        case 'priority': return [i.priority.id, i.priority.name];
        case 'status': return [i.status, STATUS_LABEL[i.status]];
        default: return [i.owner?.id ?? '-', i.owner?.fullName ?? '—'];
      }
    };
    const groups = new Map<string, { key: string; name: string; total: number; completed: number; onTime: number; late: number; open: number; overdue: number }>();
    for (const i of items) {
      const [k, name] = keyOf(i);
      const g = groups.get(k) ?? { key: k, name, total: 0, completed: 0, onTime: 0, late: 0, open: 0, overdue: 0 };
      g.total++;
      if (i.status === 'COMPLETED') g.completed++;
      if (i.onTime === true) g.onTime++;
      if (i.onTime === false) g.late++;
      if (OPEN_STATUSES.includes(i.status)) g.open++;
      if (i.overdue) g.overdue++;
      groups.set(k, g);
    }
    const range = this.resolveRange(f);
    return {
      rangeLabel: range.label,
      summary,
      groupBy,
      groups: [...groups.values()].map((g) => ({ ...g, onTimeRate: g.completed ? Math.round((g.onTime / g.completed) * 100) : null })).sort((a, b) => b.total - a.total),
      items: items.map(({ participants, ...i }) => i),
    };
  }

  /**
   * Thống kê kinh doanh: số hàng hóa đã làm (việc hoàn thành trong kỳ + phần đã tích tiến độ), đang làm (đã nhận, chưa tích) và chưa làm (chưa nhận) của công việc sản xuất/kinh doanh.
   * Người có quyền xem thống kê kinh doanh thấy toàn bộ công ty.
   */
  async business(f: { period?: ReportFilter['period']; from?: string; to?: string; taskTypeId?: string; customerId?: string }) {
    const r = this.resolveRange(f);
    // Chỉ công việc sản xuất/kinh doanh (cùng định nghĩa với chọn khách hàng, hàng hóa khi giao việc) có khai báo hàng hóa
    const typeIds = [...(await this.settings.productionTypeIds())];
    const hasItems: Prisma.TaskWhereInput = { deletedAt: null, parentTaskId: null, taskTypeId: { in: typeIds }, status: { not: 'CANCELLED' }, NOT: { items: { equals: [] } } };
    const and: Prisma.TaskWhereInput[] = [
      hasItems,
      { OR: [{ status: { not: 'COMPLETED' } }, r.from || r.to ? { status: 'COMPLETED', completedAt: { gte: r.from, lte: r.to } } : { status: 'COMPLETED' }] },
    ];
    if (f.taskTypeId) and.push({ taskTypeId: f.taskTypeId });
    if (f.customerId) and.push({ customerId: f.customerId });
    const [tasks, taskTypes, customers] = await Promise.all([
      this.prisma.task.findMany({ where: { AND: and }, select: { status: true, statusBeforeHold: true, items: true }, take: 50000 }),
      this.prisma.taskType.findMany({ where: { id: { in: typeIds } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.prisma.customer.findMany({ where: { tasks: { some: hasItems } }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } }),
    ]);
    return { rangeLabel: r.label, taskTypes, customers, ...aggregateBusiness(tasks) };
  }

  /** Khối lượng công việc đang mở theo nhân viên và phòng ban */
  async workload(user: AuthUser) {
    const scoped = await this.scope.taskWhere(user);
    const parts = await this.prisma.taskParticipant.findMany({
      where: { role: { in: ['OWNER', 'COLLABORATOR'] }, task: { AND: [scoped, { status: { in: OPEN_STATUSES } }] } },
      select: { userId: true, role: true, task: { select: { dueAt: true } }, user: { select: { fullName: true, department: { select: { id: true, name: true } } } } },
    });
    const now = new Date();
    const emp = new Map<string, { userId: string; fullName: string; department: string; owner: number; collaborator: number; overdue: number }>();
    const dept = new Map<string, { name: string; open: number; overdue: number; people: Set<string> }>();
    for (const p of parts) {
      const e = emp.get(p.userId) ?? { userId: p.userId, fullName: p.user.fullName, department: p.user.department?.name ?? '—', owner: 0, collaborator: 0, overdue: 0 };
      if (p.role === 'OWNER') e.owner++;
      else e.collaborator++;
      if (p.task.dueAt < now) e.overdue++;
      emp.set(p.userId, e);
      const dk = p.user.department?.id ?? '-';
      const d = dept.get(dk) ?? { name: p.user.department?.name ?? 'Chưa phân phòng ban', open: 0, overdue: 0, people: new Set<string>() };
      d.open++;
      if (p.task.dueAt < now) d.overdue++;
      d.people.add(p.userId);
      dept.set(dk, d);
    }
    return {
      employees: [...emp.values()].sort((a, b) => b.owner + b.collaborator - (a.owner + a.collaborator)),
      departments: [...dept.values()].map((d) => ({ name: d.name, open: d.open, overdue: d.overdue, people: d.people.size })).sort((a, b) => b.open - a.open),
    };
  }

  async excel(user: AuthUser, f: ReportFilter) {
    const r = await this.run(user, f);
    const org = await this.settings.get('org');
    const wb = new ExcelJS.Workbook();
    wb.creator = org.name;
    const s1 = wb.addWorksheet('Tổng hợp');
    s1.addRow([org.name]).font = { bold: true, size: 14 };
    const info = [org.address && `Địa chỉ: ${org.address}`, org.phone && `Điện thoại: ${org.phone}`, org.taxCode && `Mã số thuế: ${org.taxCode}`, org.email && `Email: ${org.email}`].filter(Boolean).join(' · ');
    if (info) s1.addRow([info]).font = { size: 9, color: { argb: 'FF5B6675' } };
    s1.addRow(['BÁO CÁO TÌNH HÌNH THỰC HIỆN CÔNG VIỆC']).font = { bold: true, size: 13 };
    s1.addRow([`Thời gian: ${r.rangeLabel}`]);
    s1.addRow([`Người xuất: ${user.fullName} - ${new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`]);
    s1.addRow([]);
    const sum = r.summary;
    [['Tổng số công việc', sum.total], ['Đã hoàn thành', sum.completed], ['Hoàn thành đúng hạn', sum.onTime], ['Hoàn thành trễ hạn', sum.late], ['Đang mở', sum.open], ['Quá hạn', sum.overdue], ['Đã hủy', sum.cancelled], ['Tỷ lệ đúng hạn (%)', sum.onTimeRate ?? '']].forEach((x) => s1.addRow(x));
    s1.addRow([]);
    const head = s1.addRow(['Nhóm', 'Tổng', 'Hoàn thành', 'Đúng hạn', 'Trễ hạn', 'Đang mở', 'Quá hạn', 'Tỷ lệ đúng hạn (%)']);
    head.font = { bold: true };
    head.eachCell((c) => (c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCE4EE' } }));
    for (const g of r.groups) s1.addRow([g.name, g.total, g.completed, g.onTime, g.late, g.open, g.overdue, g.onTimeRate ?? '']);
    s1.getColumn(1).width = 36;
    for (let i = 2; i <= 8; i++) s1.getColumn(i).width = 14;

    const s2 = wb.addWorksheet('Chi tiết');
    s2.columns = [
      { header: 'Mã', key: 'code', width: 16 },
      { header: 'Tên công việc', key: 'title', width: 48 },
      { header: 'Loại', key: 'type', width: 20 },
      { header: 'Phòng ban', key: 'dept', width: 22 },
      { header: 'Người giao', key: 'assigner', width: 22 },
      { header: 'Người chịu trách nhiệm', key: 'owner', width: 22 },
      { header: 'Ưu tiên', key: 'priority', width: 12 },
      { header: 'Trạng thái', key: 'status', width: 18 },
      { header: 'Tiến độ (%)', key: 'progress', width: 11 },
      { header: 'Ngày giao', key: 'assignedAt', width: 12 },
      { header: 'Hạn', key: 'dueAt', width: 12 },
      { header: 'Hoàn thành', key: 'completedAt', width: 12 },
      { header: 'Đánh giá', key: 'eval', width: 16 },
    ];
    s2.getRow(1).font = { bold: true };
    for (const i of r.items)
      s2.addRow({
        code: i.code, title: i.title, type: i.taskType.name, dept: i.department?.name ?? '', assigner: i.assigner.fullName, owner: i.owner?.fullName ?? '',
        priority: i.priority.name, status: STATUS_LABEL[i.status], progress: i.progressPercent,
        assignedAt: fmt(i.assignedAt), dueAt: fmt(i.dueAt), completedAt: fmt(i.completedAt),
        eval: i.onTime === true ? 'Đúng hạn' : i.onTime === false ? 'Trễ hạn' : i.overdue ? 'Quá hạn' : '',
      });
    s2.views = [{ state: 'frozen', ySplit: 1 }];
    s2.autoFilter = { from: 'A1', to: 'M1' };
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  async pdf(user: AuthUser, f: ReportFilter): Promise<Buffer> {
    const r = await this.run(user, f);
    if (r.items.length > 3000) throw badRequest('Quá nhiều dòng để xuất PDF (tối đa 3.000). Hãy thu hẹp bộ lọc hoặc xuất Excel.');
    const org = await this.settings.get('org');
    const lf = this.settings.logoFile();
    const logo = lf.mime === 'image/webp' ? null : await fs.readFile(lf.file).then((b) => `data:${lf.mime};base64,${b.toString('base64')}`).catch(() => null);
    const fonts = {
      Roboto: {
        normal: Buffer.from(vfs['Roboto-Regular.ttf'], 'base64'),
        bold: Buffer.from(vfs['Roboto-Medium.ttf'], 'base64'),
        italics: Buffer.from(vfs['Roboto-Italic.ttf'], 'base64'),
        bolditalics: Buffer.from(vfs['Roboto-MediumItalic.ttf'], 'base64'),
      },
    };
    const printer = new PdfPrinter(fonts);
    const s = r.summary;
    const doc = {
      pageOrientation: 'landscape',
      pageSize: 'A4',
      pageMargins: [28, 32, 28, 32],
      defaultStyle: { font: 'Roboto', fontSize: 8.5 },
      footer: (page: number, count: number) => ({ text: `Trang ${page}/${count}`, alignment: 'right', margin: [0, 8, 28, 0], fontSize: 8, color: '#666' }),
      content: [
        {
          columns: [
            ...(logo ? [{ image: logo, width: 40, height: 40 }] : []),
            {
              width: '*',
              margin: [logo ? 8 : 0, 2, 0, 0],
              stack: [
                { text: org.name, bold: true, fontSize: 11, color: '#1F3A5F' },
                ...(org.address ? [{ text: `Địa chỉ: ${org.address}`, fontSize: 8, color: '#555' }] : []),
                { text: [org.phone && `Điện thoại: ${org.phone}`, org.taxCode && `Mã số thuế: ${org.taxCode}`, org.email && `Email: ${org.email}`].filter(Boolean).join('    '), fontSize: 8, color: '#555' },
              ],
            },
          ],
        },
        { text: 'BÁO CÁO TÌNH HÌNH THỰC HIỆN CÔNG VIỆC', bold: true, fontSize: 14, alignment: 'center', margin: [0, 10, 0, 2] },
        { text: `Thời gian: ${r.rangeLabel}`, alignment: 'center', margin: [0, 0, 0, 2] },
        { text: `Người xuất: ${user.fullName} - ${new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`, alignment: 'center', color: '#555', margin: [0, 0, 0, 10] },
        {
          table: {
            widths: ['*', '*', '*', '*', '*', '*', '*'],
            body: [
              ['Tổng số', 'Hoàn thành', 'Đúng hạn', 'Trễ hạn', 'Đang mở', 'Quá hạn', 'Tỷ lệ đúng hạn'].map((t) => ({ text: t, bold: true, fillColor: '#DCE4EE' })),
              [s.total, s.completed, s.onTime, s.late, s.open, s.overdue, s.onTimeRate === null ? '—' : `${s.onTimeRate}%`].map((t) => ({ text: String(t), alignment: 'center' })),
            ],
          },
          margin: [0, 0, 0, 12],
        },
        { text: 'Tổng hợp theo nhóm', bold: true, margin: [0, 0, 0, 4] },
        {
          table: {
            headerRows: 1,
            widths: ['*', 50, 60, 55, 50, 50, 50, 70],
            body: [
              ['Nhóm', 'Tổng', 'Hoàn thành', 'Đúng hạn', 'Trễ hạn', 'Đang mở', 'Quá hạn', 'Tỷ lệ đúng hạn'].map((t) => ({ text: t, bold: true, fillColor: '#DCE4EE' })),
              ...r.groups.map((g) => [g.name, g.total, g.completed, g.onTime, g.late, g.open, g.overdue, g.onTimeRate === null ? '—' : `${g.onTimeRate}%`].map(String)),
            ],
          },
          margin: [0, 0, 0, 12],
        },
        { text: 'Chi tiết công việc', bold: true, margin: [0, 0, 0, 4], pageBreak: r.groups.length > 15 ? 'before' : undefined },
        {
          table: {
            headerRows: 1,
            widths: [62, '*', 80, 80, 80, 60, 30, 48, 48, 48],
            body: [
              ['Mã', 'Tên công việc', 'Phòng ban', 'Người giao', 'Chịu trách nhiệm', 'Trạng thái', '%', 'Ngày giao', 'Hạn', 'Hoàn thành'].map((t) => ({ text: t, bold: true, fillColor: '#DCE4EE' })),
              ...r.items.map((i) => [
                i.code, i.title, i.department?.name ?? '', i.assigner.fullName, i.owner?.fullName ?? '',
                { text: STATUS_LABEL[i.status] + (i.overdue ? ' (quá hạn)' : ''), color: i.overdue ? '#B3261E' : undefined },
                String(i.progressPercent), fmt(i.assignedAt), fmt(i.dueAt), fmt(i.completedAt),
              ]),
            ],
          },
          layout: { fillColor: (row: number) => (row > 0 && row % 2 === 0 ? '#F6F8FB' : null) },
        },
      ],
    };
    const pdf = printer.createPdfKitDocument(doc);
    const chunks: Buffer[] = [];
    return new Promise((resolve, reject) => {
      pdf.on('data', (c: Buffer) => chunks.push(c));
      pdf.on('end', () => resolve(Buffer.concat(chunks)));
      pdf.on('error', reject);
      pdf.end();
    });
  }
}
