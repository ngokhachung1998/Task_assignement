import { useInfiniteQuery } from '@tanstack/react-query';
import { format, isToday, isYesterday } from 'date-fns';
import { ExternalLink, Link2, Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Empty, ErrorBox, Spinner, Tabs } from '../components/ui';
import { api } from '../lib/api';
import { linkHref, type FileMeta, type LibraryItem, type LibraryKind } from '../lib/chat';
import { FileAttachment, ImageThumb, Lightbox } from './chatFiles';

interface Person { id: string; fullName: string }

const dayLabel = (d: string) => {
  const x = new Date(d);
  return isToday(x) ? 'Hôm nay' : isYesterday(x) ? 'Hôm qua' : format(x, 'dd/MM/yyyy');
};
const hostOf = (url: string) => {
  try {
    return new URL(linkHref(url)).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};
/** Gom các mục theo ngày gửi (đã sắp mới nhất trước) */
function byDay(items: LibraryItem[]) {
  const out: { day: string; items: LibraryItem[] }[] = [];
  for (const it of items) {
    const day = dayLabel(it.createdAt);
    if (out[out.length - 1]?.day === day) out[out.length - 1].items.push(it);
    else out.push({ day, items: [it] });
  }
  return out;
}

/** Kho lưu trữ của cuộc trò chuyện: Ảnh, File, Link đã gửi; lọc theo người gửi và tìm theo tên */
export function LibraryPanel({ roomId, members, meId, onClose }: { roomId: string; members: Person[]; meId: string; onClose: () => void }) {
  const [kind, setKind] = useState<LibraryKind>('media');
  const [sender, setSender] = useState('');
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<{ url: string; f: FileMeta } | null>(null);
  // Chờ người dùng gõ xong rồi mới tìm
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);

  const lib = useInfiniteQuery({
    queryKey: ['chat-library', roomId, kind, sender, q],
    queryFn: ({ pageParam }) =>
      api.get<{ items: LibraryItem[]; next: string | null }>(`/chat/rooms/${roomId}/library`, { kind, senderId: sender, q: kind === 'media' ? '' : q, before: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (p) => p.next,
  });
  const items = lib.data?.pages.flatMap((p) => p.items) ?? [];
  const nameOf = (id: string | null) => (id === meId ? 'Bạn' : members.find((m) => m.id === id)?.fullName ?? 'Thành viên cũ');
  const groups = byDay(items);
  const filtered = !!sender || (kind !== 'media' && !!q);

  return (
    <aside className="absolute inset-0 z-10 flex flex-col bg-white sm:static sm:w-96 sm:border-l sm:border-line" aria-label="Kho lưu trữ">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h3 className="font-semibold text-ink">Ảnh, file, link đã gửi</h3>
        <button className="btn-ghost min-h-9 px-2" onClick={onClose} aria-label="Đóng"><X className="size-4" /></button>
      </div>
      <div className="px-4 pt-2">
        <Tabs tabs={[{ key: 'media', label: 'Ảnh' }, { key: 'file', label: 'File' }, { key: 'link', label: 'Link' }]} value={kind} onChange={setKind} />
        <div className="mb-3 flex gap-2">
          <label className="sr-only" htmlFor="lib-sender">Người gửi</label>
          <select id="lib-sender" className="input min-h-9 w-auto max-w-[45%] py-1.5 text-sm" value={sender} onChange={(e) => setSender(e.target.value)}>
            <option value="">Mọi người gửi</option>
            {members.map((m) => <option key={m.id} value={m.id}>{m.id === meId ? 'Bạn' : m.fullName}</option>)}
          </select>
          {kind !== 'media' && (
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <input className="input min-h-9 py-1.5 pl-8 text-sm" placeholder={kind === 'file' ? 'Tìm theo tên tệp' : 'Tìm link'} value={text} onChange={(e) => setText(e.target.value)} aria-label={kind === 'file' ? 'Tìm theo tên tệp' : 'Tìm link'} />
            </div>
          )}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {lib.isLoading ? (
          <Spinner />
        ) : lib.error ? (
          <ErrorBox error={lib.error} />
        ) : !items.length && !lib.hasNextPage ? (
          <Empty title={filtered ? 'Không tìm thấy kết quả' : kind === 'media' ? 'Chưa có ảnh nào' : kind === 'file' ? 'Chưa có tệp nào' : 'Chưa có link nào'} hint={filtered ? 'Thử đổi người gửi hoặc từ khóa.' : 'Những gì gửi trong cuộc trò chuyện này sẽ hiện ở đây.'} />
        ) : (
          groups.map((g) => (
            <section key={g.day} className="mb-4">
              <h4 className="mb-2 text-xs font-semibold text-muted">{g.day}</h4>
              {kind === 'media' ? (
                <div className="grid grid-cols-3 gap-1">
                  {g.items.map((it) => <ImageThumb key={it.file!.id} roomId={roomId} f={it.file!} onOpen={(url) => setOpen({ url, f: it.file! })} />)}
                </div>
              ) : kind === 'file' ? (
                <ul className="space-y-1.5">
                  {g.items.map((it) => (
                    <li key={it.file!.id}>
                      <FileAttachment roomId={roomId} f={it.file!} mine={false} className="w-full" meta={`${nameOf(it.senderId)} · ${format(new Date(it.createdAt), 'HH:mm')}`} />
                    </li>
                  ))}
                </ul>
              ) : (
                <ul className="space-y-1.5">
                  {g.items.map((it, i) => (
                    <li key={`${it.messageId}-${i}`}>
                      <a href={linkHref(it.url!)} target="_blank" rel="noopener noreferrer" className="flex items-start gap-2.5 rounded-xl bg-paper px-3 py-2 ring-1 ring-line hover:bg-ink-50">
                        <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-white text-sky ring-1 ring-line"><Link2 className="size-4" aria-hidden /></span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-ink">{hostOf(it.url!)}</span>
                          <span className="block truncate text-xs text-sky">{it.url}</span>
                          <span className="block truncate text-xs text-muted">{nameOf(it.senderId)} · {format(new Date(it.createdAt), 'HH:mm')}</span>
                        </span>
                        <ExternalLink className="mt-1 size-4 shrink-0 text-muted" aria-hidden />
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))
        )}
        {lib.hasNextPage && (
          <div className="text-center">
            <button className="btn-secondary min-h-8 text-xs" disabled={lib.isFetchingNextPage} onClick={() => lib.fetchNextPage()}>{lib.isFetchingNextPage ? 'Đang tải…' : 'Xem thêm'}</button>
          </div>
        )}
      </div>
      {open && <Lightbox url={open.url} f={open.f} roomId={roomId} onClose={() => setOpen(null)} />}
    </aside>
  );
}
