import clsx from 'clsx';
import { AlertTriangle, Check, ChevronLeft, ChevronRight, Inbox, Loader2, Search, X, type LucideIcon } from 'lucide-react';
import { cloneElement, createContext, isValidElement, ReactElement, ReactNode, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { avatarUrl, useAvatars } from '../lib/avatars';
import { INVOICE_STEP, invoiceStep, STATUS } from '../lib/format';
import type { OrderStage, Priority, TaskStatus, UserLite } from '../lib/types';

// ---------------- Trạng thái, ưu tiên, tiến độ ----------------
export function StatusBadge({ status, rework }: { status: TaskStatus; rework?: boolean }) {
  const s = STATUS[status];
  return (
    <span className="inline-flex items-center gap-1.5 flex-wrap">
      <span className={clsx('inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap', s.tone)}>
        <span className={clsx('size-1.5 rounded-full', s.dot)} aria-hidden />
        {s.label}
      </span>
      {rework && status === 'IN_PROGRESS' && (
        <span className="inline-flex items-center gap-1 rounded-full bg-seal-50 px-2 py-0.5 text-xs font-medium text-seal whitespace-nowrap">
          <AlertTriangle className="size-3" aria-hidden /> Cần bổ sung
        </span>
      )}
    </span>
  );
}

/** Nhãn bước hóa đơn (Chờ hóa đơn nháp / Chờ duyệt nháp / Sẵn sàng ký / Đã xuất hóa đơn) */
export function InvoiceStepBadge({ t, prefix }: { t: Parameters<typeof invoiceStep>[0] & { invoiceNo?: string | null }; prefix?: string }) {
  const step = invoiceStep(t);
  if (!step) return null;
  const s = INVOICE_STEP[step];
  return (
    <span className={clsx('inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', s.tone)}>
      {prefix}{s.label}{step === 'DONE' && t.invoiceNo ? ` · ${t.invoiceNo}` : ''}
    </span>
  );
}

/**
 * Một cột trạng thái chung cho mọi loại việc: việc có khách hàng đã duyệt hoàn thành
 * hiện "Chờ hóa đơn" cho tới khi kế toán xuất hóa đơn (hoặc xác nhận không cần).
 */
export function TaskStatusCell({ t }: { t: { status: TaskStatus; isRework?: boolean; orderStage?: OrderStage | null; hasDraftInvoice?: boolean; draftApprovedAt?: string | null; draftRejectedAt?: string | null; noInvoice?: boolean; invoiceNo?: string | null } }) {
  const step = invoiceStep(t);
  if (t.status === 'COMPLETED' && (step === 'NO_DRAFT' || step === 'PENDING' || step === 'REJECTED' || step === 'READY')) {
    return (
      <span className="inline-flex flex-col items-start gap-1">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-amber">
          <span className="size-1.5 rounded-full bg-amber" aria-hidden />Chờ hóa đơn
        </span>
        <span className={clsx('text-xs', step === 'REJECTED' ? 'font-medium text-seal' : 'text-muted')}>{INVOICE_STEP[step].label}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <StatusBadge status={t.status} rework={t.isRework} />
      {step && (t.status !== 'COMPLETED' || step === 'DONE' || step === 'NOT_NEEDED') && (
        <span className="text-xs text-muted">{step === 'DONE' ? `Đã xuất HĐ${t.invoiceNo ? ` ${t.invoiceNo}` : ''}` : step === 'NOT_NEEDED' ? 'Không cần hóa đơn' : `Hóa đơn: ${INVOICE_STEP[step].label.toLowerCase()}`}</span>
      )}
    </span>
  );
}

/** Thẻ khách hàng: mã viết tắt nổi bật để phân biệt đơn của các công ty */
export function CustomerTag({ c, full }: { c: { code: string; name: string } | null | undefined; full?: boolean }) {
  if (!c) return null;
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 text-xs" title={c.name}>
      <span className="rounded bg-ink px-1.5 py-0.5 font-semibold tracking-wide text-white tabular">{c.code}</span>
      {full && <span className="truncate text-lead">{c.name}</span>}
    </span>
  );
}

export function PriorityTag({ p }: { p: Pick<Priority, 'name' | 'color' | 'code'> }) {
  const bars = { LOW: 1, NORMAL: 2, HIGH: 3, URGENT: 4 }[p.code] ?? 2;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap" style={{ color: p.color }}>
      <span className="inline-flex items-end gap-px h-3" aria-hidden>
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className="w-[3px] rounded-sm" style={{ height: `${i * 3}px`, background: i <= bars ? p.color : 'var(--color-line)' }} />
        ))}
      </span>
      {p.name}
    </span>
  );
}

export function Progress({ value, tone = 'ink' }: { value: number; tone?: 'ink' | 'jade' }) {
  return (
    <div className="flex items-center gap-2 min-w-24">
      <div className="h-2 flex-1 rounded-full bg-ink-100 overflow-hidden" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
        <div className={clsx('h-full rounded-full transition-[width] duration-300', tone === 'jade' ? 'bg-jade' : 'bg-sky')} style={{ width: `${value}%` }} />
      </div>
      <span className="text-xs tabular text-muted w-9 text-right">{value}%</span>
    </div>
  );
}

const AVATAR_SIZE = { sm: 'size-6 text-[10px]', md: 'size-8 text-xs', lg: 'size-10 text-sm', xl: 'size-20 text-2xl' } as const;

/** Ảnh đại diện: hiện ảnh nếu người dùng đã đặt, nếu không thì hiện chữ cái đầu */
export function Avatar({ name, userId, size = 'md' }: { name: string; userId?: string | null; size?: keyof typeof AVATAR_SIZE }) {
  const avatars = useAvatars();
  const version = userId ? avatars.data?.[userId] : undefined;
  const [broken, setBroken] = useState<string | null>(null);
  const src = userId && version ? avatarUrl(userId, version) : null;
  const parts = name.trim().split(/\s+/);
  const initials = (parts.length > 1 ? parts[parts.length - 2][0] + parts[parts.length - 1][0] : parts[0]?.slice(0, 2) ?? '?').toUpperCase();
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  if (src && broken !== src) {
    return <img src={src} alt="" title={name} aria-hidden loading="lazy" onError={() => setBroken(src)} className={clsx('inline-block shrink-0 rounded-full bg-white object-cover ring-1 ring-line', AVATAR_SIZE[size])} />;
  }
  return (
    <span
      className={clsx('inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white', AVATAR_SIZE[size])}
      style={{ background: `hsl(${h} 32% 42%)` }}
      title={name}
      aria-hidden
    >
      {initials}
    </span>
  );
}

// ---------------- Bố cục ----------------
export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink sm:text-2xl">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Spinner({ label = 'Đang tải' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-12 text-muted" role="status">
      <Loader2 className="size-5 animate-spin" aria-hidden /> <span className="text-sm">{label}…</span>
    </div>
  );
}

export function Empty({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-4 py-12 text-center">
      <span className="mb-3 flex size-12 items-center justify-center rounded-full bg-ink-50 text-muted" aria-hidden>
        <Inbox className="size-6" />
      </span>
      <p className="font-medium text-lead">{title}</p>
      {hint && <p className="mt-1 text-sm text-muted">{hint}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <div className="rounded-md border border-seal/30 bg-seal-50 px-3 py-2 text-sm text-seal" role="alert">
      {(error as Error).message || 'Có lỗi xảy ra'}
    </div>
  );
}

export function Field({ label, required, hint, error, children, className }: { label: string; required?: boolean; hint?: string; error?: string; children: ReactNode; className?: string }) {
  const autoId = useId();
  // Gắn nhãn với ô nhập để trình đọc màn hình và thao tác bấm nhãn hoạt động đúng
  const single = isValidElement(children) && typeof children.type === 'string' && ['input', 'select', 'textarea'].includes(children.type);
  const el = single ? (children as ReactElement<{ id?: string }>) : null;
  const id = el?.props.id ?? autoId;
  return (
    <div className={className}>
      <label className="label" htmlFor={el ? id : undefined}>
        {label} {required && <span className="text-seal" aria-label="bắt buộc">*</span>}
      </label>
      {el ? cloneElement(el, { id }) : children}
      {hint && !error && <p className="mt-1 text-xs text-muted">{hint}</p>}
      {error && <p className="mt-1 text-xs text-seal">{error}</p>}
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { key: T; label: string; count?: number }[]; value: T; onChange: (k: T) => void }) {
  return (
    <div className="mb-4 flex gap-1 overflow-x-auto border-b border-line" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.key}
          role="tab"
          aria-selected={value === t.key}
          onClick={() => onChange(t.key)}
          className={clsx(
            '-mb-px min-h-11 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium cursor-pointer transition-colors duration-150',
            value === t.key ? 'border-ink text-ink' : 'border-transparent text-muted hover:text-lead',
          )}
        >
          {t.label}
          {t.count !== undefined && <span className={clsx('ml-1.5 rounded-full px-1.5 text-xs tabular', value === t.key ? 'bg-ink text-white' : 'bg-ink-50 text-muted')}>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Pagination({ page, totalPages, total, onChange }: { page: number; totalPages: number; total: number; onChange: (p: number) => void }) {
  if (total === 0) return null;
  return (
    <div className="flex items-center justify-between gap-2 px-3 py-3 text-sm text-muted">
      <span className="tabular">{total.toLocaleString('vi-VN')} kết quả</span>
      <div className="flex items-center gap-1">
        <button className="btn-ghost px-2" disabled={page <= 1} onClick={() => onChange(page - 1)} aria-label="Trang trước">
          <ChevronLeft className="size-4" />
        </button>
        <span className="tabular px-2">
          Trang {page}/{Math.max(1, totalPages)}
        </span>
        <button className="btn-ghost px-2" disabled={page >= totalPages} onClick={() => onChange(page + 1)} aria-label="Trang sau">
          <ChevronRight className="size-4" />
        </button>
      </div>
    </div>
  );
}

// ---------------- Hộp thoại ----------------
export function Modal({ open, onClose, title, children, footer, wide, xl }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean; xl?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // onClose thường là hàm viết trực tiếp (đổi mỗi lần render): giữ trong ref để hiệu ứng chỉ chạy khi mở/đóng,
  // tránh việc gõ phím làm hộp thoại tự đặt lại tiêu điểm sang nút Đóng.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCloseRef.current();
    document.addEventListener('keydown', onKey);
    const t = setTimeout(() => {
      const box = ref.current;
      if (!box || box.contains(document.activeElement)) return;
      // Ưu tiên ô nhập đầu tiên trong nội dung, không phải nút Đóng ở tiêu đề
      const first =
        box.querySelector<HTMLElement>('[autofocus]') ??
        box.querySelector<HTMLElement>('input:not([type=hidden]):not([disabled]),textarea:not([disabled]),select:not([disabled])') ??
        box.querySelector<HTMLElement>('button');
      first?.focus();
    }, 30);
    return () => {
      clearTimeout(t);
      document.removeEventListener('keydown', onKey);
      prev?.focus();
    };
  }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-lead/40 p-0 backdrop-blur-[2px] sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} className={clsx('card modal-in w-full max-h-[92vh] flex flex-col rounded-b-none pb-[env(safe-area-inset-bottom)] sm:rounded-xl sm:pb-0 shadow-2xl', xl ? 'sm:max-w-5xl' : wide ? 'sm:max-w-3xl' : 'sm:max-w-lg')}>
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <h2 id={titleId} className="font-semibold text-ink">{title}</h2>
          <button className="btn-ghost px-2 min-h-9" onClick={onClose} aria-label="Đóng">
            <X className="size-4" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

/** Hộp thoại xác nhận có thể yêu cầu nhập lý do */
export function ReasonDialog({
  open, onClose, title, label, confirmLabel, onConfirm, required = true, tone = 'primary', children,
}: {
  open: boolean; onClose: () => void; title: string; label: string; confirmLabel: string; onConfirm: (reason: string) => Promise<unknown>; required?: boolean; tone?: 'primary' | 'danger' | 'success'; children?: ReactNode;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  useEffect(() => {
    if (open) {
      setReason('');
      setErr(null);
    }
  }, [open]);
  const submit = async () => {
    if (required && reason.trim().length < 3) return setErr(new Error('Vui lòng nhập lý do (ít nhất 3 ký tự)'));
    setBusy(true);
    try {
      await onConfirm(reason.trim());
      onClose();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <button className="btn-secondary" onClick={onClose}>Hủy bỏ</button>
          <button className={tone === 'danger' ? 'btn-danger' : tone === 'success' ? 'btn-success' : 'btn-primary'} disabled={busy} onClick={submit}>
            {busy && <Loader2 className="size-4 animate-spin" />} {confirmLabel}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        {children}
        <Field label={label} required={required}>
          <textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={2000} />
        </Field>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

// ---------------- Thông báo nhanh ----------------
type Toast = { id: number; text: string; tone: 'ok' | 'err' };
const ToastCtx = createContext<(text: string, tone?: 'ok' | 'err') => void>(() => undefined);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: 'ok' | 'err' = 'ok') => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, text, tone }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), 4000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="fixed bottom-20 sm:bottom-5 right-4 z-[60] flex flex-col gap-2" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={clsx('toast-in flex max-w-[calc(100vw-2rem)] items-center gap-2 rounded-lg px-4 py-2.5 text-sm text-white shadow-lg', t.tone === 'ok' ? 'bg-ink' : 'bg-seal')}>
            {t.tone === 'ok' ? <Check className="size-4 shrink-0" aria-hidden /> : <AlertTriangle className="size-4 shrink-0" aria-hidden />} {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

// ---------------- Chọn người ----------------
export function UserPicker({
  users, value, onChange, multiple = true, placeholder = 'Tìm theo tên…', exclude = [], inline = false,
}: {
  users: UserLite[]; value: string[]; onChange: (ids: string[]) => void; multiple?: boolean; placeholder?: string; exclude?: string[];
  /** Hiện danh sách kết quả ngay dưới ô tìm (không nổi lên), dùng trong hộp thoại để không bị cắt */
  inline?: boolean;
}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('click', h);
    return () => document.removeEventListener('click', h);
  }, []);
  const byId = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').toLowerCase();
  const filtered = users.filter((u) => !exclude.includes(u.id) && !value.includes(u.id) && norm(`${u.fullName} ${u.username ?? ''} ${u.department?.name ?? ''}`).includes(norm(q))).slice(0, 50);
  const pick = (id: string) => {
    onChange(multiple ? [...value, id] : [id]);
    setQ('');
    if (!multiple) setOpen(false);
  };
  return (
    <div ref={box} className="relative">
      <div className="input flex flex-wrap items-center gap-1.5 py-1.5 h-auto" onClick={() => setOpen(true)}>
        {value.map((id) => (
          <span key={id} className="inline-flex items-center gap-1 rounded-full bg-ink-50 py-0.5 pl-1 pr-2 text-sm">
            <Avatar name={byId.get(id)?.fullName ?? '?'} userId={id} size="sm" />
            {byId.get(id)?.fullName ?? '…'}
            <button type="button" className="text-muted hover:text-seal cursor-pointer" onClick={(e) => { e.stopPropagation(); onChange(value.filter((x) => x !== id)); }} aria-label={`Bỏ ${byId.get(id)?.fullName}`}>
              <X className="size-3.5" />
            </button>
          </span>
        ))}
        {(multiple || !value.length) && (
          <span className="flex flex-1 items-center gap-1 min-w-32">
            <Search className="size-4 text-muted" aria-hidden />
            <input className="flex-1 bg-transparent outline-none text-[15px] py-1" value={q} placeholder={placeholder} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} />
          </span>
        )}
      </div>
      {open && filtered.length > 0 && (
        <ul className={clsx('mt-1 max-h-64 w-full overflow-auto rounded-md border border-line bg-white py-1', inline ? 'relative' : 'absolute z-30 shadow-lg')} role="listbox">
          {filtered.map((u) => (
            <li key={u.id}>
              <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-ink-50 cursor-pointer" onClick={() => pick(u.id)}>
                <Avatar name={u.fullName} userId={u.id} size="sm" />
                <span className="flex-1">
                  <span className="block text-sm">{u.fullName}</span>
                  <span className="block text-xs text-muted">{[u.position?.name, u.department?.name].filter(Boolean).join(' · ')}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function StatCard({ label, value, tone = 'ink', hint, onClick, icon: Icon }: { label: string; value: ReactNode; tone?: 'ink' | 'seal' | 'amber' | 'jade' | 'sky' | 'plum' | 'muted'; hint?: string; onClick?: () => void; icon?: LucideIcon }) {
  const color = { ink: 'text-ink', seal: 'text-seal', amber: 'text-amber', jade: 'text-jade', sky: 'text-sky', plum: 'text-plum', muted: 'text-muted' }[tone];
  const chip = { ink: 'bg-ink-50 text-ink', seal: 'bg-seal-50 text-seal', amber: 'bg-amber-50 text-amber', jade: 'bg-jade-50 text-jade', sky: 'bg-sky-50 text-sky', plum: 'bg-plum-50 text-plum', muted: 'bg-ink-50 text-muted' }[tone];
  const C = onClick ? 'button' : 'div';
  return (
    <C
      onClick={onClick}
      className={clsx(
        'card group flex min-h-[104px] flex-col p-4 text-left',
        onClick && 'cursor-pointer transition-[border-color,box-shadow] duration-150 hover:border-ink/30 hover:shadow-md',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-sm text-muted">{label}</span>
        {Icon && (
          <span className={clsx('hidden size-8 shrink-0 items-center justify-center rounded-md sm:flex', chip)} aria-hidden>
            <Icon className="size-4" />
          </span>
        )}
      </div>
      <div className={clsx('mt-auto text-[28px] font-semibold leading-tight tabular', color)}>{value}</div>
      <div className="flex min-h-4 items-center justify-between text-xs text-muted">
        <span>{hint}</span>
        {onClick && <ChevronRight className="size-4 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden />}
      </div>
    </C>
  );
}
