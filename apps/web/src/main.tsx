import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router';
import { Layout } from './components/Layout';
import { Spinner, ToastProvider } from './components/ui';
import './index.css';
import { ApiError } from './lib/api';
import { AuthProvider, useAuth } from './lib/auth';
import { registerServiceWorker } from './lib/pwa';
import { ForcedPasswordPage, ForgotPasswordPage, LoginPage, ResetPasswordPage } from './pages/AuthPages';
import { ChatPage } from './pages/ChatPage';
import { CustomersPage } from './pages/CustomersPage';
import { BusinessStatsPage } from './pages/BusinessStatsPage';
import { CalendarPage } from './pages/CalendarPage';
import { DashboardPage } from './pages/DashboardPage';
import { InvoicesPage } from './pages/InvoicesPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { OrgPage } from './pages/org/OrgPage';
import { ProfilePage } from './pages/ProfilePage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/settings/SettingsPage';
import { TaskDetailPage } from './pages/TaskDetailPage';
import { TaskFormPage } from './pages/TaskFormPage';
import { TaskListPage } from './pages/TaskListPage';

const qc = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15000,
      refetchOnWindowFocus: true,
      retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
    },
  },
});

function Protected() {
  const { me, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <div className="grid min-h-screen place-items-center"><Spinner /></div>;
  if (!me) return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />;
  if (me.mustChangePassword) return <ForcedPasswordPage />;
  return <Layout />;
}

function GuestOnly({ children }: { children: React.ReactElement }) {
  const { me, loading } = useAuth();
  if (loading) return <div className="grid min-h-screen place-items-center"><Spinner /></div>;
  return me ? <Navigate to="/" replace /> : children;
}

function NotFound() {
  return (
    <div className="card mx-auto mt-10 max-w-md p-8 text-center">
      <h1 className="text-lg font-semibold text-ink">Không tìm thấy trang</h1>
      <p className="mt-1 text-muted">Đường dẫn không tồn tại hoặc bạn không có quyền xem.</p>
      <a className="btn-primary mt-4" href="/">Về Dashboard</a>
    </div>
  );
}

registerServiceWorker();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <BrowserRouter>
          <AuthProvider>
            <Routes>
              <Route path="/login" element={<GuestOnly><LoginPage /></GuestOnly>} />
              <Route path="/forgot-password" element={<GuestOnly><ForgotPasswordPage /></GuestOnly>} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              <Route element={<Protected />}>
                <Route index element={<DashboardPage />} />
                <Route path="tasks/new" element={<TaskFormPage />} />
                <Route path="tasks/:id/edit" element={<TaskFormPage />} />
                <Route path="tasks/:view" element={<TaskListPageOrDetail />} />
                <Route path="tasks" element={<Navigate to="/tasks/my" replace />} />
                <Route path="chat" element={<ChatPage />} />
                <Route path="chat/:roomId" element={<ChatPage />} />
                <Route path="calendar" element={<CalendarPage />} />
                <Route path="invoices" element={<InvoicesPage />} />
                <Route path="customers" element={<CustomersPage />} />
                <Route path="org" element={<OrgPage />} />
                <Route path="reports" element={<ReportsPage />} />
                <Route path="business" element={<BusinessStatsPage />} />
                <Route path="notifications" element={<NotificationsPage />} />
                <Route path="settings" element={<SettingsPage />} />
                <Route path="profile" element={<ProfilePage />} />
                <Route path="*" element={<NotFound />} />
              </Route>
            </Routes>
          </AuthProvider>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);

/** /tasks/my|assigned|created|approval|all là danh sách; còn lại là mã công việc */
function TaskListPageOrDetail() {
  const { view } = useParams();
  const loc = useLocation();
  // Mục "Chờ xuất hóa đơn" cũ chuyển sang trang Hóa đơn
  if (view === 'invoice') return <Navigate to={`/invoices${loc.search}`} replace />;
  return ['my', 'assigned', 'created', 'approval', 'all'].includes(view ?? '') ? <TaskListPage /> : <TaskDetailPage />;
}
