// Service worker: cho phép cài trang thành ứng dụng và nhận thông báo đẩy (kể cả khi đã đóng ứng dụng).
// Không lưu bộ nhớ đệm: mọi yêu cầu vẫn đi thẳng tới máy chủ nên luôn dùng bản mới nhất.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});

self.addEventListener('push', (e) => {
  let d = {};
  try {
    d = e.data ? e.data.json() : {};
  } catch {
    d = { title: e.data ? e.data.text() : 'Thông báo mới' };
  }
  e.waitUntil(
    (async () => {
      if (typeof d.badge === 'number' && self.navigator.setAppBadge) {
        await (d.badge > 0 ? self.navigator.setAppBadge(d.badge) : self.navigator.clearAppBadge()).catch(() => undefined);
      }
      // Đang mở và đang xem ứng dụng thì trang tự hiện thông báo trong ứng dụng
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (d.tag !== 'test' && wins.some((w) => w.focused && w.visibilityState === 'visible')) return;
      await self.registration.showNotification(d.title || 'Thông báo mới', {
        body: d.body || '',
        tag: d.tag,
        renotify: !!d.tag,
        icon: '/api/v1/settings/app-icon/192.png',
        badge: '/api/v1/settings/app-icon/192.png',
        data: { url: d.url || '/' },
      });
    })(),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin).href;
  e.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const w = wins.find((x) => x.url.startsWith(self.location.origin));
      if (w) {
        await w.focus();
        // Ứng dụng tự chuyển trang, không tải lại
        w.postMessage({ type: 'open', url: new URL(url).pathname + new URL(url).search });
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
