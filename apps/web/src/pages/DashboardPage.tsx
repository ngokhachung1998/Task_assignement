import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { PageHeader, PriorityTag, Progress, Spinner, StatCard, StatusBadge, Tabs } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fDate, fDue, STATUS } from '../lib/format';
import { PERM, TaskStatus } from '../lib/types';

const C = { ink: '#1F3A5F', sky: '#2563A8', jade: '#2E7D5B', amber: '#A86A12', seal: '#B3261E', plum: '#6B5B95', muted: '#8A9099', grid: '#E6EAF0' };
const STATUS_COLOR: Record<TaskStatus, string> = { TODO: '#5B6675', IN_PROGRESS: C.sky, PENDING_APPROVAL: C.amber, COMPLETED: C.jade, REJECTED: C.seal, ON_HOLD: C.plum, CANCELLED: '#B5BBC4' };
const tick = { fontSize: 12, fill: '#5B6675' };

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
  if (!rows?.length) return <p className="px-4 py-8 text-center text-sm text-muted">{empty}</p>;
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

function ChartCard({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="card p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-semibold text-ink">{title}</h2>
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
  if (q.isLoading) return <Spinner />;
  const d = q.data;
  if (!d) return null;
  const s = d.summary;
  const statusData = (Object.keys(STATUS) as TaskStatus[]).map((k) => ({ key: k, name: STATUS[k].label, value: d.byStatus[k], fill: STATUS_COLOR[k] }));
  const trendData = (d.trend[trend] as any[]).map((x) => ({ ...x, label: trend === 'weeks' ? fDate(x.week).slice(0, 5) : `T${x.month.slice(5)}/${x.month.slice(2, 4)}` }));
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Quá hạn" value={s.overdue} tone="seal" hint="Cần xử lý ngay" onClick={() => nav('/tasks/all?overdue=1')} />
        <StatCard label="Chờ phê duyệt" value={s.pendingApproval} tone="amber" onClick={() => nav('/tasks/all?status=PENDING_APPROVAL')} />
        <StatCard label="Sắp đến hạn (3 ngày)" value={s.dueSoon} tone="sky" onClick={() => nav('/tasks/all?dueSoon=1')} />
        <StatCard label="Bị từ chối, cần bổ sung" value={s.rejected} tone="plum" onClick={() => nav('/tasks/all?rework=1')} />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <MiniStat label="Tổng số công việc" value={s.total} />
        <MiniStat label="Mới giao (7 ngày)" value={s.newlyAssigned} />
        <MiniStat label="Việc cần làm" value={s.todo} />
        <MiniStat label="Đang thực hiện" value={s.inProgress} />
        <MiniStat label="Đã hoàn thành" value={s.completed} />
        <MiniStat label="Tỷ lệ đúng hạn" value={s.onTimeRate === null ? '—' : `${s.onTimeRate}%`} strong />
      </div>

      <section className="card">
        <div className="px-4 pt-3">
          <h2 className="mb-2 font-semibold text-ink">Công việc cần chú ý</h2>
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
        <ChartCard title="Công việc theo trạng thái">
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={statusData} layout="vertical" margin={{ left: 20, right: 24 }}>
              <CartesianGrid horizontal={false} stroke={C.grid} />
              <XAxis type="number" allowDecimals={false} tick={tick} />
              <YAxis type="category" dataKey="name" width={130} tick={tick} />
              <Tooltip formatter={(v) => [v, 'Số công việc']} />
              <Bar dataKey="value" radius={[0, 4, 4, 0]} barSize={18} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
        <ChartCard
          title="Tiến độ giao và hoàn thành"
          action={
            <div className="flex rounded-md border border-line p-0.5 text-sm">
              {(['weeks', 'months'] as const).map((k) => (
                <button key={k} onClick={() => setTrend(k)} className={`rounded px-2.5 py-1 cursor-pointer ${trend === k ? 'bg-ink text-white' : 'text-muted'}`}>{k === 'weeks' ? 'Theo tuần' : 'Theo tháng'}</button>
              ))}
            </div>
          }
        >
          <ResponsiveContainer width="100%" height={260}>
            <LineChart data={trendData} margin={{ right: 16 }}>
              <CartesianGrid vertical={false} stroke={C.grid} />
              <XAxis dataKey="label" tick={tick} />
              <YAxis allowDecimals={false} tick={tick} width={32} />
              <Tooltip />
              <Legend />
              <Line type="monotone" dataKey="assigned" name="Giao mới" stroke={C.sky} strokeWidth={2} dot={false} />
              <Line type="monotone" dataKey="completed" name="Hoàn thành" stroke={C.jade} strokeWidth={2} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </ChartCard>
        <ChartCard title="Hiệu suất nhân viên (người chịu trách nhiệm chính)">
          <ResponsiveContainer width="100%" height={Math.max(220, d.employees.length * 30)}>
            <BarChart data={d.employees} layout="vertical" margin={{ left: 20, right: 24 }}>
              <CartesianGrid horizontal={false} stroke={C.grid} />
              <XAxis type="number" allowDecimals={false} tick={tick} />
              <YAxis type="category" dataKey="fullName" width={140} tick={tick} />
              <Tooltip />
              <Legend />
              <Bar dataKey="onTime" name="Hoàn thành đúng hạn" stackId="a" fill={C.jade} barSize={16} />
              <Bar dataKey="open" name="Đang mở" stackId="a" fill={C.sky} />
              <Bar dataKey="overdue" name="Quá hạn" fill={C.seal} barSize={16} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
        <ChartCard title="Công việc theo phòng ban">
          <ResponsiveContainer width="100%" height={Math.max(220, d.byDepartment.length * 34)}>
            <BarChart data={d.byDepartment} layout="vertical" margin={{ left: 20, right: 24 }}>
              <CartesianGrid horizontal={false} stroke={C.grid} />
              <XAxis type="number" allowDecimals={false} tick={tick} />
              <YAxis type="category" dataKey="name" width={170} tick={tick} />
              <Tooltip />
              <Legend />
              <Bar dataKey="completed" name="Hoàn thành" stackId="a" fill={C.jade} barSize={16} />
              <Bar dataKey="open" name="Đang mở" stackId="a" fill={C.sky} />
              <Bar dataKey="overdue" name="Trong đó quá hạn" fill={C.seal} barSize={16} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
        <ChartCard title="Theo mức độ ưu tiên">
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={d.byPriority} margin={{ right: 16 }}>
              <CartesianGrid vertical={false} stroke={C.grid} />
              <XAxis dataKey="name" tick={tick} />
              <YAxis allowDecimals={false} tick={tick} width={32} />
              <Tooltip />
              <Legend />
              <Bar dataKey="total" name="Tổng" fill={C.ink} radius={[4, 4, 0, 0]} barSize={28} />
              <Bar dataKey="open" name="Đang mở" fill={C.amber} radius={[4, 4, 0, 0]} barSize={28} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>
    </div>
  );
}

function MiniStat({ label, value, strong }: { label: string; value: React.ReactNode; strong?: boolean }) {
  return (
    <div className="rounded-lg border border-line bg-white/60 px-3 py-2.5">
      <div className="text-xs text-muted">{label}</div>
      <div className={`text-lg font-semibold tabular ${strong ? 'text-jade' : 'text-lead'}`}>{value}</div>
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
        <StatCard label="Việc cần làm" value={s.todo} onClick={() => nav('/tasks/my?status=TODO')} />
        <StatCard label="Đang thực hiện" value={s.inProgress} tone="sky" onClick={() => nav('/tasks/my?status=IN_PROGRESS')} />
        <StatCard label="Quá hạn" value={s.overdue} tone="seal" onClick={() => nav('/tasks/my?overdue=1')} />
        <StatCard label="Chờ tôi phê duyệt" value={s.waitingMyApproval} tone="amber" onClick={() => nav('/tasks/approval')} />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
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
