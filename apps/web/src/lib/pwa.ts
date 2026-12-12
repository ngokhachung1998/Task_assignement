import { api } from './api';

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

// ---------- Thông báo đẩy (Web Push) ----------

export type PushState = 'on' | 'off' | 'denied' | 'unsupported' | 'insecure';

export function pushSupported() {
  return isSecure() && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export async function pushState(): Promise<PushState> {
  if (!isSecure()) return 'insecure';
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'off';
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ? 'on' : 'off';
}

const b64ToBytes = (s: string) => {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

async function saveSubscription(sub: PushSubscription) {
  const j = sub.toJSON();
  await api.post('/notifications/push/subscribe', { endpoint: j.endpoint, keys: j.keys });
}

/** Xin quyền và đăng ký nhận thông báo đẩy trên thiết bị này. Trả về trạng thái sau khi thử. */
export async function enablePush(): Promise<PushState> {
  if (!pushSupported()) return isSecure() ? 'unsupported' : 'insecure';
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return perm === 'denied' ? 'denied' : 'off';
  const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register('/sw.js'));
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    const { publicKey } = await api.get<{ publicKey: string | null }>('/notifications/push/key');
    if (!publicKey) throw new Error('Máy chủ chưa sẵn sàng gửi thông báo đẩy');
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
  }
  await saveSubscription(sub);
  return 'on';
}

/** Đã cho phép từ trước: gửi lại đăng ký lên máy chủ (đổi người đăng nhập, máy chủ đã xóa…) */
export async function refreshPush() {
  if ((await pushState()) !== 'on') return;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) await saveSubscription(sub).catch(() => undefined);
}

/** Ngừng nhận thông báo đẩy trên thiết bị này (khi đăng xuất hoặc người dùng tắt) */
export async function disablePush() {
  if (!pushSupported()) return;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await api.post('/notifications/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => undefined);
  await sub.unsubscribe().catch(() => undefined);
}

/** Bấm vào thông báo khi ứng dụng đang mở: service worker nhờ trang chuyển tới đúng màn hình */
export function onOpenFromNotification(go: (url: string) => void) {
  if (!('serviceWorker' in navigator)) return () => undefined;
  const h = (e: MessageEvent) => e.data?.type === 'open' && typeof e.data.url === 'string' && go(e.data.url);
  navigator.serviceWorker.addEventListener('message', h);
  return () => navigator.serviceWorker.removeEventListener('message', h);
}
