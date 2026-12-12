import { useQueryClient } from '@tanstack/react-query';
import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { api, refreshToken, setAccessToken, setUnauthorizedHandler } from './api';
import { clearLocalKeys, loadKey, unlockAfterLogin } from './chatCrypto';
import type { Me } from './types';

interface AuthCtx {
  me: Me | null;
  loading: boolean;
  login: (username: string, password: string, rememberMe: boolean) => Promise<void>;
  logout: () => Promise<void>;
  reload: () => Promise<Me>;
  can: (...perms: string[]) => boolean;
}
const Ctx = createContext<AuthCtx>(null as unknown as AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const qc = useQueryClient();

  const reload = useCallback(async () => {
    const m = await api.get<Me>('/auth/me');
    setMe(m);
    return m;
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAccessToken(null);
      setMe(null);
    });
    (async () => {
      if (await refreshToken()) {
        const m = await reload().catch(() => setMe(null));
        if (m) loadKey(m.id).catch(() => undefined);
      }
      setLoading(false);
    })();
  }, [reload]);

  const login = async (username: string, password: string, rememberMe: boolean) => {
    const r = await api.post<{ accessToken: string }>('/auth/login', { username, password, rememberMe });
    setAccessToken(r.accessToken);
    const m = await reload();
    // Mở khóa tin nhắn mã hóa bằng mật khẩu vừa nhập (mật khẩu không rời khỏi trình duyệt)
    unlockAfterLogin(m.id, password).catch(() => undefined);
  };
  const logout = async () => {
    await api.post('/auth/logout').catch(() => undefined);
    setAccessToken(null);
    setMe(null);
    qc.clear();
    await clearLocalKeys();
  };
  const can = (...perms: string[]) => !!me && perms.some((p) => me.permissions.includes(p));
  return <Ctx.Provider value={{ me, loading, login, logout, reload, can }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
