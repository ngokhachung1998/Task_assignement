import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Monitor, X } from 'lucide-react';
import { FormEvent, useEffect, useState } from 'react';
import { AvatarEditor } from '../components/AvatarEditor';
import { ErrorBox, Field, PageHeader, Spinner, Tabs, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fDateTime } from '../lib/format';
import { ChangePasswordForm } from './AuthPages';

type Tab = 'info' | 'password' | 'reminders' | 'sessions' | 'history';

export function ProfilePage() {
  const [tab, setTab] = useState<Tab>('info');
  const { me } = useAuth();
  if (!me) return null;
  return (
    <div>
      <PageHeader title="Tài khoản của tôi" />
      <div className="card mb-4 p-4">
        <AvatarEditor userId={me.id} name={me.fullName} self>
          <div className="font-semibold text-ink">{me.fullName}</div>
          <div className="text-sm text-muted">
            {[me.position?.name, me.department?.name].filter(Boolean).join(', ') || 'Chưa gán phòng ban'} · {me.roles.map((r) => r.name).join(', ')}
          </div>
        </AvatarEditor>
      </div>
      <Tabs
        tabs={[
          { key: 'info', label: 'Thông tin cá nhân' },
          { key: 'password', label: 'Đổi mật khẩu' },
          { key: 'reminders', label: 'Nhắc hạn' },
          { key: 'sessions', label: 'Phiên đăng nhập' },
          { key: 'history', label: 'Lịch sử đăng nhập' },
        ]}
        value={tab}
        onChange={setTab}
      />
      <div className="max-w-3xl">
        {tab === 'info' && <InfoForm />}
        {tab === 'password' && <div className="card max-w-md p-5"><ChangePasswordForm /></div>}
        {tab === 'reminders' && <ReminderForm />}
        {tab === 'sessions' && <Sessions />}
        {tab === 'history' && <History />}
      </div>
    </div>
  );
}

function InfoForm() {
  const { me, reload } = useAuth();
  const toast = useToast();
  const [f, setF] = useState({ fullName: me!.fullName, email: me!.email ?? '', phone: me!.phone ?? '' });
  const [err, setErr] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    try {
      await api.put('/users/me/profile', { fullName: f.fullName, email: f.email || undefined, phone: f.phone || undefined });
      await reload();
      toast('Đã lưu thông tin cá nhân');
    } catch (e) {
      setErr(e);
    }
  };
  return (
    <form onSubmit={submit} className="card grid gap-4 p-5 sm:grid-cols-2">
      <Field label="Tên đăng nhập"><input className="input bg-paper" value={me!.username} disabled /></Field>
      <Field label="Họ và tên" required><input className="input" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} required minLength={2} /></Field>
      <Field label="Email" hint="Dùng để nhận thông báo và khôi phục mật khẩu"><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
      <Field label="Số điện thoại"><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} maxLength={20} /></Field>
      <div className="sm:col-span-2 space-y-3">
        <ErrorBox error={err} />
        <button className="btn-primary">Lưu thay đổi</button>
      </div>
    </form>
  );
}

const PRESETS = [1, 3, 5];
function ReminderForm() {
  const toast = useToast();
  const q = useQuery({ queryKey: ['my-reminders'], queryFn: () => api.get<{ days: number[] }>('/me/reminders') });
  const [days, setDays] = useState<number[]>([]);
  const [custom, setCustom] = useState('');
  useEffect(() => q.data && setDays(q.data.days), [q.data]);
  const save = useMutation({
    mutationFn: () => api.put('/me/reminders', { days }),
    onSuccess: () => toast('Đã lưu cài đặt nhắc hạn. Áp dụng cho công việc mới và công việc được cập nhật hạn.'),
    onError: (e) => toast((e as Error).message, 'err'),
  });
  if (q.isLoading) return <Spinner />;
  const toggle = (d: number) => setDays((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d].sort((a, b) => a - b)));
  return (
    <div className="card space-y-4 p-5">
      <p className="text-sm text-muted">Chọn số ngày trước hạn hoàn thành mà hệ thống sẽ nhắc bạn. Công việc quá hạn luôn được nhắc mỗi ngày.</p>
      <div className="flex flex-wrap gap-2">
        {[...new Set([...PRESETS, ...days])].sort((a, b) => a - b).map((d) => (
          <label key={d} className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-line px-3 has-[:checked]:border-ink has-[:checked]:bg-ink-50">
            <input type="checkbox" className="size-4 accent-ink" checked={days.includes(d)} onChange={() => toggle(d)} />
            {d === 0 ? 'Ngày đến hạn' : `Trước ${d} ngày`}
          </label>
        ))}
      </div>
      <div className="flex items-end gap-2">
        <Field label="Thêm số ngày tùy chọn" className="w-48">
          <input className="input" type="number" min={0} max={60} value={custom} onChange={(e) => setCustom(e.target.value)} />
        </Field>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => {
            const n = Number(custom);
            if (Number.isInteger(n) && n >= 0 && n <= 60 && !days.includes(n)) setDays([...days, n].sort((a, b) => a - b));
            setCustom('');
          }}
        >
          Thêm
        </button>
      </div>
      <button className="btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>Lưu cài đặt</button>
    </div>
  );
}

function Sessions() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['sessions'], queryFn: () => api.get('/auth/sessions') });
  if (q.isLoading) return <Spinner />;
  return (
    <div className="card divide-y divide-line">
      <ErrorBox error={q.error} />
      {q.data?.map((s: any) => (
        <div key={s.id} className="flex items-center gap-3 px-4 py-3">
          <Monitor className="size-5 text-muted" aria-hidden />
          <div className="flex-1 min-w-0">
            <div className="truncate text-sm">{s.userAgent ?? 'Không rõ thiết bị'}</div>
            <div className="text-xs text-muted">
              IP {s.ip ?? '—'} · dùng lần cuối {fDateTime(s.lastUsedAt)} · {s.rememberMe ? 'ghi nhớ đăng nhập' : 'phiên thường'}
            </div>
          </div>
          {s.current ? (
            <span className="rounded-full bg-jade-50 px-2 py-0.5 text-xs text-jade">Phiên hiện tại</span>
          ) : (
            <button
              className="btn-ghost text-seal"
              onClick={async () => {
                await api.del(`/auth/sessions/${s.id}`);
                toast('Đã đăng xuất phiên này');
                qc.invalidateQueries({ queryKey: ['sessions'] });
              }}
            >
              <X className="size-4" /> Đăng xuất
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export function LoginHistoryTable({ rows }: { rows: any[] }) {
  return (
    <div className="card overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr><th className="th">Thời gian</th><th className="th">Kết quả</th><th className="th">IP</th><th className="th">Thiết bị</th></tr>
        </thead>
        <tbody>
          {rows.map((h) => (
            <tr key={h.id}>
              <td className="td whitespace-nowrap tabular">{fDateTime(h.createdAt)}</td>
              <td className="td">{h.success ? <span className="text-jade">Thành công</span> : <span className="text-seal">Thất bại{h.failureReason ? `: ${h.failureReason}` : ''}</span>}</td>
              <td className="td tabular">{h.ip ?? '—'}</td>
              <td className="td max-w-xs truncate text-muted" title={h.userAgent}>{h.userAgent ?? '—'}</td>
            </tr>
          ))}
          {!rows.length && <tr><td className="td text-center text-muted" colSpan={4}>Chưa có dữ liệu</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

function History() {
  const q = useQuery({ queryKey: ['login-history'], queryFn: () => api.get('/auth/login-history') });
  if (q.isLoading) return <Spinner />;
  return <LoginHistoryTable rows={q.data ?? []} />;
}
