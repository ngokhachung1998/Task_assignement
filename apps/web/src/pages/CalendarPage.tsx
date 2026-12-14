import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { addDays, addMonths, endOfMonth, endOfWeek, format, isSameDay, isSameMonth, startOfMonth, startOfWeek } from 'date-fns';
import { vi } from 'date-fns/locale';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ErrorBox, PageHeader, Spinner, StatusBadge } from '../components/ui';
import { TaskTabs } from './TaskListPage';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fDateTime, STATUS } from '../lib/format';
import { PERM, TaskStatus } from '../lib/types';

interface CalTask {
  id: string; code: string; title: string; status: TaskStatus; dueAt: string; progressPercent: number; isRework: boolean;
  priority: { name: string; color: string; code: string };
  participants: { user: { id: string; fullName: string } }[];
}

const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

export function CalendarPage() {
  const { me, can } = useAuth();
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const canSeeTeam = !!me?.isManager || can(PERM.TASK_VIEW_ALL);
  const [mine, setMine] = useState(!canSeeTeam);
  const [selected, setSelected] = useState<Date>(new Date());

  const gridStart = startOfWeek(month, { weekStartsOn: 1 });
  const gridEnd = endOfWeek(endOfMonth(month), { weekStartsOn: 1 });
  const q = useQuery({
    queryKey: ['calendar', gridStart.toISOString(), mine],
    queryFn: () => api.get<CalTask[]>('/dashboard/calendar', { from: gridStart.toISOString(), to: addDays(gridEnd, 1).toISOString(), mine: mine ? '1' : '0' }),
  });

  const byDay = useMemo(() => {
    const m = new Map<string, CalTask[]>();
    for (const t of q.data ?? []) {
      const k = format(new Date(t.dueAt), 'yyyy-MM-dd');
      m.set(k, [...(m.get(k) ?? []), t]);
    }
    return m;
  }, [q.data]);

  const days: Date[] = [];
  for (let d = gridStart; d <= gridEnd; d = addDays(d, 1)) days.push(d);
  const selTasks = byDay.get(format(selected, 'yyyy-MM-dd')) ?? [];
  const now = new Date();

  return (
    <div>
      <PageHeader
        title="Công việc"
        subtitle="Lịch công việc theo ngày đến hạn"
        actions={
          canSeeTeam && (
            <div className="inline-flex rounded-md border border-line bg-white p-0.5" role="group" aria-label="Phạm vi">
              <button className={clsx('btn min-h-9', mine ? 'bg-ink text-white' : 'text-muted')} onClick={() => setMine(true)}>Của tôi</button>
              <button className={clsx('btn min-h-9', !mine ? 'bg-ink text-white' : 'text-muted')} onClick={() => setMine(false)}>Đơn vị</button>
            </div>
          )
        }
      />
      <TaskTabs active="calendar" />
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="card p-3 sm:p-4">
          <div className="mb-3 flex items-center justify-between">
            <button className="btn-ghost px-2" onClick={() => setMonth(addMonths(month, -1))} aria-label="Tháng trước"><ChevronLeft className="size-5" /></button>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold capitalize text-ink">{format(month, 'LLLL yyyy', { locale: vi })}</h2>
              <button className="btn-secondary min-h-8 px-2.5 text-xs" onClick={() => { setMonth(startOfMonth(new Date())); setSelected(new Date()); }}>Hôm nay</button>
            </div>
            <button className="btn-ghost px-2" onClick={() => setMonth(addMonths(month, 1))} aria-label="Tháng sau"><ChevronRight className="size-5" /></button>
          </div>
          <ErrorBox error={q.error} />
          <div className="grid grid-cols-7 text-center text-xs font-semibold text-muted">
            {WEEKDAYS.map((w) => <div key={w} className="py-1.5">{w}</div>)}
          </div>
          <div className="grid grid-cols-7 gap-px overflow-hidden rounded-md border border-line bg-line">
            {days.map((d) => {
              const list = byDay.get(format(d, 'yyyy-MM-dd')) ?? [];
              const overdue = list.some((t) => ['TODO', 'IN_PROGRESS', 'ON_HOLD'].includes(t.status) && new Date(t.dueAt) < now);
              const isSel = isSameDay(d, selected);
              return (
                <button
                  key={d.toISOString()}
                  onClick={() => setSelected(d)}
                  aria-label={`${format(d, 'dd/MM')}: ${list.length} công việc`}
                  aria-pressed={isSel}
                  className={clsx('flex min-h-16 sm:min-h-24 flex-col items-stretch gap-0.5 bg-white p-1 text-left cursor-pointer hover:bg-ink-50/60', !isSameMonth(d, month) && 'bg-paper text-muted/70', isSel && 'ring-2 ring-inset ring-sky')}
                >
                  <span className={clsx('self-start rounded px-1 text-xs tabular', isSameDay(d, now) && 'bg-ink font-semibold text-white')}>{format(d, 'd')}</span>
                  <span className="hidden sm:flex flex-col gap-0.5">
                    {list.slice(0, 3).map((t) => (
                      <span key={t.id} className={clsx('truncate rounded px-1 text-[11px] leading-5', STATUS[t.status].tone)}>{t.title}</span>
                    ))}
                    {list.length > 3 && <span className="px-1 text-[11px] text-muted">+{list.length - 3} việc khác</span>}
                  </span>
                  {list.length > 0 && (
                    <span className="sm:hidden flex items-center gap-1 px-1 text-[11px] tabular">
                      <span className={clsx('size-1.5 rounded-full', overdue ? 'bg-seal' : 'bg-ink')} />{list.length}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {q.isLoading && <Spinner />}
        </div>
        <aside className="card p-4" aria-live="polite">
          <h2 className="font-semibold text-ink">{format(selected, "EEEE, dd/MM/yyyy", { locale: vi })}</h2>
          <p className="text-sm text-muted">{selTasks.length ? `${selTasks.length} công việc đến hạn` : 'Không có công việc đến hạn'}</p>
          <ul className="mt-3 space-y-2">
            {selTasks.map((t) => (
              <li key={t.id}>
                <Link to={`/tasks/${t.id}`} className="block rounded-md border border-line p-2.5 hover:border-ink/40">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-muted tabular">{t.code}</span>
                    <StatusBadge status={t.status} rework={t.isRework} />
                  </div>
                  <div className="mt-1 text-sm font-medium">{t.title}</div>
                  <div className="mt-0.5 text-xs text-muted">
                    {t.participants[0]?.user.fullName ?? '—'} · hạn {fDateTime(t.dueAt)}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </div>
  );
}
