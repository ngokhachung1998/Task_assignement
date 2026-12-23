import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Copy, KeyRound, Lock, Pencil, Plus, Search, Trash2, Unlock, Users } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { useSearchParams } from 'react-router';
import { AvatarEditor } from '../../components/AvatarEditor';
import { Avatar, Empty, ErrorBox, Field, Modal, PageHeader, Pagination, Spinner, Tabs, UserPicker, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fDateTime } from '../../lib/format';
import { PERM, UserLite } from '../../lib/types';
import { LoginHistoryTable } from '../ProfilePage';
import { Workload } from '../ReportsPage';

type Tab = 'users' | 'departments' | 'teams' | 'positions' | 'chart' | 'workload';

export function OrgPage() {
  const { can, me } = useAuth();
  const [sp, setSp] = useSearchParams();
  const tabs = [
    { key: 'users' as const, label: 'Nhân sự', show: can(PERM.USER_MANAGE) },
    { key: 'departments' as const, label: 'Phòng ban', show: true },
    { key: 'teams' as const, label: 'Nhóm làm việc', show: true },
    { key: 'positions' as const, label: 'Chức vụ', show: can(PERM.ORG_MANAGE) },
    { key: 'chart' as const, label: 'Sơ đồ tổ chức', show: true },
    { key: 'workload' as const, label: 'Khối lượng công việc', show: can(PERM.REPORT_VIEW) || !!me?.isManager },
  ].filter((t) => t.show);
  const tab = (tabs.find((t) => t.key === sp.get('tab'))?.key ?? tabs[0].key) as Tab;
  return (
    <div>
      <PageHeader title="Phòng ban và nhân sự" subtitle="Cơ cấu tổ chức, tài khoản và khối lượng công việc" />
      <Tabs tabs={tabs} value={tab} onChange={(k) => setSp({ tab: k })} />
      {tab === 'users' && <UsersTab />}
      {tab === 'departments' && <DepartmentsTab />}
      {tab === 'teams' && <TeamsTab />}
      {tab === 'positions' && <PositionsTab />}
      {tab === 'chart' && <OrgChart />}
      {tab === 'workload' && <Workload />}
    </div>
  );
}

// ================= Nhân sự =================
const ACCOUNT = { ACTIVE: { label: 'Hoạt động', cls: 'bg-jade-50 text-jade' }, LOCKED: { label: 'Đã khóa', cls: 'bg-seal-50 text-seal' }, INACTIVE: { label: 'Ngừng hoạt động', cls: 'bg-ink-50 text-muted' } } as const;
const EMPLOY = { WORKING: 'Đang làm việc', ON_LEAVE: 'Nghỉ phép dài hạn', RESIGNED: 'Đã nghỉ việc' } as const;

function useOrgRef() {
  const depts = useQuery({ queryKey: ['departments'], queryFn: () => api.get('/departments'), staleTime: 60000 });
  const positions = useQuery({ queryKey: ['positions'], queryFn: () => api.get('/positions'), staleTime: 60000 });
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api.get('/roles'), staleTime: 60000 });
  const dir = useQuery({ queryKey: ['directory'], queryFn: () => api.get<UserLite[]>('/users/directory'), staleTime: 60000 });
  return { depts: (depts.data ?? []) as any[], positions: (positions.data ?? []) as any[], roles: (roles.data ?? []) as any[], users: dir.data ?? [] };
}

function UsersTab() {
  const { me, can } = useAuth();
  const ref = useOrgRef();
  const online = useQuery({ queryKey: ['online'], queryFn: () => api.get('/presence/online'), enabled: can(PERM.USER_VIEW_ONLINE), refetchInterval: 60000 });
  const onlineIds = new Set<string>((online.data?.items ?? []).map((x: any) => x.id));
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ search: '', departmentId: '', accountStatus: '', role: '', page: 1 });
  const q = useQuery({ queryKey: ['users', f], queryFn: () => api.get('/users', { ...f, pageSize: 20 }), placeholderData: keepPreviousData });
  const [edit, setEdit] = useState<any | null>(null);
  const [history, setHistory] = useState<any | null>(null);
  const [temp, setTemp] = useState<{ name: string; password: string } | null>(null);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['users'] });
    qc.invalidateQueries({ queryKey: ['directory'] });
  };
  const setStatus = async (u: any, accountStatus: string) => {
    try {
      await api.post(`/users/${u.id}/status`, { accountStatus });
      toast(accountStatus === 'ACTIVE' ? `Đã mở khóa ${u.fullName}` : `Đã khóa ${u.fullName}`);
      refresh();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  const resetPw = async (u: any) => {
    if (!confirm(`Cấp lại mật khẩu tạm thời cho ${u.fullName}? Mọi phiên đăng nhập hiện tại của người này sẽ bị đăng xuất.`)) return;
    try {
      const r = await api.post(`/users/${u.id}/reset-password`);
      setTemp({ name: u.fullName, password: r.temporaryPassword });
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="relative flex-1 min-w-56">
          <span className="sr-only">Tìm nhân viên</span>
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <input className="input pl-9" placeholder="Tìm theo tên, tài khoản, email" value={f.search} onChange={(e) => setF({ ...f, search: e.target.value, page: 1 })} />
        </label>
        <select className="input w-auto" value={f.departmentId} onChange={(e) => setF({ ...f, departmentId: e.target.value, page: 1 })} aria-label="Phòng ban">
          <option value="">Tất cả phòng ban</option>
          {ref.depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <select className="input w-auto" value={f.accountStatus} onChange={(e) => setF({ ...f, accountStatus: e.target.value, page: 1 })} aria-label="Trạng thái tài khoản">
          <option value="">Mọi trạng thái</option>
          {Object.entries(ACCOUNT).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
        <select className="input w-auto" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value, page: 1 })} aria-label="Vai trò">
          <option value="">Mọi vai trò</option>
          {ref.roles.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}
        </select>
        <button className="btn-primary" onClick={() => setEdit({})}><Plus className="size-4" /> Thêm nhân viên</button>
      </div>
      <ErrorBox error={q.error} />
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr><th className="th">Nhân viên</th><th className="th">Phòng ban, chức vụ</th><th className="th">Vai trò</th><th className="th">Tài khoản</th><th className="th">Đăng nhập gần nhất</th><th className="th text-right">Thao tác</th></tr>
          </thead>
          <tbody>
            {q.data?.items.map((u: any) => (
              <tr key={u.id}>
                <td className="td">
                  <div className="flex items-center gap-2">
                    <span className="relative">
                      <Avatar name={u.fullName} userId={u.id} size="sm" />
                      {onlineIds.has(u.id) && <span className="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full bg-jade ring-2 ring-white" title="Đang trực tuyến" />}
                    </span>
                    <div>
                      <div className="font-medium">{u.fullName}{onlineIds.has(u.id) && <span className="sr-only"> (đang trực tuyến)</span>}</div>
                      <div className="text-xs text-muted">{u.username}{u.email ? ` · ${u.email}` : ''}</div>
                    </div>
                  </div>
                </td>
                <td className="td">
                  <div>{u.department?.name ?? '—'}</div>
                  <div className="text-xs text-muted">{u.position?.name ?? ''}{u.employmentStatus !== 'WORKING' ? ` · ${EMPLOY[u.employmentStatus as keyof typeof EMPLOY]}` : ''}</div>
                </td>
                <td className="td text-sm">{u.roles.map((r: any) => r.role.name).join(', ')}</td>
                <td className="td"><span className={clsx('rounded-full px-2 py-0.5 text-xs', ACCOUNT[u.accountStatus as keyof typeof ACCOUNT].cls)}>{ACCOUNT[u.accountStatus as keyof typeof ACCOUNT].label}</span></td>
                <td className="td whitespace-nowrap text-sm tabular">{fDateTime(u.lastLoginAt)}</td>
                <td className="td">
                  <div className="flex justify-end gap-0.5">
                    <button className="btn-ghost px-2" title="Sửa" aria-label={`Sửa ${u.fullName}`} onClick={() => setEdit(u)}><Pencil className="size-4" /></button>
                    <button className="btn-ghost px-2" title="Cấp lại mật khẩu" aria-label={`Cấp lại mật khẩu cho ${u.fullName}`} onClick={() => resetPw(u)}><KeyRound className="size-4" /></button>
                    {u.id === me?.id ? null : u.accountStatus === 'ACTIVE' ? (
                      <button className="btn-ghost px-2 text-seal" title="Khóa tài khoản" aria-label={`Khóa ${u.fullName}`} onClick={() => setStatus(u, 'LOCKED')}><Lock className="size-4" /></button>
                    ) : (
                      <button className="btn-ghost px-2 text-jade" title="Kích hoạt" aria-label={`Kích hoạt ${u.fullName}`} onClick={() => setStatus(u, 'ACTIVE')}><Unlock className="size-4" /></button>
                    )}
                    <button className="btn-ghost px-2 text-xs" onClick={() => setHistory(u)}>Lịch sử</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {q.isLoading && <Spinner />}
      </div>
      {q.data && <Pagination page={f.page} totalPages={q.data.totalPages} total={q.data.total} onChange={(page) => setF({ ...f, page })} />}
      {edit && <UserDialog user={edit} onClose={() => setEdit(null)} onSaved={(tp, name) => { refresh(); setEdit(null); if (tp) setTemp({ name, password: tp }); }} />}
      {history && <HistoryDialog user={history} onClose={() => setHistory(null)} />}
      <Modal open={!!temp} onClose={() => setTemp(null)} title="Mật khẩu tạm thời" footer={<button className="btn-primary" onClick={() => setTemp(null)}>Đã ghi lại</button>}>
        <p className="text-sm">Gửi mật khẩu này cho <b>{temp?.name}</b> qua kênh an toàn. Người dùng sẽ phải đổi mật khẩu ở lần đăng nhập đầu tiên. Mật khẩu chỉ hiển thị một lần.</p>
        <div className="mt-3 flex items-center gap-2 rounded-md border border-line bg-paper px-3 py-2">
          <code className="flex-1 text-lg tracking-wide">{temp?.password}</code>
          <button className="btn-ghost px-2" aria-label="Sao chép" onClick={() => { navigator.clipboard?.writeText(temp!.password); toast('Đã sao chép'); }}><Copy className="size-4" /></button>
        </div>
      </Modal>
    </div>
  );
}

function UserDialog({ user, onClose, onSaved }: { user: any; onClose: () => void; onSaved: (tempPw: string | undefined, name: string) => void }) {
  const ref = useOrgRef();
  const { can } = useAuth();
  const isNew = !user.id;
  const [f, setF] = useState({
    username: user.username ?? '', fullName: user.fullName ?? '', email: user.email ?? '', phone: user.phone ?? '',
    departmentId: user.department?.id ?? '', positionId: user.position?.id ?? '', managerId: user.manager?.id ?? '',
    employmentStatus: user.employmentStatus ?? 'WORKING', roles: (user.roles?.map((r: any) => r.role.code) ?? ['EMPLOYEE']) as string[], password: '',
  });
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    setErr(null);
    setBusy(true);
    const common = { fullName: f.fullName, email: f.email || (isNew ? undefined : null), phone: f.phone || (isNew ? undefined : null), departmentId: f.departmentId || (isNew ? undefined : null), positionId: f.positionId || (isNew ? undefined : null), managerId: f.managerId || (isNew ? undefined : null), roles: f.roles };
    try {
      if (isNew) {
        const r = await api.post('/users', { ...common, username: f.username, password: f.password || undefined });
        onSaved(r.temporaryPassword, f.fullName);
      } else {
        await api.put(`/users/${user.id}`, { ...common, employmentStatus: f.employmentStatus });
        onSaved(undefined, f.fullName);
      }
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={isNew ? 'Thêm nhân viên' : `Sửa thông tin: ${user.fullName}`} wide footer={<><button className="btn-secondary" onClick={onClose}>Hủy bỏ</button><button className="btn-primary" disabled={busy} onClick={() => submit()}>{isNew ? 'Tạo tài khoản' : 'Lưu thay đổi'}</button></>}>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        {!isNew && can(PERM.USER_MANAGE) && <div className="sm:col-span-2"><AvatarEditor userId={user.id} name={user.fullName}><div className="text-sm font-medium text-ink">Ảnh đại diện</div><div className="text-xs text-muted">PNG, JPG hoặc WEBP. Ảnh được cắt vuông tự động.</div></AvatarEditor></div>}
        <Field label="Tên đăng nhập" required><input className="input" value={f.username} disabled={!isNew} onChange={(e) => setF({ ...f, username: e.target.value })} /></Field>
        <Field label="Họ và tên" required><input className="input" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} /></Field>
        <Field label="Email"><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Số điện thoại"><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Phòng ban">
          <select className="input" value={f.departmentId} onChange={(e) => setF({ ...f, departmentId: e.target.value })}>
            <option value="">Chưa chọn</option>
            {ref.depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </Field>
        <Field label="Chức vụ">
          <select className="input" value={f.positionId} onChange={(e) => setF({ ...f, positionId: e.target.value })}>
            <option value="">Chưa chọn</option>
            {ref.positions.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <Field label="Quản lý trực tiếp" hint="Dùng để xác định người phê duyệt theo cấp quản lý">
          <select className="input" value={f.managerId} onChange={(e) => setF({ ...f, managerId: e.target.value })}>
            <option value="">Không có</option>
            {ref.users.filter((u) => u.id !== user.id).map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
          </select>
        </Field>
        {isNew ? (
          <Field label="Mật khẩu ban đầu" hint="Để trống để hệ thống tạo mật khẩu tạm thời">
            <input className="input" type="text" autoComplete="off" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          </Field>
        ) : (
          <Field label="Tình trạng làm việc" hint="Chọn Đã nghỉ việc sẽ ngừng tài khoản và đăng xuất mọi phiên">
            <select className="input" value={f.employmentStatus} onChange={(e) => setF({ ...f, employmentStatus: e.target.value })}>
              {Object.entries(EMPLOY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
        )}
        <fieldset className="sm:col-span-2">
          <legend className="label">Vai trò <span className="text-seal">*</span></legend>
          <div className="flex flex-wrap gap-2">
            {ref.roles.map((r) => (
              <label key={r.code} className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-line px-3 has-[:checked]:border-ink has-[:checked]:bg-ink-50">
                <input type="checkbox" className="size-4 accent-ink" checked={f.roles.includes(r.code)} onChange={(e) => setF({ ...f, roles: e.target.checked ? [...f.roles, r.code] : f.roles.filter((x) => x !== r.code) })} />
                {r.name}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="sm:col-span-2"><ErrorBox error={err} /></div>
        <button hidden />
      </form>
    </Modal>
  );
}

function HistoryDialog({ user, onClose }: { user: any; onClose: () => void }) {
  const q = useQuery({ queryKey: ['user-login-history', user.id], queryFn: () => api.get(`/users/${user.id}/login-history`) });
  return (
    <Modal open onClose={onClose} title={`Lịch sử đăng nhập: ${user.fullName}`} wide>
      {q.isLoading ? <Spinner /> : <LoginHistoryTable rows={q.data ?? []} />}
    </Modal>
  );
}

// ================= Phòng ban =================
function DepartmentsTab() {
  const { can } = useAuth();
  const manage = can(PERM.ORG_MANAGE);
  const ref = useOrgRef();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['departments'], queryFn: () => api.get('/departments') });
  const [edit, setEdit] = useState<any | null>(null);
  const byId = new Map((q.data ?? []).map((d: any) => [d.id, d]));
  const remove = async (d: any) => {
    if (!confirm(`Xóa phòng ban ${d.name}?`)) return;
    try {
      await api.del(`/departments/${d.id}`);
      toast('Đã xóa phòng ban');
      qc.invalidateQueries({ queryKey: ['departments'] });
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  if (q.isLoading) return <Spinner />;
  return (
    <div className="space-y-3">
      {manage && <div className="flex justify-end"><button className="btn-primary" onClick={() => setEdit({})}><Plus className="size-4" /> Thêm phòng ban</button></div>}
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead><tr><th className="th">Mã</th><th className="th">Tên phòng ban</th><th className="th">Trực thuộc</th><th className="th">Trưởng phòng</th><th className="th text-right">Nhân sự</th><th className="th">Trạng thái</th>{manage && <th className="th" />}</tr></thead>
          <tbody>
            {q.data?.map((d: any) => (
              <tr key={d.id}>
                <td className="td tabular">{d.code}</td>
                <td className="td font-medium">{d.name}</td>
                <td className="td text-muted">{(byId.get(d.parentId) as any)?.name ?? '—'}</td>
                <td className="td">{d.manager?.fullName ?? <span className="text-muted">Chưa có</span>}</td>
                <td className="td text-right tabular">{d.memberCount}</td>
                <td className="td">{d.isActive ? <span className="text-jade text-sm">Hoạt động</span> : <span className="text-muted text-sm">Ngừng hoạt động</span>}</td>
                {manage && (
                  <td className="td text-right whitespace-nowrap">
                    <button className="btn-ghost px-2" aria-label={`Sửa ${d.name}`} onClick={() => setEdit(d)}><Pencil className="size-4" /></button>
                    <button className="btn-ghost px-2 text-seal" aria-label={`Xóa ${d.name}`} onClick={() => remove(d)}><Trash2 className="size-4" /></button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {edit && (
        <SimpleDialog
          title={edit.id ? `Sửa phòng ban: ${edit.name}` : 'Thêm phòng ban'}
          onClose={() => setEdit(null)}
          initial={{ code: edit.code ?? '', name: edit.name ?? '', parentId: edit.parentId ?? '', managerId: edit.managerId ?? edit.manager?.id ?? '', isActive: edit.isActive ?? true }}
          onSubmit={async (v) => {
            const body = { ...v, parentId: v.parentId || null, managerId: v.managerId || null };
            if (edit.id) await api.put(`/departments/${edit.id}`, body);
            else await api.post('/departments', body);
            qc.invalidateQueries({ queryKey: ['departments'] });
            toast('Đã lưu phòng ban');
          }}
          render={(v, set) => (
            <>
              <Field label="Mã phòng ban" required><input className="input" value={v.code} onChange={(e) => set('code', e.target.value)} maxLength={30} /></Field>
              <Field label="Tên phòng ban" required><input className="input" value={v.name} onChange={(e) => set('name', e.target.value)} /></Field>
              <Field label="Trực thuộc">
                <select className="input" value={v.parentId} onChange={(e) => set('parentId', e.target.value)}>
                  <option value="">Không (cấp cao nhất)</option>
                  {(q.data ?? []).filter((d: any) => d.id !== edit.id).map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </Field>
              <Field label="Trưởng phòng" hint="Trưởng phòng quản lý công việc của phòng và các phòng trực thuộc">
                <select className="input" value={v.managerId} onChange={(e) => set('managerId', e.target.value)}>
                  <option value="">Chưa có</option>
                  {ref.users.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
                </select>
              </Field>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-ink" checked={v.isActive} onChange={(e) => set('isActive', e.target.checked)} /> Đang hoạt động</label>
            </>
          )}
        />
      )}
    </div>
  );
}

/** Hộp thoại biểu mẫu đơn giản dùng chung */
function SimpleDialog<T extends Record<string, any>>({ title, initial, onSubmit, onClose, render }: { title: string; initial: T; onSubmit: (v: T) => Promise<void>; onClose: () => void; render: (v: T, set: <K extends keyof T>(k: K, val: T[K]) => void) => React.ReactNode }) {
  const [v, setV] = useState<T>(initial);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      await onSubmit(v);
      onClose();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={title} footer={<><button className="btn-secondary" onClick={onClose}>Hủy bỏ</button><button className="btn-primary" disabled={busy} onClick={submit}>Lưu</button></>}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {render(v, (k, val) => setV((x) => ({ ...x, [k]: val })))}
        <ErrorBox error={err} />
        <button hidden />
      </form>
    </Modal>
  );
}
export { SimpleDialog };

// ================= Nhóm =================
function TeamsTab() {
  const { can } = useAuth();
  const manage = can(PERM.ORG_MANAGE);
  const ref = useOrgRef();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['teams'], queryFn: () => api.get('/teams') });
  const [edit, setEdit] = useState<any | null>(null);
  if (q.isLoading) return <Spinner />;
  return (
    <div className="space-y-3">
      {manage && <div className="flex justify-end"><button className="btn-primary" onClick={() => setEdit({})}><Plus className="size-4" /> Thêm nhóm</button></div>}
      {!q.data?.length && <Empty title="Chưa có nhóm làm việc" hint="Nhóm giúp giao một công việc cho nhiều người cùng lúc." />}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {q.data?.map((t: any) => (
          <div key={t.id} className="card p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-semibold text-ink">{t.name}</h3>
                <p className="text-sm text-muted">{t.department?.name ?? 'Liên phòng ban'} · trưởng nhóm {t.leader?.fullName ?? 'chưa có'}</p>
              </div>
              {manage && (
                <div className="flex">
                  <button className="btn-ghost px-2" aria-label={`Sửa ${t.name}`} onClick={() => setEdit(t)}><Pencil className="size-4" /></button>
                  <button
                    className="btn-ghost px-2 text-seal"
                    aria-label={`Xóa ${t.name}`}
                    onClick={async () => {
                      if (!confirm(`Xóa nhóm ${t.name}?`)) return;
                      await api.del(`/teams/${t.id}`).then(() => qc.invalidateQueries({ queryKey: ['teams'] }), (e) => toast(e.message, 'err'));
                    }}
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
              )}
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {t.members.map((m: any) => (
                <span key={m.user.id} className="inline-flex items-center gap-1 rounded-full bg-ink-50 py-0.5 pl-0.5 pr-2 text-xs"><Avatar name={m.user.fullName} userId={m.user.id} size="sm" />{m.user.fullName}</span>
              ))}
            </div>
          </div>
        ))}
      </div>
      {edit && (
        <SimpleDialog
          title={edit.id ? `Sửa nhóm: ${edit.name}` : 'Thêm nhóm làm việc'}
          onClose={() => setEdit(null)}
          initial={{ name: edit.name ?? '', departmentId: edit.department?.id ?? '', leaderId: edit.leader?.id ?? '', memberIds: (edit.members?.map((m: any) => m.user.id) ?? []) as string[] }}
          onSubmit={async (v) => {
            const body = { ...v, departmentId: v.departmentId || null, leaderId: v.leaderId || null };
            if (edit.id) await api.put(`/teams/${edit.id}`, body);
            else await api.post('/teams', body);
            qc.invalidateQueries({ queryKey: ['teams'] });
            toast('Đã lưu nhóm');
          }}
          render={(v, set) => (
            <>
              <Field label="Tên nhóm" required><input className="input" value={v.name} onChange={(e) => set('name', e.target.value)} /></Field>
              <Field label="Phòng ban">
                <select className="input" value={v.departmentId} onChange={(e) => set('departmentId', e.target.value)}>
                  <option value="">Liên phòng ban</option>
                  {ref.depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </Field>
              <Field label="Trưởng nhóm"><UserPicker users={ref.users} value={v.leaderId ? [v.leaderId] : []} onChange={(ids) => set('leaderId', ids[0] ?? '')} multiple={false} inline /></Field>
              <Field label="Thành viên"><UserPicker users={ref.users} value={v.memberIds} onChange={(ids) => set('memberIds', ids)} inline /></Field>
            </>
          )}
        />
      )}
    </div>
  );
}

// ================= Chức vụ =================
function PositionsTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['positions'], queryFn: () => api.get('/positions') });
  const [edit, setEdit] = useState<any | null>(null);
  if (q.isLoading) return <Spinner />;
  return (
    <div className="space-y-3">
      <div className="flex justify-end"><button className="btn-primary" onClick={() => setEdit({})}><Plus className="size-4" /> Thêm chức vụ</button></div>
      <div className="card overflow-x-auto max-w-2xl">
        <table className="w-full">
          <thead><tr><th className="th">Chức vụ</th><th className="th text-right">Cấp bậc</th><th className="th text-right">Số người</th><th className="th" /></tr></thead>
          <tbody>
            {q.data?.map((p: any) => (
              <tr key={p.id}>
                <td className="td">{p.name}</td>
                <td className="td text-right tabular">{p.level}</td>
                <td className="td text-right tabular">{p._count.users}</td>
                <td className="td text-right whitespace-nowrap">
                  <button className="btn-ghost px-2" aria-label={`Sửa ${p.name}`} onClick={() => setEdit(p)}><Pencil className="size-4" /></button>
                  <button
                    className="btn-ghost px-2 text-seal"
                    aria-label={`Xóa ${p.name}`}
                    onClick={async () => {
                      if (!confirm(`Xóa chức vụ ${p.name}?`)) return;
                      await api.del(`/positions/${p.id}`).then(() => qc.invalidateQueries({ queryKey: ['positions'] }), (e) => toast(e.message, 'err'));
                    }}
                  >
                    <Trash2 className="size-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {edit && (
        <SimpleDialog
          title={edit.id ? 'Sửa chức vụ' : 'Thêm chức vụ'}
          onClose={() => setEdit(null)}
          initial={{ name: edit.name ?? '', level: edit.level ?? 1 }}
          onSubmit={async (v) => {
            const body = { name: v.name, level: Number(v.level) };
            if (edit.id) await api.put(`/positions/${edit.id}`, body);
            else await api.post('/positions', body);
            qc.invalidateQueries({ queryKey: ['positions'] });
          }}
          render={(v, set) => (
            <>
              <Field label="Tên chức vụ" required><input className="input" value={v.name} onChange={(e) => set('name', e.target.value)} /></Field>
              <Field label="Cấp bậc" hint="Số càng lớn cấp càng cao (1 đến 20)"><input className="input" type="number" min={1} max={20} value={v.level} onChange={(e) => set('level', Number(e.target.value))} /></Field>
            </>
          )}
        />
      )}
    </div>
  );
}

// ================= Sơ đồ tổ chức =================
function OrgChart() {
  const q = useQuery({ queryKey: ['org-chart'], queryFn: () => api.get('/departments/org-chart') });
  if (q.isLoading) return <Spinner />;
  if (!q.data?.length) return <Empty title="Chưa có phòng ban" />;
  return (
    <ul className="space-y-3">
      {q.data.map((n: any) => <OrgNode key={n.id} n={n} depth={0} />)}
    </ul>
  );
}
function OrgNode({ n, depth }: { n: any; depth: number }) {
  const [open, setOpen] = useState(depth < 2);
  const staff = n.users.filter((u: any) => u.id !== n.manager?.id).sort((a: any, b: any) => (b.position?.level ?? 0) - (a.position?.level ?? 0));
  return (
    <li className={clsx(depth > 0 && 'border-l-2 border-ink-100 pl-4')}>
      <div className="card p-3">
        <button className="flex w-full items-center gap-3 text-left cursor-pointer" onClick={() => setOpen(!open)} aria-expanded={open}>
          <span className="grid size-9 place-items-center rounded-md bg-ink text-white"><Users className="size-4" /></span>
          <span className="flex-1">
            <span className="block font-semibold text-ink">{n.name}</span>
            <span className="block text-sm text-muted">{n.manager ? `${n.manager.position?.name ?? 'Trưởng phòng'}: ${n.manager.fullName}` : 'Chưa có trưởng phòng'} · {n.users.length} người</span>
          </span>
        </button>
        {open && staff.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {staff.map((u: any) => (
              <span key={u.id} className="inline-flex items-center gap-1.5 rounded-full border border-line py-0.5 pl-0.5 pr-2.5 text-xs">
                <Avatar name={u.fullName} userId={u.id} size="sm" />{u.fullName}{u.position && <span className="text-muted">· {u.position.name}</span>}
              </span>
            ))}
          </div>
        )}
      </div>
      {open && n.children.length > 0 && <ul className="mt-3 space-y-3">{n.children.map((c: any) => <OrgNode key={c.id} n={c} depth={depth + 1} />)}</ul>}
    </li>
  );
}
