import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Copy, DatabaseBackup, Pencil, Plus, Send, Trash2, Upload } from 'lucide-react';
import { ReactNode, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Empty, ErrorBox, Field, Modal, PageHeader, Pagination, Spinner, Tabs, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useOrg } from '../../lib/org';
import { ACTION_LABEL, fDateTime, fSize } from '../../lib/format';
import { PERM } from '../../lib/types';
import { PrioritiesTab, TaskTypesTab, WorkflowsTab } from './TaskConfigTabs';
import { ProductsTab } from './ProductsTab';
import { CustomersPage } from '../CustomersPage';

type Tab = 'general' | 'roles' | 'customers' | 'products' | 'types' | 'workflows' | 'priorities' | 'smtp' | 'telegram' | 'reset' | 'audit' | 'backup';

export function SettingsPage() {
  const { can } = useAuth();
  const [sp, setSp] = useSearchParams();
  const tabs = [
    { key: 'general' as const, label: 'Thông tin chung', show: can(PERM.SETTINGS_MANAGE) },
    { key: 'roles' as const, label: 'Vai trò và phân quyền', show: can(PERM.ROLE_MANAGE) },
    { key: 'customers' as const, label: 'Khách hàng', show: can(PERM.TASKTYPE_MANAGE) },
    { key: 'products' as const, label: 'Hàng hóa và phụ kiện', show: can(PERM.TASKTYPE_MANAGE) },
    { key: 'types' as const, label: 'Loại công việc', show: can(PERM.TASKTYPE_MANAGE) },
    { key: 'workflows' as const, label: 'Quy trình phê duyệt', show: can(PERM.TASKTYPE_MANAGE) },
    { key: 'priorities' as const, label: 'Ưu tiên và trạng thái', show: can(PERM.TASKTYPE_MANAGE) },
    { key: 'smtp' as const, label: 'Email (SMTP)', show: can(PERM.SETTINGS_MANAGE) },
    { key: 'telegram' as const, label: 'Telegram', show: can(PERM.SETTINGS_MANAGE) },
    { key: 'reset' as const, label: 'Yêu cầu cấp lại mật khẩu', show: can(PERM.USER_MANAGE) },
    { key: 'audit' as const, label: 'Nhật ký hệ thống', show: can(PERM.AUDIT_VIEW_ALL) },
    { key: 'backup' as const, label: 'Sao lưu dữ liệu', show: can(PERM.BACKUP_MANAGE) },
  ].filter((t) => t.show);
  if (!tabs.length) return <Empty title="Bạn không có quyền cấu hình hệ thống" />;
  const tab = (tabs.find((t) => t.key === sp.get('tab'))?.key ?? tabs[0].key) as Tab;
  return (
    <div>
      <PageHeader title="Cấu hình hệ thống" />
      <Tabs tabs={tabs} value={tab} onChange={(k) => setSp({ tab: k })} />
      {tab === 'general' && <GeneralTab />}
      {tab === 'roles' && <RolesTab />}
      {tab === 'customers' && <div className="mt-4"><CustomersPage embedded /></div>}
      {tab === 'products' && <div className="mt-4"><ProductsTab /></div>}
      {tab === 'types' && <TaskTypesTab />}
      {tab === 'workflows' && <WorkflowsTab />}
      {tab === 'priorities' && <PrioritiesTab />}
      {tab === 'smtp' && <SmtpTab />}
      {tab === 'telegram' && <TelegramTab />}
      {tab === 'reset' && <ResetRequestsTab />}
      {tab === 'audit' && <AuditTab />}
      {tab === 'backup' && <BackupTab />}
    </div>
  );
}

// ================= Thông tin chung =================
function useSettings() {
  return useQuery({ queryKey: ['settings'], queryFn: () => api.get('/settings') });
}

function SettingsSection<T extends Record<string, any>>({ k, title, desc, initial, children, transform }: { k: string; title: string; desc?: string; initial: T; children: (v: T, set: (patch: Partial<T>) => void) => ReactNode; transform?: (v: T) => unknown }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [v, setV] = useState<T>(initial);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const key = JSON.stringify(initial);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setV(initial), [key]);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.put(`/settings/${k}`, transform ? transform(v) : v);
      toast(`Đã lưu ${title.toLowerCase()}`);
      qc.invalidateQueries({ queryKey: ['settings'] });
      if (k === 'orders') qc.invalidateQueries({ queryKey: ['task-types'] });
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card p-5">
      <h2 className="font-semibold text-ink">{title}</h2>
      {desc && <p className="text-sm text-muted">{desc}</p>}
      <div className="mt-4 grid gap-4 sm:grid-cols-2">{children(v, (p) => setV({ ...v, ...p }))}</div>
      <div className="mt-4 space-y-3">
        <ErrorBox error={err} />
        <button className="btn-primary" disabled={busy} onClick={save}>Lưu</button>
      </div>
    </section>
  );
}

function LogoSection() {
  const qc = useQueryClient();
  const toast = useToast();
  const { logo } = useOrg();
  const [busy, setBusy] = useState(false);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['public-settings'] });
    qc.invalidateQueries({ queryKey: ['settings'] });
  };
  const upload = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      await api.upload('/settings/logo', fd);
      toast('Đã cập nhật logo');
      refresh();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card flex flex-wrap items-center gap-5 p-5">
      <img src={logo} alt="Logo hiện tại" className="size-20 rounded-xl object-contain ring-1 ring-line" />
      <div className="min-w-0 flex-1">
        <h2 className="font-semibold text-ink">Logo đơn vị</h2>
        <p className="text-sm text-muted">Hiển thị ở màn hình đăng nhập, thanh menu, biểu tượng trên tab trình duyệt và báo cáo PDF. Ảnh PNG, JPG hoặc WEBP, tối đa 2 MB, nên là ảnh vuông.</p>
      </div>
      <div className="flex gap-2">
        <label className={clsx('btn-primary', busy && 'pointer-events-none opacity-60')}>
          <Upload className="size-4" /> {busy ? 'Đang tải lên…' : 'Tải logo mới'}
          <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        <button className="btn-secondary" onClick={async () => { await api.del('/settings/logo'); toast('Đã dùng lại logo mặc định'); refresh(); }}>Dùng logo mặc định</button>
      </div>
    </section>
  );
}

const nums = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean).map(Number);

function GeneralTab() {
  const q = useSettings();
  const departments = useQuery({ queryKey: ['departments'], queryFn: () => api.get('/departments'), staleTime: 300000 });
  const types = useQuery({ queryKey: ['task-types'], queryFn: () => api.get('/config/task-types'), staleTime: 300000 });
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const s = q.data;
  return (
    <div className="grid max-w-5xl gap-4">
      <LogoSection />
      <SettingsSection k="org" title="Thông tin đơn vị" desc="Hiển thị trên màn hình đăng nhập, chân trang, báo cáo xuất ra và email" initial={s.org} transform={({ logoUrl, ...rest }) => rest}>
        {(v, set) => (
          <>
            <Field label="Tên đơn vị"><input className="input" value={v.name} onChange={(e) => set({ name: e.target.value })} /></Field>
            <Field label="Tên viết tắt"><input className="input" value={v.shortName} onChange={(e) => set({ shortName: e.target.value })} /></Field>
            <Field label="Địa chỉ" className="sm:col-span-2"><input className="input" value={v.address} onChange={(e) => set({ address: e.target.value })} /></Field>
            <Field label="Điện thoại"><input className="input" value={v.phone} onChange={(e) => set({ phone: e.target.value })} /></Field>
            <Field label="Email"><input className="input" type="email" value={v.email} onChange={(e) => set({ email: e.target.value })} /></Field>
            <Field label="Mã số thuế"><input className="input" value={v.taxCode ?? ''} onChange={(e) => set({ taxCode: e.target.value })} /></Field>
          </>
        )}
      </SettingsSection>
      <SettingsSection k="files" title="Tệp đính kèm" desc="Giới hạn áp dụng cho mọi lần tải tệp lên" initial={{ ...s.files, allowedExtensions: s.files.allowedExtensions.join(', ') }} transform={(v) => ({ ...v, allowedExtensions: v.allowedExtensions.split(',').map((x: string) => x.trim()).filter(Boolean) })}>
        {(v, set) => (
          <>
            <Field label="Dung lượng tối đa mỗi tệp (MB)"><input className="input" type="number" min={1} max={500} value={v.maxSizeMb} onChange={(e) => set({ maxSizeMb: Number(e.target.value) })} /></Field>
            <Field label="Định dạng cho phép" hint="Cách nhau bởi dấu phẩy" className="sm:col-span-2">
              <input className="input" value={v.allowedExtensions} onChange={(e) => set({ allowedExtensions: e.target.value })} />
            </Field>
          </>
        )}
      </SettingsSection>
      <SettingsSection k="reminders" title="Nhắc hạn mặc định" desc="Áp dụng khi loại công việc và người dùng chưa có cài đặt riêng" initial={{ ...s.reminders, defaultOffsetsDays: s.reminders.defaultOffsetsDays.join(', ') }} transform={(v) => ({ ...v, defaultOffsetsDays: nums(v.defaultOffsetsDays) })}>
        {(v, set) => (
          <>
            <Field label="Nhắc trước hạn (ngày)" hint="Ví dụ: 1, 3, 5"><input className="input" value={v.defaultOffsetsDays} onChange={(e) => set({ defaultOffsetsDays: e.target.value })} /></Field>
            <Field label="Giờ gửi nhắc quá hạn hằng ngày"><input className="input" type="number" min={0} max={23} value={v.overdueHour} onChange={(e) => set({ overdueHour: Number(e.target.value) })} /></Field>
          </>
        )}
      </SettingsSection>
      <SettingsSection k="orders" title="Đơn hàng và xuất hóa đơn" desc="Đơn hàng sản xuất xong sẽ chuyển sang phòng này để xuất hóa đơn; mọi người trong phòng được báo và xem được đơn" initial={s.orders}>
        {(v, set) => (
          <>
            <Field label="Phòng nhận đơn để xuất hóa đơn" hint="Tự động: phòng ban có tên chứa Kế toán">
              <select className="input" value={v.accountingDepartmentId} onChange={(e) => set({ accountingDepartmentId: e.target.value })}>
                <option value="">— Tự động —</option>
                {(departments.data ?? []).map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </Field>
            <Field label="Loại công việc sản xuất" hint="Những loại này được chọn khách hàng, hàng hóa khi giao việc. Ngoài ra tự nhận loại có tên chứa Sản xuất, loại đã gắn hàng hóa hoặc mẫu đơn của khách hàng" className="sm:col-span-2">
              <div className="grid gap-1.5 sm:grid-cols-3">
                {(types.data ?? []).map((t: any) => (
                  <label key={t.id} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" className="size-4 accent-ink" checked={(v.productionTaskTypeIds ?? []).includes(t.id)}
                      onChange={(e) => set({ productionTaskTypeIds: e.target.checked ? [...(v.productionTaskTypeIds ?? []), t.id] : (v.productionTaskTypeIds ?? []).filter((x: string) => x !== t.id) })} />
                    {t.name}
                  </label>
                ))}
              </div>
            </Field>
            <label className="flex items-center gap-2 self-end pb-2 text-sm">
              <input type="checkbox" className="size-4 accent-ink" checked={v.autoHandoverOnComplete} onChange={(e) => set({ autoHandoverOnComplete: e.target.checked })} />
              Tự chuyển kế toán khi đơn hàng được duyệt hoàn thành
            </label>
          </>
        )}
      </SettingsSection>
      <SettingsSection k="security" title="Bảo mật đăng nhập" initial={s.security}>
        {(v, set) => (
          <>
            <Field label="Số lần sai mật khẩu trước khi tạm khóa"><input className="input" type="number" min={3} max={20} value={v.maxFailedLogins} onChange={(e) => set({ maxFailedLogins: Number(e.target.value) })} /></Field>
            <Field label="Thời gian tạm khóa (phút)"><input className="input" type="number" min={1} value={v.lockMinutes} onChange={(e) => set({ lockMinutes: Number(e.target.value) })} /></Field>
            <Field label="Thời hạn phiên thường (giờ)"><input className="input" type="number" min={1} value={v.sessionHours} onChange={(e) => set({ sessionHours: Number(e.target.value) })} /></Field>
            <Field label="Ghi nhớ đăng nhập (ngày)"><input className="input" type="number" min={1} value={v.rememberDays} onChange={(e) => set({ rememberDays: Number(e.target.value) })} /></Field>
          </>
        )}
      </SettingsSection>
      <SettingsSection k="appearance" title="Hiển thị" initial={s.appearance}>
        {(v, set) => (
          <Field label="Số dòng mỗi trang"><input className="input" type="number" min={10} max={100} value={v.defaultPageSize} onChange={(e) => set({ defaultPageSize: Number(e.target.value) })} /></Field>
        )}
      </SettingsSection>
    </div>
  );
}
// ================= SMTP =================
function SmtpTab() {
  const q = useSettings();
  const toast = useToast();
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  if (q.isLoading) return <Spinner />;
  return (
    <div className="grid max-w-4xl gap-4">
      <SettingsSection k="smtp" title="Máy chủ gửi email" desc="Dùng cho thông báo qua email và đường dẫn đặt lại mật khẩu. Mật khẩu được mã hóa khi lưu." initial={q.data.smtp}>
        {(v, set) => (
          <>
            <label className="sm:col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-ink" checked={v.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> Bật gửi email</label>
            <Field label="Máy chủ SMTP"><input className="input" placeholder="smtp.gmail.com" value={v.host} onChange={(e) => set({ host: e.target.value })} /></Field>
            <Field label="Cổng"><input className="input" type="number" value={v.port} onChange={(e) => set({ port: Number(e.target.value) })} /></Field>
            <Field label="Tài khoản"><input className="input" autoComplete="off" value={v.user} onChange={(e) => set({ user: e.target.value })} /></Field>
            <Field label="Mật khẩu" hint="Để nguyên ******** nếu không đổi"><input className="input" type="password" autoComplete="new-password" value={v.password} onChange={(e) => set({ password: e.target.value })} /></Field>
            <Field label="Tên người gửi"><input className="input" value={v.fromName} onChange={(e) => set({ fromName: e.target.value })} /></Field>
            <Field label="Email người gửi"><input className="input" type="email" value={v.fromEmail} onChange={(e) => set({ fromEmail: e.target.value })} /></Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-ink" checked={v.secure} onChange={(e) => set({ secure: e.target.checked })} /> Dùng SSL/TLS (cổng 465)</label>
          </>
        )}
      </SettingsSection>
      <section className="card p-5">
        <h2 className="font-semibold text-ink">Gửi email thử</h2>
        <p className="text-sm text-muted">Lưu cấu hình trước, sau đó gửi thử để kiểm tra.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <input className="input max-w-sm" type="email" placeholder="Email nhận thử" aria-label="Email nhận thử" value={to} onChange={(e) => setTo(e.target.value)} />
          <button
            className="btn-secondary"
            disabled={busy || !to}
            onClick={async () => {
              setBusy(true);
              await api.post('/settings/smtp/test', { to }).then(() => toast('Đã gửi email thử'), (e) => toast(e.message, 'err'));
              setBusy(false);
            }}
          >
            <Send className="size-4" /> {busy ? 'Đang gửi…' : 'Gửi thử'}
          </button>
        </div>
      </section>
    </div>
  );
}

// ================= Telegram =================
const TG_GROUP_TYPES: [string, string][] = [
  ['TASK_ASSIGNED', 'Có công việc mới'],
  ['TASK_SUBMITTED', 'Gửi phê duyệt'],
  ['TASK_APPROVED', 'Được phê duyệt'],
  ['TASK_REJECTED', 'Bị từ chối'],
  ['TASK_DUE_SOON', 'Sắp đến hạn'],
  ['TASK_OVERDUE', 'Quá hạn'],
  ['ORDER_HANDOVER', 'Đơn hàng chờ xuất hóa đơn'],
  ['ORDER_INVOICED', 'Đơn hàng đã xuất hóa đơn'],
];

function TelegramTab() {
  const q = useSettings();
  const toast = useToast();
  const departments = useQuery({ queryKey: ['departments'], queryFn: () => api.get('/departments'), staleTime: 300000 });
  const [busy, setBusy] = useState('');
  const status = useQuery({ queryKey: ['telegram-status'], queryFn: () => api.get('/settings/telegram/status'), refetchInterval: 15000 });
  if (q.isLoading) return <Spinner />;
  const tg = q.data.telegram;
  const test = async (chatId?: string) => {
    setBusy(chatId ?? 'me');
    await api.post('/settings/telegram/test', chatId ? { chatId } : {}).then(() => toast('Đã gửi tin thử qua Telegram'), (e) => toast(e.message, 'err'));
    setBusy('');
    status.refetch();
  };
  return (
    <div className="grid max-w-4xl gap-4">
      <section className="card p-5 text-sm">
        <h2 className="font-semibold text-ink">Cách tạo bot Telegram</h2>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted">
          <li>Trên Telegram, tìm <b>@BotFather</b> (có dấu tích xanh), bấm Start rồi gửi lệnh <code>/newbot</code>.</li>
          <li>Đặt tên hiển thị (ví dụ "Thông báo Quảng Bá Việt") và tên đăng nhập kết thúc bằng <code>bot</code> (ví dụ <code>quangbaviet_tms_bot</code>).</li>
          <li>BotFather gửi lại mã dạng <code>123456789:AAE...</code>. Dán mã đó vào ô bên dưới, tích Bật rồi bấm Lưu. Không chia sẻ mã này cho ai khác.</li>
          <li>Nhân viên vào <b>Thông báo &gt; Tùy chọn nhận thông báo</b>, bấm <b>Liên kết Telegram</b> và bấm Start trong bot.</li>
          <li>Nhóm phòng ban (tùy chọn): thêm bot vào nhóm Telegram, gõ <code>/id</code> trong nhóm để lấy mã nhóm, rồi dán vào phòng ban tương ứng bên dưới.</li>
        </ol>
      </section>
      <SettingsSection k="telegram" title="Bot Telegram" desc="Máy chủ tự nhận lệnh từ bot, không cần mở thêm cổng. Mã bot được mã hóa khi lưu." initial={tg}
        transform={(v: any) => ({ enabled: v.enabled, botToken: v.botToken, groups: v.groups, groupTypes: v.groupTypes })}>
        {(v: any, set) => (
          <>
            <label className="sm:col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-ink" checked={v.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> Bật gửi thông báo qua Telegram</label>
            <Field label="Mã bot (token)" hint="Để nguyên ******** nếu không đổi">
              <input className="input" type="password" autoComplete="new-password" placeholder="123456789:AAE..." value={v.botToken} onChange={(e) => set({ botToken: e.target.value })} />
            </Field>
            <Field label="Bot">
              <div className="input bg-ink-50/60 text-muted">{v.botUsername ? `@${v.botUsername}` : 'Lưu mã bot để kiểm tra'}</div>
            </Field>
            <div className="sm:col-span-2">
              <p className="label">Nhóm Telegram của phòng ban</p>
              <div className="grid gap-2">
                {(departments.data ?? []).map((d: any) => {
                  const g = v.groups.find((x: any) => x.departmentId === d.id);
                  return (
                    <div key={d.id} className="flex flex-wrap items-center gap-2">
                      <span className="w-48 text-sm">{d.name}</span>
                      <input
                        className="input max-w-xs"
                        placeholder="Mã nhóm, ví dụ -1001234567890"
                        aria-label={`Mã nhóm Telegram của ${d.name}`}
                        value={g?.chatId ?? ''}
                        onChange={(e) => set({ groups: [...v.groups.filter((x: any) => x.departmentId !== d.id), ...(e.target.value ? [{ departmentId: d.id, chatId: e.target.value.trim() }] : [])] })}
                      />
                      {g?.chatId && tg.groups.some((x: any) => x.chatId === g.chatId) && (
                        <button className="btn-ghost" disabled={!!busy || !tg.enabled} onClick={() => test(g.chatId)}><Send className="size-4" /> Gửi thử</button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="sm:col-span-2">
              <p className="label">Gửi vào nhóm phòng ban khi</p>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {TG_GROUP_TYPES.map(([k, label]) => (
                  <label key={k} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" className="size-4 accent-ink" checked={v.groupTypes.includes(k)} onChange={(e) => set({ groupTypes: e.target.checked ? [...v.groupTypes, k] : v.groupTypes.filter((x: string) => x !== k) })} />
                    {label}
                  </label>
                ))}
              </div>
              <p className="mt-1 text-xs text-muted">Tin vào nhóm của phòng ban có người nhận, kèm tên người nhận.</p>
            </div>
          </>
        )}
      </SettingsSection>
      {status.data?.lastError && (
        <section className="card border-rose-200 p-5 text-sm">
          <h2 className="font-semibold text-ink">Lỗi gửi gần nhất</h2>
          <p className="mt-1 text-muted">
            {fDateTime(status.data.lastError.at)} · chat <code>{status.data.lastError.chatId}</code>: {status.data.lastError.message}
          </p>
          <p className="mt-1 text-xs text-muted">"chat not found" nghĩa là mã nhóm sai hoặc bot chưa được thêm vào nhóm. Xóa mã nhóm nếu không dùng.</p>
        </section>
      )}
      {tg.enabled && (
        <section className="card p-5">
          <h2 className="font-semibold text-ink">Gửi thử tới Telegram của bạn</h2>
          <p className="text-sm text-muted">Liên kết tài khoản của bạn ở trang Thông báo trước.</p>
          <button className="btn-secondary mt-3" disabled={!!busy} onClick={() => test()}><Send className="size-4" /> {busy === 'me' ? 'Đang gửi…' : 'Gửi thử'}</button>
        </section>
      )}
    </div>
  );
}

// ================= Vai trò =================
function RolesTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api.get('/roles') });
  const perms = useQuery({ queryKey: ['permissions'], queryFn: () => api.get('/roles/permissions') });
  const [edit, setEdit] = useState<any | null>(null);
  if (roles.isLoading || perms.isLoading) return <Spinner />;
  const modules = new Map<string, any[]>();
  for (const p of perms.data ?? []) modules.set(p.module, [...(modules.get(p.module) ?? []), p]);
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted">Quyền được kiểm tra trên máy chủ cho mọi thao tác. Vai trò Quản trị viên luôn có toàn quyền.</p>
        <button className="btn-primary shrink-0" onClick={() => setEdit({ permissions: [] })}><Plus className="size-4" /> Thêm vai trò</button>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        {roles.data?.map((r: any) => (
          <div key={r.id} className="card p-4">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="font-semibold text-ink">{r.name}</h3>
                <p className="text-xs text-muted">{r.code} · {r.userCount} người dùng{r.isSystem ? ' · hệ thống' : ''}</p>
              </div>
              <div className="flex">
                {r.code !== 'ADMIN' && <button className="btn-ghost px-2" aria-label={`Sửa ${r.name}`} onClick={() => setEdit(r)}><Pencil className="size-4" /></button>}
                {!r.isSystem && <button className="btn-ghost px-2 text-seal" aria-label={`Xóa ${r.name}`} onClick={async () => { if (confirm(`Xóa vai trò ${r.name}?`)) await api.del(`/roles/${r.id}`).then(() => qc.invalidateQueries({ queryKey: ['roles'] }), (e) => toast(e.message, 'err')); }}><Trash2 className="size-4" /></button>}
              </div>
            </div>
            {r.description && <p className="mt-1 text-sm text-muted">{r.description}</p>}
            <p className="mt-2 text-sm">{r.permissions.length} quyền</p>
          </div>
        ))}
      </div>
      {edit && <RoleDialog role={edit} modules={modules} onClose={() => setEdit(null)} onSaved={() => { qc.invalidateQueries({ queryKey: ['roles'] }); toast('Đã lưu vai trò'); setEdit(null); }} />}
    </div>
  );
}

function RoleDialog({ role, modules, onClose, onSaved }: { role: any; modules: Map<string, any[]>; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ code: role.code ?? '', name: role.name ?? '', description: role.description ?? '', permissions: new Set<string>(role.permissions) });
  const [err, setErr] = useState<unknown>(null);
  const toggle = (c: string, on: boolean) => {
    const s = new Set(f.permissions);
    if (on) s.add(c);
    else s.delete(c);
    setF({ ...f, permissions: s });
  };
  const save = async () => {
    setErr(null);
    try {
      const body = { ...f, permissions: [...f.permissions] };
      if (role.id) await api.put(`/roles/${role.id}`, body);
      else await api.post('/roles', body);
      onSaved();
    } catch (e) {
      setErr(e);
    }
  };
  return (
    <Modal open wide onClose={onClose} title={role.id ? `Phân quyền: ${role.name}` : 'Thêm vai trò'} footer={<><button className="btn-secondary" onClick={onClose}>Hủy bỏ</button><button className="btn-primary" onClick={save}>Lưu</button></>}>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Mã vai trò" required><input className="input" disabled={role.isSystem} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} /></Field>
          <Field label="Tên vai trò" required><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Mô tả" className="sm:col-span-2"><input className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        </div>
        {[...modules.entries()].map(([m, list]) => {
          const all = list.every((p) => f.permissions.has(p.code));
          return (
            <fieldset key={m} className="rounded-md border border-line p-3">
              <legend className="px-1 text-sm font-semibold text-ink">
                <label className="flex items-center gap-2">
                  <input type="checkbox" className="size-4 accent-ink" checked={all} onChange={(e) => { const s = new Set(f.permissions); list.forEach((p) => (e.target.checked ? s.add(p.code) : s.delete(p.code))); setF({ ...f, permissions: s }); }} />
                  {m}
                </label>
              </legend>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {list.map((p) => (
                  <label key={p.code} className="flex items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-0.5 size-4 accent-ink" checked={f.permissions.has(p.code)} onChange={(e) => toggle(p.code, e.target.checked)} />
                    <span>{p.description}<span className="block text-xs text-muted">{p.code}</span></span>
                  </label>
                ))}
              </div>
            </fieldset>
          );
        })}
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

// ================= Yêu cầu cấp lại mật khẩu =================
function ResetRequestsTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['reset-requests'], queryFn: () => api.get('/users/password-reset-requests') });
  const [temp, setTemp] = useState<{ name: string; password: string } | null>(null);
  if (q.isLoading) return <Spinner />;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">Người dùng quên mật khẩu khi chưa cấu hình email sẽ gửi yêu cầu tới đây. Cấp mật khẩu tạm và chuyển cho họ qua kênh an toàn.</p>
      {!q.data?.length ? (
        <Empty title="Không có yêu cầu đang chờ" />
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full">
            <thead><tr><th className="th">Thời gian</th><th className="th">Tài khoản</th><th className="th">Ghi chú</th><th className="th">IP</th><th className="th" /></tr></thead>
            <tbody>
              {q.data.map((r: any) => (
                <tr key={r.id}>
                  <td className="td whitespace-nowrap tabular">{fDateTime(r.createdAt)}</td>
                  <td className="td">{r.username}{!r.userId && <span className="ml-1 text-xs text-seal">(không tồn tại)</span>}</td>
                  <td className="td text-sm">{r.note ?? '—'}</td>
                  <td className="td tabular">{r.ip ?? '—'}</td>
                  <td className="td text-right">
                    {r.userId && (
                      <button
                        className="btn-primary"
                        onClick={async () => {
                          try {
                            const x = await api.post(`/users/${r.userId}/reset-password`);
                            setTemp({ name: r.username, password: x.temporaryPassword });
                            qc.invalidateQueries({ queryKey: ['reset-requests'] });
                          } catch (e) {
                            toast((e as Error).message, 'err');
                          }
                        }}
                      >
                        Cấp mật khẩu tạm
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Modal open={!!temp} onClose={() => setTemp(null)} title="Mật khẩu tạm thời" footer={<button className="btn-primary" onClick={() => setTemp(null)}>Đã ghi lại</button>}>
        <p className="text-sm">Mật khẩu tạm của <b>{temp?.name}</b>. Người dùng phải đổi khi đăng nhập. Mật khẩu chỉ hiển thị một lần.</p>
        <div className="mt-3 flex items-center gap-2 rounded-md border border-line bg-paper px-3 py-2">
          <code className="flex-1 text-lg tracking-wide">{temp?.password}</code>
          <button className="btn-ghost px-2" aria-label="Sao chép" onClick={() => { navigator.clipboard?.writeText(temp!.password); toast('Đã sao chép'); }}><Copy className="size-4" /></button>
        </div>
      </Modal>
    </div>
  );
}

// ================= Nhật ký =================
function AuditTab() {
  const [f, setF] = useState({ entityType: '', action: '', from: '', to: '', page: 1 });
  const [detail, setDetail] = useState<any | null>(null);
  const q = useQuery({
    queryKey: ['audit', f],
    queryFn: () => api.get('/audit-logs', { ...f, from: f.from ? new Date(f.from).toISOString() : undefined, to: f.to ? new Date(`${f.to}T23:59:59`).toISOString() : undefined, pageSize: 30 }),
    placeholderData: keepPreviousData,
  });
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">Nhật ký chỉ được ghi thêm, không thể sửa hoặc xóa, kể cả bởi quản trị viên.</p>
      <div className="flex flex-wrap gap-2">
        <select className="input w-auto" aria-label="Đối tượng" value={f.entityType} onChange={(e) => setF({ ...f, entityType: e.target.value, page: 1 })}>
          <option value="">Mọi đối tượng</option>
          {['task', 'document', 'user', 'auth', 'role', 'department', 'team', 'task_type', 'workflow', 'setting', 'report', 'backup'].map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
        <input className="input w-48" placeholder="Hành động, ví dụ task." aria-label="Hành động" value={f.action} onChange={(e) => setF({ ...f, action: e.target.value, page: 1 })} />
        <input className="input w-auto" type="date" aria-label="Từ ngày" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value, page: 1 })} />
        <input className="input w-auto" type="date" aria-label="Đến ngày" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value, page: 1 })} />
      </div>
      <ErrorBox error={q.error} />
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead><tr><th className="th">Thời gian</th><th className="th">Người thực hiện</th><th className="th">Hành động</th><th className="th">Đối tượng</th><th className="th">IP</th><th className="th" /></tr></thead>
          <tbody>
            {q.data?.items.map((a: any) => (
              <tr key={a.id}>
                <td className="td whitespace-nowrap tabular">{fDateTime(a.createdAt)}</td>
                <td className="td">{a.actorName ?? '—'}</td>
                <td className="td">{ACTION_LABEL[a.action] ?? a.action}</td>
                <td className="td text-xs text-muted">{a.entityType}{a.entityId ? ` · ${String(a.entityId).slice(0, 8)}` : ''}</td>
                <td className="td tabular text-sm">{a.ip ?? '—'}</td>
                <td className="td text-right">{(a.beforeData || a.afterData) && <button className="btn-ghost text-sky" onClick={() => setDetail(a)}>Chi tiết</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {q.isLoading && <Spinner />}
      </div>
      {q.data && <Pagination page={f.page} totalPages={q.data.totalPages} total={q.data.total} onChange={(page) => setF({ ...f, page })} />}
      <Modal open={!!detail} onClose={() => setDetail(null)} title="Chi tiết thay đổi" wide>
        {detail && (
          <div className="grid gap-3 md:grid-cols-2">
            <div><h3 className="label">Trước</h3><pre className="max-h-96 overflow-auto rounded-md bg-paper p-3 text-xs">{JSON.stringify(detail.beforeData, null, 2) ?? '—'}</pre></div>
            <div><h3 className="label">Sau</h3><pre className="max-h-96 overflow-auto rounded-md bg-paper p-3 text-xs">{JSON.stringify(detail.afterData, null, 2) ?? '—'}</pre></div>
            <p className="text-xs text-muted md:col-span-2">Mã yêu cầu: {detail.requestId ?? '—'} · Thiết bị: {detail.userAgent ?? '—'}</p>
          </div>
        )}
      </Modal>
    </div>
  );
}

// ================= Sao lưu =================
function BackupTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ['backups'], queryFn: () => api.get('/backups') });
  const run = async () => {
    setBusy(true);
    try {
      await api.post('/backups');
      toast('Đã sao lưu xong');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
      qc.invalidateQueries({ queryKey: ['backups'] });
    }
  };
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted">Hệ thống tự sao lưu cơ sở dữ liệu và tệp đính kèm lúc 2 giờ sáng mỗi ngày, giữ 14 ngày gần nhất. Khôi phục bằng script <code>scripts/restore.sh</code> trên máy chủ.</p>
        <button className="btn-primary shrink-0" disabled={busy} onClick={run}><DatabaseBackup className="size-4" /> {busy ? 'Đang sao lưu…' : 'Sao lưu ngay'}</button>
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead><tr><th className="th">Bắt đầu</th><th className="th">Kết thúc</th><th className="th">Trạng thái</th><th className="th">Tệp</th><th className="th text-right">Dung lượng</th></tr></thead>
          <tbody>
            {q.data?.map((b: any) => (
              <tr key={b.id}>
                <td className="td whitespace-nowrap tabular">{fDateTime(b.startedAt)}</td>
                <td className="td whitespace-nowrap tabular">{fDateTime(b.finishedAt)}</td>
                <td className="td">
                  <span className={clsx('rounded-full px-2 py-0.5 text-xs', b.status === 'SUCCESS' ? 'bg-jade-50 text-jade' : b.status === 'FAILED' ? 'bg-seal-50 text-seal' : 'bg-sky-50 text-sky')}>
                    {({ SUCCESS: 'Thành công', FAILED: 'Thất bại', RUNNING: 'Đang chạy', PRUNED: 'Đã dọn (quá 14 ngày)' } as Record<string, string>)[b.status] ?? b.status}
                  </span>
                  {b.error && <div className="mt-1 text-xs text-seal">{b.error}</div>}
                </td>
                <td className="td text-xs text-muted break-all">{b.filePath ?? '—'}</td>
                <td className="td text-right tabular">{b.sizeBytes ? fSize(b.sizeBytes) : '—'}</td>
              </tr>
            ))}
            {q.data && !q.data.length && <tr><td className="td text-center text-muted" colSpan={5}>Chưa có bản sao lưu</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
