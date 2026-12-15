import { keepPreviousData, useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { ChevronDown, ChevronRight, GripVertical } from 'lucide-react';
import { Fragment, useEffect, useRef, useState } from 'react';
import { Navigate } from 'react-router';
import { ErrorBox, Field, PageHeader, Spinner } from '../components/ui';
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

/** Thứ tự tự sắp xếp, lưu trên trình duyệt theo tài khoản: nhóm '' là hàng chính, còn lại là phụ kiện theo mã hàng chính */
type Order = Record<string, string[]>;
const orderKey = (userId?: string) => `business-order:${userId ?? '-'}`;
function loadOrder(userId?: string): Order {
  try { return JSON.parse(localStorage.getItem(orderKey(userId)) || '{}') as Order; } catch { return {}; }
}
/** Xếp theo thứ tự đã lưu; hàng chưa có trong thứ tự (mới phát sinh) giữ thứ tự mặc định, nằm sau */
export function applyOrder<T extends { key: string }>(list: T[], saved?: string[]): T[] {
  if (!saved?.length) return list;
  const pos = new Map(saved.map((k, i) => [k, i]));
  return list.map((x, i) => ({ x, i })).sort((a, b) => (pos.get(a.x.key) ?? saved.length + a.i) - (pos.get(b.x.key) ?? saved.length + b.i)).map((o) => o.x);
}
/** Chuyển phần tử from sang vị trí to */
export function moveKey(keys: string[], from: string, to: string): string[] {
  const out = keys.filter((k) => k !== from);
  const i = out.indexOf(to);
  const j = keys.indexOf(from) < keys.indexOf(to) ? i + 1 : i;
  out.splice(j, 0, from);
  return out;
}

/** Thống kê kinh doanh: hàng hóa của công việc sản xuất/kinh doanh theo đã làm, đang làm, sẽ làm. Phụ kiện thu gọn dưới hàng chính. */
export function BusinessStatsPage() {
  const { can, me } = useAuth();
  const allowed = can(PERM.BUSINESS_VIEW);
  const [order, setOrder] = useState<Order>(() => loadOrder(me?.id));
  const [drag, setDrag] = useState<{ group: string; key: string } | null>(null);
  const rowEls = useRef(new Map<string, HTMLTableRowElement>());
  const saveOrder = (o: Order) => { setOrder(o); localStorage.setItem(orderKey(me?.id), JSON.stringify(o)); };
  useEffect(() => setOrder(loadOrder(me?.id)), [me?.id]);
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
  const rows = applyOrder(d?.rows ?? [], order['']).map((r) => ({ ...r, accessories: applyOrder(r.accessories, order[r.key]) }));
  const custom = Object.keys(order).length > 0;

  /** Kéo bằng tay nắm (chuột hoặc cảm ứng): đổi chỗ khi con trỏ đi qua nửa dòng khác cùng nhóm, thả ra thì lưu */
  const startDrag = (e: React.PointerEvent, group: string, key: string, keys: string[]) => {
    e.preventDefault();
    e.stopPropagation();
    // Giữ cả hàng đang bị lọc ẩn trong thứ tự đã lưu
    const saved = order[group] ?? [];
    let current = [...saved, ...keys.filter((k) => !saved.includes(k))];
    setDrag({ group, key });
    const move = (ev: PointerEvent) => {
      for (const k of current) {
        if (k === key) continue;
        const el = rowEls.current.get(`${group}/${k}`);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        const i = current.indexOf(k), self = current.indexOf(key);
        if ((i < self && ev.clientY < r.top + r.height / 2 && ev.clientY > r.top) || (i > self && ev.clientY > r.top + r.height / 2 && ev.clientY < r.bottom)) {
          current = moveKey(current, key, k);
          setOrder((o) => ({ ...o, [group]: current }));
          break;
        }
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setDrag(null);
      setOrder((o) => { const n = { ...o, [group]: current }; localStorage.setItem(orderKey(me?.id), JSON.stringify(n)); return n; });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const handle = (group: string, key: string, keys: string[], name: string) => (
    <button
      type="button"
      className="-ml-2 mt-0.5 shrink-0 cursor-grab touch-none rounded p-0.5 text-muted/60 hover:bg-ink-50 hover:text-ink active:cursor-grabbing"
      aria-label={`Kéo để sắp xếp ${name}`}
      title="Kéo để sắp xếp"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => startDrag(e, group, key, keys)}
    >
      <GripVertical className="size-4" />
    </button>
  );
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
          <div className="card overflow-x-auto">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
              <div>
                <h2 className="font-semibold text-ink">Theo hàng hóa</h2>
                <p className="text-sm text-muted">Đã làm tính trong {d.rangeLabel}. Phụ kiện được thu gọn, bấm vào hàng chính để xem. Kéo nút ở đầu dòng để sắp xếp.</p>
              </div>
              <div className="flex items-center gap-1">
              {custom && <button type="button" className="btn-ghost text-sm" onClick={() => saveOrder({})}>Về thứ tự mặc định</button>}
              {withAcc.length > 0 && (
                <button type="button" className="btn-ghost text-sm" onClick={() => setOpen(allOpen ? new Set() : new Set(withAcc.map((r) => r.key)))}>
                  {allOpen ? 'Thu gọn tất cả phụ kiện' : 'Mở tất cả phụ kiện'}
                </button>
              )}
              </div>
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
                      <tr
                        ref={(el) => { if (el) rowEls.current.set(`/${r.key}`, el); else rowEls.current.delete(`/${r.key}`); }}
                        className={clsx(r.accessories.length && 'cursor-pointer hover:bg-paper', drag?.group === '' && drag.key === r.key && 'relative z-10 bg-sky-50 shadow-md')}
                        onClick={r.accessories.length ? () => toggle(r.key) : undefined}>
                        <td className="td">
                          <div className="flex items-start gap-1.5">
                            {handle('', r.key, rows.map((x) => x.key), r.name)}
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
                        <tr
                          key={`${r.key}/${a.key}`}
                          ref={(el) => { if (el) rowEls.current.set(`${r.key}/${a.key}`, el); else rowEls.current.delete(`${r.key}/${a.key}`); }}
                          className={clsx('bg-paper/60 text-sm', drag?.group === r.key && drag.key === a.key && 'relative z-10 bg-sky-50 shadow-md')}
                        >
                          <td className="td pl-10"><div className="flex items-start gap-1.5">{handle(r.key, a.key, r.accessories.map((x) => x.key), a.name)}<ItemName r={a} accessory /></div></td>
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
