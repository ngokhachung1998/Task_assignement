import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Empty, ErrorBox, PageHeader, Pagination, Spinner, Tabs, useToast } from '../components/ui';
import { api } from '../lib/api';
import { fDateTime, fRelative } from '../lib/format';

interface Notif { id: string; type: string; title: string; body: string | null; taskId: string | null; readAt: string | null; createdAt: string; task?: { code: string; title: string } | null }
interface Pref { type: string; label: string; inApp: boolean; email: boolean }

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
          <Preferences />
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
  const [rows, setRows] = useState<Pref[]>([]);
  useEffect(() => q.data && setRows(q.data), [q.data]);
  const save = useMutation({
    mutationFn: () => api.put('/notifications/preferences', { items: rows.map(({ type, inApp, email }) => ({ type, inApp, email })) }),
    onSuccess: () => toast('Đã lưu tùy chọn thông báo'),
    onError: (e) => toast((e as Error).message, 'err'),
  });
  if (q.isLoading) return <Spinner />;
  const set = (type: string, k: 'inApp' | 'email', v: boolean) => setRows((r) => r.map((x) => (x.type === type ? { ...x, [k]: v } : x)));
  return (
    <div className="card overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr>
            <th className="th">Sự kiện</th>
            <th className="th text-center w-28">Trên hệ thống</th>
            <th className="th text-center w-28">Qua email</th>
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
