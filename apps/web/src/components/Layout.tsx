import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import {
  Bell, BarChart3, CalendarDays, CheckSquare, ClipboardList, FolderKanban, Inbox, LayoutDashboard, ListChecks, LogOut, Menu, MoreHorizontal, Network, Search, Send, Settings, Stamp, User, X,
} from 'lucide-react';
import { ReactNode, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fRelative } from '../lib/format';
import { connectSocket } from '../lib/socket';
import { PERM } from '../lib/types';
import { Avatar, useToast } from './ui';

interface NavItem { to: string; label: string; icon: typeof Bell; show: boolean; badge?: number }

export function Layout() {
  const { me, can, logout } = useAuth();
  const [drawer, setDrawer] = useState(false);
  const loc = useLocation();
  const qc = useQueryClient();
  const toast = useToast();
  const nav = useNavigate();

  const unread = useQuery({ queryKey: ['unread'], queryFn: () => api.get<{ unread: number }>('/notifications/unread-count'), refetchInterval: 60000 });
  const approvals = useQuery({ queryKey: ['approval-count'], queryFn: () => api.get('/tasks', { view: 'approval', pageSize: 1 }), refetchInterval: 60000 });

  useEffect(() => setDrawer(false), [loc.pathname]);
  useEffect(
    () =>
      connectSocket((n) => {
        qc.setQueryData(['unread'], { unread: n.unread });
        qc.invalidateQueries({ queryKey: ['notifications'] });
        qc.invalidateQueries({ queryKey: ['approval-count'] });
        if (n.taskId) qc.invalidateQueries({ queryKey: ['task', n.taskId] });
        toast(n.title);
      }),
    [qc, toast],
  );

  if (!me) return null;
  const isMgr = me.isManager || can(PERM.TASK_VIEW_ALL);
  const showSettings = can(PERM.SETTINGS_MANAGE, PERM.TASKTYPE_MANAGE, PERM.ROLE_MANAGE, PERM.AUDIT_VIEW_ALL, PERM.BACKUP_MANAGE, PERM.USER_MANAGE);
  const items: NavItem[] = [
    { to: '/', label: 'Dashboard', icon: LayoutDashboard, show: true },
    { to: '/tasks/my', label: 'Công việc của tôi', icon: CheckSquare, show: true },
    { to: '/tasks/assigned', label: 'Công việc được giao', icon: Inbox, show: true },
    { to: '/tasks/created', label: 'Công việc tôi giao', icon: Send, show: can(PERM.TASK_CREATE) },
    { to: '/tasks/approval', label: 'Chờ phê duyệt', icon: Stamp, show: true, badge: approvals.data?.total },
    { to: '/tasks/all', label: 'Tất cả công việc', icon: FolderKanban, show: isMgr },
    { to: '/calendar', label: 'Lịch công việc', icon: CalendarDays, show: true },
    { to: '/org', label: 'Phòng ban và nhân sự', icon: Network, show: isMgr || can(PERM.ORG_MANAGE, PERM.USER_MANAGE) },
    { to: '/reports', label: 'Báo cáo thống kê', icon: BarChart3, show: true },
    { to: '/notifications', label: 'Thông báo', icon: Bell, show: true, badge: unread.data?.unread },
    { to: '/settings', label: 'Cấu hình hệ thống', icon: Settings, show: showSettings },
  ].filter((i) => i.show);

  const sidebar = (
    <nav className="flex h-full flex-col bg-ink text-white" aria-label="Menu chính">
      <Link to="/" className="flex items-center gap-2.5 px-5 py-5">
        <span className="flex size-8 items-center justify-center rounded-md bg-white/10"><ListChecks className="size-5" /></span>
        <span className="leading-tight">
          <span className="block font-semibold">Giao việc</span>
          <span className="block text-xs text-white/60">Quản lý công việc nội bộ</span>
        </span>
      </Link>
      <ul className="flex-1 space-y-0.5 overflow-y-auto px-3 pb-4">
        {items.map((i) => (
          <li key={i.to}>
            <NavLink
              to={i.to}
              end={i.to === '/'}
              className={({ isActive }) => clsx('flex items-center gap-3 rounded-md px-3 py-2.5 text-sm transition-colors', isActive ? 'bg-white/14 text-white font-medium bg-white/15' : 'text-white/75 hover:bg-white/8 hover:text-white')}
            >
              <i.icon className="size-[18px] shrink-0" aria-hidden />
              <span className="flex-1">{i.label}</span>
              {!!i.badge && <span className="rounded-full bg-seal px-1.5 text-xs font-semibold tabular">{i.badge > 99 ? '99+' : i.badge}</span>}
            </NavLink>
          </li>
        ))}
      </ul>
      <div className="border-t border-white/10 px-5 py-3 text-xs text-white/50">{me.department?.name ?? me.roles.map((r) => r.name).join(', ')}</div>
    </nav>
  );

  const bottom = [
    { to: '/', label: 'Tổng quan', icon: LayoutDashboard },
    { to: '/tasks/my', label: 'Việc của tôi', icon: ClipboardList },
    { to: '/tasks/approval', label: 'Chờ duyệt', icon: Stamp, badge: approvals.data?.total },
    { to: '/notifications', label: 'Thông báo', icon: Bell, badge: unread.data?.unread },
  ];

  return (
    <div className="min-h-dvh lg:pl-64">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 lg:block">{sidebar}</aside>
      {drawer && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-lead/50" onClick={() => setDrawer(false)} />
          <div className="absolute inset-y-0 left-0 w-72">{sidebar}</div>
          <button className="absolute right-4 top-4 rounded-md bg-white p-2" onClick={() => setDrawer(false)} aria-label="Đóng menu"><X className="size-5" /></button>
        </div>
      )}
      <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-line bg-white/95 px-4 backdrop-blur sm:px-6">
        <button className="btn-ghost px-2 lg:hidden" onClick={() => setDrawer(true)} aria-label="Mở menu"><Menu className="size-5" /></button>
        <form
          className="relative hidden flex-1 max-w-md sm:block"
          onSubmit={(e) => {
            e.preventDefault();
            const q = new FormData(e.currentTarget).get('q');
            nav(`/tasks/${isMgr ? 'all' : 'assigned'}?search=${encodeURIComponent(String(q ?? ''))}`);
          }}
        >
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <input name="q" className="input pl-9" placeholder="Tìm công việc theo tên hoặc mã…" aria-label="Tìm công việc" />
        </form>
        <div className="flex-1 sm:hidden" />
        <NotificationBell unread={unread.data?.unread ?? 0} />
        <UserMenu name={me.fullName} sub={me.position?.name ?? me.roles[0]?.name} onLogout={logout} />
      </header>
      <main className="mx-auto max-w-[1400px] px-4 py-5 pb-24 sm:px-6 lg:pb-8">
        <Outlet />
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-white pb-[env(safe-area-inset-bottom)] lg:hidden" aria-label="Điều hướng nhanh">
        {bottom.map((b) => (
          <NavLink key={b.to} to={b.to} end={b.to === '/'} className={({ isActive }) => clsx('relative flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px]', isActive ? 'text-ink font-medium' : 'text-muted')}>
            <b.icon className="size-5" aria-hidden />
            {b.label}
            {!!b.badge && <span className="absolute right-[22%] top-1.5 rounded-full bg-seal px-1 text-[10px] text-white tabular">{b.badge}</span>}
          </NavLink>
        ))}
        <button onClick={() => setDrawer(true)} className="flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] text-muted">
          <MoreHorizontal className="size-5" aria-hidden /> Thêm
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
      <button className="btn-ghost relative px-2.5" onClick={() => setOpen((x) => !x)} aria-label={`Thông báo, ${unread} chưa đọc`} aria-expanded={open}>
        <Bell className="size-5" />
        {unread > 0 && <span className="absolute right-1 top-1 min-w-4 rounded-full bg-seal px-1 text-[10px] font-semibold leading-4 text-white tabular">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 mt-2 w-[min(92vw,380px)] card shadow-xl">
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

function UserMenu({ name, sub, onLogout }: { name: string; sub?: string; onLogout: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useOutside(open, () => setOpen(false));
  return (
    <div ref={ref} className="relative">
      <button className="flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-ink-50 cursor-pointer" onClick={() => setOpen((x) => !x)} aria-expanded={open} aria-label="Tài khoản">
        <Avatar name={name} />
        <span className="hidden text-left md:block">
          <span className="block text-sm font-medium leading-tight">{name}</span>
          <span className="block text-xs text-muted leading-tight">{sub}</span>
        </span>
      </button>
      {open && (
        <div className="absolute right-0 mt-2 w-56 card py-1 shadow-xl">
          <MenuLink to="/profile" icon={<User className="size-4" />} onClick={() => setOpen(false)}>Tài khoản của tôi</MenuLink>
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
