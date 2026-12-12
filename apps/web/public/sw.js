// Service worker tối thiểu để trình duyệt cho phép cài trang thành ứng dụng.
// Không lưu bộ nhớ đệm: mọi yêu cầu vẫn đi thẳng tới máy chủ nên luôn dùng bản mới nhất.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
