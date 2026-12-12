import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Package, Pencil, Plus, Trash2 } from 'lucide-react';
import { FormEvent, useEffect, useState } from 'react';
import { Empty, ErrorBox, Field, Modal, Spinner, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import type { Product } from '../../lib/types';
import { useRefData } from '../TaskListPage';

type Edit = { product?: Product; parentId?: string | null } | null;

/** Cấu hình hàng hóa chính và phụ kiện đi kèm; hàng chính chọn loại công việc sẽ hiện khi giao việc */
export function ProductsTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const ref = useRefData();
  const q = useQuery({ queryKey: ['products', 'all'], queryFn: () => api.get<Product[]>('/products', { all: '1' }) });
  const [edit, setEdit] = useState<Edit>(null);
  const typeName = (id: string) => ref.types.find((t: any) => t.id === id)?.name;

  const remove = async (p: Product) => {
    if (!window.confirm(`Xóa "${p.name}"${p.accessories?.length ? ' và các phụ kiện của nó' : ''}? Công việc đã giao vẫn giữ tên hàng hóa.`)) return;
    try {
      await api.del(`/products/${p.id}`);
      qc.invalidateQueries({ queryKey: ['products'] });
      toast('Đã xóa');
    } catch (e: any) {
      toast(e.message, 'err');
    }
  };

  return (
    <div className="max-w-5xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">Khi giao việc thuộc loại công việc đã chọn, người giao tích chọn hàng chính, phụ kiện đi kèm và điền số lượng.</p>
        <button className="btn-primary" onClick={() => setEdit({ parentId: null })}><Plus className="size-4" /> Thêm hàng chính</button>
      </div>
      <ErrorBox error={q.error} />
      {q.isLoading ? <Spinner /> : !q.data?.length ? (
        <div className="card"><Empty title="Chưa có hàng hóa" hint="Ví dụ: hàng chính Cụm thu VNA-1101, phụ kiện Tủ bảo vệ, Anten 4G, Aptomat, Chống sét." /></div>
      ) : (
        q.data.map((p) => (
          <section key={p.id} className={`card p-4 ${p.isActive ? '' : 'opacity-60'}`}>
            <div className="flex flex-wrap items-start gap-3">
              <Package className="mt-0.5 size-5 text-ink" aria-hidden />
              <div className="min-w-48 flex-1">
                <div className="font-semibold text-ink">{p.name}{p.model && <span className="ml-1.5 font-normal text-muted tabular">{p.model}</span>}<span className="ml-1.5 text-sm font-normal text-muted">({p.unit})</span>{!p.isActive && <span className="ml-2 text-xs font-normal text-muted">ngừng sử dụng</span>}</div>
                <div className="mt-0.5 text-xs text-muted">
                  Hiện ở loại công việc: {p.taskTypeIds.length ? p.taskTypeIds.map(typeName).filter(Boolean).join(', ') : <span className="text-amber">chưa chọn (sẽ không hiện khi giao việc)</span>}
                </div>
              </div>
              <button className="btn-ghost px-2" onClick={() => setEdit({ parentId: p.id })}><Plus className="size-4" /> Phụ kiện</button>
              <button className="btn-ghost px-2" onClick={() => setEdit({ product: p })} aria-label={`Sửa ${p.name}`}><Pencil className="size-4" /></button>
              <button className="btn-ghost px-2 hover:text-seal" onClick={() => remove(p)} aria-label={`Xóa ${p.name}`}><Trash2 className="size-4" /></button>
            </div>
            {!!p.accessories?.length && (
              <ul className="mt-3 divide-y divide-line rounded-md border border-line">
                {p.accessories.map((a) => (
                  <li key={a.id} className={`flex items-center gap-2 px-3 py-2 text-sm ${a.isActive ? '' : 'opacity-60'}`}>
                    <span className="flex-1">{a.name}{a.model && <span className="ml-1.5 text-muted tabular">{a.model}</span>} <span className="text-muted">({a.unit})</span></span>
                    <button className="btn-ghost min-h-8 px-2" onClick={() => setEdit({ product: a })} aria-label={`Sửa ${a.name}`}><Pencil className="size-4" /></button>
                    <button className="btn-ghost min-h-8 px-2 hover:text-seal" onClick={() => remove(a)} aria-label={`Xóa ${a.name}`}><Trash2 className="size-4" /></button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))
      )}
      <ProductDialog edit={edit} onClose={() => setEdit(null)} parents={q.data ?? []} />
    </div>
  );
}

function ProductDialog({ edit, onClose, parents }: { edit: Edit; onClose: () => void; parents: Product[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const ref = useRefData();
  const [f, setF] = useState({ name: '', model: '', unit: 'Cái', parentId: '' as string, taskTypeIds: [] as string[], sortOrder: 0, isActive: true });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  useEffect(() => {
    if (!edit) return;
    setErr(null);
    const p = edit.product;
    setF(p
      ? { name: p.name, model: p.model ?? '', unit: p.unit, parentId: p.parentId ?? '', taskTypeIds: p.taskTypeIds, sortOrder: p.sortOrder, isActive: p.isActive }
      : { name: '', model: '', unit: 'Cái', parentId: edit.parentId ?? '', taskTypeIds: [], sortOrder: 0, isActive: true });
  }, [edit]);
  const isAccessory = !!f.parentId;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const body = { ...f, parentId: f.parentId || null, taskTypeIds: isAccessory ? [] : f.taskTypeIds };
      if (edit?.product) await api.put(`/products/${edit.product.id}`, body);
      else await api.post('/products', body);
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['task-types'] });
      toast('Đã lưu hàng hóa');
      onClose();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  const parentName = parents.find((p) => p.id === f.parentId)?.name;
  return (
    <Modal
      open={!!edit}
      onClose={onClose}
      title={edit?.product ? `Sửa ${edit.product.name}` : isAccessory ? `Thêm phụ kiện cho ${parentName ?? ''}` : 'Thêm hàng chính'}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Hủy</button><button form="product-form" className="btn-primary" disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" />} Lưu</button></>}
    >
      <form id="product-form" onSubmit={submit} className="space-y-4">
        <ErrorBox error={err} />
        <Field label="Tên hàng hóa" required><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required maxLength={200} autoFocus /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Mã / model" hint="Ví dụ VNA-1101"><input className="input tabular" value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} maxLength={100} /></Field>
          <Field label="Đơn vị tính"><input className="input" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} maxLength={30} /></Field>
        </div>
        {edit?.product && !edit.product.accessories?.length && (
          <Field label="Loại hàng">
            <select className="input" value={f.parentId} onChange={(e) => setF({ ...f, parentId: e.target.value })}>
              <option value="">Hàng chính</option>
              {parents.filter((p) => p.id !== edit.product!.id).map((p) => <option key={p.id} value={p.id}>Phụ kiện của {p.name}</option>)}
            </select>
          </Field>
        )}
        {!isAccessory && (
          <Field label="Hiện khi giao việc thuộc loại">
            <div className="grid gap-1.5 sm:grid-cols-2">
              {ref.types.map((t: any) => (
                <label key={t.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="size-4 accent-ink" checked={f.taskTypeIds.includes(t.id)}
                    onChange={(e) => setF({ ...f, taskTypeIds: e.target.checked ? [...f.taskTypeIds, t.id] : f.taskTypeIds.filter((x) => x !== t.id) })} />
                  {t.name}
                </label>
              ))}
            </div>
          </Field>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Thứ tự hiển thị"><input type="number" className="input" min={0} value={f.sortOrder} onChange={(e) => setF({ ...f, sortOrder: Number(e.target.value) })} /></Field>
          {edit?.product && <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" className="size-4 accent-ink" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> Đang sử dụng</label>}
        </div>
      </form>
    </Modal>
  );
}
