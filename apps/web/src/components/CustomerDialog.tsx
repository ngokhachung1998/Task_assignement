import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { FormEvent, useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { Customer, UserLite } from '../lib/types';
import { useRefData } from '../pages/TaskListPage';
import { ErrorBox, Field, Modal, UserPicker, useToast } from './ui';

const EMPTY = {
  code: '', name: '', representative: '', address: '', taxCode: '', email: '',
  defaultTaskTypeId: '', defaultOwnerId: '', defaultCollaboratorIds: [] as string[], isActive: true,
};

/** Bỏ dấu, viết hoa để gợi ý mã viết tắt từ tên */
export function suggestCode(name: string) {
  const plain = name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'D').toUpperCase().replace(/[^A-Z0-9 ]/g, '').trim();
  if (/^[A-Z0-9]{2,8}$/.test(name.trim())) return plain;
  const parts = plain.split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return (parts[0] ?? '').slice(0, 8);
  return parts.map((p) => p[0]).join('').slice(0, 8);
}

/** Thêm hoặc sửa khách hàng, gồm cả mẫu đơn hàng (loại công việc, người phụ trách mặc định) */
export function CustomerDialog({ open, onClose, customer, initial, onSaved, extraBody, title }: {
  open: boolean;
  onClose: () => void;
  customer?: Customer | null;
  initial?: Partial<typeof EMPTY>;
  onSaved?: (c: Customer & Record<string, any>) => void;
  /** Gửi tới /customers/create-and-assign kèm danh sách công việc cần gán */
  extraBody?: { taskIds: string[] };
  title?: string;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const ref = useRefData();
  const users = useQuery({ queryKey: ['assignable'], queryFn: () => api.get<UserLite[]>('/users/assignable'), enabled: open });
  const [f, setF] = useState({ ...EMPTY });
  const [codeTouched, setCodeTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const set = (k: keyof typeof EMPTY, v: unknown) => setF((x) => ({ ...x, [k]: v }));

  useEffect(() => {
    if (!open) return;
    setErr(null);
    setCodeTouched(!!customer || !!initial?.code);
    setF(customer ? {
      code: customer.code, name: customer.name, representative: customer.representative ?? '', address: customer.address ?? '', taxCode: customer.taxCode ?? '',
      email: customer.email ?? '', defaultTaskTypeId: customer.defaultTaskTypeId ?? '',
      defaultOwnerId: customer.defaultOwnerId ?? '', defaultCollaboratorIds: customer.defaultCollaboratorIds ?? [], isActive: customer.isActive,
    } : { ...EMPTY, ...initial });
  }, [open, customer]); // eslint-disable-line

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const body = { ...f, code: f.code.trim().toUpperCase() || undefined, defaultTaskTypeId: f.defaultTaskTypeId || null, defaultOwnerId: f.defaultOwnerId || null };
      const r = customer
        ? await api.put(`/customers/${customer.id}`, body)
        : extraBody
          ? await api.post('/customers/create-and-assign', { ...body, ...extraBody })
          : await api.post('/customers', body);
      qc.invalidateQueries({ queryKey: ['customers'] });
      qc.invalidateQueries({ queryKey: ['task-types'] });
      qc.invalidateQueries({ queryKey: ['customer-suggestions'] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
      toast(customer ? 'Đã lưu khách hàng' : extraBody ? `Đã thêm khách hàng và gán ${r.updated} công việc` : 'Đã thêm khách hàng');
      onSaved?.(r.customer ?? r);
      onClose();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  const assignable = users.data ?? [];
  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      title={title ?? (customer ? `Sửa khách hàng ${customer.code}` : 'Thêm khách hàng')}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>Hủy</button>
          <button form="customer-form" className="btn-primary" disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" />} Lưu</button>
        </>
      }
    >
      <form id="customer-form" onSubmit={submit} className="space-y-4">
        <ErrorBox error={err} />
        <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
          <Field label="Tên khách hàng" required>
            <input className="input" value={f.name} required minLength={2} maxLength={200} autoFocus
              onChange={(e) => { set('name', e.target.value); if (!codeTouched) set('code', suggestCode(e.target.value)); }} />
          </Field>
          <Field label="Mã viết tắt" hint="Dùng trong tên đơn, ví dụ HTV">
            <input className="input uppercase tabular" value={f.code} maxLength={20} pattern="[A-Za-z0-9][A-Za-z0-9_.\-]*"
              onChange={(e) => { setCodeTouched(true); set('code', e.target.value.toUpperCase()); }} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Đại diện"><input className="input" value={f.representative} onChange={(e) => set('representative', e.target.value)} maxLength={150} /></Field>
          <Field label="Mã số thuế"><input className="input tabular" value={f.taxCode} onChange={(e) => set('taxCode', e.target.value)} maxLength={30} /></Field>
          <Field label="Địa chỉ" className="sm:col-span-2"><input className="input" value={f.address} onChange={(e) => set('address', e.target.value)} maxLength={500} /></Field>
          <Field label="Email"><input type="email" className="input" value={f.email} onChange={(e) => set('email', e.target.value)} /></Field>
        </div>
        <fieldset className="rounded-lg border border-line p-4">
          <legend className="px-1 text-sm font-semibold text-ink">Mẫu đơn hàng</legend>
          <p className="mb-3 text-sm text-muted">Khi giao việc và chọn khách hàng này, hệ thống tự điền tên "Đơn hàng {f.code || 'MÃ'} ngày", loại công việc và người phụ trách dưới đây.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Loại công việc" hint="Bỏ trống: dùng loại có tên chứa Sản xuất">
              <select className="input" value={f.defaultTaskTypeId} onChange={(e) => set('defaultTaskTypeId', e.target.value)}>
                <option value="">— Tự động —</option>
                {ref.types.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </Field>
            <Field label="Người chịu trách nhiệm chính">
              <select className="input" value={f.defaultOwnerId} onChange={(e) => set('defaultOwnerId', e.target.value)}>
                <option value="">— Chọn khi giao việc —</option>
                {assignable.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
                {f.defaultOwnerId && !assignable.some((u) => u.id === f.defaultOwnerId) && <option value={f.defaultOwnerId}>{customer?.defaultOwner?.fullName ?? 'Người ngoài phạm vi của bạn'}</option>}
              </select>
            </Field>
            <Field label="Người phối hợp" className="sm:col-span-2">
              <UserPicker users={assignable} value={f.defaultCollaboratorIds} onChange={(v) => set('defaultCollaboratorIds', v)} exclude={f.defaultOwnerId ? [f.defaultOwnerId] : []} inline />
            </Field>
          </div>
        </fieldset>
        {customer && (
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-ink" checked={f.isActive} onChange={(e) => set('isActive', e.target.checked)} /> Đang sử dụng (bỏ chọn để ẩn khỏi danh sách chọn khi giao việc)</label>
        )}
      </form>
    </Modal>
  );
}
