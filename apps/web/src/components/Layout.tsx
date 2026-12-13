import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import {
  Bell, BarChart3, Building2, Download, Receipt, Users, CalendarDays, CheckSquare, ClipboardList, FolderKanban, Inbox, LayoutDashboard, ListChecks, LogOut, Menu, MessageCircle, MoreHorizontal, Network, Search, Send, Settings, Stamp, User, X,
} from 'lucide-react';
import { ReactNode, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fRelative } from '../lib/format';
import { useOrg } from '../lib/org';
import { canPromptInstall, enablePush, isInstalledApp, isSecure, onInstallChange, onOpenFromNotification, promptInstall, pushState, refreshPush, setUnreadBadge, type PushState } from '../lib/pwa';
import { connectSocket, subscribe } from '../lib/socket';
import { PERM } from '../lib/types';
import { Avatar, useToast } from './ui';

interface NavSub { to: string; label: string; badge?: number; active: boolean }
interface NavItem { to: string; label: string; icon: typeof Bell; show: boolean; badge?: number; group: string; children?: NavSub[] }

export function Layout() {
  const { me, can, logout } = useAuth();
  const { org, logo } = useOrg();
  const [drawer, setDrawer] = useState(false);
  const loc = useLocation();
  const qc = useQueryClient();
  const toast = useToast();
  const nav = useNavigate();

  const unread = useQuery({ queryKey: ['unread'], queryFn: () => api.get<{ unread: number }>('/notifications/unread-count'), refetchInterval: 60000 });
  const approvals = useQuery({ queryKey: ['approval-count'], queryFn: () => api.get('/tasks', { view: 'approval', pageSize: 1 }), refetchInterval: 60000 });
  const showInvoice = !!me && (me.isAccountant || can(PERM.TASK_EDIT_ANY));
  const invoices = useQuery({ queryKey: ['invoice-count'], queryFn: () => api.get('/tasks', { view: 'invoice', pageSize: 1 }), refetchInterval: 60000, enabled: showInvoice });
  // Chờ xuất hóa đơn tách 2 dòng: chưa có hóa đơn nháp / đã có hóa đơn nháp chờ ký
  const invoiceNoDraft = useQuery({ queryKey: ['invoice-count', 'NONE'], queryFn: () => api.get('/tasks', { view: 'invoice', invoiceDraft: 'NONE', pageSize: 1 }), refetchInterval: 60000, enabled: showInvoice });
  const invoiceSign = useQuery({ queryKey: ['invoice-count', 'HAS'], queryFn: () => api.get('/tasks', { view: 'invoice', invoiceDraft: 'HAS', pageSize: 1 }), refetchInterval: 60000, enabled: showInvoice });

  const chatUnread = useQuery({ queryKey: ['chat-unread'], queryFn: () => api.get<{ unread: number }>('/chat/unread'), refetchInterval: 60000 });
  const onChat = loc.pathname.startsWith('/chat');
  // Số chưa đọc (thông báo + tin nhắn) trên biểu tượng ứng dụng đã cài và tiêu đề cửa sổ
  const badge = (unread.data?.unread ?? 0) + (chatUnread.data?.unread ?? 0);
  useEffect(() => setUnreadBadge(badge), [badge]);
  useEffect(() => () => setUnreadBadge(0), []);
  // Thông báo đẩy: gửi lại đăng ký của thiết bị; bấm thông báo thì mở đúng màn hình
  useEffect(() => void refreshPush(), []);
  useEffect(() => onOpenFromNotification((url) => nav(url)), [nav]);
  useEffect(
    () =>
      subscribe('chat:message', (p: { roomId: string; message: { senderId: string | null }; senderName?: string }) => {
        qc.invalidateQueries({ queryKey: ['chat-unread'] });
        qc.invalidateQueries({ queryKey: ['chat-rooms'] });
        if (!onChat && p.message?.senderId && p.message.senderId !== me?.id) toast(`Tin nhắn mới từ ${p.senderName ?? 'đồng nghiệp'}`);
      }),
    [qc, toast, onChat, me?.id],
  );

  useEffect(
    () =>
      subscribe('avatar', (p: { userId: string; version: number | null }) =>
        qc.setQueryData<Record<string, number>>(['avatars'], (m) => {
          if (!m) return m;
          const next = { ...m };
          if (p.version) next[p.userId] = p.version;
          else delete next[p.userId];
          return next;
        }),
      ),
    [qc],
  );

  useEffect(() => setDrawer(false), [loc.pathname]);
  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDrawer(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [drawer]);
  useEffect(
    () =>
      connectSocket((n) => {
        qc.setQueryData(['unread'], { unread: n.unread });
        qc.invalidateQueries({ queryKey: ['notifications'] });
        qc.invalidateQueries({ queryKey: ['approval-count'] });
        qc.invalidateQueries({ queryKey: ['invoice-count'] });
        if (n.taskId) qc.invalidateQueries({ queryKey: ['task', n.taskId] });
        toast(n.title);
      }, () => qc.invalidateQueries({ queryKey: ['online'] })),
    [qc, toast],
  );

  if (!me) return null;
  const isMgr = me.isManager || can(PERM.TASK_VIEW_ALL);
  const showSettings = can(PERM.SETTINGS_MANAGE, PERM.TASKTYPE_MANAGE, PERM.ROLE_MANAGE, PERM.AUDIT_VIEW_ALL, PERM.BACKUP_MANAGE, PERM.USER_MANAGE);
  const items: NavItem[] = [
    { to: '/', group: 'Tổng quan', label: 'Dashboard', icon: LayoutDashboard, show: true },
    { to: '/notifications', group: 'Tổng quan', label: 'Thông báo', icon: Bell, show: true, badge: unread.data?.unread },
    { to: '/chat', group: 'Tổng quan', label: 'Tin nhắn', icon: MessageCircle, show: true, badge: chatUnread.data?.unread },
    { to: '/tasks/my', group: 'Công việc', label: 'Công việc của tôi', icon: CheckSquare, show: true },
    { to: '/tasks/assigned', group: 'Công việc', label: 'Công việc được giao', icon: Inbox, show: true },
    { to: '/tasks/created', group: 'Công việc', label: 'Công việc tôi giao', icon: Send, show: can(PERM.TASK_CREATE) },
    { to: '/tasks/approval', group: 'Công việc', label: 'Chờ phê duyệt', icon: Stamp, show: true, badge: approvals.data?.total },
    {
      to: '/tasks/invoice', group: 'Công việc', label: 'Chờ xuất hóa đơn', icon: Receipt, show: showInvoice, badge: invoices.data?.total,
      children: (['NONE', 'HAS'] as const).map((k) => ({
        to: `/tasks/invoice?invoiceDraft=${k}`,
        label: k === 'NONE' ? 'Chờ xuất nháp' : 'Chờ ký',
        badge: (k === 'NONE' ? invoiceNoDraft : invoiceSign).data?.total,
        active: loc.pathname === '/tasks/invoice' && new URLSearchParams(loc.search).get('invoiceDraft') === k,
      })),
    },
    { to: '/tasks/all', group: 'Công việc', label: 'Tất cả công việc', icon: FolderKanban, show: isMgr },
    { to: '/customers', group: 'Công việc', label: 'Khách hàng', icon: Building2, show: can(PERM.TASK_CREATE, PERM.TASKTYPE_MANAGE) || me.isAccountant || isMgr },
    { to: '/calendar', group: 'Công việc', label: 'Lịch công việc', icon: CalendarDays, show: true },
    { to: '/org', group: 'Hệ thống', label: 'Phòng ban và nhân sự', icon: Network, show: isMgr || can(PERM.ORG_MANAGE, PERM.USER_MANAGE) },
    { to: '/reports', group: 'Hệ thống', label: 'Báo cáo thống kê', icon: BarChart3, show: true },
    { to: '/settings', group: 'Hệ thống', label: 'Cấu hình hệ thống', icon: Settings, show: showSettings },
  ].filter((i) => i.show);

  const grouped = items.reduce<Record<string, NavItem[]>>((acc, i) => ((acc[i.group] ??= []).push(i), acc), {});

  const sidebar = (
    <nav className="flex h-full flex-col bg-ink text-white" aria-label="Menu chính">
      <Link to="/" className="flex items-center gap-2.5 px-5 py-5">
        <img src={logo} alt="" className="size-10 shrink-0 rounded-lg bg-white object-contain p-0.5 ring-1 ring-white/20" />
        <span className="min-w-0 leading-tight">
          <span className="block truncate font-semibold tracking-tight">{org?.shortName || 'Giao việc'}</span>
          <span className="block text-xs text-white/65">Quản lý giao việc nội bộ</span>
        </span>
      </Link>
      <div className="flex-1 overflow-y-auto px-3 pb-4">
        {Object.entries(grouped).map(([g, list]) => (
          <div key={g} className="mb-3">
            <div className="px-3 pb-1.5 pt-2 text-[11px] font-semibold uppercase tracking-wider text-white/60">{g}</div>
            <ul className="space-y-0.5">
              {list.map((i) => (
                <li key={i.to}>
                  <NavLink
                    to={i.to}
                    end={i.to === '/'}
                    className={({ isActive }) =>
                      clsx(
                        'relative flex min-h-10 items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors duration-150',
                        isActive && !i.children?.some((c) => c.active)
                          ? 'bg-white/15 font-medium text-white before:absolute before:inset-y-2 before:-left-3 before:w-1 before:rounded-r-full before:bg-white'
                          : 'text-white/75 hover:bg-white/8 hover:text-white',
                      )
                    }
                  >
                    <i.icon className="size-[18px] shrink-0" aria-hidden />
                    <span className="flex-1">{i.label}</span>
                    {!!i.badge && (
                      <span className="min-w-5 rounded-full bg-seal px-1.5 text-center text-xs font-semibold leading-5 tabular" aria-label={`${i.badge} mục`}>
                        {i.badge > 99 ? '99+' : i.badge}
                      </span>
                    )}
                  </NavLink>
                  {i.children && (
                    <ul className="mt-0.5 space-y-0.5">
                      {i.children.map((c) => (
                        <li key={c.to}>
                          <Link
                            to={c.to}
                            aria-current={c.active ? 'page' : undefined}
                            className={clsx(
                              'relative flex min-h-9 items-center gap-3 rounded-md py-1.5 pl-[42px] pr-3 text-sm transition-colors duration-150',
                              c.active
                                ? 'bg-white/15 font-medium text-white before:absolute before:inset-y-2 before:-left-3 before:w-1 before:rounded-r-full before:bg-white'
                                : 'text-white/65 hover:bg-white/8 hover:text-white',
                            )}
                          >
                            <span className="flex-1">{c.label}</span>
                            {!!c.badge && <span className="min-w-5 rounded-full bg-white/15 px-1.5 text-center text-xs font-semibold leading-5 tabular" aria-label={`${c.badge} mục`}>{c.badge > 99 ? '99+' : c.badge}</span>}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-2.5 border-t border-white/10 px-5 py-3.5">
        <Avatar name={me.fullName} userId={me.id} />
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-sm font-medium">{me.fullName}</span>
          <span className="block truncate text-xs text-white/60">{me.department?.name ?? me.roles.map((r) => r.name).join(', ')}</span>
        </span>
      </div>
    </nav>
  );

  const bottom = [
    { to: '/', label: 'Tổng quan', icon: LayoutDashboard },
    { to: '/tasks/my', label: 'Việc của tôi', icon: ClipboardList },
    { to: '/tasks/approval', label: 'Chờ duyệt', icon: Stamp, badge: approvals.data?.total },
    { to: '/chat', label: 'Tin nhắn', icon: MessageCircle, badge: chatUnread.data?.unread },
  ];

  return (
    <div className="min-h-dvh lg:pl-64">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 lg:block">{sidebar}</aside>
      {drawer && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="fade-in absolute inset-0 bg-lead/50 backdrop-blur-[2px]" onClick={() => setDrawer(false)} />
          <div className="drawer-in absolute inset-y-0 left-0 w-[min(18rem,85vw)] shadow-2xl">{sidebar}</div>
          <button className="fade-in absolute right-4 top-4 flex size-11 items-center justify-center rounded-full bg-white text-lead shadow-lg cursor-pointer" onClick={() => setDrawer(false)} aria-label="Đóng menu" autoFocus>
            <X className="size-5" />
          </button>
        </div>
      )}
      <header className="sticky top-0 z-20 flex h-16 items-center gap-2 border-b border-line bg-white/90 px-3 backdrop-blur-md sm:gap-3 sm:px-6">
        <button className="btn-ghost min-h-11 min-w-11 px-2 lg:hidden" onClick={() => setDrawer(true)} aria-label="Mở menu" aria-expanded={drawer}><Menu className="size-5" /></button>
        <form
          className="relative hidden flex-1 max-w-md sm:block"
          onSubmit={(e) => {
            e.preventDefault();
            const q = new FormData(e.currentTarget).get('q');
            nav(`/tasks/${isMgr ? 'all' : 'assigned'}?search=${encodeURIComponent(String(q ?? ''))}`);
          }}
        >
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <input name="q" type="search" className="input bg-paper pl-9 focus:bg-white" placeholder="Tìm công việc theo tên hoặc mã…" aria-label="Tìm công việc" />
        </form>
        <Link to="/" className="flex flex-1 items-center gap-2 font-semibold text-ink sm:hidden">
          <img src={logo} alt="" className="size-8 rounded-md object-contain ring-1 ring-line" />
          <span className="truncate">{org?.shortName || 'Giao việc'}</span>
        </Link>
        {can(PERM.USER_VIEW_ONLINE) && <OnlineUsers />}
        <NotificationBell unread={unread.data?.unread ?? 0} />
        <UserMenu name={me.fullName} userId={me.id} sub={me.position?.name ?? me.roles[0]?.name} onLogout={logout} />
      </header>
      <main className="mx-auto max-w-[1400px] px-4 py-5 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-6 sm:py-6 lg:pb-10">
        <PushBanner />
        <Outlet />
        {org && loc.pathname === '/' && (
          <footer className="mt-10 border-t border-line pt-4 text-xs leading-relaxed text-muted">
            <span className="font-semibold text-lead">{org.name}</span>
            {[org.taxCode && `MST: ${org.taxCode}`, org.address, org.phone && `ĐT: ${org.phone}`, org.email].filter(Boolean).map((x) => (
              <span key={x as string}><span aria-hidden className="mx-2 text-line">|</span>{x}</span>
            ))}
          </footer>
        )}
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden" aria-label="Điều hướng nhanh">
        {bottom.map((b) => (
          <NavLink
            key={b.to}
            to={b.to}
            end={b.to === '/'}
            className={({ isActive }) =>
              clsx(
                'relative flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs transition-colors duration-150',
                isActive ? 'font-semibold text-ink before:absolute before:inset-x-5 before:top-0 before:h-0.5 before:rounded-b-full before:bg-ink' : 'text-muted',
              )
            }
          >
            <span className="relative">
              <b.icon className="size-[22px]" aria-hidden />
              {!!b.badge && <span className="absolute -right-2.5 -top-1.5 min-w-4 rounded-full bg-seal px-1 text-center text-[10px] font-semibold leading-4 text-white ring-2 ring-white tabular">{b.badge > 99 ? '99+' : b.badge}</span>}
            </span>
            {b.label}
          </NavLink>
        ))}
        <button onClick={() => setDrawer(true)} className="flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs text-muted cursor-pointer" aria-label="Thêm mục menu">
          <MoreHorizontal className="size-[22px]" aria-hidden /> Thêm
        </button>
      </nav>
    </div>
  );
}

function useOutside(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close();
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open, close]);
  return ref;
}

interface OnlineUser { id: string; fullName: string; department: { name: string } | null; position: { name: string } | null; onlineSince: string }

/** Người đang trực tuyến: hiển thị cho vai trò có quyền user.view_online */
function OnlineUsers() {
  const [open, setOpen] = useState(false);
  const ref = useOutside(open, () => setOpen(false));
  const q = useQuery({ queryKey: ['online'], queryFn: () => api.get<{ total: number; items: OnlineUser[] }>('/presence/online'), refetchInterval: 60000 });
  const total = q.data?.total ?? 0;
  return (
    <div ref={ref} className="relative">
      <button
        className="btn-ghost relative min-h-11 gap-1.5 px-2.5"
        onClick={() => setOpen((x) => !x)}
        aria-label={`${total} người đang trực tuyến`}
        aria-expanded={open}
      >
        <span className="relative">
          <Users className="size-5" aria-hidden />
          <span className="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full bg-jade ring-2 ring-white" aria-hidden />
        </span>
        <span className="hidden text-sm font-medium tabular sm:inline">{total}</span>
      </button>
      {open && (
        <div className="pop-in absolute right-0 mt-2 w-[min(92vw,340px)] card shadow-xl">
          <div className="border-b border-line px-4 py-2.5">
            <span className="font-medium">Đang trực tuyến</span>
            <span className="ml-2 text-sm text-muted tabular">{total} người</span>
          </div>
          <ul className="max-h-96 overflow-y-auto py-1">
            {q.data?.items.map((u) => (
              <li key={u.id} className="flex items-center gap-2.5 px-4 py-2">
                <span className="relative">
                  <Avatar name={u.fullName} userId={u.id} size="sm" />
                  <span className="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full bg-jade ring-2 ring-white" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{u.fullName}</span>
                  <span className="block truncate text-xs text-muted">{[u.position?.name, u.department?.name].filter(Boolean).join(', ') || '—'}</span>
                </span>
                <span className="shrink-0 text-xs text-muted" title="Trực tuyến từ">{fRelative(u.onlineSince)}</span>
              </li>
            ))}
            {q.data && !q.data.items.length && <li className="px-4 py-6 text-center text-sm text-muted">Không có ai trực tuyến</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

function NotificationBell({ unread }: { unread: number }) {
  const [open, setOpen] = useState(false);
  const ref = useOutside(open, () => setOpen(false));
  const qc = useQueryClient();
  const nav = useNavigate();
  const list = useQuery({ queryKey: ['notifications', 'bell'], queryFn: () => api.get('/notifications', { pageSize: 8 }), enabled: open });
  const readOne = async (n: any) => {
    if (!n.readAt) {
      const r = await api.post(`/notifications/${n.id}/read`);
      qc.setQueryData(['unread'], r);
    }
    setOpen(false);
    if (n.taskId) nav(`/tasks/${n.taskId}`);
    else if (n.type === 'PASSWORD_RESET_REQUEST') nav('/settings?tab=reset');
  };
  return (
    <div ref={ref} className="relative">
      <button className="btn-ghost relative min-h-11 min-w-11 px-2.5" onClick={() => setOpen((x) => !x)} aria-label={`Thông báo, ${unread} chưa đọc`} aria-expanded={open}>
        <Bell className="size-5" />
        {unread > 0 && <span className="absolute right-1 top-1 min-w-4 rounded-full bg-seal px-1 text-[10px] font-semibold leading-4 text-white ring-2 ring-white tabular">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="pop-in fixed inset-x-3 top-[60px] card shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-[380px]">
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
            <span className="font-medium">Thông báo</span>
            <button
              className="text-sm text-sky hover:underline cursor-pointer"
              onClick={async () => {
                qc.setQueryData(['unread'], await api.post('/notifications/read-all'));
                list.refetch();
              }}
            >
              Đánh dấu đã đọc hết
            </button>
          </div>
          <ul className="max-h-96 overflow-y-auto">
            {list.data?.items.map((n: any) => (
              <li key={n.id}>
                <button onClick={() => readOne(n)} className={clsx('flex w-full gap-2 border-b border-line px-4 py-3 text-left hover:bg-ink-50 cursor-pointer', !n.readAt && 'bg-sky-50/50')}>
                  <span className={clsx('mt-1.5 size-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-sky')} aria-hidden />
                  <span className="flex-1">
                    <span className="block text-sm">{n.title}</span>
                    {n.body && <span className="block text-xs text-muted line-clamp-2">{n.body}</span>}
                    <span className="block text-xs text-muted mt-0.5">{fRelative(n.createdAt)}</span>
                  </span>
                </button>
              </li>
            ))}
            {list.data && !list.data.items.length && <li className="px-4 py-8 text-center text-sm text-muted">Chưa có thông báo</li>}
          </ul>
          <Link to="/notifications" onClick={() => setOpen(false)} className="block px-4 py-2.5 text-center text-sm text-sky hover:underline">Xem tất cả</Link>
        </div>
      )}
    </div>
  );
}

/** Lời mời bật thông báo trên thiết bị (chỉ hiện khi trang chạy qua HTTPS và chưa bật) */
function PushBanner() {
  const toast = useToast();
  const [state, setState] = useState<PushState | null>(null);
  const [hidden, setHidden] = useState(() => localStorage.getItem('tms-push-later') === '1');
  const [busy, setBusy] = useState(false);
  useEffect(() => void pushState().then(setState), []);
  if (hidden || state !== 'off') return null;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg bg-sky-50 px-4 py-3 ring-1 ring-sky/20" role="region" aria-label="Bật thông báo">
      <Bell className="size-5 shrink-0 text-sky" aria-hidden />
      <p className="min-w-0 flex-1 text-sm">Bật thông báo để nhận ngay việc được giao, phê duyệt và tin nhắn mới, kể cả khi đã đóng ứng dụng.</p>
      <div className="flex gap-2">
        <button className="btn-ghost min-h-9 text-sm" onClick={() => { localStorage.setItem('tms-push-later', '1'); setHidden(true); }}>Để sau</button>
        <button
          className="btn-primary min-h-9 text-sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const s = await enablePush();
              setState(s);
              toast(s === 'on' ? 'Đã bật thông báo trên thiết bị này' : s === 'denied' ? 'Trình duyệt đang chặn thông báo. Bấm biểu tượng ổ khóa cạnh địa chỉ trang để cho phép.' : 'Chưa bật được thông báo', s === 'on' ? undefined : 'err');
            } catch (e) {
              toast((e as Error).message, 'err');
            } finally {
              setBusy(false);
            }
          }}
        >
          Bật thông báo
        </button>
      </div>
    </div>
  );
}

function UserMenu({ name, userId, sub, onLogout }: { name: string; userId: string; sub?: string; onLogout: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useOutside(open, () => setOpen(false));
  const toast = useToast();
  const [installable, setInstallable] = useState(canPromptInstall());
  useEffect(() => onInstallChange(() => setInstallable(canPromptInstall())), []);
  const showInstall = !isInstalledApp() && (installable || !isSecure());
  return (
    <div ref={ref} className="relative">
      <button className="flex min-h-11 items-center gap-2 rounded-md px-1.5 py-1 transition-colors duration-150 hover:bg-ink-50 cursor-pointer" onClick={() => setOpen((x) => !x)} aria-expanded={open} aria-label="Tài khoản">
        <Avatar name={name} userId={userId} />
        <span className="hidden text-left md:block">
          <span className="block text-sm font-medium leading-tight">{name}</span>
          <span className="block text-xs text-muted leading-tight">{sub}</span>
        </span>
      </button>
      {open && (
        <div className="pop-in absolute right-0 mt-2 w-56 card py-1 shadow-xl">
          <MenuLink to="/profile" icon={<User className="size-4" />} onClick={() => setOpen(false)}>Tài khoản của tôi</MenuLink>
          {showInstall && (
            <button
              className="flex w-full items-center gap-2 px-4 py-2.5 text-sm hover:bg-ink-50 cursor-pointer"
              onClick={async () => {
                setOpen(false);
                if (!isSecure()) return toast('Trang đang mở qua http nên trình duyệt không cho cài ứng dụng. Nhờ quản trị bật HTTPS (xem hướng dẫn trong README).', 'err');
                await promptInstall();
              }}
            >
              <Download className="size-4" /> Cài ứng dụng
            </button>
          )}
          <button className="flex w-full items-center gap-2 px-4 py-2.5 text-sm text-seal hover:bg-seal-50 cursor-pointer" onClick={onLogout}>
            <LogOut className="size-4" /> Đăng xuất
          </button>
        </div>
      )}
    </div>
  );
}
function MenuLink({ to, icon, children, onClick }: { to: string; icon: ReactNode; children: ReactNode; onClick: () => void }) {
  return (
    <Link to={to} onClick={onClick} className="flex items-center gap-2 px-4 py-2.5 text-sm hover:bg-ink-50">
      {icon} {children}
    </Link>
  );
}
