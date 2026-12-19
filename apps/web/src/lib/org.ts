import { setBaseTitle } from './pwa';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api } from './api';

export interface OrgInfo { name: string; shortName: string; address: string; phone: string; email: string; taxCode: string; logoUrl: string }

/** Thông tin đơn vị (công khai) dùng cho logo, tiêu đề, chân trang */
export function useOrg() {
  const q = useQuery({ queryKey: ['public-settings'], queryFn: () => api.get('/settings/public'), staleTime: 300000 });
  const org = q.data?.org as OrgInfo | undefined;
  const logo = org?.logoUrl || '/api/v1/settings/logo';
  useEffect(() => {
    if (!org) return;
    let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    link.removeAttribute('type');
    link.href = logo;
    setBaseTitle(`Giao việc · ${org.shortName || org.name}`);
  }, [org, logo]);
  return { org, logo };
}
