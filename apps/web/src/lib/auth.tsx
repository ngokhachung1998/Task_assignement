import { useQueryClient } from '@tanstack/react-query';
import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { api, refreshToken, setAccessToken, setUnauthorizedHandler } from './api';
import { clearLegacyChatKeys } from './chat';
import { disablePush } from './pwa';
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
        await reload().catch(() => setMe(null));
      }
      setLoading(false);
    })();
  }, [reload]);

  const login = async (username: string, password: string, rememberMe: boolean) => {
    const r = await api.post<{ accessToken: string }>('/auth/login', { username, password, rememberMe });
    setAccessToken(r.accessToken);
    await reload();
    clearLegacyChatKeys();
  };
  const logout = async () => {
    // Máy dùng chung: người sau không nhận thông báo của người trước
    await disablePush().catch(() => undefined);
    await api.post('/auth/logout').catch(() => undefined);
    setAccessToken(null);
    setMe(null);
    qc.clear();
    clearLegacyChatKeys();
  };
  const can = (...perms: string[]) => !!me && perms.some((p) => me.permissions.includes(p));
  return <Ctx.Provider value={{ me, loading, login, logout, reload, can }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
