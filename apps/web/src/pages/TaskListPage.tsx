import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Filter, MessageSquare, Paperclip, Plus, Search, X } from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { Avatar, CustomerTag, Empty, ErrorBox, InvoiceStepBadge, PageHeader, Pagination, PriorityTag, Progress, Spinner, StatusBadge } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fDue, STATUS } from '../lib/format';
import { Customer, Paged, PERM, TaskListItem, TaskStatus } from '../lib/types';

const VIEWS = {
  my: { title: 'Công việc', sub: 'Việc bạn đang chịu trách nhiệm hoặc phối hợp, chưa kết thúc' },
  assigned: { title: 'Công việc', sub: 'Việc bạn được giao: chịu trách nhiệm, phối hợp hoặc giám sát' },
  created: { title: 'Công việc', sub: 'Việc do bạn tạo và giao cho người khác' },
  approval: { title: 'Công việc chờ phê duyệt', sub: 'Kết quả đang chờ bạn kiểm tra và phê duyệt' },
  all: { title: 'Công việc', sub: 'Toàn bộ công việc trong phạm vi bạn được xem' },
} as const;
type View = keyof typeof VIEWS;
const SCOPE_LABEL = { all: 'Tất cả', assigned: 'Được giao', created: 'Tôi giao' } as const;
/** Nhóm việc, xếp theo thứ tự ưu tiên hiển thị; mỗi việc thuộc đúng một nhóm */
const GROUPS = [
  { k: 'DOING', label: 'Đang thực hiện', hint: 'Gồm cả việc chờ duyệt, bị trả lại, tạm dừng' },
  { k: 'TODO', label: 'Chờ tiếp nhận', hint: 'Đã giao, người thực hiện chưa tiếp nhận' },
  { k: 'ACCOUNTING', label: 'Chuyển phòng kế toán', hint: 'Đã xong, phòng kế toán đang làm hóa đơn' },
  { k: 'DONE', label: 'Hoàn thành', hint: 'Đã xong hẳn (đã xuất hoặc không cần hóa đơn)' },
] as const;
type GroupKey = (typeof GROUPS)[number]['k'] | 'CANCELLED';
const groupOf = (t: TaskListItem): GroupKey =>
  t.status === 'TODO' ? 'TODO'
    : t.status === 'CANCELLED' ? 'CANCELLED'
    : t.status === 'COMPLETED' ? (t.orderStage === 'AWAITING_INVOICE' ? 'ACCOUNTING' : 'DONE')
    : 'DOING';
const GROUP_LABEL: Record<GroupKey, string> = { DOING: 'Đang thực hiện', TODO: 'Chờ tiếp nhận', ACCOUNTING: 'Chuyển phòng kế toán', DONE: 'Hoàn thành', CANCELLED: 'Đã hủy' };

/** Trạng thái: việc đã xong mà hóa đơn chưa xong hiện "Chuyển phòng kế toán" */
function ListStatus({ t }: { t: TaskListItem }) {
  if (groupOf(t) === 'ACCOUNTING')
    return <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber"><span className="size-1.5 rounded-full bg-amber" aria-hidden />Chuyển phòng kế toán</span>;
  return <StatusBadge status={t.status} rework={t.isRework} />;
}
export function useRefData() {
  const types = useQuery({ queryKey: ['task-types'], queryFn: () => api.get('/config/task-types'), staleTime: 300000 });
  const priorities = useQuery({ queryKey: ['priorities'], queryFn: () => api.get('/config/priorities'), staleTime: 300000 });
  const departments = useQuery({ queryKey: ['departments'], queryFn: () => api.get('/departments'), staleTime: 300000 });
  return { types: types.data ?? [], priorities: priorities.data ?? [], departments: departments.data ?? [] };
}

/** Số trao đổi và tài liệu đính kèm của việc (ẩn khi bằng 0) */
export function TaskCounts({ t }: { t: Pick<TaskListItem, '_count'> }) {
  return (
    <>
      {t._count.comments > 0 && <span className="inline-flex items-center gap-0.5" title={`${t._count.comments} trao đổi`}><MessageSquare className="size-3" aria-hidden />{t._count.comments}<span className="sr-only"> trao đổi</span></span>}
      {t._count.documents > 0 && <span className="inline-flex items-center gap-0.5" title={`${t._count.documents} tài liệu`}><Paperclip className="size-3" aria-hidden />{t._count.documents}<span className="sr-only"> tài liệu</span></span>}
    </>
  );
}

export function useCustomers(all = false) {
  return useQuery({ queryKey: ['customers', all], queryFn: () => api.get<Customer[]>('/customers', all ? { all: '1' } : undefined), staleTime: 60000 });
}

export function TaskListPage() {
  const { view = 'my' } = useParams<{ view: View }>();
  const v = (view in VIEWS ? view : 'my') as View;
  const [sp, setSp] = useSearchParams();
  const { can, me } = useAuth();
  const isMgr = !!me && (me.isManager || can(PERM.TASK_VIEW_ALL));
  const scopes = (['all', 'assigned', 'created'] as const).filter((k) => (k === 'all' ? isMgr : k === 'created' ? can(PERM.TASK_CREATE) : true));
  const nav = useNavigate();
  const ref = useRefData();
  const customers = useCustomers(true);
  const [showFilters, setShowFilters] = useState(false);
  const [search, setSearch] = useState(sp.get('search') ?? '');
  useEffect(() => setSearch(sp.get('search') ?? ''), [sp]);

  const params = {
    view: v,
    page: Number(sp.get('page') ?? 1),
    pageSize: 20,
    search: sp.get('search') ?? undefined,
    status: sp.get('status') ?? undefined,
    priorityId: sp.get('priorityId') ?? undefined,
    taskTypeId: sp.get('taskTypeId') ?? undefined,
    departmentId: sp.get('departmentId') ?? undefined,
    customerId: sp.get('customerId') ?? undefined,
    orderStage: sp.get('orderStage') ?? undefined,
    overdue: sp.get('overdue') ?? undefined,
    dueSoon: sp.get('dueSoon') ?? undefined,
    rework: sp.get('rework') ?? undefined,
    group: v !== 'approval' ? sp.get('group') ?? undefined : undefined,
    withGroupCounts: v !== 'approval' ? '1' : undefined,
    withTypeCounts: '1',
    sort: sp.get('sort') ?? (v === 'approval' ? 'dueAt' : 'group'),
  };
  const grouped = params.sort === 'group';
  const q = useQuery({ queryKey: ['tasks', params], queryFn: () => api.get<Paged<TaskListItem> & { typeCounts?: { taskTypeId: string; count: number }[]; groupCounts?: Record<string, number> }>('/tasks', params), placeholderData: keepPreviousData });

  const set = (k: string, val?: string) => {
    const n = new URLSearchParams(sp);
    if (val) n.set(k, val);
    else n.delete(k);
    if (k !== 'page') n.delete('page');
    setSp(n);
  };
  const activeFilters = ['status', 'priorityId', 'departmentId', 'orderStage', 'overdue', 'dueSoon', 'rework'].filter((k) => sp.get(k));
  const customerList = customers.data ?? [];
  const showCustomerCol = customerList.length > 0;
  const countMap = new Map((q.data?.typeCounts ?? []).map((x) => [x.taskTypeId, x.count]));
  const typeTotal = [...countMap.values()].reduce((a, b) => a + b, 0);
  const typeChips = ref.types.map((t: any) => ({ id: t.id as string, name: t.name as string, count: countMap.get(t.id) ?? 0 })).sort((a: any, b: any) => b.count - a.count);
  const selectedCustomer = customerList.find((c) => c.id === sp.get('customerId'));

  return (
    <>
      <PageHeader
        title={VIEWS[v].title}
        subtitle={VIEWS[v].sub}
        actions={can(PERM.TASK_CREATE) && (selectedCustomer?.isActive
          ? <Link to={`/tasks/new?customerId=${selectedCustomer.id}`} className="btn-primary"><Plus className="size-4" /> Tạo đơn hàng {selectedCustomer.code}</Link>
          : <Link to="/tasks/new" className="btn-primary"><Plus className="size-4" /> Giao việc mới</Link>)}
      />
      {v !== 'approval' && scopes.length > 1 && (
        <div className="mb-3 inline-flex overflow-hidden rounded-md border border-line bg-white text-sm" role="group" aria-label="Phạm vi công việc">
          {scopes.map((k) => (
            <Link key={k} to={{ pathname: `/tasks/${k}`, search: sp.get('group') ? `?group=${sp.get('group')}` : '' }} aria-current={v === k ? 'page' : undefined}
              className={`min-h-10 border-l border-line px-4 py-2 first:border-l-0 ${v === k ? 'bg-ink font-medium text-white' : 'text-lead hover:bg-ink-50'}`}>
              {SCOPE_LABEL[k]}
            </Link>
          ))}
        </div>
      )}
      {v !== 'approval' && (
        <nav className="-mb-px mb-3 flex gap-1 overflow-x-auto border-b border-line" aria-label="Nhóm công việc">
          {[{ k: '', label: 'Tất cả', hint: 'Xếp theo: Đang thực hiện → Chờ tiếp nhận → Chuyển phòng kế toán → Hoàn thành' }, ...GROUPS].map((g) => {
            const on = (sp.get('group') ?? '') === g.k;
            const gc = q.data?.groupCounts;
            const n = gc ? (g.k ? gc[g.k] ?? 0 : GROUPS.reduce((a, x) => a + (gc[x.k] ?? 0), 0) + (gc.CANCELLED ?? 0)) : undefined;
            return (
              <button key={g.k || 'all'} type="button" title={g.hint} aria-pressed={on} onClick={() => set('group', g.k || undefined)}
                className={`flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2 text-sm transition-colors cursor-pointer ${on ? 'border-ink font-semibold text-ink' : 'border-transparent text-muted hover:text-lead'}`}>
                {g.label}
                {n !== undefined && <span className={`min-w-6 rounded-full px-1.5 text-center text-xs font-semibold tabular ${on ? 'bg-ink text-white' : g.k === 'ACCOUNTING' && n > 0 ? 'bg-amber-50 text-amber' : 'bg-ink-50 text-ink'}`}>{n}</span>}
              </button>
            );
          })}
        </nav>
      )}
      <div className="card">
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <form className="relative min-w-56 flex-1" onSubmit={(e) => { e.preventDefault(); set('search', search.trim() || undefined); }}>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <input className="input pl-9" placeholder="Tìm theo tên hoặc mã công việc" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Tìm kiếm" />
          </form>
          <select className="input w-auto" value={sp.get('status') ?? ''} onChange={(e) => set('status', e.target.value || undefined)} aria-label="Lọc trạng thái">
            <option value="">Mọi trạng thái</option>
            {(Object.keys(STATUS) as TaskStatus[]).filter((s) => s !== 'REJECTED').map((s) => <option key={s} value={s}>{STATUS[s].label}</option>)}
          </select>
          {showCustomerCol && (
            <select className={`input w-auto max-w-60 ${sp.get('customerId') ? 'border-ink text-ink' : ''}`} value={sp.get('customerId') ?? ''} onChange={(e) => set('customerId', e.target.value || undefined)} aria-label="Lọc theo khách hàng">
              <option value="">Mọi khách hàng</option>
              {customerList.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}{c.isActive ? '' : ' (ngừng)'}</option>)}
            </select>
          )}
          <button className={`btn-secondary ${activeFilters.length ? 'border-ink text-ink' : ''}`} onClick={() => setShowFilters((x) => !x)} aria-expanded={showFilters}>
            <Filter className="size-4" /> Bộ lọc {activeFilters.length > 0 && <span className="rounded-full bg-ink px-1.5 text-xs text-white">{activeFilters.length}</span>}
          </button>
          <select className="input w-auto" value={params.sort} onChange={(e) => set('sort', e.target.value)} aria-label="Sắp xếp">
            {v !== 'approval' && <option value="group">Theo nhóm (mặc định)</option>}
            <option value="dueAt">Hạn gần nhất</option>
            <option value="-dueAt">Hạn xa nhất</option>
            <option value="-createdAt">Mới giao nhất</option>
            <option value="-priority">Ưu tiên cao trước</option>
            <option value="progress">Tiến độ thấp trước</option>
          </select>
        </div>
        {typeChips.length > 0 && (
          <div className="flex gap-2 overflow-x-auto border-b border-line px-3 py-2.5" role="tablist" aria-label="Lọc nhanh theo loại công việc">
            {[{ id: '', name: 'Tất cả', count: typeTotal }, ...typeChips].map((c) => {
              const active = (sp.get('taskTypeId') ?? '') === c.id;
              return (
                <button
                  key={c.id || 'all'}
                  role="tab"
                  aria-selected={active}
                  onClick={() => set('taskTypeId', c.id || undefined)}
                  className={`flex shrink-0 items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors duration-150 cursor-pointer ${active ? 'border-ink bg-ink text-white' : 'border-line bg-white text-lead hover:border-ink-100 hover:bg-ink-50'} ${c.count === 0 && !active ? 'opacity-60' : ''}`}
                >
                  <span className="whitespace-nowrap">{c.name}</span>
                  <span className={`min-w-6 rounded-full px-1.5 text-center text-xs font-semibold tabular ${active ? 'bg-white/20 text-white' : 'bg-ink-50 text-ink'}`}>{c.count}</span>
                </button>
              );
            })}
          </div>
        )}
        {showFilters && (
          <div className="grid gap-3 border-b border-line bg-ink-50/40 p-3 sm:grid-cols-2 lg:grid-cols-4">
            <select className="input" value={sp.get('priorityId') ?? ''} onChange={(e) => set('priorityId', e.target.value || undefined)} aria-label="Mức ưu tiên">
              <option value="">Mọi mức ưu tiên</option>
              {ref.priorities.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <select className="input" value={sp.get('departmentId') ?? ''} onChange={(e) => set('departmentId', e.target.value || undefined)} aria-label="Phòng ban">
              <option value="">Mọi phòng ban</option>
              {ref.departments.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            {(
              <select className="input" value={sp.get('orderStage') ?? ''} onChange={(e) => set('orderStage', e.target.value || undefined)} aria-label="Giai đoạn đơn hàng">
                <option value="">Mọi giai đoạn đơn hàng</option>
                <option value="ORDER">Chỉ đơn hàng</option>
                <option value="PRODUCTION">Đang làm</option>
                <option value="AWAITING_INVOICE">Chờ hóa đơn</option>
                <option value="INVOICED">Đã xuất hóa đơn</option>
                <option value="NONE">Không phải đơn hàng</option>
              </select>
            )}
            <div className="flex flex-wrap items-center gap-3 text-sm">
              {[['overdue', 'Quá hạn'], ['dueSoon', 'Sắp đến hạn'], ['rework', 'Bị từ chối']].map(([k, l]) => (
                <label key={k} className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" className="size-4 accent-ink" checked={sp.get(k) === '1'} onChange={(e) => set(k, e.target.checked ? '1' : undefined)} /> {l}
                </label>
              ))}
            </div>
            {activeFilters.length > 0 && (
              <button className="btn-ghost justify-start" onClick={() => { const n = new URLSearchParams(); if (sp.get('search')) n.set('search', sp.get('search')!); setSp(n); }}>
                <X className="size-4" /> Xóa bộ lọc
              </button>
            )}
          </div>
        )}
        <ErrorBox error={q.error} />
        {q.isLoading ? (
          <Spinner />
        ) : !q.data?.items.length ? (
          <Empty title="Không có công việc nào" hint={activeFilters.length || params.search ? 'Thử bỏ bớt điều kiện lọc.' : v === 'approval' ? 'Chưa có kết quả nào chờ bạn phê duyệt.' : undefined} />
        ) : (
          <>
            {/* Bảng trên máy tính */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full">
                <thead>
                  <tr>
                    <th className="th">Công việc</th>
                    {showCustomerCol && <th className="th">Khách hàng</th>}
                    <th className="th">Người thực hiện</th>
                    <th className="th">Người giao</th>
                    <th className="th">Hạn</th>
                    <th className="th">Tiến độ</th>
                    <th className="th">Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {q.data.items.map((t, i) => {
                    const owner = t.participants.find((p) => p.role === 'OWNER');
                    const others = t.participants.filter((p) => p.role !== 'OWNER').length;
                    const g = groupOf(t);
                    const head = grouped && !sp.get('group') && (i === 0 || groupOf(q.data!.items[i - 1]) !== g);
                    return (
                      <Fragment key={t.id}>
                      {head && (
                        <tr className="bg-ink-50/60"><td colSpan={showCustomerCol ? 7 : 6} className="px-4 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted">{GROUP_LABEL[g]}{q.data?.groupCounts?.[g] !== undefined && <span className="ml-1.5 font-normal normal-case">({q.data.groupCounts[g]})</span>}</td></tr>
                      )}
                      <tr className="hover:bg-ink-50/50 cursor-pointer" onClick={() => nav(`/tasks/${t.id}`)}>
                        <td className="td max-w-md">
                          <Link to={`/tasks/${t.id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-ink hover:underline">{t.title}</Link>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                            <span className="tabular">{t.code}</span>
                            <PriorityTag p={t.priority} />
                            <span>{t.taskType.name}</span>
                            <TaskCounts t={t} />
                          </div>
                        </td>
                        {showCustomerCol && (
                          <td className="td max-w-56">
                            {t.customer ? (
                              <div className="space-y-1">
                                <CustomerTag c={t.customer} full />
                                <div><InvoiceStepBadge t={t} /></div>
                              </div>
                            ) : <span className="text-xs text-muted">—</span>}
                          </td>
                        )}
                        <td className="td whitespace-nowrap">
                          {owner && <span className="flex items-center gap-2"><Avatar name={owner.user.fullName} userId={owner.userId} size="sm" />{owner.user.fullName}{others > 0 && <span className="text-xs text-muted">+{others}</span>}</span>}
                        </td>
                        <td className="td whitespace-nowrap text-muted">{t.assigner.fullName}</td>
                        <td className={`td whitespace-nowrap tabular ${t.isOverdue ? 'font-medium text-seal' : ''}`}>{fDue(t.dueAt)}{t.isOverdue && <div className="text-xs">Quá hạn</div>}</td>
                        <td className="td w-40"><Progress value={t.progressPercent} tone={t.status === 'COMPLETED' ? 'jade' : 'ink'} /></td>
                        <td className="td"><ListStatus t={t} /></td>
                      </tr>
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {/* Thẻ trên điện thoại */}
            <ul className="md:hidden">
              {q.data.items.map((t, i) => (
                <li key={t.id} className="border-t border-line first:border-t-0">
                  {grouped && !sp.get('group') && (i === 0 || groupOf(q.data!.items[i - 1]) !== groupOf(t)) && <div className="bg-ink-50/60 px-4 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted">{GROUP_LABEL[groupOf(t)]}</div>}
                  <Link to={`/tasks/${t.id}`} className="block px-4 py-3 active:bg-ink-50">
                    {t.customer && <div className="mb-1 flex flex-wrap items-center gap-2"><CustomerTag c={t.customer} full /><InvoiceStepBadge t={t} /></div>}
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-medium text-ink">{t.title}</span>
                      <PriorityTag p={t.priority} />
                    </div>
                    <div className="mt-1 text-xs text-muted tabular">{t.code} · {t.participants.find((p) => p.role === 'OWNER')?.user.fullName}</div>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <ListStatus t={t} />
                      <span className={`text-sm tabular ${t.isOverdue ? 'font-medium text-seal' : 'text-muted'}`}>{fDue(t.dueAt)}</span>
                    </div>
                    <div className="mt-2"><Progress value={t.progressPercent} /></div>
                  </Link>
                </li>
              ))}
            </ul>
            <Pagination page={q.data.page} totalPages={q.data.totalPages} total={q.data.total} onChange={(p) => set('page', String(p))} />
          </>
        )}
      </div>
    </>
  );
}
