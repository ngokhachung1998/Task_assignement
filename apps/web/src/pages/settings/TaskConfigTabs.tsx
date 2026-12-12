import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, X } from 'lucide-react';
import clsx from 'clsx';
import { useState } from 'react';
import { ErrorBox, Field, Modal, Spinner, UserPicker, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { typeTree } from '../../lib/taskTypes';
import { UserLite } from '../../lib/types';

const FIELD_TYPES = { TEXT: 'Văn bản ngắn', TEXTAREA: 'Văn bản dài', NUMBER: 'Số', DATE: 'Ngày', SELECT: 'Danh sách chọn', CHECKBOX: 'Hộp kiểm' } as const;
const DOC_CATS = { ASSIGNMENT: 'Tài liệu giao việc', EXECUTION: 'Tài liệu thực hiện', ACCEPTANCE: 'Tài liệu nghiệm thu' } as const;
const APPROVER = { ASSIGNER: 'Người giao việc', DEPT_MANAGER: 'Trưởng phòng của người thực hiện', DIRECT_MANAGER: 'Quản lý trực tiếp của người thực hiện', SPECIFIC_USER: 'Người cụ thể' } as const;

function move<T>(arr: T[], i: number, d: -1 | 1) {
  const j = i + d;
  if (j < 0 || j >= arr.length) return arr;
  const c = [...arr];
  [c[i], c[j]] = [c[j], c[i]];
  return c;
}

// ================= Loại công việc =================
export function TaskTypesTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['task-types', 'all'], queryFn: () => api.get('/config/task-types', { all: '1' }) });
  const wf = useQuery({ queryKey: ['workflows'], queryFn: () => api.get('/config/workflows') });
  const depts = useQuery({ queryKey: ['departments'], queryFn: () => api.get('/departments'), staleTime: 60000 });
  const [edit, setEdit] = useState<any | null>(null);
  const [hideInactive, setHideInactive] = useState(false);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['task-types'] });
  };
  if (q.isLoading) return <Spinner />;
  const all = (q.data ?? []) as any[];
  const tree = typeTree(all);
  const visible = (t: any) => !hideInactive || t.isActive;
  const remove = async (t: any) => {
    if (!confirm(`Xóa ${t.parentId ? 'loại' : 'nhóm'} công việc "${t.name}"?`)) return;
    await api.del(`/config/task-types/${t.id}`).then(refresh, (e) => toast(e.message, 'err'));
  };
  const row = (t: any, child: boolean, group?: any) => (
    <tr key={t.id} className={clsx(!t.isActive && 'opacity-55', !child && 'bg-paper/60')}>
      <td className="td">
        <div className={clsx('flex items-start gap-2', child && 'pl-6')}>
          {child && <span className="mt-0.5 text-line" aria-hidden>└</span>}
          <div>
            <div className={clsx(child ? 'font-medium' : 'font-semibold text-ink')}>{t.name}</div>
            <div className="text-xs text-muted">
              {t.code}
              {!child && t.childCount > 0 && ` · ${tree.find((x) => x.group.id === t.id)?.children.length ?? 0} loại chi tiết`}
              {!t.isActive && ' · ngừng sử dụng'}
              {child && group && !group.isActive && ' · nhóm đã ngừng'}
            </div>
          </div>
        </div>
      </td>
      <td className="td text-sm">{t.workflow ? `${t.workflow.name} (${t.workflow.steps.length} bước)` : 'Người giao duyệt'}</td>
      <td className="td text-sm">{t.fields.length ? t.fields.map((f: any) => f.label).join(', ') : '—'}</td>
      <td className="td text-sm">{t.requiredDocuments.filter((d: any) => d.isRequired).map((d: any) => d.name).join(', ') || '—'}</td>
      <td className="td text-sm">{t.departmentIds?.length ? (depts.data ?? []).filter((d: any) => t.departmentIds.includes(d.id)).map((d: any) => d.name).join(', ') : '—'}</td>
      <td className="td text-right tabular">{t._count.tasks}</td>
      <td className="td text-right whitespace-nowrap">
        {!child && (
          <button
            className="btn-ghost px-2 text-sky"
            aria-label={`Thêm loại chi tiết vào ${t.name}`}
            title="Thêm loại chi tiết"
            onClick={() => setEdit({ parentId: t.id, workflowId: t.workflowId, code: `${t.code}_`, allowCustomApprover: t.allowCustomApprover, departmentIds: t.departmentIds })}
          >
            <Plus className="size-4" />
          </button>
        )}
        <button className="btn-ghost px-2" aria-label={`Sửa ${t.name}`} onClick={() => setEdit(t)}><Pencil className="size-4" /></button>
        <button className="btn-ghost px-2 text-seal" aria-label={`Xóa ${t.name}`} onClick={() => remove(t)}><Trash2 className="size-4" /></button>
      </td>
    </tr>
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted">
          Công việc được phân theo nhóm và loại chi tiết (2 cấp). Khi giao việc chỉ chọn loại chi tiết; lọc và báo cáo theo nhóm sẽ gồm mọi loại trong nhóm.
          Mã không đổi được sau khi tạo. Loại đã dùng thì chuyển sang ngừng sử dụng thay vì xóa để giữ dữ liệu cũ.
        </p>
        <div className="flex shrink-0 items-center gap-3">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-ink" checked={hideInactive} onChange={(e) => setHideInactive(e.target.checked)} /> Ẩn loại ngừng sử dụng</label>
          <button className="btn-primary" onClick={() => setEdit({})}><Plus className="size-4" /> Thêm nhóm</button>
        </div>
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead><tr><th className="th">Nhóm / loại công việc</th><th className="th">Quy trình phê duyệt</th><th className="th">Trường riêng</th><th className="th">Tài liệu bắt buộc</th><th className="th">Phòng ban hay dùng</th><th className="th text-right">Đã dùng</th><th className="th" /></tr></thead>
          <tbody>
            {tree.filter(({ group }) => visible(group)).map(({ group, children }) => [row(group, false), ...children.filter(visible).map((c) => row(c, true, group))])}
          </tbody>
        </table>
      </div>
      {edit && (
        <TaskTypeDialog
          t={edit}
          workflows={wf.data ?? []}
          groups={tree.map((x) => x.group)}
          departments={depts.data ?? []}
          onClose={() => setEdit(null)}
          onSaved={() => { refresh(); toast('Đã lưu loại công việc'); setEdit(null); }}
        />
      )}
    </div>
  );
}

function TaskTypeDialog({ t, workflows, groups, departments, onClose, onSaved }: { t: any; workflows: any[]; groups: any[]; departments: any[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    code: t.code ?? '', name: t.name ?? '', description: t.description ?? '', workflowId: t.workflowId ?? '',
    requiresProgressReport: t.requiresProgressReport ?? false, isRecurring: t.isRecurring ?? false, allowCustomApprover: t.allowCustomApprover ?? true, isActive: t.isActive ?? true,
    fields: (t.fields ?? []).map((x: any) => ({ fieldKey: x.fieldKey, label: x.label, fieldType: x.fieldType, isRequired: x.isRequired, options: (x.options ?? []).join(', ') })) as { fieldKey: string; label: string; fieldType: string; isRequired: boolean; options: string }[],
    requiredDocuments: (t.requiredDocuments ?? []).map((d: any) => ({ category: d.category, name: d.name, isRequired: d.isRequired })) as { category: string; name: string; isRequired: boolean }[],
    reminderDays: (t.reminderDays ?? []).join(', ') as string,
    parentId: (t.parentId ?? '') as string,
    sortOrder: (t.sortOrder ?? 0) as number,
    departmentIds: (t.departmentIds ?? []) as string[],
  });
  const hasChildren = !!t.id && t.childCount > 0;
  const toggleDept = (id: string) => setF({ ...f, departmentIds: f.departmentIds.includes(id) ? f.departmentIds.filter((x) => x !== id) : [...f.departmentIds, id] });
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const body = {
        ...f,
        workflowId: f.workflowId || null,
        parentId: f.parentId || null,
        sortOrder: Number(f.sortOrder) || 0,
        fields: f.fields.map((x) => ({ ...x, options: x.fieldType === 'SELECT' ? x.options.split(',').map((s) => s.trim()).filter(Boolean) : undefined })),
        reminderDays: f.reminderDays.split(',').map((s) => s.trim()).filter(Boolean).map(Number),
      };
      if (t.id) await api.put(`/config/task-types/${t.id}`, body);
      else await api.post('/config/task-types', body);
      onSaved();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  const setField = (i: number, patch: Partial<(typeof f.fields)[number]>) => setF({ ...f, fields: f.fields.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const setDoc = (i: number, patch: Partial<(typeof f.requiredDocuments)[number]>) => setF({ ...f, requiredDocuments: f.requiredDocuments.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  return (
    <Modal open wide onClose={onClose} title={t.id ? `Sửa ${t.parentId ? 'loại' : 'nhóm'} công việc: ${t.name}` : f.parentId ? 'Thêm loại công việc chi tiết' : 'Thêm nhóm công việc'} footer={<><button className="btn-secondary" onClick={onClose}>Hủy bỏ</button><button className="btn-primary" disabled={busy} onClick={save}>Lưu</button></>}>
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Thuộc nhóm" hint={hasChildren ? 'Nhóm đang có loại chi tiết nên phải là nhóm gốc' : 'Để trống nếu đây là nhóm gốc'}>
            <select className="input" value={f.parentId} disabled={hasChildren} onChange={(e) => setF({ ...f, parentId: e.target.value })}>
              <option value="">Không (đây là nhóm gốc)</option>
              {groups.filter((g) => g.id !== t.id).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </Field>
          <Field label="Thứ tự hiển thị" hint="Số nhỏ hiện trước"><input className="input" type="number" min={0} max={9999} value={f.sortOrder} onChange={(e) => setF({ ...f, sortOrder: Number(e.target.value) })} /></Field>
          <Field label="Mã" required hint={t.id ? 'Không đổi được sau khi tạo' : 'Chữ in hoa, số, dấu gạch dưới. Không đổi được sau khi tạo'}><input className="input" value={f.code} disabled={!!t.id} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} /></Field>
          <Field label="Tên" required><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Mô tả" className="sm:col-span-2"><input className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          <Field label="Quy trình phê duyệt">
            <select className="input" value={f.workflowId} onChange={(e) => setF({ ...f, workflowId: e.target.value })}>
              <option value="">Người giao việc phê duyệt</option>
              {workflows.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </Field>
          <Field label="Nhắc hạn trước (ngày)" hint="Ví dụ: 1, 3, 5. Để trống để dùng mặc định"><input className="input" value={f.reminderDays} onChange={(e) => setF({ ...f, reminderDays: e.target.value })} /></Field>
          <div className="sm:col-span-2 flex flex-wrap gap-x-5 gap-y-2 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-ink" checked={f.requiresProgressReport} onChange={(e) => setF({ ...f, requiresProgressReport: e.target.checked })} /> Bắt buộc báo cáo tiến độ</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-ink" checked={f.isRecurring} onChange={(e) => setF({ ...f, isRecurring: e.target.checked })} /> Công việc định kỳ</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-ink" checked={f.allowCustomApprover} onChange={(e) => setF({ ...f, allowCustomApprover: e.target.checked })} /> Cho phép chọn người phê duyệt khác</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-ink" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> Đang sử dụng</label>
          </div>
        </div>

        <section>
          <h3 className="font-semibold text-ink">Phòng ban hay dùng</h3>
          <p className="mb-2 text-sm text-muted">Loại này sẽ được gợi ý đầu tiên khi người thuộc các phòng này giao việc.</p>
          <div className="flex flex-wrap gap-2">
            {departments.map((d: any) => (
              <label key={d.id} className={clsx('flex min-h-9 cursor-pointer items-center gap-2 rounded-full border px-3 text-sm', f.departmentIds.includes(d.id) ? 'border-ink bg-ink-50 text-ink' : 'border-line')}>
                <input type="checkbox" className="size-4 accent-ink" checked={f.departmentIds.includes(d.id)} onChange={() => toggleDept(d.id)} /> {d.name}
              </label>
            ))}
            {!departments.length && <span className="text-sm text-muted">Chưa có phòng ban.</span>}
          </div>
        </section>

        <section>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="font-semibold text-ink">Trường thông tin riêng</h3>
            <button className="btn-ghost text-sky" onClick={() => setF({ ...f, fields: [...f.fields, { fieldKey: '', label: '', fieldType: 'TEXT', isRequired: false, options: '' }] })}><Plus className="size-4" /> Thêm trường</button>
          </div>
          {!f.fields.length && <p className="text-sm text-muted">Chưa có trường riêng.</p>}
          <div className="space-y-2">
            {f.fields.map((x, i) => (
              <div key={i} className="grid gap-2 rounded-md border border-line p-2.5 sm:grid-cols-[1fr_1fr_160px_auto_auto]">
                <input className="input" placeholder="Tên hiển thị" aria-label="Tên hiển thị" value={x.label} onChange={(e) => setField(i, { label: e.target.value })} />
                <input className="input" placeholder="Mã trường, ví dụ so_hop_dong" aria-label="Mã trường" value={x.fieldKey} onChange={(e) => setField(i, { fieldKey: e.target.value })} />
                <select className="input" aria-label="Kiểu dữ liệu" value={x.fieldType} onChange={(e) => setField(i, { fieldType: e.target.value })}>
                  {Object.entries(FIELD_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                <label className="flex items-center gap-1.5 text-sm whitespace-nowrap"><input type="checkbox" className="size-4 accent-ink" checked={x.isRequired} onChange={(e) => setField(i, { isRequired: e.target.checked })} /> Bắt buộc</label>
                <div className="flex">
                  <button className="btn-ghost px-1.5" aria-label="Lên" onClick={() => setF({ ...f, fields: move(f.fields, i, -1) })}><ArrowUp className="size-4" /></button>
                  <button className="btn-ghost px-1.5" aria-label="Xuống" onClick={() => setF({ ...f, fields: move(f.fields, i, 1) })}><ArrowDown className="size-4" /></button>
                  <button className="btn-ghost px-1.5 text-seal" aria-label="Bỏ trường" onClick={() => setF({ ...f, fields: f.fields.filter((_, j) => j !== i) })}><X className="size-4" /></button>
                </div>
                {x.fieldType === 'SELECT' && <input className="input sm:col-span-5" placeholder="Các lựa chọn, cách nhau bởi dấu phẩy" aria-label="Các lựa chọn" value={x.options} onChange={(e) => setField(i, { options: e.target.value })} />}
              </div>
            ))}
          </div>
        </section>

        <section>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="font-semibold text-ink">Tài liệu yêu cầu</h3>
            <button className="btn-ghost text-sky" onClick={() => setF({ ...f, requiredDocuments: [...f.requiredDocuments, { category: 'ACCEPTANCE', name: '', isRequired: true }] })}><Plus className="size-4" /> Thêm tài liệu</button>
          </div>
          <p className="mb-2 text-xs text-muted">Tài liệu bắt buộc phải được tải lên trước khi người thực hiện gửi duyệt.</p>
          <div className="space-y-2">
            {f.requiredDocuments.map((d, i) => (
              <div key={i} className="grid gap-2 rounded-md border border-line p-2.5 sm:grid-cols-[1fr_200px_auto_auto]">
                <input className="input" placeholder="Tên tài liệu, ví dụ Biên bản nghiệm thu" aria-label="Tên tài liệu" value={d.name} onChange={(e) => setDoc(i, { name: e.target.value })} />
                <select className="input" aria-label="Nhóm tài liệu" value={d.category} onChange={(e) => setDoc(i, { category: e.target.value })}>
                  {Object.entries(DOC_CATS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                <label className="flex items-center gap-1.5 text-sm whitespace-nowrap"><input type="checkbox" className="size-4 accent-ink" checked={d.isRequired} onChange={(e) => setDoc(i, { isRequired: e.target.checked })} /> Bắt buộc</label>
                <button className="btn-ghost px-1.5 text-seal" aria-label="Bỏ tài liệu" onClick={() => setF({ ...f, requiredDocuments: f.requiredDocuments.filter((_, j) => j !== i) })}><X className="size-4" /></button>
              </div>
            ))}
          </div>
        </section>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

// ================= Quy trình phê duyệt =================
export function WorkflowsTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['workflows'], queryFn: () => api.get('/config/workflows') });
  const users = useQuery({ queryKey: ['directory'], queryFn: () => api.get<UserLite[]>('/users/directory'), staleTime: 60000 });
  const [edit, setEdit] = useState<any | null>(null);
  const name = (id: string) => users.data?.find((u) => u.id === id)?.fullName ?? '…';
  if (q.isLoading) return <Spinner />;
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted">Quy trình nhiều cấp: công việc lần lượt qua từng bước. Chỉ khi bước cuối duyệt, công việc mới hoàn thành.</p>
        <button className="btn-primary shrink-0" onClick={() => setEdit({ steps: [{ name: 'Người giao việc duyệt', approverType: 'ASSIGNER', approverUserId: '' }] })}><Plus className="size-4" /> Thêm quy trình</button>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {q.data?.map((w: any) => (
          <div key={w.id} className="card p-4">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="font-semibold text-ink">{w.name}</h3>
                <p className="text-sm text-muted">{w.description || `Dùng cho ${w._count.taskTypes} loại công việc`}</p>
              </div>
              <div className="flex">
                <button className="btn-ghost px-2" aria-label={`Sửa ${w.name}`} onClick={() => setEdit({ ...w, steps: w.steps.map((s: any) => ({ name: s.name, approverType: s.approverType, approverUserId: s.approverUserId ?? '' })) })}><Pencil className="size-4" /></button>
                <button className="btn-ghost px-2 text-seal" aria-label={`Xóa ${w.name}`} onClick={async () => { if (confirm(`Xóa quy trình ${w.name}?`)) await api.del(`/config/workflows/${w.id}`).then(() => qc.invalidateQueries({ queryKey: ['workflows'] }), (e) => toast(e.message, 'err')); }}><Trash2 className="size-4" /></button>
              </div>
            </div>
            <ol className="mt-3 space-y-1.5">
              {w.steps.map((s: any) => (
                <li key={s.id} className="flex items-center gap-2 text-sm">
                  <span className="grid size-6 place-items-center rounded-full bg-ink-50 text-xs font-semibold text-ink tabular">{s.stepOrder}</span>
                  <span>{s.name}</span>
                  <span className="text-muted">· {s.approverType === 'SPECIFIC_USER' ? name(s.approverUserId) : APPROVER[s.approverType as keyof typeof APPROVER]}</span>
                </li>
              ))}
            </ol>
          </div>
        ))}
      </div>
      {edit && <WorkflowDialog w={edit} users={users.data ?? []} onClose={() => setEdit(null)} onSaved={() => { qc.invalidateQueries({ queryKey: ['workflows'] }); toast('Đã lưu quy trình'); setEdit(null); }} />}
    </div>
  );
}

function WorkflowDialog({ w, users, onClose, onSaved }: { w: any; users: UserLite[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: w.name ?? '', description: w.description ?? '', steps: w.steps as { name: string; approverType: string; approverUserId: string }[] });
  const [err, setErr] = useState<unknown>(null);
  const save = async () => {
    setErr(null);
    try {
      const body = { ...f, steps: f.steps.map((s) => ({ ...s, approverUserId: s.approverType === 'SPECIFIC_USER' ? s.approverUserId || null : null })) };
      if (w.id) await api.put(`/config/workflows/${w.id}`, body);
      else await api.post('/config/workflows', body);
      onSaved();
    } catch (e) {
      setErr(e);
    }
  };
  const setStep = (i: number, p: Partial<(typeof f.steps)[number]>) => setF({ ...f, steps: f.steps.map((s, j) => (j === i ? { ...s, ...p } : s)) });
  return (
    <Modal open wide onClose={onClose} title={w.id ? `Sửa quy trình: ${w.name}` : 'Thêm quy trình phê duyệt'} footer={<><button className="btn-secondary" onClick={onClose}>Hủy bỏ</button><button className="btn-primary" onClick={save}>Lưu</button></>}>
      <div className="space-y-4">
        <Field label="Tên quy trình" required><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Mô tả"><input className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="font-semibold text-ink">Các bước phê duyệt</h3>
            <button className="btn-ghost text-sky" onClick={() => setF({ ...f, steps: [...f.steps, { name: `Bước ${f.steps.length + 1}`, approverType: 'DEPT_MANAGER', approverUserId: '' }] })}><Plus className="size-4" /> Thêm bước</button>
          </div>
          <ol className="space-y-2">
            {f.steps.map((s, i) => (
              <li key={i} className="grid gap-2 rounded-md border border-line p-2.5 sm:grid-cols-[28px_1fr_1fr_auto]">
                <span className="grid size-7 place-items-center rounded-full bg-ink text-xs font-semibold text-white tabular">{i + 1}</span>
                <input className="input" aria-label="Tên bước" value={s.name} onChange={(e) => setStep(i, { name: e.target.value })} />
                <select className="input" aria-label="Người duyệt" value={s.approverType} onChange={(e) => setStep(i, { approverType: e.target.value })}>
                  {Object.entries(APPROVER).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                <div className="flex">
                  <button className="btn-ghost px-1.5" aria-label="Lên" onClick={() => setF({ ...f, steps: move(f.steps, i, -1) })}><ArrowUp className="size-4" /></button>
                  <button className="btn-ghost px-1.5" aria-label="Xuống" onClick={() => setF({ ...f, steps: move(f.steps, i, 1) })}><ArrowDown className="size-4" /></button>
                  <button className="btn-ghost px-1.5 text-seal" aria-label="Bỏ bước" disabled={f.steps.length === 1} onClick={() => setF({ ...f, steps: f.steps.filter((_, j) => j !== i) })}><X className="size-4" /></button>
                </div>
                {s.approverType === 'SPECIFIC_USER' && (
                  <div className="sm:col-start-2 sm:col-span-3">
                    <UserPicker users={users} value={s.approverUserId ? [s.approverUserId] : []} onChange={(ids) => setStep(i, { approverUserId: ids[0] ?? '' })} multiple={false} placeholder="Chọn người phê duyệt…" inline />
                  </div>
                )}
              </li>
            ))}
          </ol>
        </div>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

// ================= Ưu tiên và trạng thái =================
export function PrioritiesTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const pr = useQuery({ queryKey: ['priorities'], queryFn: () => api.get('/config/priorities') });
  const st = useQuery({ queryKey: ['statuses'], queryFn: () => api.get('/config/statuses') });
  const [rows, setRows] = useState<any[] | null>(null);
  const list = rows ?? pr.data ?? [];
  const savePriority = async (p: any) => {
    try {
      const body = { code: p.code, name: p.name, color: p.color, sortOrder: Number(p.sortOrder) };
      if (p.id) await api.put(`/config/priorities/${p.id}`, body);
      else await api.post('/config/priorities', body);
      toast(`Đã lưu mức ưu tiên ${p.name}`);
      setRows(null);
      qc.invalidateQueries({ queryKey: ['priorities'] });
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  const upd = (i: number, k: string, v: unknown) => setRows(list.map((x: any, j: number) => (j === i ? { ...x, [k]: v } : x)));
  if (pr.isLoading || st.isLoading) return <Spinner />;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="card p-4">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="font-semibold text-ink">Mức độ ưu tiên</h3>
          <button className="btn-ghost text-sky" onClick={() => setRows([...list, { code: '', name: '', color: '#2563A8', sortOrder: list.length + 1 }])}><Plus className="size-4" /> Thêm</button>
        </div>
        <div className="space-y-2">
          {list.map((p: any, i: number) => (
            <div key={p.id ?? `new-${i}`} className="flex flex-wrap items-center gap-2">
              <input type="color" className="h-10 w-10 cursor-pointer rounded border border-line" aria-label="Màu" value={p.color} onChange={(e) => upd(i, 'color', e.target.value)} />
              <input className="input w-28" aria-label="Mã" placeholder="Mã" value={p.code} onChange={(e) => upd(i, 'code', e.target.value.toUpperCase())} />
              <input className="input flex-1 min-w-32" aria-label="Tên" placeholder="Tên" value={p.name} onChange={(e) => upd(i, 'name', e.target.value)} />
              <input className="input w-20" type="number" aria-label="Thứ tự" value={p.sortOrder} onChange={(e) => upd(i, 'sortOrder', e.target.value)} />
              <button className="btn-secondary" onClick={() => savePriority(p)}>Lưu</button>
              {p.id && (
                <button className="btn-ghost px-2 text-seal" aria-label={`Xóa ${p.name}`} onClick={async () => { if (confirm(`Xóa mức ${p.name}?`)) await api.del(`/config/priorities/${p.id}`).then(() => { setRows(null); qc.invalidateQueries({ queryKey: ['priorities'] }); }, (e) => toast(e.message, 'err')); }}>
                  <Trash2 className="size-4" />
                </button>
              )}
            </div>
          ))}
        </div>
      </section>
      <StatusConfig rows={st.data ?? []} />
    </div>
  );
}

function StatusConfig({ rows }: { rows: any[] }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [edit, setEdit] = useState<Record<string, { name: string; color: string }>>({});
  return (
    <section className="card p-4">
      <h3 className="font-semibold text-ink">Trạng thái công việc</h3>
      <p className="mb-3 text-xs text-muted">Có thể đổi tên hiển thị và màu. Quy tắc chuyển trạng thái được hệ thống kiểm soát để bảo đảm đúng quy trình phê duyệt.</p>
      <div className="space-y-2">
        {rows.map((s) => {
          const v = edit[s.code] ?? { name: s.name, color: s.color };
          return (
            <div key={s.code} className="flex flex-wrap items-center gap-2">
              <input type="color" className="h-10 w-10 cursor-pointer rounded border border-line" aria-label="Màu" value={v.color} onChange={(e) => setEdit({ ...edit, [s.code]: { ...v, color: e.target.value } })} />
              <span className="w-36 text-xs text-muted tabular">{s.code}</span>
              <input className="input flex-1 min-w-32" aria-label={`Tên trạng thái ${s.code}`} value={v.name} onChange={(e) => setEdit({ ...edit, [s.code]: { ...v, name: e.target.value } })} />
              <button
                className="btn-secondary"
                disabled={!edit[s.code]}
                onClick={async () => {
                  await api.put(`/config/statuses/${s.code}`, v).then(() => { toast('Đã lưu trạng thái'); qc.invalidateQueries({ queryKey: ['statuses'] }); }, (e) => toast(e.message, 'err'));
                }}
              >
                Lưu
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
