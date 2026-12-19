import { useEffect, useState } from 'react';

declare const __BUILD_ID__: string;

/**
 * Trang đang mở là bản cũ? Định kỳ (và mỗi khi quay lại tab) đọc /version.json của máy chủ;
 * khác mã build của trang thì báo có phiên bản mới. Khi chạy dev không kiểm tra.
 */
export function useNewVersion(intervalMs = 120_000) {
  const [hasNew, setHasNew] = useState(false);
  useEffect(() => {
    if (import.meta.env.DEV || typeof __BUILD_ID__ === 'undefined') return;
    let stop = false;
    const check = async () => {
      if (stop || document.visibilityState !== 'visible') return;
      try {
        const r = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
        if (!r.ok) return;
        const { version } = (await r.json()) as { version?: string };
        if (version && version !== __BUILD_ID__) setHasNew(true);
      } catch {
        /* mất mạng: thử lại lần sau */
      }
    };
    const t = window.setInterval(check, intervalMs);
    document.addEventListener('visibilitychange', check);
    check();
    return () => {
      stop = true;
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', check);
    };
  }, [intervalMs]);
  return hasNew;
}
