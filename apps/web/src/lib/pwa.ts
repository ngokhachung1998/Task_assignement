/**
 * Cài trang thành ứng dụng (PWA) và hiện số chưa đọc trên biểu tượng ứng dụng.
 * Trình duyệt chỉ cho cài ứng dụng và đặt số trên biểu tượng khi trang chạy qua HTTPS (hoặc localhost).
 */
export const isSecure = () => window.isSecureContext;

export function registerServiceWorker() {
  if (!isSecure() || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => undefined));
}

/** Đang mở dưới dạng ứng dụng đã cài (cửa sổ riêng, không có thanh địa chỉ) */
export const isInstalledApp = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

type BadgeNav = Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
export const badgeSupported = () => isSecure() && 'setAppBadge' in navigator;

let baseTitle = '';
let count = 0;
const applyTitle = () => {
  if (!baseTitle) baseTitle = document.title.replace(/^\(\d+\+?\)\s*/, '');
  document.title = count > 0 ? `(${count > 99 ? '99+' : count}) ${baseTitle}` : baseTitle;
};
/** Đặt tiêu đề gốc của trang (giữ số chưa đọc phía trước) */
export function setBaseTitle(t: string) {
  baseTitle = t;
  applyTitle();
}
/** Cập nhật số chưa đọc trên biểu tượng ứng dụng (nếu được hỗ trợ) và trên tiêu đề tab/cửa sổ */
export function setUnreadBadge(n: number) {
  const nav = navigator as BadgeNav;
  if (badgeSupported()) (n > 0 ? nav.setAppBadge!(n) : nav.clearAppBadge!()).catch(() => undefined);
  count = n;
  applyTitle();
}

// ---------- Nút "Cài ứng dụng" ----------
interface InstallPromptEvent extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    listeners.forEach((f) => f());
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    listeners.forEach((f) => f());
  });
}
export const canPromptInstall = () => !!deferred;
export const onInstallChange = (f: () => void) => (listeners.add(f), () => void listeners.delete(f));
export async function promptInstall() {
  if (!deferred) return false;
  await deferred.prompt();
  const r = await deferred.userChoice;
  deferred = null;
  listeners.forEach((f) => f());
  return r.outcome === 'accepted';
}
