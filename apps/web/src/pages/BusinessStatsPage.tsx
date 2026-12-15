import { keepPreviousData, useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { CheckCircle2, ChevronDown, ChevronRight, Clock4, Hammer } from 'lucide-react';
import { Fragment, useState } from 'react';
import { Navigate } from 'react-router';
import { ErrorBox, Field, PageHeader, Spinner, StatCard } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { PERM } from '../lib/types';

const PERIODS = { day: 'Hôm nay', week: 'Tuần này', month: 'Tháng này', quarter: 'Quý này', year: 'Năm nay', custom: 'Tùy chọn', all: 'Toàn bộ' } as const;

interface Row {
  key: string; name: string; model: string | null; unit: string; custom: boolean;
  done: number; doing: number; doingDone: number; todo: number; total: number; tasks: number;
}
interface MainRow extends Row { accessories: Row[] }
interface BusinessData {
  rangeLabel: string;
  taskTypes: { id: string; name: string }[];
  customers: { id: string; code: string; name: string }[];
  summary: { done: number; doing: number; doingDone: number; todo: number; tasks: { done: number; doing: number; todo: number } };
  rows: MainRow[];
}

type Filter = { period: keyof typeof PERIODS; from: string; to: string; taskTypeId: string; customerId: string };
const INIT: Filter = { period: 'month', from: '', to: '', taskTypeId: '', customerId: '' };

const n = (v: number) => v.toLocaleString('vi-VN');

/** Thống kê kinh doanh: hàng hóa của công việc sản xuất/kinh doanh theo đã làm, đang làm, sẽ làm. Phụ kiện thu gọn dưới hàng chính. */
export function BusinessStatsPage() {
  const { can } = useAuth();
  const allowed = can(PERM.BUSINESS_VIEW);
  const [f, setF] = useState<Filter>(INIT);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const set = <K extends keyof Filter>(k: K, v: Filter[K]) => setF((x) => ({ ...x, [k]: v }));
  const q = useQuery({
    queryKey: ['business-stats', f],
    queryFn: () =>
      api.get<BusinessData>('/reports/business', {
        period: f.period === 'all' ? undefined : f.period,
        from: f.period === 'custom' && f.from ? new Date(f.from).toISOString() : undefined,
        to: f.period === 'custom' && f.to ? new Date(`${f.to}T23:59:59`).toISOString() : undefined,
        taskTypeId: f.taskTypeId || undefined,
        customerId: f.customerId || undefined,
      }),
    placeholderData: keepPreviousData,
    enabled: allowed,
  });
  if (!allowed) return <Navigate to="/reports" replace />;

  const d = q.data;
  const rows = d?.rows ?? [];
  const withAcc = rows.filter((r) => r.accessories.length);
  const allOpen = withAcc.length > 0 && withAcc.every((r) => open.has(r.key));
  const toggle = (k: string) => setOpen((s) => { const x = new Set(s); if (x.has(k)) x.delete(k); else x.add(k); return x; });
  const max = Math.max(1, ...rows.map((r) => r.total));

  return (
    <div className="space-y-4">
      <PageHeader title="Thống kê kinh doanh" subtitle="Số lượng hàng hóa trong các công việc sản xuất, kinh doanh" />
      <div className="card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Đã làm trong">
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
        <Field label="Loại công việc">
          <select className="input" value={f.taskTypeId} onChange={(e) => set('taskTypeId', e.target.value)}>
            <option value="">Tất cả</option>
            {d?.taskTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
        <Field label="Khách hàng">
          <select className="input" value={f.customerId} onChange={(e) => set('customerId', e.target.value)}>
            <option value="">Tất cả</option>
            {d?.customers.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
          </select>
        </Field>
      </div>

      {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} /> : d && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <StatCard label="Đã làm" value={n(d.summary.done)} tone="jade" icon={CheckCircle2} hint={`${d.summary.tasks.done} công việc hoàn thành · ${d.rangeLabel}`} />
            <StatCard label="Đang làm" value={n(d.summary.doing)} tone="sky" icon={Hammer} hint={`${d.summary.tasks.doing} công việc · đã xong ${n(d.summary.doingDone)}`} />
            <StatCard label="Sẽ làm" value={n(d.summary.todo)} tone="amber" icon={Clock4} hint={`${d.summary.tasks.todo} công việc chưa bắt đầu hoặc tạm dừng`} />
          </div>

          <div className="card overflow-x-auto">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
              <div>
                <h2 className="font-semibold text-ink">Theo hàng hóa</h2>
                <p className="text-sm text-muted">Số trên thẻ chỉ tính hàng chính. Phụ kiện được thu gọn, bấm vào hàng chính để xem.</p>
              </div>
              {withAcc.length > 0 && (
                <button type="button" className="btn-ghost text-sm" onClick={() => setOpen(allOpen ? new Set() : new Set(withAcc.map((r) => r.key)))}>
                  {allOpen ? 'Thu gọn tất cả phụ kiện' : 'Mở tất cả phụ kiện'}
                </button>
              )}
            </div>
            <table className="mt-2 w-full">
              <thead>
                <tr>
                  <th className="th">Hàng hóa</th>
                  <th className="th text-right">Đã làm</th>
                  <th className="th text-right">Đang làm</th>
                  <th className="th text-right">Sẽ làm</th>
                  <th className="th text-right">Tổng</th>
                  <th className="th hidden w-1/4 md:table-cell">Tỷ lệ</th>
                </tr>
              </thead>
              <tbody className="tabular">
                {rows.map((r) => {
                  const isOpen = open.has(r.key);
                  return (
                    <Fragment key={r.key}>
                      <tr className={clsx(r.accessories.length && 'cursor-pointer hover:bg-paper')} onClick={r.accessories.length ? () => toggle(r.key) : undefined}>
                        <td className="td">
                          <div className="flex items-start gap-1.5">
                            {r.accessories.length ? (
                              <button
                                type="button"
                                className="-ml-1 mt-0.5 rounded p-0.5 text-muted hover:bg-ink-50 hover:text-ink"
                                aria-expanded={isOpen}
                                aria-label={`${isOpen ? 'Thu gọn' : 'Xem'} phụ kiện của ${r.name}`}
                                onClick={(e) => { e.stopPropagation(); toggle(r.key); }}
                              >
                                {isOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                              </button>
                            ) : <span className="w-5 shrink-0" />}
                            <ItemName r={r} extra={r.accessories.length ? `${r.accessories.length} phụ kiện` : undefined} />
                          </div>
                        </td>
                        <Nums r={r} />
                        <td className="td hidden md:table-cell"><Bar r={r} max={max} /></td>
                      </tr>
                      {isOpen && r.accessories.map((a) => (
                        <tr key={`${r.key}/${a.key}`} className="bg-paper/60 text-sm">
                          <td className="td pl-12"><ItemName r={a} accessory /></td>
                          <Nums r={a} />
                          <td className="td hidden md:table-cell" />
                        </tr>
                      ))}
                    </Fragment>
                  );
                })}
                {!rows.length && <tr><td className="td text-center text-muted" colSpan={6}>Chưa có công việc nào khai báo hàng hóa</td></tr>}
              </tbody>
            </table>
            <div className="flex flex-wrap gap-4 px-4 py-3 text-xs text-muted">
              <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm bg-jade" />Đã làm: công việc đã hoàn thành trong kỳ</span>
              <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm bg-sky" />Đang làm: đang thực hiện, chờ duyệt, phải làm lại</span>
              <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm bg-amber/70" />Sẽ làm: chưa bắt đầu hoặc tạm dừng</span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function ItemName({ r, extra, accessory }: { r: Row; extra?: string; accessory?: boolean }) {
  return (
    <div className="min-w-0">
      <div className={clsx('text-lead', !accessory && 'font-medium')}>
        {r.name}
        {r.custom && <span className="ml-1.5 rounded bg-ink-50 px-1.5 py-0.5 text-[11px] font-normal text-muted">Ngoài danh mục</span>}
      </div>
      <div className="text-xs text-muted">
        {[r.model, r.unit, `${r.tasks} công việc`, extra].filter(Boolean).join(' · ')}
      </div>
    </div>
  );
}

function Nums({ r }: { r: Row }) {
  return (
    <>
      <td className="td text-right text-jade">{r.done ? n(r.done) : <span className="text-muted">0</span>}</td>
      <td className="td text-right text-sky">
        {r.doing ? n(r.doing) : <span className="text-muted">0</span>}
        {r.doingDone > 0 && <div className="text-[11px] text-muted">đã xong {n(r.doingDone)}</div>}
      </td>
      <td className="td text-right text-amber">{r.todo ? n(r.todo) : <span className="text-muted">0</span>}</td>
      <td className="td text-right font-medium text-ink">{n(r.total)}</td>
    </>
  );
}

function Bar({ r, max }: { r: Row; max: number }) {
  return (
    <div className="flex h-2.5 overflow-hidden rounded-full bg-ink-50" role="img" aria-label={`${r.done} đã làm, ${r.doing} đang làm, ${r.todo} sẽ làm`}>
      <div className="bg-jade" style={{ width: `${(r.done / max) * 100}%` }} />
      <div className="bg-sky" style={{ width: `${(r.doing / max) * 100}%` }} />
      <div className="bg-amber/70" style={{ width: `${(r.todo / max) * 100}%` }} />
    </div>
  );
}
