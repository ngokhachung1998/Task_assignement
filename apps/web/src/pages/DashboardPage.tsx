import { useQuery } from '@tanstack/react-query';
import { AlarmClock, AlertOctagon, CheckCircle2, CircleDot, ListTodo, Plus, Stamp, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { axisProps, CHART, ChartLegend, gridProps, segGap, tooltipProps, useNarrow } from '../components/charts';
import { PageHeader, PriorityTag, Progress, Spinner, StatCard, StatusBadge, Tabs } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fDate, fDue, STATUS } from '../lib/format';
import { PERM, TaskStatus } from '../lib/types';

const STATUS_COLOR: Record<TaskStatus, string> = { TODO: CHART.neutral, IN_PROGRESS: CHART.open, PENDING_APPROVAL: CHART.late, COMPLETED: CHART.done, REJECTED: CHART.danger, ON_HOLD: CHART.plum, CANCELLED: CHART.soft };

export function DashboardPage() {
  const { me, can } = useAuth();
  const scoped = can(PERM.TASK_VIEW_ALL) || !!me?.isManager;
  const [tab, setTab] = useState<'org' | 'me'>(scoped ? 'org' : 'me');
  const hello = new Date().getHours() < 12 ? 'Chào buổi sáng' : new Date().getHours() < 18 ? 'Chào buổi chiều' : 'Chào buổi tối';
  return (
    <>
      <PageHeader
        title={`${hello}, ${me?.fullName.split(' ').slice(-1)[0]}`}
        subtitle={`Hôm nay ${fDate(new Date())}`}
        actions={can(PERM.TASK_CREATE) && <Link to="/tasks/new" className="btn-primary"><Plus className="size-4" /> Giao việc mới</Link>}
      />
      {scoped && (
        <Tabs
          tabs={[
            { key: 'org', label: can(PERM.TASK_VIEW_ALL) ? 'Toàn hệ thống' : 'Phạm vi tôi quản lý' },
            { key: 'me', label: 'Công việc của tôi' },
          ]}
          value={tab}
          onChange={setTab}
        />
      )}
      {tab === 'org' && scoped ? <OrgDashboard /> : <PersonalDashboard />}
    </>
  );
}

function AttentionTable({ rows, empty }: { rows: any[]; empty: string }) {
  const nav = useNavigate();
  if (!rows?.length)
    return (
      <p className="flex items-center justify-center gap-2 px-4 pb-8 pt-4 text-sm text-muted">
        <CheckCircle2 className="size-4 text-jade" aria-hidden /> {empty}
      </p>
    );
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr><th className="th">Công việc</th><th className="th">Người thực hiện</th><th className="th">Hạn</th><th className="th">Tiến độ</th><th className="th">Trạng thái</th></tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id} className="hover:bg-ink-50/50 cursor-pointer" onClick={() => nav(`/tasks/${t.id}`)}>
              <td className="td">
                <Link to={`/tasks/${t.id}`} className="font-medium text-ink hover:underline" onClick={(e) => e.stopPropagation()}>{t.title}</Link>
                <div className="mt-0.5 flex items-center gap-2 text-xs text-muted"><span className="tabular">{t.code}</span><PriorityTag p={t.priority} /></div>
              </td>
              <td className="td whitespace-nowrap">{t.participants[0]?.user.fullName ?? '—'}</td>
              <td className={`td whitespace-nowrap tabular ${new Date(t.dueAt) < new Date() && !['COMPLETED', 'CANCELLED'].includes(t.status) ? 'text-seal font-medium' : ''}`}>{fDue(t.dueAt)}</td>
              <td className="td"><Progress value={t.progressPercent} /></td>
              <td className="td"><StatusBadge status={t.status} rework={t.isRework} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ChartCard({ title, sub, children, action }: { title: string; sub?: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="card p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold text-ink">{title}</h2>
          {sub && <p className="mt-0.5 text-xs text-muted">{sub}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function OrgDashboard() {
  const nav = useNavigate();
  const q = useQuery({ queryKey: ['dashboard', 'overview'], queryFn: () => api.get('/dashboard/overview') });
  const [att, setAtt] = useState<'overdue' | 'pendingApproval' | 'dueSoon' | 'slow'>('overdue');
  const [trend, setTrend] = useState<'weeks' | 'months'>('weeks');
  const narrow = useNarrow();
  if (q.isLoading) return <Spinner />;
  const d = q.data;
  if (!d) return null;
  const s = d.summary;
  const statusData = (Object.keys(STATUS) as TaskStatus[]).map((k) => ({ key: k, name: STATUS[k].label, value: d.byStatus[k], fill: STATUS_COLOR[k] })).filter((x) => x.value > 0);
  const priorityData = (d.byPriority as any[]).map((p) => ({ ...p, closed: Math.max(0, p.total - p.open) }));
  const trendData = (d.trend[trend] as any[]).map((x) => ({ ...x, label: trend === 'weeks' ? fDate(x.week).slice(0, 5) : `T${x.month.slice(5)}/${x.month.slice(2, 4)}` }));
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard icon={AlertOctagon} label="Quá hạn" value={s.overdue} tone="seal" hint={s.overdue ? "Cần xử lý ngay" : "Không có việc trễ"} onClick={() => nav('/tasks/all?overdue=1')} />
        <StatCard icon={Stamp} label="Chờ phê duyệt" value={s.pendingApproval} tone="amber" hint="Đã nộp, chờ nghiệm thu" onClick={() => nav('/tasks/all?status=PENDING_APPROVAL')} />
        <StatCard icon={AlarmClock} label="Sắp đến hạn" value={s.dueSoon} tone="sky" hint="Trong 3 ngày tới" onClick={() => nav('/tasks/all?dueSoon=1')} />
        <StatCard icon={Undo2} label="Cần bổ sung" value={s.rejected} tone="plum" hint="Bị từ chối nghiệm thu" onClick={() => nav('/tasks/all?rework=1')} />
      </div>
      <div className="card grid grid-cols-2 gap-px overflow-hidden bg-line sm:grid-cols-3 lg:grid-cols-6">
        <MiniStat label="Tổng số công việc" value={s.total} />
        <MiniStat label="Mới giao (7 ngày)" value={s.newlyAssigned} />
        <MiniStat label="Chờ tiếp nhận" value={s.todo} />
        <MiniStat label="Đang thực hiện" value={s.inProgress} />
        <MiniStat label="Đã hoàn thành" value={s.completed} />
        <MiniStat label="Tỷ lệ đúng hạn" value={s.onTimeRate === null ? '—' : `${s.onTimeRate}%`} strong />
      </div>

      <section className="card overflow-hidden">
        <div className="px-4 pt-4 sm:px-5">
          <h2 className="mb-1 font-semibold text-ink">Công việc cần chú ý</h2>
          <Tabs
            tabs={[
              { key: 'overdue', label: 'Quá hạn', count: d.attention.overdue.length },
              { key: 'pendingApproval', label: 'Chờ phê duyệt', count: d.attention.pendingApproval.length },
              { key: 'dueSoon', label: 'Sắp đến hạn', count: d.attention.dueSoon.length },
              { key: 'slow', label: 'Tiến độ chậm', count: d.attention.slow.length },
            ]}
            value={att}
            onChange={setAtt}
          />
        </div>
        <AttentionTable rows={d.attention[att]} empty="Không có công việc nào trong nhóm này" />
      </section>

      <div className="grid gap-5 xl:grid-cols-2">
        <ChartCard title="Công việc theo trạng thái" sub={`${s.total} công việc trong phạm vi · ẩn trạng thái không có việc`}>
          <ResponsiveContainer width="100%" height={Math.max(1, statusData.length) * 36 + 8}>
            <BarChart data={statusData} layout="vertical" margin={{ left: 0, right: 36, top: 0, bottom: 0 }}>
              <CartesianGrid horizontal={false} {...gridProps} />
              <XAxis type="number" allowDecimals={false} hide />
              <YAxis type="category" dataKey="name" width={narrow ? 118 : 140} {...axisProps} />
              <Tooltip {...tooltipProps} />
              <Bar dataKey="value" name="Số công việc" radius={[0, 4, 4, 0]} barSize={18} background={{ fill: '#F4F6F9', radius: 4 }}>
                <LabelList dataKey="value" position="right" className="tabular" style={{ fontSize: 12, fontWeight: 600, fill: '#2b2f36' }} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
        <ChartCard
          title="Tiến độ giao và hoàn thành"
          sub={trend === 'weeks' ? 'Số việc giao mới và hoàn thành mỗi tuần' : 'Số việc giao mới và hoàn thành mỗi tháng'}
          action={
            <div className="flex rounded-md bg-paper p-0.5 text-sm ring-1 ring-line" role="group" aria-label="Chu kỳ">
              {(['weeks', 'months'] as const).map((k) => (
                <button
                  key={k}
                  onClick={() => setTrend(k)}
                  aria-pressed={trend === k}
                  className={`min-h-8 rounded px-3 cursor-pointer transition-colors duration-150 ${trend === k ? 'bg-white font-medium text-ink shadow-sm' : 'text-muted hover:text-lead'}`}
                >
                  {k === 'weeks' ? 'Theo tuần' : 'Theo tháng'}
                </button>
              ))}
            </div>
          }
        >
          <ResponsiveContainer width="100%" height={240}>
            <AreaChart data={trendData} margin={{ right: 8, left: -8, top: 8 }}>
              <defs>
                <linearGradient id="gAssigned" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={CHART.open} stopOpacity={0.16} /><stop offset="1" stopColor={CHART.open} stopOpacity={0} /></linearGradient>
                <linearGradient id="gDone" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={CHART.done} stopOpacity={0.16} /><stop offset="1" stopColor={CHART.done} stopOpacity={0} /></linearGradient>
              </defs>
              <CartesianGrid vertical={false} {...gridProps} />
              <XAxis dataKey="label" {...axisProps} minTickGap={12} />
              <YAxis allowDecimals={false} {...axisProps} width={36} />
              <Tooltip {...tooltipProps} cursor={{ stroke: CHART.soft, strokeWidth: 1 }} />
              <Area type="linear" dataKey="assigned" name="Giao mới" stroke={CHART.open} strokeWidth={2} fill="url(#gAssigned)" dot={false} activeDot={{ r: 5, stroke: '#fff', strokeWidth: 2 }} />
              <Area type="linear" dataKey="completed" name="Hoàn thành" stroke={CHART.done} strokeWidth={2} fill="url(#gDone)" dot={false} activeDot={{ r: 5, stroke: '#fff', strokeWidth: 2 }} />
            </AreaChart>
          </ResponsiveContainer>
          <ChartLegend items={[{ label: 'Giao mới', color: CHART.open, line: true }, { label: 'Hoàn thành', color: CHART.done, line: true }]} />
        </ChartCard>
        <ChartCard title="Hiệu suất nhân viên" sub="Theo người chịu trách nhiệm chính">
          <ResponsiveContainer width="100%" height={Math.max(160, d.employees.length * 44 + 24)}>
            <BarChart data={d.employees} layout="vertical" margin={{ left: 0, right: 16, top: 0, bottom: 0 }} barCategoryGap="28%">
              <CartesianGrid horizontal={false} {...gridProps} />
              <XAxis type="number" allowDecimals={false} {...axisProps} />
              <YAxis type="category" dataKey="fullName" width={narrow ? 104 : 140} {...axisProps} />
              <Tooltip {...tooltipProps} />
              <Bar dataKey="onTime" name="Hoàn thành đúng hạn" stackId="a" fill={CHART.done} barSize={14} {...segGap} />
              <Bar dataKey="open" name="Đang mở" stackId="a" fill={CHART.open} radius={[0, 4, 4, 0]} {...segGap} />
              <Bar dataKey="overdue" name="Quá hạn" fill={CHART.danger} barSize={14} radius={[0, 4, 4, 0]} {...segGap} />
            </BarChart>
          </ResponsiveContainer>
          <ChartLegend items={[{ label: 'Hoàn thành đúng hạn', color: CHART.done }, { label: 'Đang mở', color: CHART.open }, { label: 'Quá hạn', color: CHART.danger }]} />
        </ChartCard>
        <ChartCard title="Công việc theo phòng ban">
          <ResponsiveContainer width="100%" height={Math.max(140, d.byDepartment.length * 44 + 24)}>
            <BarChart data={d.byDepartment} layout="vertical" margin={{ left: 0, right: 16, top: 0, bottom: 0 }} barCategoryGap="28%">
              <CartesianGrid horizontal={false} {...gridProps} />
              <XAxis type="number" allowDecimals={false} {...axisProps} />
              <YAxis type="category" dataKey="name" width={narrow ? 110 : 170} {...axisProps} />
              <Tooltip {...tooltipProps} />
              <Bar dataKey="completed" name="Hoàn thành" stackId="a" fill={CHART.done} barSize={14} {...segGap} />
              <Bar dataKey="open" name="Đang mở" stackId="a" fill={CHART.open} radius={[0, 4, 4, 0]} {...segGap} />
              <Bar dataKey="overdue" name="Trong đó quá hạn" fill={CHART.danger} barSize={14} radius={[0, 4, 4, 0]} {...segGap} />
            </BarChart>
          </ResponsiveContainer>
          <ChartLegend items={[{ label: 'Hoàn thành', color: CHART.done }, { label: 'Đang mở', color: CHART.open }, { label: 'Trong đó quá hạn', color: CHART.danger }]} />
        </ChartCard>
        <ChartCard title="Theo mức độ ưu tiên" sub="Cột là tổng số việc; phần màu cam là việc còn đang mở">
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={priorityData} margin={{ right: 8, left: -8, top: 18 }} barCategoryGap="35%">
              <CartesianGrid vertical={false} {...gridProps} />
              <XAxis dataKey="name" {...axisProps} />
              <YAxis allowDecimals={false} {...axisProps} width={36} />
              <Tooltip {...tooltipProps} />
              <Bar dataKey="closed" name="Đã đóng" stackId="p" fill={CHART.soft} maxBarSize={24} {...segGap} />
              <Bar dataKey="open" name="Đang mở" stackId="p" fill={CHART.late} maxBarSize={24} radius={[4, 4, 0, 0]} {...segGap}>
                <LabelList dataKey="total" position="top" style={{ fontSize: 12, fontWeight: 600, fill: '#2b2f36' }} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          <ChartLegend items={[{ label: 'Đang mở', color: CHART.late }, { label: 'Đã đóng', color: CHART.soft }]} />
        </ChartCard>
      </div>
    </div>
  );
}

function MiniStat({ label, value, strong }: { label: string; value: React.ReactNode; strong?: boolean }) {
  return (
    <div className="bg-white px-4 py-3">
      <div className="text-xs text-muted">{label}</div>
      <div className={`mt-0.5 text-lg font-semibold tabular ${strong ? 'text-jade' : 'text-lead'}`}>{value}</div>
    </div>
  );
}

function PersonalDashboard() {
  const nav = useNavigate();
  const q = useQuery({ queryKey: ['dashboard', 'personal'], queryFn: () => api.get('/dashboard/personal') });
  if (q.isLoading) return <Spinner />;
  const d = q.data;
  if (!d) return null;
  const s = d.summary;
  const groups: Record<string, any[]> = { 'Quá hạn': [], 'Hôm nay': [], 'Ngày mai': [], 'Trong 7 ngày tới': [] };
  const now = new Date();
  const end = (n: number) => { const x = new Date(now); x.setHours(23, 59, 59, 999); x.setDate(x.getDate() + n); return x; };
  for (const t of d.upcoming) {
    const due = new Date(t.dueAt);
    if (due < now) groups['Quá hạn'].push(t);
    else if (due <= end(0)) groups['Hôm nay'].push(t);
    else if (due <= end(1)) groups['Ngày mai'].push(t);
    else groups['Trong 7 ngày tới'].push(t);
  }
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard icon={ListTodo} label="Chờ tiếp nhận" value={s.todo} hint="Chưa bắt đầu" onClick={() => nav('/tasks/my?status=TODO')} />
        <StatCard icon={CircleDot} label="Đang thực hiện" value={s.inProgress} tone="sky" onClick={() => nav('/tasks/my?status=IN_PROGRESS')} />
        <StatCard icon={AlertOctagon} label="Quá hạn" value={s.overdue} tone="seal" onClick={() => nav('/tasks/my?overdue=1')} />
        <StatCard icon={Stamp} label="Chờ tôi phê duyệt" value={s.waitingMyApproval} tone="amber" onClick={() => nav('/tasks/approval')} />
      </div>
      <div className="card grid grid-cols-2 gap-px overflow-hidden bg-line sm:grid-cols-3 lg:grid-cols-6">
        <MiniStat label="Tổng được giao" value={s.total} />
        <MiniStat label="Đang chờ phê duyệt" value={s.pendingApproval} />
        <MiniStat label="Đã hoàn thành" value={s.completed} />
        <MiniStat label="Ưu tiên cao" value={s.highPriority} />
        <MiniStat label="Sắp đến hạn" value={s.dueSoon} />
        <MiniStat label="Tỷ lệ đúng hạn" value={s.onTimeRate === null ? '—' : `${s.onTimeRate}%`} strong />
      </div>
      <div className="grid gap-5 xl:grid-cols-[2fr_1fr]">
        <section className="card">
          <div className="flex items-center justify-between px-4 py-3">
            <h2 className="font-semibold text-ink">Cần làm trong 7 ngày</h2>
            <Link to="/calendar" className="text-sm text-sky hover:underline">Mở lịch công việc</Link>
          </div>
          {Object.entries(groups).map(([label, rows]) =>
            rows.length ? (
              <div key={label}>
                <div className={`border-t border-line bg-ink-50/50 px-4 py-1.5 text-xs font-semibold ${label === 'Quá hạn' ? 'text-seal' : 'text-muted'}`}>{label} · {rows.length}</div>
                <ul>
                  {rows.map((t) => (
                    <li key={t.id}>
                      <Link to={`/tasks/${t.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-4 py-3 hover:bg-ink-50/50">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-ink">{t.title}</span>
                          <span className="flex items-center gap-2 text-xs text-muted"><span className="tabular">{t.code}</span><PriorityTag p={t.priority} /></span>
                        </span>
                        <span className="w-32"><Progress value={t.progressPercent} /></span>
                        <span className="w-28 text-right text-sm tabular">{fDue(t.dueAt)}</span>
                        <StatusBadge status={t.status} rework={t.isRework} />
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null,
          )}
          {!d.upcoming.length && <p className="border-t border-line px-4 py-10 text-center text-sm text-muted">Không có việc nào đến hạn trong 7 ngày tới.</p>}
        </section>
        <section className="card">
          <h2 className="px-4 py-3 font-semibold text-ink">Ưu tiên cao</h2>
          <ul>
            {d.highPriority.map((t: any) => (
              <li key={t.id}>
                <Link to={`/tasks/${t.id}`} className="block border-t border-line px-4 py-3 hover:bg-ink-50/50">
                  <span className="block font-medium text-ink">{t.title}</span>
                  <span className="mt-1 flex items-center justify-between text-xs text-muted"><PriorityTag p={t.priority} /><span className="tabular">Hạn {fDue(t.dueAt)}</span></span>
                </Link>
              </li>
            ))}
            {!d.highPriority.length && <li className="border-t border-line px-4 py-8 text-center text-sm text-muted">Không có việc ưu tiên cao đang mở</li>}
          </ul>
        </section>
      </div>
    </div>
  );
}
