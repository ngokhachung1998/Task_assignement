import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { differenceInCalendarDays } from 'date-fns';
import { Check, Eye, Loader2, Search } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { CustomerTag, Empty, ErrorBox, Field, InvoiceStepBadge, Modal, PageHeader, Spinner, useToast } from '../components/ui';
import { api } from '../lib/api';
import { fDate, invoiceStep } from '../lib/format';
import { Paged, TaskListItem } from '../lib/types';
import { useDocPreview } from './TaskDetailPage';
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
  const [dlg, setDlg] = useState<TaskListItem | null>(null);
  const { openPreview, previewModal } = useDocPreview();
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

  const set = (k: string, v?: string) => {
    const n = new URLSearchParams(sp);
    n.delete('invoiceDraft');
    if (v) n.set(k, v);
    else n.delete(k);
    setSp(n);
  };

  /** Xem nhanh bản mới nhất của hóa đơn nháp */
  const previewDraft = async (t: TaskListItem) => {
    try {
      const docs = await api.get<any[]>(`/tasks/${t.id}/documents`);
      const v = docs.find((d) => d.isDraftInvoice)?.versions?.[0];
      if (v) openPreview(v);
      else toast('Chưa có hóa đơn nháp', 'err');
    } catch (e: any) {
      toast(e.message, 'err');
    }
  };
  const eye = (t: TaskListItem) => t.hasDraftInvoice && (
    <button className="btn-ghost min-h-8 px-1.5" onClick={(e) => { e.stopPropagation(); previewDraft(t); }} title="Xem hóa đơn nháp" aria-label={`Xem hóa đơn nháp ${t.code}`}><Eye className="size-4" /></button>
  );

  const afterChange = (msg: string) => {
    for (const k of ['tasks', 'invoice-count', 'customers']) qc.invalidateQueries({ queryKey: [k] });
    toast(msg);
  };

  const openInvoice = (t: TaskListItem) => {
    setInvoiceNo('');
    setInvoiceDate(new Date().toISOString().slice(0, 10));
    setErr(null);
    setDlg(t);
  };

  const submitBatch = async () => {
    if (!dlg) return;
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/tasks/${dlg.id}/order/invoiced`, { invoiceNo: invoiceNo.trim(), invoicedAt: invoiceDate ? new Date(`${invoiceDate}T12:00:00`).toISOString() : undefined });
      setDlg(null);
      afterChange('Đã ghi nhận xuất hóa đơn');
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
                    <td className="td tabular"><span className="inline-flex items-center gap-1">{t.noInvoice ? <span className="text-muted">Không cần hóa đơn</span> : t.invoiceNo}{eye(t)}</span></td>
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
                <tr><th className="th">Công việc</th><th className="th">Khách hàng</th><th className="th">Hàng hóa / nội dung</th><th className="th">Sang hóa đơn</th><th className="th">Đã chờ</th><th className="th">Hóa đơn</th><th className="th"><span className="sr-only">Thao tác</span></th></tr>
              </thead>
              <tbody>
                {q.data.items.map((t) => {
                  const d = waitDays(t);
                  const step = invoiceStep(t);
                  return (
                    <tr key={t.id} className="cursor-pointer hover:bg-ink-50/40" onClick={() => nav(`/tasks/${t.id}`)}>
                      <td className="td max-w-sm">
                        <Link to={`/tasks/${t.id}`} className="font-medium text-ink hover:underline" onClick={(e) => e.stopPropagation()}>{t.title}</Link>
                        <div className="text-xs text-muted tabular">{t.code} · {t.taskType.name}{t.status !== 'COMPLETED' && ' · việc chưa xong'}</div>
                      </td>
                      <td className="td max-w-56">
                        <CustomerTag c={t.customer} full />
                        {t.customer?.taxCode && <div className="mt-0.5 text-xs text-muted tabular">MST {t.customer.taxCode}</div>}
                      </td>
                      <td className="td max-w-xs"><ItemsSummary items={t.items} /></td>
                      <td className="td whitespace-nowrap tabular">{fDate(t.productionDoneAt)}</td>
                      <td className="td">{d !== null && <span className={clsx('rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap', d > 5 ? 'bg-seal-50 text-seal' : d >= 2 ? 'bg-amber-50 text-amber' : 'bg-ink-50 text-muted')}>{d === 0 ? 'Hôm nay' : `${d} ngày`}</span>}</td>
                      <td className="td"><span className="inline-flex items-center gap-1"><InvoiceStepBadge t={t} />{eye(t)}</span></td>
                      <td className="td whitespace-nowrap text-right" onClick={(e) => e.stopPropagation()}>
                        {step === 'READY' && <button className="btn-success min-h-8 px-2 text-xs" onClick={() => openInvoice(t)}><Check className="size-4" /> Đã ký, xuất hóa đơn</button>}
                        {step === 'NO_DRAFT' && <button className="btn-ghost min-h-8 px-2 text-xs" onClick={() => { setErr(null); setNoInv(t); }}>Không cần hóa đơn</button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <Modal
        open={!!dlg}
        onClose={() => setDlg(null)}
        title="Xác nhận đã xuất hóa đơn"
        footer={<><button className="btn-secondary" onClick={() => setDlg(null)}>Hủy</button><button className="btn-success" disabled={busy || !invoiceNo.trim()} onClick={submitBatch}>{busy && <Loader2 className="size-4 animate-spin" />} Xác nhận</button></>}
      >
        <div className="space-y-3">
          <ErrorBox error={err} />
          <div className="text-sm"><div className="font-medium text-ink">{dlg?.title}</div><CustomerTag c={dlg?.customer} full />{dlg?.customer?.taxCode && <span className="text-muted"> · MST {dlg.customer.taxCode}</span>}</div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Số hóa đơn"><input className="input tabular" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} maxLength={50} autoFocus /></Field>
            <Field label="Ngày xuất hóa đơn"><input type="date" className="input" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} /></Field>
          </div>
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
      {previewModal}
    </>
  );
}
