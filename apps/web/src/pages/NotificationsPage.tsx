import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Empty, ErrorBox, PageHeader, Pagination, Spinner, Tabs, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { PERM } from '../lib/types';
import { fDateTime, fRelative } from '../lib/format';
import { disablePush, enablePush, pushState, type PushState } from '../lib/pwa';

interface Notif { id: string; type: string; title: string; body: string | null; taskId: string | null; readAt: string | null; createdAt: string; task?: { code: string; title: string } | null }
interface Pref { type: string; label: string; inApp: boolean; email: boolean; telegram: boolean }
interface TgStatus { enabled: boolean; botUsername: string; linked: boolean; linkedAt: string | null }

export function NotificationsPage() {
  const [tab, setTab] = useState<'all' | 'unread' | 'prefs'>('all');
  const [page, setPage] = useState(1);
  const qc = useQueryClient();
  const nav = useNavigate();
  const q = useQuery({
    queryKey: ['notifications', tab, page],
    queryFn: () => api.get('/notifications', { filter: tab === 'unread' ? 'unread' : 'all', page, pageSize: 20 }),
    enabled: tab !== 'prefs',
    placeholderData: keepPreviousData,
  });
  useEffect(() => setPage(1), [tab]);

  const open = async (n: Notif) => {
    if (!n.readAt) {
      qc.setQueryData(['unread'], await api.post(`/notifications/${n.id}/read`));
      qc.invalidateQueries({ queryKey: ['notifications'] });
    }
    if (n.taskId) nav(`/tasks/${n.taskId}`);
    else if (n.type === 'PASSWORD_RESET_REQUEST') nav('/settings?tab=reset');
  };
  const readAll = async () => {
    qc.setQueryData(['unread'], await api.post('/notifications/read-all'));
    qc.invalidateQueries({ queryKey: ['notifications'] });
  };

  return (
    <div>
      <PageHeader
        title="Thông báo"
        subtitle={q.data ? `${q.data.unread} thông báo chưa đọc` : undefined}
        actions={tab !== 'prefs' && <button className="btn-secondary" onClick={readAll}>Đánh dấu đã đọc hết</button>}
      />
      <Tabs
        tabs={[
          { key: 'all', label: 'Tất cả' },
          { key: 'unread', label: 'Chưa đọc', count: q.data?.unread },
          { key: 'prefs', label: 'Tùy chọn nhận thông báo' },
        ]}
        value={tab}
        onChange={setTab}
      />
      <div className="mt-4">
        {tab === 'prefs' ? (
          <div className="space-y-4">
            <DevicePush />
            <TelegramLink />
            <Preferences />
          </div>
        ) : q.isLoading ? (
          <Spinner />
        ) : (
          <>
            <ErrorBox error={q.error} />
            {q.data && !q.data.items.length ? (
              <Empty title={tab === 'unread' ? 'Bạn đã đọc hết thông báo' : 'Chưa có thông báo'} />
            ) : (
              <ul className="card divide-y divide-line">
                {q.data?.items.map((n: Notif) => (
                  <li key={n.id}>
                    <button onClick={() => open(n)} className={clsx('flex w-full gap-3 px-4 py-3.5 text-left hover:bg-ink-50/60 cursor-pointer', !n.readAt && 'bg-sky-50/40')}>
                      <span className={clsx('mt-2 size-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-sky')} aria-label={n.readAt ? undefined : 'Chưa đọc'} />
                      <span className="flex-1 min-w-0">
                        <span className={clsx('block', !n.readAt && 'font-medium')}>{n.title}</span>
                        {n.body && <span className="block text-sm text-muted">{n.body}</span>}
                        {n.task && <span className="block text-xs text-muted mt-0.5 tabular">{n.task.code} · {n.task.title}</span>}
                      </span>
                      <time className="shrink-0 text-xs text-muted" title={fDateTime(n.createdAt)}>{fRelative(n.createdAt)}</time>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {q.data && <Pagination page={page} totalPages={q.data.totalPages} total={q.data.total} onChange={setPage} />}
          </>
        )}
      </div>
    </div>
  );
}

function Preferences() {
  const toast = useToast();
  const q = useQuery({ queryKey: ['notif-prefs'], queryFn: () => api.get<Pref[]>('/notifications/preferences') });
  const tg = useQuery({ queryKey: ['me-telegram'], queryFn: () => api.get<TgStatus>('/me/telegram') });
  const showTg = !!tg.data?.enabled;
  const [rows, setRows] = useState<Pref[]>([]);
  useEffect(() => q.data && setRows(q.data), [q.data]);
  const save = useMutation({
    mutationFn: () => api.put('/notifications/preferences', { items: rows.map(({ type, inApp, email, telegram }) => ({ type, inApp, email, telegram })) }),
    onSuccess: () => toast('Đã lưu tùy chọn thông báo'),
    onError: (e) => toast((e as Error).message, 'err'),
  });
  if (q.isLoading) return <Spinner />;
  const set = (type: string, k: 'inApp' | 'email' | 'telegram', v: boolean) => setRows((r) => r.map((x) => (x.type === type ? { ...x, [k]: v } : x)));
  return (
    <div className="card overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr>
            <th className="th">Sự kiện</th>
            <th className="th text-center w-28">Trên hệ thống</th>
            <th className="th text-center w-28">Qua email</th>
            {showTg && <th className="th text-center w-28">Telegram</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.type}>
              <td className="td">{r.label}</td>
              <td className="td text-center">
                <input type="checkbox" className="size-5 accent-ink" checked={r.inApp} onChange={(e) => set(r.type, 'inApp', e.target.checked)} aria-label={`${r.label} trên hệ thống`} />
              </td>
              <td className="td text-center">
                <input type="checkbox" className="size-5 accent-ink" checked={r.email} onChange={(e) => set(r.type, 'email', e.target.checked)} aria-label={`${r.label} qua email`} />
              </td>
              {showTg && (
                <td className="td text-center">
                  <input type="checkbox" className="size-5 accent-ink" checked={r.telegram} onChange={(e) => set(r.type, 'telegram', e.target.checked)} aria-label={`${r.label} qua Telegram`} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3">
        <p className="text-xs text-muted">Email chỉ được gửi khi quản trị viên đã cấu hình máy chủ SMTP.</p>
        <button className="btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>Lưu tùy chọn</button>
      </div>
    </div>
  );
}

/** Liên kết tài khoản với bot Telegram để nhận thông báo */
function TelegramLink() {
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['me-telegram'], queryFn: () => api.get<TgStatus>('/me/telegram') });
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  // Sau khi mở bot, kiểm tra định kỳ đến khi liên kết xong
  const linked = !!q.data?.linked;
  useEffect(() => {
    if (!waiting) return;
    if (linked) {
      setWaiting(false);
      toast('Đã liên kết Telegram');
      return;
    }
    const t = setInterval(() => qc.invalidateQueries({ queryKey: ['me-telegram'] }), 3000);
    const stop = setTimeout(() => setWaiting(false), 15 * 60_000);
    return () => {
      clearInterval(t);
      clearTimeout(stop);
    };
  }, [waiting, linked, qc, toast]);
  const { can } = useAuth();
  if (q.isLoading) return null;
  // Chưa bật: vẫn hiện để người dùng biết có kênh Telegram và ai cần cấu hình
  if (!q.data?.enabled)
    return (
      <section className="card p-4">
        <h2 className="font-semibold text-ink">Nhận thông báo qua Telegram</h2>
        {q.error ? (
          <ErrorBox error={q.error} />
        ) : can(PERM.SETTINGS_MANAGE) ? (
          <p className="mt-1 text-sm text-muted">
            Chưa bật. Vào <Link className="text-sky underline" to="/settings?tab=telegram">Cấu hình hệ thống &gt; Telegram</Link>, dán mã bot từ @BotFather, tích Bật và bấm Lưu. Sau đó mục này hiện nút Liên kết Telegram.
          </p>
        ) : (
          <p className="mt-1 text-sm text-muted">Quản trị viên chưa bật thông báo qua Telegram.</p>
        )}
      </section>
    );
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await f();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
      qc.invalidateQueries({ queryKey: ['me-telegram'] });
    }
  };
  const link = () => run(async () => {
    // Mở cửa sổ trước để trình duyệt không chặn, sau đó gán đường dẫn
    const w = window.open('', '_blank');
    const r = await api.post<{ url: string }>('/me/telegram/link').catch((e) => {
      w?.close();
      throw e;
    });
    if (w) w.location.href = r.url;
    else window.location.href = r.url;
    setWaiting(true);
  });
  return (
    <section className="card p-4">
      <h2 className="font-semibold text-ink">Nhận thông báo qua Telegram</h2>
      <p className={clsx('mt-1 text-sm', q.data.linked ? 'text-jade' : 'text-muted')}>
        {q.data.linked
          ? `Đã liên kết với bot @${q.data.botUsername}. Thông báo công việc được gửi tới Telegram của bạn.`
          : waiting
            ? 'Trong Telegram, bấm Start (Bắt đầu) để hoàn tất. Trang này tự cập nhật khi liên kết xong.'
            : `Bấm Liên kết Telegram, ứng dụng Telegram sẽ mở bot @${q.data.botUsername}, sau đó bấm Start.`}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {!q.data.linked && <button className="btn-primary" disabled={busy} onClick={link}>{waiting ? 'Mở lại Telegram' : 'Liên kết Telegram'}</button>}
        {q.data.linked && (
          <>
            <button className="btn-secondary" disabled={busy} onClick={() => run(async () => { await api.post('/me/telegram/test'); toast('Đã gửi tin thử, hãy kiểm tra Telegram'); })}>Gửi tin thử</button>
            <button className="btn-ghost" disabled={busy} onClick={() => run(() => api.del('/me/telegram'))}>Hủy liên kết</button>
          </>
        )}
      </div>
    </section>
  );
}

const PUSH_TEXT: Record<PushState, string> = {
  on: 'Đang bật. Thiết bị này nhận thông báo việc mới, phê duyệt và tin nhắn, kể cả khi đã đóng ứng dụng.',
  off: 'Chưa bật. Bật để nhận thông báo ngay cả khi không mở trang.',
  denied: 'Trình duyệt đang chặn thông báo của trang này. Bấm biểu tượng ổ khóa cạnh địa chỉ trang, chọn Cho phép thông báo, rồi tải lại trang.',
  unsupported: 'Trình duyệt này không hỗ trợ thông báo đẩy. Trên iPhone, hãy cài trang vào màn hình chính bằng Safari trước.',
  insecure: 'Trang đang mở qua http nên trình duyệt không cho nhận thông báo. Hãy mở bằng địa chỉ https.',
};

/** Bật/tắt thông báo đẩy trên thiết bị đang dùng */
function DevicePush() {
  const toast = useToast();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => void pushState().then(setState), []);
  if (!state) return null;
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await f();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
      setState(await pushState());
    }
  };
  return (
    <section className="card p-4">
      <h2 className="font-semibold text-ink">Thông báo trên thiết bị này (trình duyệt)</h2>
      <p className={clsx('mt-1 text-sm', state === 'on' ? 'text-jade' : 'text-muted')}>{PUSH_TEXT[state]}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {state === 'off' && <button className="btn-primary" disabled={busy} onClick={() => run(enablePush)}>Bật thông báo</button>}
        {state === 'on' && (
          <>
            <button
              className="btn-secondary"
              disabled={busy}
              onClick={() => run(async () => {
                const r = await api.post<{ sent: number }>('/notifications/push/test');
                toast(r.sent ? 'Đã gửi thông báo thử. Nếu không thấy, kiểm tra cài đặt thông báo của Windows/điện thoại.' : 'Chưa gửi được, hãy tắt rồi bật lại thông báo', r.sent ? undefined : 'err');
              })}
            >
              Gửi thông báo thử
            </button>
            <button className="btn-ghost" disabled={busy} onClick={() => run(disablePush)}>Tắt trên thiết bị này</button>
          </>
        )}
      </div>
    </section>
  );
}
