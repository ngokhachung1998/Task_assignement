import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { FileSpreadsheet, FileText } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { axisProps, CHART, ChartLegend, gridProps, segGap, tooltipProps } from '../components/charts';
import { ErrorBox, Field, PageHeader, Spinner, StatCard, StatusBadge, Tabs, useToast } from '../components/ui';
import { api, downloadFile, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { TypeFilterOptions } from '../lib/taskTypes';
import { fDate, STATUS } from '../lib/format';
import { PERM, TaskStatus, UserLite } from '../lib/types';
import { useRefData } from './TaskListPage';

const GROUPS = { employee: 'Nhân viên', department: 'Phòng ban', taskGroup: 'Nhóm công việc', taskType: 'Loại công việc', assigner: 'Người giao', priority: 'Mức ưu tiên', status: 'Trạng thái' } as const;
const PERIODS = { day: 'Hôm nay', week: 'Tuần này', month: 'Tháng này', quarter: 'Quý này', year: 'Năm nay', custom: 'Tùy chọn', all: 'Toàn bộ' } as const;

type Filter = {
  period: keyof typeof PERIODS; from: string; to: string; dateField: 'assignedAt' | 'dueAt' | 'completedAt';
  departmentId: string; assigneeId: string; taskTypeId: string; status: string; priorityId: string; timeliness: string; groupBy: keyof typeof GROUPS;
};
const INIT: Filter = { period: 'month', from: '', to: '', dateField: 'assignedAt', departmentId: '', assigneeId: '', taskTypeId: '', status: '', priorityId: '', timeliness: '', groupBy: 'employee' };

export function ReportsPage() {
  const { can } = useAuth();
  const wide = can(PERM.REPORT_VIEW);
  const [tab, setTab] = useState<'tasks' | 'workload'>('tasks');
  return (
    <div>
      <PageHeader title="Báo cáo thống kê" subtitle={wide ? 'Số liệu trong phạm vi bạn quản lý' : 'Số liệu công việc của bạn'} />
      {wide && <Tabs tabs={[{ key: 'tasks', label: 'Báo cáo công việc' }, { key: 'workload', label: 'Khối lượng công việc' }]} value={tab} onChange={setTab} />}
      {tab === 'tasks' ? <TaskReport /> : <Workload />}
    </div>
  );
}

function toQuery(f: Filter) {
  return {
    ...f,
    period: f.period === 'all' ? undefined : f.period,
    from: f.period === 'custom' && f.from ? new Date(f.from).toISOString() : undefined,
    to: f.period === 'custom' && f.to ? new Date(`${f.to}T23:59:59`).toISOString() : undefined,
  };
}

function TaskReport() {
  const { can } = useAuth();
  const toast = useToast();
  const wide = can(PERM.REPORT_VIEW);
  const canExport = !wide || can(PERM.REPORT_EXPORT);
  const ref = useRefData();
  const users = useQuery({ queryKey: ['directory'], queryFn: () => api.get<UserLite[]>('/users/directory'), enabled: wide, staleTime: 300000 });
  const [f, setF] = useState<Filter>(INIT);
  const [busy, setBusy] = useState<'' | 'xlsx' | 'pdf'>('');
  const q = useQuery({ queryKey: ['report', f], queryFn: () => api.get('/reports/tasks', toQuery(f)), placeholderData: keepPreviousData });
  const set = <K extends keyof Filter>(k: K, v: Filter[K]) => setF((x) => ({ ...x, [k]: v }));

  const exportAs = async (format: 'xlsx' | 'pdf') => {
    setBusy(format);
    try {
      await downloadFile(`/reports/tasks/export${qs({ ...toQuery(f), format })}`, `bao-cao-cong-viec-${new Date().toISOString().slice(0, 10)}.${format}`);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  };

  const s = q.data?.summary;
  const groups = (q.data?.groups ?? []) as any[];
  return (
    <div className="space-y-4">
      <div className="card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Thời gian">
          <select className="input" value={f.period} onChange={(e) => set('period', e.target.value as Filter['period'])}>
            {Object.entries(PERIODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        {f.period === 'custom' && (
          <>
            <Field label="Từ ngày"><input type="date" className="input" value={f.from} onChange={(e) => set('from', e.target.value)} /></Field>
            <Field label="Đến ngày"><input type="date" className="input" value={f.to} onChange={(e) => set('to', e.target.value)} /></Field>
          </>
        )}
        <Field label="Tính theo ngày">
          <select className="input" value={f.dateField} onChange={(e) => set('dateField', e.target.value as Filter['dateField'])}>
            <option value="assignedAt">Ngày giao</option>
            <option value="dueAt">Hạn hoàn thành</option>
            <option value="completedAt">Ngày hoàn thành</option>
          </select>
        </Field>
        {wide && (
          <Field label="Phòng ban">
            <select className="input" value={f.departmentId} onChange={(e) => set('departmentId', e.target.value)}>
              <option value="">Tất cả</option>
              {ref.departments.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
        )}
        {wide && (
          <Field label="Nhân viên">
            <select className="input" value={f.assigneeId} onChange={(e) => set('assigneeId', e.target.value)}>
              <option value="">Tất cả</option>
              {users.data?.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
            </select>
          </Field>
        )}
        <Field label="Loại công việc">
          <select className="input" value={f.taskTypeId} onChange={(e) => set('taskTypeId', e.target.value)}>
            <option value="">Tất cả</option>
            <TypeFilterOptions types={ref.types} />
          </select>
        </Field>
        <Field label="Trạng thái">
          <select className="input" value={f.status} onChange={(e) => set('status', e.target.value)}>
            <option value="">Tất cả</option>
            {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </Field>
        <Field label="Mức ưu tiên">
          <select className="input" value={f.priorityId} onChange={(e) => set('priorityId', e.target.value)}>
            <option value="">Tất cả</option>
            {ref.priorities.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <Field label="Tiến độ">
          <select className="input" value={f.timeliness} onChange={(e) => set('timeliness', e.target.value)}>
            <option value="">Tất cả</option>
            <option value="onTime">Hoàn thành đúng hạn</option>
            <option value="late">Hoàn thành trễ hạn</option>
            <option value="overdue">Đang quá hạn</option>
          </select>
        </Field>
        <Field label="Nhóm theo">
          <select className="input" value={f.groupBy} onChange={(e) => set('groupBy', e.target.value as Filter['groupBy'])}>
            {Object.entries(GROUPS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-4">
          <button className="btn-ghost" onClick={() => setF(INIT)}>Đặt lại bộ lọc</button>
          <span className="flex-1" />
          {canExport && (
            <>
              <button className="btn-secondary" disabled={!!busy} onClick={() => exportAs('xlsx')}><FileSpreadsheet className="size-4 text-jade" /> {busy === 'xlsx' ? 'Đang xuất…' : 'Xuất Excel'}</button>
              <button className="btn-secondary" disabled={!!busy} onClick={() => exportAs('pdf')}><FileText className="size-4 text-seal" /> {busy === 'pdf' ? 'Đang xuất…' : 'Xuất PDF'}</button>
            </>
          )}
        </div>
      </div>

      <ErrorBox error={q.error} />
      {q.isLoading && <Spinner />}
      {s && (
        <>
          <p className="text-sm text-muted">Kỳ báo cáo: {q.data.rangeLabel}</p>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <StatCard label="Tổng công việc" value={s.total} />
            <StatCard label="Hoàn thành" value={s.completed} tone="jade" />
            <StatCard label="Đúng hạn" value={s.onTime} tone="jade" hint={s.onTimeRate != null ? `Tỷ lệ ${s.onTimeRate}%` : undefined} />
            <StatCard label="Trễ hạn" value={s.late} tone="amber" />
            <StatCard label="Đang mở" value={s.open} tone="sky" />
            <StatCard label="Đang quá hạn" value={s.overdue} tone="seal" />
          </div>
          {groups.length > 0 && (
            <div className="card p-4 sm:p-5">
              <h2 className="mb-3 font-semibold text-ink">Theo {GROUPS[f.groupBy].toLowerCase()}</h2>
              <div className="h-72">
                <ResponsiveContainer>
                  <BarChart data={groups.slice(0, 15)} margin={{ left: -8, right: 8, top: 8 }} barCategoryGap="30%">
                    <CartesianGrid vertical={false} {...gridProps} />
                    <XAxis dataKey="name" {...axisProps} interval={0} angle={groups.length > 6 ? -25 : 0} textAnchor={groups.length > 6 ? 'end' : 'middle'} height={groups.length > 6 ? 60 : 30} />
                    <YAxis allowDecimals={false} {...axisProps} width={36} />
                    <Tooltip {...tooltipProps} />
                    <Bar dataKey="onTime" name="Đúng hạn" stackId="a" fill={CHART.done} maxBarSize={40} {...segGap} />
                    <Bar dataKey="late" name="Trễ hạn" stackId="a" fill={CHART.late} maxBarSize={40} {...segGap} />
                    <Bar dataKey="open" name="Đang mở" stackId="a" fill={CHART.open} maxBarSize={40} radius={[4, 4, 0, 0]} {...segGap} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <ChartLegend items={[{ label: 'Đúng hạn', color: CHART.done }, { label: 'Trễ hạn', color: CHART.late }, { label: 'Đang mở', color: CHART.open }]} />
              <div className="mt-4 overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr>
                      <th className="th">{GROUPS[f.groupBy]}</th>
                      <th className="th text-right">Tổng</th><th className="th text-right">Hoàn thành</th><th className="th text-right">Đúng hạn</th>
                      <th className="th text-right">Trễ hạn</th><th className="th text-right">Đang mở</th><th className="th text-right">Quá hạn</th><th className="th text-right">Tỷ lệ đúng hạn</th>
                    </tr>
                  </thead>
                  <tbody className="tabular">
                    {groups.map((g) => (
                      <tr key={g.key}>
                        <td className="td">{g.name}</td>
                        <td className="td text-right">{g.total}</td><td className="td text-right">{g.completed}</td><td className="td text-right">{g.onTime}</td>
                        <td className="td text-right">{g.late}</td><td className="td text-right">{g.open}</td>
                        <td className={`td text-right ${g.overdue ? 'text-seal font-medium' : ''}`}>{g.overdue}</td>
                        <td className="td text-right">{g.onTimeRate == null ? '—' : `${g.onTimeRate}%`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          <div className="card overflow-x-auto">
            <h2 className="px-4 pt-4 font-semibold text-ink">Chi tiết công việc ({q.data.items.length})</h2>
            <table className="mt-2 w-full">
              <thead>
                <tr>
                  <th className="th">Mã</th><th className="th">Tên công việc</th><th className="th">Người thực hiện</th><th className="th">Ngày giao</th>
                  <th className="th">Hạn</th><th className="th">Hoàn thành</th><th className="th">Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {q.data.items.slice(0, 200).map((t: any) => (
                  <tr key={t.id}>
                    <td className="td tabular whitespace-nowrap"><Link className="text-sky hover:underline" to={`/tasks/${t.id}`}>{t.code}</Link></td>
                    <td className="td">{t.title}</td>
                    <td className="td whitespace-nowrap">{t.owner?.fullName ?? '—'}</td>
                    <td className="td tabular whitespace-nowrap">{fDate(t.assignedAt)}</td>
                    <td className={`td tabular whitespace-nowrap ${t.overdue ? 'text-seal' : ''}`}>{fDate(t.dueAt)}</td>
                    <td className="td tabular whitespace-nowrap">{fDate(t.completedAt)}{t.onTime === false && <span className="ml-1 text-xs text-amber">(trễ)</span>}</td>
                    <td className="td"><StatusBadge status={t.status as TaskStatus} rework={t.isRework} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {q.data.items.length > 200 && <p className="px-4 py-3 text-sm text-muted">Hiển thị 200 dòng đầu. Xuất Excel để xem toàn bộ.</p>}
          </div>
        </>
      )}
    </div>
  );
}

export function Workload() {
  const q = useQuery({ queryKey: ['workload'], queryFn: () => api.get('/reports/workload') });
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const emps = (q.data?.employees ?? []) as any[];
  const max = Math.max(1, ...emps.map((e) => e.owner + e.collaborator));
  return (
    <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
      <div className="card overflow-x-auto">
        <h2 className="px-4 pt-4 font-semibold text-ink">Theo nhân viên</h2>
        <p className="px-4 text-sm text-muted">Số công việc đang mở mà nhân viên chịu trách nhiệm chính hoặc phối hợp</p>
        <table className="mt-2 w-full">
          <thead><tr><th className="th">Nhân viên</th><th className="th">Phòng ban</th><th className="th w-1/3">Khối lượng</th><th className="th text-right">Chính</th><th className="th text-right">Phối hợp</th><th className="th text-right">Quá hạn</th></tr></thead>
          <tbody className="tabular">
            {emps.map((e) => (
              <tr key={e.userId}>
                <td className="td whitespace-nowrap">{e.fullName}</td>
                <td className="td text-muted">{e.department}</td>
                <td className="td">
                  <div className="flex h-2.5 overflow-hidden rounded-full bg-ink-50" role="img" aria-label={`${e.owner} chính, ${e.collaborator} phối hợp`}>
                    <div className="bg-ink" style={{ width: `${(e.owner / max) * 100}%` }} />
                    <div className="bg-sky/50" style={{ width: `${(e.collaborator / max) * 100}%` }} />
                  </div>
                </td>
                <td className="td text-right">{e.owner}</td>
                <td className="td text-right">{e.collaborator}</td>
                <td className={`td text-right ${e.overdue ? 'text-seal font-medium' : ''}`}>{e.overdue}</td>
              </tr>
            ))}
            {!emps.length && <tr><td className="td text-center text-muted" colSpan={6}>Không có công việc đang mở</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="card overflow-x-auto">
        <h2 className="px-4 pt-4 font-semibold text-ink">Theo phòng ban</h2>
        <table className="mt-2 w-full">
          <thead><tr><th className="th">Phòng ban</th><th className="th text-right">Đang mở</th><th className="th text-right">Quá hạn</th><th className="th text-right">Số người</th></tr></thead>
          <tbody className="tabular">
            {q.data?.departments.map((d: any) => (
              <tr key={d.name}>
                <td className="td">{d.name}</td><td className="td text-right">{d.open}</td>
                <td className={`td text-right ${d.overdue ? 'text-seal font-medium' : ''}`}>{d.overdue}</td><td className="td text-right">{d.people}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
