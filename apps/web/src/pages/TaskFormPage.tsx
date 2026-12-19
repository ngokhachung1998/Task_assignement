import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Loader2, Paperclip, Plus, Trash2, X } from 'lucide-react';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { CustomerDialog } from '../components/CustomerDialog';
import { ErrorBox, Field, PageHeader, Spinner, UserPicker, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fSize, orderTitle, toLocalInput } from '../lib/format';
import { typeForCustomer } from '../lib/customerType';
import type { Customer, Product, TaskItem, UserLite } from '../lib/types';
import { useCustomers, useRefData } from './TaskListPage';


type TargetKind = 'USER' | 'DEPARTMENT' | 'TEAM';
const REMINDER_CHOICES = [1, 3, 5, 7];

/** Hàng hóa thêm ngoài danh mục (không có sẵn trong cấu hình) */
export interface CustomItem { id: string; name: string; unit: string; quantity: number; parentId: string | null }

const newId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (Number(c) ^ (Math.random() * 16) >> (Number(c) / 4)).toString(16));

/** Danh sách hàng gửi lên: chỉ phụ kiện của hàng chính đã chọn; hàng ngoài danh mục giữ nguyên thứ tự nhập */
function selectedItems(products: Product[], value: Record<string, number>, custom: CustomItem[]) {
  const out: { productId: string; quantity: number; custom?: true; name?: string; unit?: string; parentProductId?: string }[] = [];
  const customOf = (parentId: string) =>
    custom.filter((c) => c.parentId === parentId && c.name.trim()).map((c) => ({ productId: c.id, quantity: c.quantity, custom: true as const, name: c.name.trim(), unit: c.unit.trim() || 'Cái', parentProductId: parentId }));
  for (const p of products) {
    if (!value[p.id]) continue;
    out.push({ productId: p.id, quantity: value[p.id] });
    for (const a of p.accessories ?? []) if (value[a.id]) out.push({ productId: a.id, quantity: value[a.id] });
    out.push(...customOf(p.id));
  }
  for (const c of custom) {
    if (c.parentId || !c.name.trim()) continue;
    out.push({ productId: c.id, quantity: c.quantity, custom: true, name: c.name.trim(), unit: c.unit.trim() || 'Cái' });
    out.push(...customOf(c.id));
  }
  return out;
}

const qtyOf = (q: number) => Math.max(1, Math.floor(q) || 1);

/**
 * Số phụ kiện khi đổi số lượng hàng chính từ `from` sang `to`: phụ kiện đang theo định mức
 * (bằng hoặc gấp đúng k lần số hàng chính, ví dụ 1 hay 2 cái/bộ) đổi theo cùng định mức;
 * số người dùng đã tự sửa lệch định mức thì giữ nguyên.
 */
export function followQty(acc: number, from: number, to: number): number {
  if (!from || from === to || acc % from !== 0) return acc;
  return (acc / from) * to;
}

/** Tích chọn hàng chính, phụ kiện đi kèm (thu gọn được), điền số lượng; thêm hàng ngoài danh mục */
function ItemsPicker({ products, value, onChange, custom, onCustomChange }: {
  products: Product[]; value: Record<string, number>; onChange: (v: Record<string, number>) => void;
  custom: CustomItem[]; onCustomChange: (v: CustomItem[]) => void;
}) {
  // undefined = tự động: mở khi hàng chính được chọn hoặc có phụ kiện đã chọn
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const toggle = (id: string, on: boolean, qty = 1, also: Product[] = [], parentId?: string) => {
    const n = { ...value };
    if (on) {
      if (parentId) n[parentId] = n[parentId] || 1; // chọn phụ kiện thì tự chọn hàng chính đi kèm
      n[id] = n[id] || (parentId ? n[parentId] : qty); // phụ kiện mới tích lấy theo số lượng hàng chính
    }
    else {
      delete n[id];
      for (const a of also) delete n[a.id];
      if (!parentId) onCustomChange(custom.filter((c) => c.parentId !== id)); // bỏ hàng chính thì bỏ cả phụ kiện tự thêm
    }
    onChange(n);
  };
  /** Đổi số lượng; nếu là hàng chính thì phụ kiện đã tích (cả phụ kiện tự thêm) đổi theo */
  const setQty = (id: string, q: number) => {
    const from = value[id], to = qtyOf(q);
    const n = { ...value, [id]: to };
    for (const a of products.find((p) => p.id === id)?.accessories ?? []) if (n[a.id]) n[a.id] = followQty(n[a.id], from, to);
    onChange(n);
    syncCustomAcc(id, from, to);
  };
  const syncCustomAcc = (parentId: string, from: number, to: number) => {
    if (custom.some((c) => c.parentId === parentId))
      onCustomChange(custom.map((c) => (c.parentId === parentId ? { ...c, quantity: followQty(c.quantity, from, to) } : c)));
  };
  const patchCustom = (id: string, patch: Partial<CustomItem>) => onCustomChange(custom.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  const setCustomMainQty = (m: CustomItem, to: number) =>
    onCustomChange(custom.map((c) => (c.id === m.id ? { ...c, quantity: to } : c.parentId === m.id ? { ...c, quantity: followQty(c.quantity, m.quantity, to) } : c)));
  const removeCustom = (id: string) => onCustomChange(custom.filter((c) => c.id !== id && c.parentId !== id));
  const addCustom = (parentId: string | null) => {
    if (parentId && products.some((p) => p.id === parentId) && !value[parentId]) onChange({ ...value, [parentId]: 1 });
    if (parentId) setOpen({ ...open, [parentId]: true });
    const parentQty = parentId ? value[parentId] ?? custom.find((c) => c.id === parentId)?.quantity ?? 1 : 1;
    onCustomChange([...custom, { id: newId(), name: '', unit: 'Cái', quantity: parentQty, parentId }]);
  };

  const qtyBox = (label: string, q: number, set: (q: number) => void, unit: React.ReactNode) => (
    <span className="flex items-center gap-1.5 text-sm">
      <input type="number" min={1} className="input min-h-9 w-24 text-right tabular" value={q} onChange={(e) => set(Number(e.target.value))} aria-label={`Số lượng ${label}`} />
      {unit}
    </span>
  );
  const expander = (id: string, isOpen: boolean, summary: string) => (
    <button type="button" onClick={() => setOpen({ ...open, [id]: !isOpen })} aria-expanded={isOpen}
      className="flex size-7 shrink-0 items-center justify-center rounded text-muted hover:bg-paper hover:text-ink" title={isOpen ? 'Thu gọn phụ kiện' : `Mở rộng phụ kiện (${summary})`}>
      <ChevronRight className={`size-4 transition-transform ${isOpen ? 'rotate-90' : ''}`} />
    </button>
  );
  const accessoryCount = (n: number, picked: number) => (n ? `${picked}/${n} phụ kiện` : 'Thêm phụ kiện');

  const catalogRow = (p: Product, accessory?: boolean, parent?: Product) => {
    const on = !!value[p.id];
    return (
      <div key={p.id} className={`flex items-center gap-3 py-2 pr-3 ${accessory ? 'pl-[4.25rem]' : 'pl-3'}`}>
        <label className="flex flex-1 items-center gap-2 text-sm cursor-pointer">
          <input type="checkbox" className="size-4 accent-ink" checked={on} onChange={(e) => toggle(p.id, e.target.checked, 1, accessory ? [] : p.accessories, parent?.id)} />
          <span className={accessory ? '' : 'font-medium text-ink'}>{p.name}</span>
          {p.model && <span className="text-muted tabular">{p.model}</span>}
        </label>
        {on && qtyBox(p.name, value[p.id], (q) => setQty(p.id, q), <span className="w-10 text-muted">{p.unit}</span>)}
      </div>
    );
  };
  const customRow = (c: CustomItem, accessory: boolean) => (
    <div key={c.id} className={`flex flex-wrap items-center gap-2 py-2 pr-3 ${accessory ? 'pl-[4.25rem]' : 'pl-3'}`}>
      <input className="input min-h-9 min-w-40 flex-1" placeholder={accessory ? 'Tên phụ kiện, ví dụ: Dây loa' : 'Tên hàng hóa, ví dụ: Loa'} value={c.name} maxLength={200}
        onChange={(e) => patchCustom(c.id, { name: e.target.value })} aria-label="Tên hàng hóa ngoài danh mục" autoFocus={!c.name} />
      {qtyBox(c.name || 'hàng hóa', c.quantity, (q) => (accessory ? patchCustom(c.id, { quantity: qtyOf(q) }) : setCustomMainQty(c, qtyOf(q))),
        <input className="input min-h-9 w-20" value={c.unit} maxLength={30} placeholder="Cái" onChange={(e) => patchCustom(c.id, { unit: e.target.value })} aria-label="Đơn vị" />)}
      <button type="button" className="flex size-8 items-center justify-center rounded text-muted hover:bg-seal-50 hover:text-seal" onClick={() => removeCustom(c.id)} title="Xóa" aria-label="Xóa hàng hóa">
        <X className="size-4" />
      </button>
    </div>
  );
  const addLink = (label: string, parentId: string | null, indent: string) => (
    <div className={`py-1.5 ${indent}`}>
      <button type="button" className="inline-flex items-center gap-1 text-sm font-medium text-sky hover:underline" onClick={() => addCustom(parentId)}>
        <Plus className="size-4" /> {label}
      </button>
    </div>
  );
  const accessoryPanel = (parentId: string, catalogAcc: Product[], parent?: Product) => (
    <div className="border-t border-dashed border-line bg-paper/60 pb-1">
      <div className="pl-[4.25rem] pt-2 text-xs font-medium text-muted">Phụ kiện đi kèm</div>
      {catalogAcc.map((a) => catalogRow(a, true, parent))}
      {custom.filter((c) => c.parentId === parentId).map((c) => customRow(c, true))}
      {addLink('Thêm phụ kiện khác', parentId, 'pl-[4.25rem]')}
    </div>
  );

  const customMains = custom.filter((c) => !c.parentId);
  return (
    <div className="divide-y divide-line rounded-md border border-line">
      {products.map((p) => {
        const acc = p.accessories ?? [];
        const extra = custom.filter((c) => c.parentId === p.id).length;
        const picked = acc.filter((a) => value[a.id]).length + extra;
        const isOpen = open[p.id] ?? (!!value[p.id] || picked > 0);
        return (
          <div key={p.id}>
            <div className="flex items-center">
              <span className="pl-2">{expander(p.id, isOpen, accessoryCount(acc.length + extra, picked))}</span>
              <div className="flex-1">{catalogRow(p)}</div>
            </div>
            {!isOpen && (acc.length > 0 || extra > 0) && (
              <button type="button" className="-mt-1 block pb-2 pl-[4.25rem] text-xs text-muted hover:text-ink" onClick={() => setOpen({ ...open, [p.id]: true })}>
                {accessoryCount(acc.length + extra, picked)}
              </button>
            )}
            {isOpen && accessoryPanel(p.id, acc, p)}
          </div>
        );
      })}
      {customMains.map((c) => {
        const extra = custom.filter((x) => x.parentId === c.id).length;
        const isOpen = open[c.id] ?? extra > 0;
        return (
          <div key={c.id}>
            <div className="flex items-center">
              <span className="pl-2">{expander(c.id, isOpen, accessoryCount(extra, extra))}</span>
              <div className="flex-1">{customRow(c, false)}</div>
            </div>
            {isOpen && accessoryPanel(c.id, [])}
          </div>
        );
      })}
      {addLink('Thêm hàng hóa ngoài danh mục', null, 'px-3 py-2')}
    </div>
  );
}

function Section({ title, children, hint }: { title: string; children: React.ReactNode; hint?: string }) {
  return (
    <section className="card p-5">
      <h2 className="font-semibold text-ink">{title}</h2>
      {hint && <p className="mt-0.5 text-sm text-muted">{hint}</p>}
      <div className="mt-4 grid gap-4 sm:grid-cols-2">{children}</div>
    </section>
  );
}

export function TaskFormPage() {
  const { id } = useParams();
  const editing = !!id;
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { me } = useAuth();
  const ref = useRefData();
  const [sp] = useSearchParams();
  const customersQ = useCustomers();
  const customers = customersQ.data ?? [];
  const [customerId, setCustomerId] = useState('');
  /** Có khách hàng nhưng không phải việc nào cũng cần xuất hóa đơn */
  const [needsInvoice, setNeedsInvoice] = useState(true);
  const [autoTitle, setAutoTitle] = useState('');
  const [rememberDefaults, setRememberDefaults] = useState(false);
  const [newCustomer, setNewCustomer] = useState(false);
  const [items, setItems] = useState<Record<string, number>>({});
  const [customItems, setCustomItems] = useState<CustomItem[]>([]);
  const assignable = useQuery({ queryKey: ['assignable'], queryFn: () => api.get<UserLite[]>('/users/assignable') });
  const directory = useQuery({ queryKey: ['directory'], queryFn: () => api.get<UserLite[]>('/users/directory') });
  const teams = useQuery({ queryKey: ['teams'], queryFn: () => api.get('/teams') });
  const existing = useQuery({ queryKey: ['task', id], queryFn: () => api.get(`/tasks/${id}`), enabled: editing });

  const [f, setF] = useState<any>({
    title: '', taskTypeId: '', priorityId: '', description: '', objective: '', expectedOutput: '', acceptanceCriteria: '', internalNote: '',
    startDate: '', dueAt: '', departmentId: '', customFields: {} as Record<string, unknown>,
  });
  const [kind, setKind] = useState<TargetKind>('USER');
  const [assignees, setAssignees] = useState<string[]>([]);
  const [deptTarget, setDeptTarget] = useState('');
  const [teamTarget, setTeamTarget] = useState('');
  const [mode, setMode] = useState<'SHARED' | 'SPLIT'>('SHARED');
  const [ownerId, setOwnerId] = useState('');
  const [collabs, setCollabs] = useState<string[]>([]);
  const [supervisors, setSupervisors] = useState<string[]>([]);
  const [approvers, setApprovers] = useState<string[]>([]);
  const [watchers, setWatchers] = useState<string[]>([]);
  const [reminders, setReminders] = useState<number[]>([]);
  const [recurring, setRecurring] = useState<{ on: boolean; frequency: string; interval: number; durationDays: number }>({ on: false, frequency: 'WEEKLY', interval: 1, durationDays: 3 });
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const set = (k: string, v: unknown) => setF((x: any) => ({ ...x, [k]: v }));

  useEffect(() => {
    if (!editing && ref.priorities.length && !f.priorityId) set('priorityId', ref.priorities.find((p: any) => p.code === 'NORMAL')?.id ?? ref.priorities[0].id);
    if (!editing && ref.types.length && !f.taskTypeId) set('taskTypeId', ref.types[0].id);
  }, [ref.priorities, ref.types]); // eslint-disable-line

  useEffect(() => {
    const t = existing.data;
    if (!t) return;
    setF({
      title: t.title, taskTypeId: t.taskTypeId, priorityId: t.priorityId, description: t.description ?? '', objective: t.objective ?? '',
      expectedOutput: t.expectedOutput ?? '', acceptanceCriteria: t.acceptanceCriteria ?? '', internalNote: t.internalNote ?? '',
      startDate: toLocalInput(t.startDate), dueAt: toLocalInput(t.dueAt), departmentId: t.departmentId ?? '', customFields: t.customFields ?? {},
    });
    setCollabs(t.participants.filter((p: any) => p.role === 'COLLABORATOR').map((p: any) => p.userId));
    setSupervisors(t.participants.filter((p: any) => p.role === 'SUPERVISOR').map((p: any) => p.userId));
    setWatchers(t.watchers.map((w: any) => w.userId));
    setReminders((t.reminderOffsets ?? []).map((m: number) => m / 1440));
    setCustomerId(t.customerId ?? '');
    setNeedsInvoice(!t.customerId || !!t.orderStage);
    setItems(Object.fromEntries((t.items ?? []).filter((i: TaskItem) => !i.custom).map((i: TaskItem) => [i.productId, i.quantity])));
    setCustomItems((t.items ?? []).filter((i: TaskItem) => i.custom).map((i: TaskItem) => ({ id: i.productId, name: i.name, unit: i.unit, quantity: i.quantity, parentId: i.parentProductId })));
  }, [existing.data]);

  /** Mẫu đơn hàng: chọn khách hàng thì tự điền tên, loại công việc, người phụ trách */
  const applyCustomer = (id: string, list: Customer[] = customers, keepType = true) => {
    setCustomerId(id);
    setRememberDefaults(false);
    if (editing) return;
    const c = list.find((x) => x.id === id);
    if (!c) {
      if (autoTitle && f.title === autoTitle) { set('title', ''); setAutoTitle(''); }
      return;
    }
    const title = orderTitle(c.code);
    if (!f.title.trim() || f.title === autoTitle) { set('title', title); setAutoTitle(title); }
    const typeId = typeForCustomer(c, ref.types, f.taskTypeId, keepType);
    if (typeId) set('taskTypeId', typeId);
    if (c.defaultOwnerId) {
      setKind('USER');
      setMode('SHARED');
      setAssignees([c.defaultOwnerId]);
      setOwnerId(c.defaultOwnerId);
      setCollabs(c.defaultCollaboratorIds.filter((x) => x !== c.defaultOwnerId));
    }
  };
  useEffect(() => {
    const pre = sp.get('customerId');
    if (!editing && pre && customers.length && ref.types.length && !customerId) applyCustomer(pre, customers, false);
  }, [customers.length, ref.types.length]); // eslint-disable-line
  const customer = customers.find((c) => c.id === customerId);
  const ownerNow = kind === 'USER' ? (mode === 'SHARED' ? ownerId || assignees[0] : '') : '';
  const defaultsDiffer = !!customer && !!ownerNow && (customer.defaultOwnerId !== ownerNow || [...customer.defaultCollaboratorIds].sort().join() !== [...collabs.filter((c) => c !== ownerNow), ...assignees.filter((a) => a !== ownerNow)].sort().join());

  const type = ref.types.find((t: any) => t.id === f.taskTypeId);
  /** Chỉ công việc sản xuất mới chọn khách hàng và hàng hóa */
  const isProduction = !!type?.isProduction;
  const products = useQuery({ queryKey: ['products', f.taskTypeId], queryFn: () => api.get<Product[]>('/products', { taskTypeId: f.taskTypeId }), enabled: !!f.taskTypeId && !existing.data?.parentTaskId });
  const workers = useMemo(() => {
    if (kind === 'USER') return assignees;
    return [];
  }, [kind, assignees]);
  useEffect(() => {
    if (kind === 'USER' && assignees.length && !assignees.includes(ownerId)) setOwnerId(assignees[0]);
    if (!assignees.length) setOwnerId('');
  }, [assignees, kind]); // eslint-disable-line

  if (editing && existing.isLoading) return <Spinner />;
  if (editing && existing.data && !existing.data.can.edit) return <ErrorBox error={new Error('Bạn không có quyền sửa công việc này')} />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!f.dueAt) return setErr(new Error('Vui lòng chọn thời hạn hoàn thành'));
    if (isProduction && customItems.some((c) => !c.name.trim())) return setErr(new Error('Nhập tên cho hàng hóa thêm ngoài danh mục, hoặc xóa dòng còn trống'));
    const common = {
      title: f.title, priorityId: f.priorityId, description: f.description || undefined, internalNote: f.internalNote || undefined,
      startDate: f.startDate ? new Date(f.startDate).toISOString() : undefined, dueAt: new Date(f.dueAt).toISOString(),
      items: isProduction && products.data ? selectedItems(products.data, items, customItems) : editing && existing.data?.items?.length && !isProduction ? [] : undefined,
      customFields: f.customFields, customerId: isProduction && customerId ? customerId : editing && existing.data?.customerId ? null : undefined,
      needsInvoice: isProduction && customerId && !existing.data?.parentTaskId ? needsInvoice : undefined, supervisorIds: supervisors, watcherIds: watchers, reminderDays: reminders.length ? reminders : undefined,
    };
    setBusy(true);
    try {
      let taskId: string;
      if (editing) {
        const r = await api.put(`/tasks/${id}`, { ...common, rowVersion: existing.data.rowVersion, collaboratorIds: collabs, startDate: f.startDate ? new Date(f.startDate).toISOString() : null });
        taskId = r.id;
      } else {
        const targets =
          kind === 'USER' ? assignees.map((u) => ({ type: 'USER', id: u })) : kind === 'DEPARTMENT' ? (deptTarget ? [{ type: 'DEPARTMENT', id: deptTarget }] : []) : teamTarget ? [{ type: 'TEAM', id: teamTarget }] : [];
        if (!targets.length) throw new Error('Vui lòng chọn người, phòng ban hoặc nhóm được giao');
        const r = await api.post('/tasks', {
          ...common,
          taskTypeId: f.taskTypeId,
          departmentId: f.departmentId || undefined,
          assignMode: kind === 'USER' ? mode : 'SHARED',
          targets,
          ownerId: kind === 'USER' && mode === 'SHARED' ? ownerId || undefined : undefined,
          collaboratorIds: collabs.filter((c) => !assignees.includes(c)),
          approverIds: approvers.length ? approvers : undefined,
          recurrence: type?.isRecurring && recurring.on ? { frequency: recurring.frequency, interval: recurring.interval, durationDays: recurring.durationDays } : undefined,
        });
        taskId = r.id;
        if (rememberDefaults && customer && ownerNow) {
          const collabIds = [...new Set([...assignees, ...collabs])].filter((x) => x !== ownerNow);
          await api.put(`/customers/${customer.id}`, { name: customer.name, defaultOwnerId: ownerNow, defaultCollaboratorIds: collabIds })
            .then(() => qc.invalidateQueries({ queryKey: ['customers'] }))
            .catch((e) => toast(`Không lưu được người phụ trách mặc định: ${e.message}`, 'err'));
        }
      }
      for (const file of files) {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('category', 'ASSIGNMENT');
        await api.upload(`/tasks/${taskId}/documents`, fd).catch((e) => toast(`Không tải được ${file.name}: ${e.message}`, 'err'));
      }
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['task', taskId] });
      toast(editing ? 'Đã lưu thay đổi' : 'Đã giao việc và gửi thông báo');
      nav(`/tasks/${taskId}`);
    } catch (e) {
      setErr(e);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setBusy(false);
    }
  };

  const assignableUsers = assignable.data ?? [];
  const allUsers = directory.data ?? [];

  return (
    <form onSubmit={submit} className="mx-auto max-w-4xl space-y-5">
      <PageHeader title={editing ? `Sửa công việc ${existing.data?.code ?? ''}` : 'Giao việc mới'} subtitle={editing ? 'Người thực hiện sẽ nhận thông báo về thay đổi' : 'Người được giao sẽ nhận thông báo ngay khi lưu'} />
      <ErrorBox error={err} />

      <Section title="Nội dung công việc">
        <Field label="Loại công việc" required hint={type?.description}>
          <select className="input" value={f.taskTypeId} onChange={(e) => { set('taskTypeId', e.target.value); if (!ref.types.find((t: any) => t.id === e.target.value)?.isProduction && customerId) applyCustomer(''); }} disabled={editing} required>
            {ref.types.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
        <Field label="Mức độ ưu tiên" required>
          <select className="input" value={f.priorityId} onChange={(e) => set('priorityId', e.target.value)} required>
            {ref.priorities.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        {isProduction && !existing.data?.parentTaskId && (
          <Field label="Khách hàng (đơn hàng của công ty nào)" className="sm:col-span-2" hint={customer ? (needsInvoice ? 'Khi cần hóa đơn, bấm Đề nghị xuất hóa đơn trong việc để chuyển phòng kế toán' : 'Việc gắn khách hàng để theo dõi, kế toán không thấy việc này') : 'Bỏ trống nếu không phải đơn hàng'}>
            <div className="flex gap-2">
              <select className="input" value={customerId} onChange={(e) => applyCustomer(e.target.value)} aria-label="Khách hàng">
                <option value="">— Không phải đơn hàng —</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
                {editing && existing.data?.customer && !customers.some((c) => c.id === existing.data.customerId) && <option value={existing.data.customerId}>{existing.data.customer.code} · {existing.data.customer.name}</option>}
              </select>
              <button type="button" className="btn-secondary shrink-0" onClick={() => setNewCustomer(true)}><Plus className="size-4" /> Khách hàng mới</button>
            </div>
            {customerId && (
              <label className="mt-2 flex items-center gap-2 text-sm">
                <input type="checkbox" className="size-4 accent-ink" checked={needsInvoice} onChange={(e) => setNeedsInvoice(e.target.checked)}
                  disabled={editing && !!existing.data?.orderStage && existing.data.orderStage !== 'PRODUCTION'} />
                Cần xuất hóa đơn (chuyển phòng kế toán)
              </label>
            )}
          </Field>
        )}
        <Field label="Tên công việc" required className="sm:col-span-2">
          <input className="input" value={f.title} onChange={(e) => set('title', e.target.value)} required minLength={3} maxLength={300} />
        </Field>
        <Field label="Nội dung và mô tả chi tiết" className="sm:col-span-2">
          <textarea className="textarea min-h-32" value={f.description} onChange={(e) => set('description', e.target.value)} />
        </Field>
        {isProduction && products.data && (
          <div className="sm:col-span-2">
            <span className="label">Hàng hóa và phụ kiện</span>
            <ItemsPicker products={products.data} value={items} onChange={setItems} custom={customItems} onCustomChange={setCustomItems} />
          </div>
        )}
        {type?.fields?.map((fd: any) => (
          <Field key={fd.id} label={fd.label} required={fd.isRequired}>
            {fd.fieldType === 'TEXTAREA' ? (
              <textarea className="textarea" value={(f.customFields[fd.fieldKey] as string) ?? ''} onChange={(e) => set('customFields', { ...f.customFields, [fd.fieldKey]: e.target.value })} required={fd.isRequired} />
            ) : fd.fieldType === 'SELECT' ? (
              <select className="input" value={(f.customFields[fd.fieldKey] as string) ?? ''} onChange={(e) => set('customFields', { ...f.customFields, [fd.fieldKey]: e.target.value })} required={fd.isRequired}>
                <option value="">— Chọn —</option>
                {(fd.options ?? []).map((o: string) => <option key={o}>{o}</option>)}
              </select>
            ) : fd.fieldType === 'CHECKBOX' ? (
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-ink" checked={!!f.customFields[fd.fieldKey]} onChange={(e) => set('customFields', { ...f.customFields, [fd.fieldKey]: e.target.checked })} /> Có</label>
            ) : (
              <input
                className="input"
                type={fd.fieldType === 'NUMBER' ? 'number' : fd.fieldType === 'DATE' ? 'date' : 'text'}
                value={(f.customFields[fd.fieldKey] as string) ?? ''}
                onChange={(e) => set('customFields', { ...f.customFields, [fd.fieldKey]: fd.fieldType === 'NUMBER' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value })}
                required={fd.isRequired}
              />
            )}
          </Field>
        ))}
        {type?.requiredDocuments?.length > 0 && (
          <div className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber sm:col-span-2">
            Tài liệu bắt buộc của loại việc này: {type.requiredDocuments.map((d: any) => `${d.name} (${d.category === 'ASSIGNMENT' ? 'khi giao' : d.category === 'EXECUTION' ? 'khi thực hiện' : 'khi nghiệm thu'})`).join('; ')}
          </div>
        )}
      </Section>

      <Section title="Thời gian">
        <Field label="Ngày bắt đầu"><input type="datetime-local" className="input" value={f.startDate} onChange={(e) => set('startDate', e.target.value)} /></Field>
        <Field label="Thời hạn hoàn thành" required><input type="datetime-local" className="input" value={f.dueAt} onChange={(e) => set('dueAt', e.target.value)} required /></Field>
        <Field label="Nhắc trước hạn" hint="Bỏ trống để dùng cài đặt mặc định" className="sm:col-span-2">
          <div className="flex flex-wrap gap-2">
            {REMINDER_CHOICES.map((d) => (
              <button type="button" key={d} onClick={() => setReminders((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d].sort((a, b) => a - b)))} className={`rounded-full border px-3 py-1.5 text-sm cursor-pointer ${reminders.includes(d) ? 'border-ink bg-ink text-white' : 'border-line bg-white'}`}>
                {d} ngày
              </button>
            ))}
          </div>
        </Field>
        {!editing && type?.isRecurring && (
          <div className="rounded-md border border-line p-3 sm:col-span-2">
            <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" className="size-4 accent-ink" checked={recurring.on} onChange={(e) => setRecurring({ ...recurring, on: e.target.checked })} /> Lặp lại định kỳ</label>
            {recurring.on && (
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <Field label="Chu kỳ">
                  <select className="input" value={recurring.frequency} onChange={(e) => setRecurring({ ...recurring, frequency: e.target.value })}>
                    <option value="DAILY">Hằng ngày</option><option value="WEEKLY">Hằng tuần</option><option value="MONTHLY">Hằng tháng</option>
                  </select>
                </Field>
                <Field label="Mỗi"><input type="number" min={1} max={12} className="input" value={recurring.interval} onChange={(e) => setRecurring({ ...recurring, interval: Number(e.target.value) })} /></Field>
                <Field label="Thời gian thực hiện (ngày)"><input type="number" min={1} max={365} className="input" value={recurring.durationDays} onChange={(e) => setRecurring({ ...recurring, durationDays: Number(e.target.value) })} /></Field>
              </div>
            )}
          </div>
        )}
      </Section>

      <Section title="Phân công" hint={editing ? 'Đổi người chịu trách nhiệm chính bằng chức năng Chuyển giao ở trang chi tiết.' : undefined}>
        {!editing && (
          <>
            <div className="sm:col-span-2">
              <span className="label">Giao cho</span>
              <div className="inline-flex rounded-md border border-line p-0.5" role="radiogroup">
                {([['USER', 'Cá nhân'], ['DEPARTMENT', 'Phòng ban'], ['TEAM', 'Nhóm']] as const).map(([k, l]) => (
                  <button type="button" role="radio" aria-checked={kind === k} key={k} onClick={() => setKind(k)} className={`rounded px-3 py-1.5 text-sm cursor-pointer ${kind === k ? 'bg-ink text-white' : 'text-muted'}`}>{l}</button>
                ))}
              </div>
            </div>
            {kind === 'USER' && (
              <>
                <Field label="Người được giao" required className="sm:col-span-2" hint={assignableUsers.length ? `Bạn có thể giao cho ${assignableUsers.length} người trong phạm vi quản lý` : 'Bạn chưa có nhân viên nào trong phạm vi để giao việc'}>
                  <UserPicker users={assignableUsers} value={assignees} onChange={setAssignees} />
                </Field>
                {assignees.length > 1 && (
                  <div className="sm:col-span-2 space-y-2 text-sm">
                    <label className="flex items-start gap-2"><input type="radio" className="mt-1 accent-ink" checked={mode === 'SHARED'} onChange={() => setMode('SHARED')} /> <span><b className="font-medium">Làm chung một công việc</b>: chọn một người chịu trách nhiệm chính, những người còn lại phối hợp.</span></label>
                    <label className="flex items-start gap-2"><input type="radio" className="mt-1 accent-ink" checked={mode === 'SPLIT'} onChange={() => setMode('SPLIT')} /> <span><b className="font-medium">Giao riêng cho từng người</b>: mỗi người nhận một công việc con, bạn theo dõi tiến độ chung ở công việc cha.</span></label>
                  </div>
                )}
                {assignees.length > 1 && mode === 'SHARED' && (
                  <Field label="Người chịu trách nhiệm chính" required>
                    <select className="input" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
                      {assignees.map((uid) => <option key={uid} value={uid}>{assignableUsers.find((u) => u.id === uid)?.fullName}</option>)}
                    </select>
                  </Field>
                )}
              </>
            )}
            {kind === 'DEPARTMENT' && (
              <Field label="Phòng ban thực hiện" required hint="Trưởng phòng sẽ là người chịu trách nhiệm chính và có thể chia việc tiếp">
                <select className="input" value={deptTarget} onChange={(e) => setDeptTarget(e.target.value)}>
                  <option value="">— Chọn phòng ban —</option>
                  {ref.departments.filter((d: any) => d.isActive).map((d: any) => <option key={d.id} value={d.id}>{d.name}{d.manager ? ` (${d.manager.fullName})` : ' (chưa có trưởng phòng)'}</option>)}
                </select>
              </Field>
            )}
            {kind === 'TEAM' && (
              <Field label="Nhóm thực hiện" required hint="Trưởng nhóm là người chịu trách nhiệm chính, thành viên là người phối hợp">
                <select className="input" value={teamTarget} onChange={(e) => setTeamTarget(e.target.value)}>
                  <option value="">— Chọn nhóm —</option>
                  {(teams.data ?? []).map((t: any) => <option key={t.id} value={t.id}>{t.name} ({t.members.length} người)</option>)}
                </select>
              </Field>
            )}
            {kind === 'USER' && (
              <Field label="Phòng ban thực hiện" hint="Mặc định theo phòng ban của người chịu trách nhiệm chính">
                <select className="input" value={f.departmentId} onChange={(e) => set('departmentId', e.target.value)}>
                  <option value="">— Tự động —</option>
                  {ref.departments.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </Field>
            )}
          </>
        )}
        {(editing || !(kind === 'USER' && mode === 'SPLIT' && assignees.length > 1)) && (
          <Field label="Người phối hợp thực hiện" className="sm:col-span-2">
            <UserPicker users={assignableUsers} value={collabs} onChange={setCollabs} exclude={[...workers, ...(editing ? existing.data.participants.filter((p: any) => p.role === 'OWNER').map((p: any) => p.userId) : [])]} />
          </Field>
        )}
        {!editing && defaultsDiffer && (
          <label className="flex items-start gap-2 rounded-md bg-sky-50 px-3 py-2 text-sm sm:col-span-2">
            <input type="checkbox" className="mt-0.5 size-4 accent-ink" checked={rememberDefaults} onChange={(e) => setRememberDefaults(e.target.checked)} />
            <span>Ghi nhớ người được giao này cho các đơn sau của <b className="font-medium">{customer!.name}</b></span>
          </label>
        )}
        <Field label="Người giám sát"><UserPicker users={allUsers} value={supervisors} onChange={setSupervisors} /></Field>
        <Field label="Người theo dõi" hint="Nhận thông báo, không tham gia thực hiện"><UserPicker users={allUsers} value={watchers} onChange={setWatchers} /></Field>
        {!editing && (
          <Field
            label="Người phê duyệt"
            className="sm:col-span-2"
            hint={type?.workflow ? `Mặc định theo quy trình "${type.workflow.name}": ${type.workflow.steps.map((s: any) => s.name).join(' → ')}${type.allowCustomApprover ? '. Chọn người để thay thế quy trình mặc định (theo thứ tự cấp duyệt).' : ''}` : 'Mặc định: bạn (người giao việc) phê duyệt'}
          >
            {(!type?.workflow || type.allowCustomApprover) && <UserPicker users={allUsers} value={approvers} onChange={setApprovers} placeholder="Để trống để dùng quy trình mặc định" />}
          </Field>
        )}
      </Section>

      <Section title="Tài liệu và ghi chú">
        <Field label="Tài liệu giao việc" className="sm:col-span-2" hint="Word, PDF, Excel, PowerPoint, hình ảnh, ZIP">
          <input type="file" multiple className="block w-full text-sm file:btn-secondary file:mr-3" onChange={(e) => setFiles([...files, ...Array.from(e.target.files ?? [])])} />
          {files.length > 0 && (
            <ul className="mt-2 space-y-1">
              {files.map((fl, i) => (
                <li key={i} className="flex items-center gap-2 text-sm"><Paperclip className="size-4 text-muted" /> {fl.name} <span className="text-muted">({fSize(fl.size)})</span>
                  <button type="button" className="text-muted hover:text-seal cursor-pointer" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`Bỏ ${fl.name}`}><Trash2 className="size-4" /></button>
                </li>
              ))}
            </ul>
          )}
        </Field>
        <Field label="Ghi chú nội bộ" className="sm:col-span-2" hint="Chỉ người giao việc, người phê duyệt và cấp quản lý nhìn thấy">
          <textarea className="textarea" value={f.internalNote} onChange={(e) => set('internalNote', e.target.value)} />
        </Field>
      </Section>

      <div className="sticky bottom-16 lg:bottom-0 z-10 -mx-4 flex justify-end gap-2 border-t border-line bg-paper/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-lg">
        <button type="button" className="btn-secondary" onClick={() => nav(-1)}>Hủy bỏ</button>
        <button className="btn-primary" disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" />} {editing ? 'Lưu thay đổi' : 'Giao việc'}</button>
      </div>
      {!editing && me && <p className="text-center text-xs text-muted">Người giao việc: {me.fullName}</p>}
      <CustomerDialog open={newCustomer} onClose={() => setNewCustomer(false)} onSaved={(c) => { customersQ.refetch().then((r) => applyCustomer(c.id, r.data ?? [])); }} />
    </form>
  );
}
