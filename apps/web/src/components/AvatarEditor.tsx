import { useQueryClient } from '@tanstack/react-query';
import { Camera, Trash2 } from 'lucide-react';
import { ReactNode, useRef, useState } from 'react';
import { api } from '../lib/api';
import { AVATARS_KEY, squareImage, useAvatars } from '../lib/avatars';
import { Avatar, useToast } from './ui';

/** Đổi ảnh đại diện: của chính mình (self) hoặc của nhân viên (người có quyền quản lý tài khoản) */
export function AvatarEditor({ userId, name, self = false, children }: { userId: string; name: string; self?: boolean; children?: ReactNode }) {
  const qc = useQueryClient();
  const toast = useToast();
  const avatars = useAvatars();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const has = !!avatars.data?.[userId];
  const target = self ? 'me' : userId;

  const setVersion = (v: number | null) =>
    qc.setQueryData<Record<string, number>>(AVATARS_KEY, (m) => {
      const next = { ...(m ?? {}) };
      if (v) next[userId] = v;
      else delete next[userId];
      return next;
    });

  const upload = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    try {
      const blob = await squareImage(file);
      const fd = new FormData();
      fd.append('file', blob, 'avatar.jpg');
      const r = await api.upload<{ version: number }>(`/avatars/${target}`, fd);
      setVersion(r.version);
      toast('Đã đổi ảnh đại diện');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await api.del(`/avatars/${target}`);
      setVersion(null);
      toast('Đã gỡ ảnh đại diện');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex items-center gap-4">
      <button
        type="button"
        className="group relative shrink-0 rounded-full cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
        onClick={() => input.current?.click()}
        disabled={busy}
        aria-label="Đổi ảnh đại diện"
      >
        <Avatar name={name} userId={userId} size="xl" />
        <span className="absolute inset-0 grid place-items-center rounded-full bg-lead/45 text-white opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
          <Camera className="size-6" aria-hidden />
        </span>
        <span className="absolute -bottom-0.5 -right-0.5 grid size-7 place-items-center rounded-full bg-white text-ink shadow ring-1 ring-line" aria-hidden>
          <Camera className="size-3.5" />
        </span>
      </button>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" tabIndex={-1} onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
      <div className="min-w-0">
        {children}
        <div className="mt-1 flex flex-wrap gap-1 -ml-2">
        <button type="button" className="btn-ghost min-h-8 px-2 text-xs" disabled={busy} onClick={() => input.current?.click()}><Camera className="size-4" /> {busy ? 'Đang tải…' : has ? 'Đổi ảnh' : 'Tải ảnh lên'}</button>
        {has && <button type="button" className="btn-ghost min-h-8 px-2 text-xs text-seal" disabled={busy} onClick={remove}><Trash2 className="size-4" /> Gỡ ảnh</button>}
        </div>
      </div>
    </div>
  );
}
