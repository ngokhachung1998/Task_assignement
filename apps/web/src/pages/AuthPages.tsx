import { useQuery } from '@tanstack/react-query';
import { Eye, EyeOff, ListChecks, Loader2 } from 'lucide-react';
import { FormEvent, ReactNode, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ErrorBox, Field } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useOrg } from '../lib/org';
import { rewrapOnPasswordChange } from '../lib/chatCrypto';

function usePublic() {
  return useQuery({ queryKey: ['public-settings'], queryFn: () => api.get('/settings/public'), staleTime: 300000 });
}

function AuthShell({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  const { org, logo } = useOrg();
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <section className="relative hidden flex-col justify-between overflow-hidden bg-ink p-10 text-white lg:flex">
        <div className="flex items-center gap-3">
          <img src={logo} alt={`Logo ${org?.name ?? ''}`} className="size-14 rounded-xl bg-white object-contain p-1 shadow-sm" />
          <span className="leading-tight">
            <span className="block text-lg font-semibold">{org?.name ?? 'Hệ thống giao việc'}</span>
            <span className="block text-sm text-white/65">Hệ thống quản lý giao việc nội bộ</span>
          </span>
        </div>
        <div className="max-w-md">
          <p className="text-3xl font-semibold leading-snug">Giao việc rõ ràng. Theo dõi đến khi được duyệt.</p>
          <p className="mt-4 text-white/70">Mỗi công việc có người chịu trách nhiệm, thời hạn, tài liệu và dấu phê duyệt của người có thẩm quyền.</p>
        </div>
        <div aria-hidden className="absolute -right-10 bottom-52 rotate-[-8deg] rounded-md border-[3px] border-white/15 px-6 py-3 text-4xl font-bold tracking-wide text-white/15">ĐÃ DUYỆT</div>
        {org && (
          <dl className="relative grid max-w-lg grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm text-white/70">
            {org.address && (<><dt className="text-white/50">Địa chỉ</dt><dd>{org.address}</dd></>)}
            {org.phone && (<><dt className="text-white/50">Điện thoại</dt><dd className="tabular">{org.phone}</dd></>)}
            {org.taxCode && (<><dt className="text-white/50">Mã số thuế</dt><dd className="tabular">{org.taxCode}</dd></>)}
            {org.email && (<><dt className="text-white/50">Email</dt><dd>{org.email}</dd></>)}
          </dl>
        )}
      </section>
      <section className="flex items-center justify-center bg-[radial-gradient(ellipse_at_top,var(--color-ink-50),transparent_60%)] px-5 py-10 lg:bg-none">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-2.5 lg:hidden">
            <img src={logo} alt="" className="size-12 rounded-lg object-contain ring-1 ring-line" />
            <span className="leading-tight">
              <span className="block font-semibold text-ink">{org?.name ?? 'Hệ thống giao việc'}</span>
              <span className="block text-xs text-muted">Quản lý công việc nội bộ</span>
            </span>
          </div>
          <h1 className="text-2xl font-semibold text-ink">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
          <div className="mt-6">{children}</div>
          {org && (
            <p className="mt-10 border-t border-line pt-4 text-xs leading-relaxed text-muted lg:hidden">
              {org.address}
              <br />
              {[org.phone && `ĐT: ${org.phone}`, org.taxCode && `MST: ${org.taxCode}`].filter(Boolean).join(' · ')}
              {org.email && <><br />{org.email}</>}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}

export function LoginPage() {
  const { login } = useAuth();
  const nav = useNavigate();
  const [username, setU] = useState('');
  const [password, setP] = useState('');
  const [remember, setR] = useState(true);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await login(username, password, remember);
      nav('/', { replace: true });
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthShell title="Đăng nhập" subtitle="Dùng tài khoản do quản trị viên cấp.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Tên đăng nhập">
          <input className="input" autoComplete="username" value={username} onChange={(e) => setU(e.target.value)} required autoFocus />
        </Field>
        <Field label="Mật khẩu">
          <div className="relative">
            <input className="input pr-10" aria-label="Mật khẩu" type={show ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => setP(e.target.value)} required />
            <button type="button" className="absolute right-1 top-1/2 -translate-y-1/2 p-2 text-muted cursor-pointer" onClick={() => setShow((x) => !x)} aria-label={show ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}>
              {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </Field>
        <div className="flex items-center justify-between">
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input type="checkbox" className="size-4 accent-ink" checked={remember} onChange={(e) => setR(e.target.checked)} /> Ghi nhớ đăng nhập
          </label>
          <Link to="/forgot-password" className="text-sm text-sky hover:underline">Quên mật khẩu?</Link>
        </div>
        <ErrorBox error={err} />
        <button className="btn-primary w-full" disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" />} Đăng nhập</button>
      </form>
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  const pub = usePublic();
  const [username, setU] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api.post('/auth/forgot-password', { username, note: note || undefined });
      setMsg(r.message);
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthShell
      title="Quên mật khẩu"
      subtitle={pub.data?.smtpEnabled ? 'Nhập tên đăng nhập hoặc email. Hệ thống sẽ gửi liên kết đặt lại mật khẩu.' : 'Yêu cầu sẽ được gửi tới quản trị viên để cấp lại mật khẩu.'}
    >
      {msg ? (
        <div className="space-y-4">
          <p className="rounded-md bg-jade-50 px-3 py-3 text-sm text-jade">{msg}</p>
          <Link to="/login" className="btn-secondary w-full">Quay lại đăng nhập</Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Tên đăng nhập hoặc email"><input className="input" value={username} onChange={(e) => setU(e.target.value)} required autoFocus /></Field>
          {!pub.data?.smtpEnabled && (
            <Field label="Ghi chú cho quản trị viên" hint="Ví dụ: số điện thoại để liên hệ"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field>
          )}
          <ErrorBox error={err} />
          <button className="btn-primary w-full" disabled={busy}>Gửi yêu cầu</button>
          <Link to="/login" className="block text-center text-sm text-sky hover:underline">Quay lại đăng nhập</Link>
        </form>
      )}
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  const [sp] = useSearchParams();
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (p1 !== p2) return setErr(new Error('Mật khẩu nhập lại không khớp'));
    try {
      await api.post('/auth/reset-password', { token: sp.get('token'), newPassword: p1 });
      setDone(true);
    } catch (e) {
      setErr(e);
    }
  };
  return (
    <AuthShell title="Đặt lại mật khẩu" subtitle="Mật khẩu tối thiểu 8 ký tự, gồm cả chữ và số.">
      {done ? (
        <div className="space-y-4">
          <p className="rounded-md bg-jade-50 px-3 py-3 text-sm text-jade">Đã đặt lại mật khẩu. Bạn có thể đăng nhập bằng mật khẩu mới.</p>
          <Link to="/login" className="btn-primary w-full">Đăng nhập</Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Mật khẩu mới"><input className="input" type="password" autoComplete="new-password" value={p1} onChange={(e) => setP1(e.target.value)} required /></Field>
          <Field label="Nhập lại mật khẩu mới"><input className="input" type="password" autoComplete="new-password" value={p2} onChange={(e) => setP2(e.target.value)} required /></Field>
          <ErrorBox error={err} />
          <button className="btn-primary w-full">Đặt lại mật khẩu</button>
        </form>
      )}
    </AuthShell>
  );
}

/** Bắt buộc đổi mật khẩu sau khi được cấp mật khẩu tạm */
export function ChangePasswordForm({ onDone, forced }: { onDone?: () => void; forced?: boolean }) {
  const { reload } = useAuth();
  const [cur, setCur] = useState('');
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const [ok, setOk] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (p1 !== p2) return setErr(new Error('Mật khẩu nhập lại không khớp'));
    try {
      await api.post('/auth/change-password', { currentPassword: cur, newPassword: p1 });
      await rewrapOnPasswordChange(cur, p1).catch(() => undefined);
      setOk(true);
      setCur('');
      setP1('');
      setP2('');
      await reload();
      onDone?.();
    } catch (e) {
      setErr(e);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      {forced && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber">Bạn đang dùng mật khẩu tạm thời. Hãy đổi mật khẩu để tiếp tục.</p>}
      <Field label="Mật khẩu hiện tại"><input className="input" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required /></Field>
      <Field label="Mật khẩu mới" hint="Tối thiểu 8 ký tự, gồm cả chữ và số"><input className="input" type="password" autoComplete="new-password" value={p1} onChange={(e) => setP1(e.target.value)} required /></Field>
      <Field label="Nhập lại mật khẩu mới"><input className="input" type="password" autoComplete="new-password" value={p2} onChange={(e) => setP2(e.target.value)} required /></Field>
      <ErrorBox error={err} />
      {ok && <p className="text-sm text-jade">Đã đổi mật khẩu. Các phiên đăng nhập khác đã bị đăng xuất.</p>}
      <button className="btn-primary">Đổi mật khẩu</button>
    </form>
  );
}

export function ForcedPasswordPage() {
  const { logout } = useAuth();
  return (
    <AuthShell title="Đổi mật khẩu">
      <ChangePasswordForm forced />
      <button className="btn-ghost mt-3 w-full" onClick={logout}>Đăng xuất</button>
    </AuthShell>
  );
}
