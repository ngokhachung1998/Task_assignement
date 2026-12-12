import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Link2, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { CustomerDialog } from '../components/CustomerDialog';
import { CustomerTag, Empty, ErrorBox, PageHeader, Spinner, StatusBadge, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ORDER_STAGE } from '../lib/format';
import { Customer, OrderStage, PERM, TaskStatus } from '../lib/types';
import { useCustomers } from './TaskListPage';

type SugTask = { id: string; code: string; title: string; status: TaskStatus };
interface Suggestions {
  matched: { customer: { id: string; code: string; name: string }; tasks: SugTask[] }[];
  unknown: { name: string; suggestedCode: string; tasks: SugTask[] }[];
}

const STAGES = Object.keys(ORDER_STAGE) as OrderStage[];

export function CustomersPage({ embedded }: { embedded?: boolean } = {}) {
  const { me, can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const list = useCustomers(true);
  const canCreate = can(PERM.TASK_CREATE, PERM.TASKTYPE_MANAGE);
  const canManage = can(PERM.TASKTYPE_MANAGE, PERM.TASK_EDIT_ANY);
  const sug = useQuery({ queryKey: ['customer-suggestions'], queryFn: () => api.get<Suggestions>('/customers/suggestions'), enabled: canCreate });
  const [edit, setEdit] = useState<Customer | null | 'new'>(null);
  const [fromSuggestion, setFromSuggestion] = useState<Suggestions['unknown'][number] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const assign = async (customerId: string, taskIds: string[]) => {
    setBusy(customerId);
    try {
      const r = await api.post('/customers/assign', { customerId, taskIds });
      toast(`Đã gán khách hàng cho ${r.updated} công việc`);
      qc.invalidateQueries({ queryKey: ['customers'] });
      qc.invalidateQueries({ queryKey: ['customer-suggestions'] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
    } catch (e: any) {
      toast(e.message, 'err');
    } finally {
      setBusy(null);
    }
  };
  const remove = async (c: Customer) => {
    try {
      await api.del(`/customers/${c.id}`);
      toast('Đã xóa khách hàng');
      qc.invalidateQueries({ queryKey: ['customers'] });
    } catch (e: any) {
      toast(e.message, 'err');
    }
  };

  const customers = list.data ?? [];
  const pending = (sug.data?.matched.length ?? 0) + (sug.data?.unknown.length ?? 0);
  const sugCount = (sug.data?.matched.reduce((s, m) => s + m.tasks.length, 0) ?? 0) + (sug.data?.unknown.reduce((s, m) => s + m.tasks.length, 0) ?? 0);

  return (
    <>
      {embedded ? (
        canCreate && <div className="mb-4 flex justify-end"><button className="btn-primary" onClick={() => setEdit('new')}><Plus className="size-4" /> Thêm khách hàng</button></div>
      ) : <PageHeader
        title="Khách hàng và đơn hàng"
        subtitle="Mỗi công ty đặt hàng một mã viết tắt; đơn hàng được lọc, đếm và chuyển kế toán theo khách hàng"
        actions={canCreate && <button className="btn-primary" onClick={() => setEdit('new')}><Plus className="size-4" /> Thêm khách hàng</button>}
      />}
      <ErrorBox error={list.error} />

      {canCreate && pending > 0 && (
        <section className="card mb-5 p-5" aria-labelledby="sug-title">
          <h2 id="sug-title" className="flex items-center gap-2 font-semibold text-ink"><Sparkles className="size-4 text-amber" /> Gợi ý gán khách hàng cho {sugCount} công việc cũ</h2>
          <p className="mt-0.5 text-sm text-muted">Dựa trên tên công việc, ví dụ "Đơn hàng HTV 10/12/2026". Kiểm tra rồi bấm gán; việc đã hoàn thành sẽ vào thẳng Chờ xuất hóa đơn.</p>
          <ul className="mt-4 divide-y divide-line rounded-md border border-line">
            {sug.data!.matched.map((m) => (
              <li key={m.customer.id} className="flex flex-wrap items-start gap-3 px-3 py-3">
                <div className="min-w-56 flex-1">
                  <CustomerTag c={m.customer} full />
                  <TaskLinks tasks={m.tasks} />
                </div>
                <button className="btn-secondary" disabled={busy === m.customer.id} onClick={() => assign(m.customer.id, m.tasks.map((t) => t.id))}>
                  <Link2 className="size-4" /> Gán {m.tasks.length} việc
                </button>
              </li>
            ))}
            {sug.data!.unknown.map((u) => (
              <li key={u.name} className="flex flex-wrap items-start gap-3 px-3 py-3">
                <div className="min-w-56 flex-1">
                  <span className="text-sm"><span className="text-muted">Khách hàng mới:</span> <b className="font-medium text-ink">{u.name}</b> <span className="text-muted">(mã gợi ý {u.suggestedCode})</span></span>
                  <TaskLinks tasks={u.tasks} />
                </div>
                <button className="btn-secondary" onClick={() => setFromSuggestion(u)}>
                  <Plus className="size-4" /> Tạo khách hàng và gán {u.tasks.length} việc
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="card">
        {list.isLoading ? (
          <Spinner />
        ) : !customers.length ? (
          <Empty title="Chưa có khách hàng nào" hint="Thêm công ty đặt hàng để phân biệt đơn hàng của từng nơi." action={canCreate && <button className="btn-primary" onClick={() => setEdit('new')}><Plus className="size-4" /> Thêm khách hàng</button>} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="th">Khách hàng</th>
                  {STAGES.map((s) => <th key={s} className="th text-right">{ORDER_STAGE[s].label}</th>)}
                  <th className="th">Mẫu đơn hàng</th>
                  <th className="th"><span className="sr-only">Thao tác</span></th>
                </tr>
              </thead>
              <tbody>
                {customers.map((c) => (
                  <tr key={c.id} className={c.isActive ? '' : 'opacity-60'}>
                    <td className="td">
                      <div className="flex items-center gap-2">
                        <CustomerTag c={c} />
                        <Link to={`/tasks/all?customerId=${c.id}`} className="font-medium text-ink hover:underline">{c.name}</Link>
                        {!c.isActive && <span className="text-xs text-muted">(ngừng sử dụng)</span>}
                      </div>
                      {(c.taxCode || c.representative || c.email) && (
                        <div className="mt-0.5 text-xs text-muted">{[c.representative && `Đại diện: ${c.representative}`, c.taxCode && `MST ${c.taxCode}`, c.email].filter(Boolean).join(' · ')}</div>
                      )}
                      {c.address && <div className="text-xs text-muted">{c.address}</div>}
                    </td>
                    {STAGES.map((s) => (
                      <td key={s} className="td text-right tabular">
                        {c.orders[s] ? <Link to={`/tasks/all?customerId=${c.id}&orderStage=${s}`} className="font-medium text-sky hover:underline">{c.orders[s]}</Link> : <span className="text-muted">0</span>}
                      </td>
                    ))}
                    <td className="td text-sm text-muted">
                      {[c.defaultTaskType?.name, c.defaultOwner?.fullName && `${c.defaultOwner.fullName}${c.defaultCollaboratorIds.length ? ` +${c.defaultCollaboratorIds.length}` : ''}`].filter(Boolean).join(' · ') || '—'}
                    </td>
                    <td className="td whitespace-nowrap text-right">
                      {canCreate && c.isActive && <Link to={`/tasks/new?customerId=${c.id}`} className="btn-ghost px-2 text-sky">Tạo đơn</Link>}
                      {(canManage || c.createdBy === me?.id) && <button className="btn-ghost px-2" onClick={() => setEdit(c)} aria-label={`Sửa ${c.name}`}><Pencil className="size-4" /></button>}
                      {canManage && !STAGES.some((s) => c.orders[s]) && <button className="btn-ghost px-2 hover:text-seal" onClick={() => remove(c)} aria-label={`Xóa ${c.name}`}><Trash2 className="size-4" /></button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {!canCreate && !customers.length && <p className="mt-3 flex items-center gap-2 text-sm text-muted"><Building2 className="size-4" /> Người giao việc sẽ thêm khách hàng khi tạo đơn hàng.</p>}

      <CustomerDialog open={edit !== null} onClose={() => setEdit(null)} customer={edit === 'new' ? null : edit} />
      <CustomerDialog
        open={!!fromSuggestion}
        onClose={() => setFromSuggestion(null)}
        title={`Tạo khách hàng và gán ${fromSuggestion?.tasks.length ?? 0} việc`}
        initial={fromSuggestion ? { name: fromSuggestion.name, code: fromSuggestion.suggestedCode } : undefined}
        extraBody={fromSuggestion ? { taskIds: fromSuggestion.tasks.map((t) => t.id) } : undefined}
      />
    </>
  );
}

function TaskLinks({ tasks }: { tasks: SugTask[] }) {
  return (
    <ul className="mt-1.5 space-y-1">
      {tasks.slice(0, 6).map((t) => (
        <li key={t.id} className="flex flex-wrap items-center gap-2 text-sm">
          <Link to={`/tasks/${t.id}`} className="text-lead hover:underline">{t.title}</Link>
          <span className="text-xs text-muted tabular">{t.code}</span>
          <StatusBadge status={t.status} />
        </li>
      ))}
      {tasks.length > 6 && <li className="text-xs text-muted">và {tasks.length - 6} việc khác</li>}
    </ul>
  );
}
