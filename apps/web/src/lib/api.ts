/** Gọi API: access token giữ trong bộ nhớ, refresh token nằm trong cookie httpOnly */
let accessToken: string | null = null;
let refreshing: Promise<boolean> | null = null;
let onUnauthorized: (() => void) | null = null;

export const setAccessToken = (t: string | null) => (accessToken = t);
export const getAccessToken = () => accessToken;
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

export async function refreshToken(): Promise<boolean> {
  if (!refreshing) {
    refreshing = fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'include' })
      .then(async (r) => {
        if (!r.ok) return false;
        const b = await r.json();
        accessToken = b.accessToken;
        return true;
      })
      .catch(() => false)
      .finally(() => setTimeout(() => (refreshing = null), 0));
  }
  return refreshing;
}

type Q = Record<string, string | number | boolean | undefined | null | string[]>;
export function qs(q?: Q) {
  if (!q) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) continue;
    p.set(k, Array.isArray(v) ? v.join(',') : String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

async function raw(method: string, url: string, body?: unknown, retry = true): Promise<Response> {
  const headers: Record<string, string> = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  const isForm = body instanceof FormData;
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/api/v1${url}`, {
    method,
    headers,
    credentials: 'include',
    body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
  });
  if (res.status === 401 && retry && !url.startsWith('/auth/login')) {
    if (await refreshToken()) return raw(method, url, body, false);
    onUnauthorized?.();
  }
  if (!res.ok) {
    let b: any = {};
    try {
      b = await res.json();
    } catch {
      /* ignore */
    }
    const msg = b.details && Array.isArray(b.details) ? `${b.message}: ${b.details.join('; ')}` : b.message;
    throw new ApiError(res.status, b.code ?? 'ERROR', msg || 'Có lỗi xảy ra', b.details);
  }
  return res;
}

async function json<T>(method: string, url: string, body?: unknown): Promise<T> {
  const r = await raw(method, url, body);
  if (r.status === 204) return undefined as T;
  return r.json();
}

export const api = {
  get: <T = any>(url: string, q?: Q) => json<T>('GET', url + qs(q)),
  post: <T = any>(url: string, body?: unknown) => json<T>('POST', url, body ?? {}),
  put: <T = any>(url: string, body?: unknown) => json<T>('PUT', url, body ?? {}),
  del: <T = any>(url: string) => json<T>('DELETE', url),
  upload: <T = any>(url: string, form: FormData) => json<T>('POST', url, form),
  blob: async (url: string) => {
    const r = await raw('GET', url);
    return r.blob();
  },
};

/** Tải tệp có kiểm tra quyền (cần token nên không dùng thẻ <a href> trực tiếp) */
export async function downloadFile(url: string, filename: string) {
  const blob = await api.blob(url);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
