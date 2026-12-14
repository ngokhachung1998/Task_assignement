import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { differenceInCalendarDays } from 'date-fns';
import { Check, Loader2, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { CustomerTag, Empty, ErrorBox, Field, InvoiceStepBadge, Modal, PageHeader, Spinner, useToast } from '../components/ui';
import { api } from '../lib/api';
import { fDate, invoiceStep } from '../lib/format';
import { Paged, TaskListItem } from '../lib/types';
import { useCustomers, useRefData } from './TaskListPage';

/** Các tab theo bước hóa đơn; "done" là hóa đơn đã xong trong tháng */
const TABS = [
  { k: '', label: 'Cần xử lý', q: {} },
  { k: 'NONE', label: 'Chưa có nháp', q: { invoiceDraft: 'NONE' } },
  { k: 'PENDING', label: 'Chờ duyệt nháp', q: { invoiceDraft: 'PENDING' } },
  { k: 'REJECTED', label: 'Cần sửa nháp', q: { invoiceDraft: 'REJECTED' } },
  { k: 'APPROVED', label: 'Sẵn sàng ký', q: { invoiceDraft: 'APPROVED' } },
  { k: 'done', label: 'Đã xong tháng này', q: {} },
] as const;

/** Số ngày việc đã nằm chờ ở mục Hóa đơn */
function waitDays(t: TaskListItem) {
  return t.productionDoneAt ? differenceInCalendarDays(new Date(), new Date(t.productionDoneAt)) : null;
}

function ItemsSummary({ items }: { items?: TaskListItem['items'] }) {
  if (!items?.length) return <span className="text-muted">—</span>;
  const main = items.filter((i) => !i.parentProductId);
  const acc = items.filter((i) => i.parentProductId);
  const fmt = (i: (typeof items)[number]) => `${i.name} ×${i.quantity}${i.unit ? ` ${i.unit}` : ''}`;
  return (
    <div className="text-sm">
      <div className="text-lead">{main.map(fmt).join(', ')}</div>
      {acc.length > 0 && <div className="text-xs text-muted">{acc.map(fmt).join(', ')}</div>}
    </div>
  );
}

export function InvoicesPage() {
  const [sp, setSp] = useSearchParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const ref = useRefData();
  const customers = useCustomers(true);
  // Đường dẫn cũ ?invoiceDraft=HAS (Chờ ký) → Sẵn sàng ký
  const rawTab = sp.get('tab') ?? (sp.get('invoiceDraft') === 'HAS' ? 'APPROVED' : sp.get('invoiceDraft') ?? '');
  const tab = TABS.find((x) => x.k === rawTab) ?? TABS[0];
  const done = tab.k === 'done';
  const [search, setSearch] = useState(sp.get('search') ?? '');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dlg, setDlg] = useState<null | { ids: string[]; customer: TaskListItem['customer'] }>(null);
  const [noInv, setNoInv] = useState<TaskListItem | null>(null);
  const [invoiceNo, setInvoiceNo] = useState('');
  const [invoiceDate, setInvoiceDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);

  const base = {
    pageSize: 200,
    search: sp.get('search') ?? undefined,
    customerId: sp.get('customerId') ?? undefined,
    taskTypeId: sp.get('taskTypeId') ?? undefined,
  };
  const params = done ? { ...base, view: 'invoiced', sort: '-invoicedAt' } : { ...base, view: 'invoice', sort: 'handover', ...tab.q };
  const q = useQuery({ queryKey: ['tasks', 'invoices', params], queryFn: () => api.get<Paged<TaskListItem>>('/tasks', params), placeholderData: keepPreviousData });
  const counts = useQuery({
    queryKey: ['invoice-count', 'tabs'],
    queryFn: async () => {
      const r = await Promise.all(TABS.map((x) => api.get<Paged<TaskListItem>>('/tasks', { pageSize: 1, view: x.k === 'done' ? 'invoiced' : 'invoice', ...x.q })));
      return Object.fromEntries(TABS.map((x, i) => [x.k, r[i].total]));
    },
    refetchInterval: 60000,
  });
  useEffect(() => setSelected(new Set()), [tab.k, sp]);

  const set = (k: string, v?: string) => {
    const n = new URLSearchParams(sp);
    n.delete('invoiceDraft');
    if (v) n.set(k, v);
    else n.delete(k);
    setSp(n);
  };

  // Gom theo khách hàng; khách có việc chờ lâu nhất lên đầu
  const groups = useMemo(() => {
    const m = new Map<string, { customer: TaskListItem['customer']; items: TaskListItem[] }>();
    for (const t of q.data?.items ?? []) {
      const k = t.customer?.id ?? '-';
      if (!m.has(k)) m.set(k, { customer: t.customer, items: [] });
      m.get(k)!.items.push(t);
    }
    return [...m.values()];
  }, [q.data]);

  const toggle = (ids: string[], on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      for (const id of ids) (on ? n.add(id) : n.delete(id));
      return n;
    });

  const afterChange = (msg: string) => {
    for (const k of ['tasks', 'invoice-count', 'customers']) qc.invalidateQueries({ queryKey: [k] });
    setSelected(new Set());
    toast(msg);
  };

  const openBatch = (ids: string[], customer: TaskListItem['customer']) => {
    setInvoiceNo('');
    setInvoiceDate(new Date().toISOString().slice(0, 10));
    setErr(null);
    setDlg({ ids, customer });
  };

  const submitBatch = async () => {
    if (!dlg) return;
    setBusy(true);
    setErr(null);
    try {
      await api.post('/tasks/invoice-batch', { taskIds: dlg.ids, invoiceNo: invoiceNo.trim(), invoicedAt: invoiceDate ? new Date(`${invoiceDate}T12:00:00`).toISOString() : undefined });
      setDlg(null);
      afterChange(dlg.ids.length > 1 ? `Đã ghi nhận 1 hóa đơn cho ${dlg.ids.length} việc` : 'Đã ghi nhận xuất hóa đơn');
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  const submitNoInvoice = async () => {
    if (!noInv) return;
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/tasks/${noInv.id}/order/no-invoice`, {});
      setNoInv(null);
      afterChange('Đã ghi nhận không cần hóa đơn');
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  const dlgTasks = dlg ? (q.data?.items ?? []).filter((t) => dlg.ids.includes(t.id)) : [];

  return (
    <>
      <PageHeader title="Hóa đơn" subtitle="Việc có khách hàng đã xong hoặc cần làm hóa đơn sớm. Gồm mọi loại việc: đơn hàng, dịch vụ, bảo hành, hồ sơ…" />
      <nav className="-mb-px mb-4 flex gap-1 overflow-x-auto border-b border-line" aria-label="Bước hóa đơn">
        {TABS.map((x) => (
          <button key={x.k || 'all'} type="button" aria-current={tab.k === x.k ? 'page' : undefined} onClick={() => set('tab', x.k || undefined)}
            className={clsx('flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-sm cursor-pointer', tab.k === x.k ? 'border-ink font-semibold text-ink' : 'border-transparent text-muted hover:text-lead')}>
            {x.label}
            {counts.data && <span className={clsx('min-w-6 rounded-full px-1.5 text-center text-xs font-semibold tabular', tab.k === x.k ? 'bg-ink text-white' : 'bg-ink-50 text-ink')}>{counts.data[x.k]}</span>}
          </button>
        ))}
      </nav>
      <div className="card">
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <form className="relative min-w-56 flex-1" onSubmit={(e) => { e.preventDefault(); set('search', search.trim() || undefined); }}>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <input className="input pl-9" placeholder="Tìm theo tên việc, mã, khách hàng" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Tìm kiếm" />
          </form>
          <select className="input w-auto max-w-60" value={sp.get('customerId') ?? ''} onChange={(e) => set('customerId', e.target.value || undefined)} aria-label="Khách hàng">
            <option value="">Mọi khách hàng</option>
            {(customers.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
          </select>
          <select className="input w-auto" value={sp.get('taskTypeId') ?? ''} onChange={(e) => set('taskTypeId', e.target.value || undefined)} aria-label="Loại việc">
            <option value="">Mọi loại việc</option>
            {ref.types.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
        <ErrorBox error={q.error} />
        {q.isLoading ? (
          <Spinner />
        ) : !q.data?.items.length ? (
          <Empty title={done ? 'Chưa có hóa đơn nào trong tháng' : 'Không có việc nào chờ làm hóa đơn'} />
        ) : done ? (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead><tr><th className="th">Công việc</th><th className="th">Khách hàng</th><th className="th">Số hóa đơn</th><th className="th">Ngày xuất</th></tr></thead>
              <tbody>
                {q.data.items.map((t) => (
                  <tr key={t.id} className="cursor-pointer hover:bg-ink-50/50" onClick={() => nav(`/tasks/${t.id}`)}>
                    <td className="td"><Link to={`/tasks/${t.id}`} className="font-medium text-ink hover:underline" onClick={(e) => e.stopPropagation()}>{t.title}</Link><div className="text-xs text-muted tabular">{t.code} · {t.taskType.name}</div></td>
                    <td className="td"><CustomerTag c={t.customer} full /></td>
                    <td className="td tabular">{t.noInvoice ? <span className="text-muted">Không cần hóa đơn</span> : t.invoiceNo}</td>
                    <td className="td tabular">{fDate(t.invoicedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr><th className="th w-10"><span className="sr-only">Chọn</span></th><th className="th">Công việc</th><th className="th">Hàng hóa / nội dung</th><th className="th">Sang hóa đơn</th><th className="th">Đã chờ</th><th className="th">Hóa đơn</th><th className="th"><span className="sr-only">Thao tác</span></th></tr>
              </thead>
              {groups.map((g) => {
                const ids = g.items.map((t) => t.id);
                const picked = ids.filter((id) => selected.has(id));
                const all = picked.length === ids.length;
                return (
                  <tbody key={g.customer?.id ?? '-'}>
                    <tr className="bg-ink-50/60">
                      <td className="td border-t-2 border-ink-100">
                        <input type="checkbox" className="size-4 accent-ink" checked={all} ref={(el) => { if (el) el.indeterminate = picked.length > 0 && !all; }} onChange={(e) => toggle(ids, e.target.checked)} aria-label={`Chọn mọi việc của ${g.customer?.name}`} />
                      </td>
                      <td className="td border-t-2 border-ink-100" colSpan={4}>
                        <span className="inline-flex flex-wrap items-center gap-2">
                          <CustomerTag c={g.customer} />
                          <span className="font-semibold text-ink">{g.customer?.name}</span>
                          <span className="text-xs text-muted">{g.customer?.taxCode ? `MST ${g.customer.taxCode} · ` : ''}{g.items.length} việc</span>
                        </span>
                      </td>
                      <td className="td border-t-2 border-ink-100 text-right" colSpan={2}>
                        {picked.length > 0 ? (
                          <button className="btn-success min-h-9" onClick={() => openBatch(picked, g.customer)}><Check className="size-4" /> {picked.length > 1 ? `Xuất 1 hóa đơn cho ${picked.length} việc` : 'Xác nhận xuất hóa đơn'}</button>
                        ) : (
                          <span className="text-xs text-muted">Tích chọn việc để xuất hóa đơn</span>
                        )}
                      </td>
                    </tr>
                    {g.items.map((t) => {
                      const d = waitDays(t);
                      const step = invoiceStep(t);
                      return (
                        <tr key={t.id} className="hover:bg-ink-50/40">
                          <td className="td"><input type="checkbox" className="size-4 accent-ink" checked={selected.has(t.id)} onChange={(e) => toggle([t.id], e.target.checked)} aria-label={`Chọn ${t.code}`} /></td>
                          <td className="td max-w-sm">
                            <Link to={`/tasks/${t.id}`} className="font-medium text-ink hover:underline">{t.title}</Link>
                            <div className="text-xs text-muted tabular">{t.code} · {t.taskType.name}{t.status !== 'COMPLETED' && ' · việc chưa xong'}</div>
                          </td>
                          <td className="td max-w-xs"><ItemsSummary items={t.items} /></td>
                          <td className="td whitespace-nowrap tabular">{fDate(t.productionDoneAt)}</td>
                          <td className="td">{d !== null && <span className={clsx('rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap', d > 5 ? 'bg-seal-50 text-seal' : d >= 2 ? 'bg-amber-50 text-amber' : 'bg-ink-50 text-muted')}>{d === 0 ? 'Hôm nay' : `${d} ngày`}</span>}</td>
                          <td className="td"><InvoiceStepBadge t={t} /></td>
                          <td className="td text-right">
                            {step === 'NO_DRAFT' && <button className="btn-ghost min-h-8 px-2 text-xs" onClick={() => { setErr(null); setNoInv(t); }}>Không cần hóa đơn</button>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                );
              })}
            </table>
          </div>
        )}
      </div>
      <Modal
        open={!!dlg}
        onClose={() => setDlg(null)}
        title={dlg && dlg.ids.length > 1 ? `Xác nhận đã xuất hóa đơn cho ${dlg.ids.length} việc` : 'Xác nhận đã xuất hóa đơn'}
        footer={<><button className="btn-secondary" onClick={() => setDlg(null)}>Hủy</button><button className="btn-success" disabled={busy || !invoiceNo.trim()} onClick={submitBatch}>{busy && <Loader2 className="size-4 animate-spin" />} Xác nhận</button></>}
      >
        <div className="space-y-3">
          <ErrorBox error={err} />
          <div className="text-sm"><CustomerTag c={dlg?.customer} full />{dlg?.customer?.taxCode && <span className="text-muted"> · MST {dlg.customer.taxCode}</span>}</div>
          <ul className="divide-y divide-line rounded-md border border-line text-sm">
            {dlgTasks.map((t) => <li key={t.id} className="flex justify-between gap-3 px-3 py-2"><span className="font-medium text-ink">{t.title}</span><InvoiceStepBadge t={t} /></li>)}
          </ul>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Số hóa đơn"><input className="input tabular" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} maxLength={50} autoFocus /></Field>
            <Field label="Ngày xuất hóa đơn"><input type="date" className="input" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} /></Field>
          </div>
          <p className="text-xs text-muted">Cần ít nhất một hóa đơn nháp đã được duyệt trong các việc đã chọn.</p>
        </div>
      </Modal>
      <Modal
        open={!!noInv}
        onClose={() => setNoInv(null)}
        title="Không cần hóa đơn"
        footer={<><button className="btn-secondary" onClick={() => setNoInv(null)}>Hủy</button><button className="btn-primary" disabled={busy} onClick={submitNoInvoice}>{busy && <Loader2 className="size-4 animate-spin" />} Xác nhận</button></>}
      >
        <ErrorBox error={err} />
        <p className="text-sm">Việc <b className="font-medium">{noInv?.title}</b> không thu tiền (ví dụ bảo hành miễn phí) và sẽ rời khỏi mục Hóa đơn.</p>
      </Modal>
    </>
  );
}
