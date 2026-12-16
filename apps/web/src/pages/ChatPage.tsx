import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { format, isToday, isYesterday } from 'date-fns';
import { ArrowLeft, FolderOpen, Paperclip, LogOut, MessageCirclePlus, Pencil, Search, SendHorizontal, ShieldCheck, Undo2, UserMinus, UserPlus, Users, X } from 'lucide-react';
import { KeyboardEvent, MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { Avatar, Empty, ErrorBox, Field, Modal, Spinner, Tabs, UserPicker, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { sendMessage, splitLinks, linkHref, type ChatMessage as Msg, type ChatPayload } from '../lib/chat';
import { subscribe } from '../lib/socket';
import { Attachments, fileLabel, PendingFiles, uploadFile } from './chatFiles';
import { LibraryPanel } from './chatLibrary';
import { TaskCard, taskLabel } from './chatTask';
import { UserLite } from '../lib/types';

interface Member { id: string; fullName: string; department?: { name: string } | null; position?: { name: string } | null; role: 'OWNER' | 'MEMBER' }
interface RoomItem { id: string; type: 'DIRECT' | 'GROUP'; name: string | null; lastMessageAt: string; unread: number; members: Member[]; lastMessage: Msg | null }
interface RoomDetail { id: string; type: 'DIRECT' | 'GROUP'; name: string | null; myRole: 'OWNER' | 'MEMBER'; members: Member[] }

const roomTitle = (r: { type: string; name: string | null; members: Member[] }, meId: string) =>
  r.type === 'GROUP' ? r.name ?? 'Nhóm' : r.members.find((m) => m.id !== meId)?.fullName ?? 'Trò chuyện';
const shortTime = (d: string) => {
  const x = new Date(d);
  return isToday(x) ? format(x, 'HH:mm') : isYesterday(x) ? 'Hôm qua' : format(x, 'dd/MM');
};

const LEGACY_TEXT = 'Tin nhắn cũ (mã hóa đầu-cuối) không còn xem được';
const previewOf = (p: ChatPayload) => p.t || (p.k ? taskLabel(p.k) : fileLabel(p.f ?? []));

export function ChatPage() {
  const { roomId } = useParams();
  const { me } = useAuth();
  const qc = useQueryClient();
  const rooms = useQuery({ queryKey: ['chat-rooms'], queryFn: () => api.get<RoomItem[]>('/chat/rooms') });
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useState('');

  useEffect(() => {
    const offs = [
      subscribe('chat:message', () => qc.invalidateQueries({ queryKey: ['chat-rooms'] })),
      subscribe('chat:room', () => qc.invalidateQueries({ queryKey: ['chat-rooms'] })),
      subscribe('chat:recall', () => qc.invalidateQueries({ queryKey: ['chat-rooms'] })),
    ];
    return () => offs.forEach((f) => f());
  }, [qc]);

  if (!me) return null;

  const list = (rooms.data ?? []).filter((r) => roomTitle(r, me.id).toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="card grid grid-cols-1 h-[calc(100dvh-11rem)] min-h-[420px] overflow-hidden lg:h-[calc(100dvh-8.5rem)] lg:grid-cols-[320px_1fr]">
      <aside className={clsx('flex min-h-0 flex-col border-line lg:border-r', roomId && 'hidden lg:flex')}>
        <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-4">
          <h1 className="text-lg font-semibold text-ink">Tin nhắn</h1>
          <button className="btn-primary min-h-9 px-3" onClick={() => setCreating(true)}><MessageCirclePlus className="size-4" /> Mới</button>
        </div>
        <label className="relative mx-4 mb-2 block">
          <span className="sr-only">Tìm cuộc trò chuyện</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <input className="input min-h-9 bg-paper pl-9" placeholder="Tìm theo tên" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {rooms.isLoading && <Spinner />}
          {rooms.data && !rooms.data.length && <li className="px-4 py-10 text-center text-sm text-muted">Chưa có cuộc trò chuyện. Bấm "Mới" để nhắn cho đồng nghiệp hoặc tạo nhóm.</li>}
          {list.map((r) => <RoomRow key={r.id} r={r} active={r.id === roomId} meId={me.id} />)}
        </ul>
        <p className="flex items-center gap-1.5 border-t border-line px-4 py-2.5 text-xs text-muted"><ShieldCheck className="size-3.5 text-jade" /> Chỉ người trong cuộc trò chuyện đọc được.</p>
      </aside>
      <section className={clsx('min-h-0 min-w-0', !roomId && 'hidden lg:block')}>
        {roomId ? <Conversation key={roomId} roomId={roomId} /> : <div className="grid h-full place-items-center p-6"><Empty title="Chọn một cuộc trò chuyện" hint="Hoặc bấm Mới để bắt đầu." /></div>}
      </section>
      {creating && <NewChat onClose={() => setCreating(false)} />}
    </div>
  );
}

function RoomRow({ r, active, meId }: { r: RoomItem; active: boolean; meId: string }) {
  const m = r.lastMessage;
  const preview = !m ? 'Chưa có tin nhắn' : m.recalledAt ? 'Tin nhắn đã được thu hồi' : m.systemText ? m.systemText : m.legacy ? 'Tin nhắn cũ' : m.payload ? previewOf(m.payload) : '';
  const sender = m?.senderId && !m.systemText ? (m.senderId === meId ? 'Bạn: ' : r.type === 'GROUP' ? `${r.members.find((x) => x.id === m.senderId)?.fullName.split(' ').pop()}: ` : '') : '';
  const title = roomTitle(r, meId);
  return (
    <li>
      <Link to={`/chat/${r.id}`} className={clsx('flex items-center gap-3 px-4 py-2.5 hover:bg-ink-50/60', active && 'bg-ink-50')}>
        {r.type === 'GROUP' ? <span className="grid size-10 shrink-0 place-items-center rounded-full bg-ink text-white"><Users className="size-5" /></span> : <Avatar name={title} userId={r.members.find((m) => m.id !== meId)?.id} size="lg" />}
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className={clsx('truncate', r.unread ? 'font-semibold text-lead' : 'font-medium')}>{title}</span>
            <span className="shrink-0 text-xs text-muted">{shortTime(r.lastMessageAt)}</span>
          </span>
          <span className="flex items-center justify-between gap-2">
            <span className={clsx('truncate text-sm', r.unread ? 'font-medium text-lead' : 'text-muted')}>{sender}{preview}</span>
            {r.unread > 0 && <span className="min-w-5 rounded-full bg-seal px-1.5 text-center text-xs font-semibold leading-5 text-white tabular">{r.unread > 99 ? '99+' : r.unread}</span>}
          </span>
        </span>
      </Link>
    </li>
  );
}

// ================= Tạo cuộc trò chuyện =================

function NewChat({ onClose }: { onClose: () => void }) {
  const { me } = useAuth();
  const nav = useNavigate();
  const qc = useQueryClient();
  const users = useQuery({ queryKey: ['directory'], queryFn: () => api.get<UserLite[]>('/users/directory'), staleTime: 60000 });
  const [tab, setTab] = useState<'DIRECT' | 'GROUP'>('DIRECT');
  const [ids, setIds] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setErr(null);
    setBusy(true);
    try {
      if (!ids.length) throw new Error(tab === 'DIRECT' ? 'Hãy chọn người để nhắn' : 'Hãy chọn thành viên');
      const r = await api.post<{ id: string }>('/chat/rooms', { type: tab, name: tab === 'GROUP' ? name : undefined, memberIds: ids });
      qc.invalidateQueries({ queryKey: ['chat-rooms'] });
      onClose();
      nav(`/chat/${r.id}`);
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  const others = (users.data ?? []).filter((u) => u.id !== me?.id);
  return (
    <Modal open onClose={onClose} title="Cuộc trò chuyện mới" footer={<><button className="btn-secondary" onClick={onClose}>Hủy bỏ</button><button className="btn-primary" disabled={busy} onClick={create}>{tab === 'DIRECT' ? 'Bắt đầu trò chuyện' : 'Tạo nhóm'}</button></>}>
      <Tabs tabs={[{ key: 'DIRECT', label: 'Nhắn riêng' }, { key: 'GROUP', label: 'Tạo nhóm' }]} value={tab} onChange={(k) => { setTab(k); setIds([]); }} />
      <div className="space-y-4">
        {tab === 'GROUP' && <Field label="Tên nhóm" required><input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder="Ví dụ: Dự án website khách hàng A" /></Field>}
        <Field label={tab === 'DIRECT' ? 'Nhắn cho' : 'Thành viên'} required>
          <UserPicker users={others} value={ids} onChange={setIds} multiple={tab === 'GROUP'} inline />
        </Field>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

// ================= Khung trò chuyện =================
function Conversation({ roomId }: { roomId: string }) {
  const { me } = useAuth();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const room = useQuery({ queryKey: ['chat-room', roomId], queryFn: () => api.get<RoomDetail>(`/chat/rooms/${roomId}`), retry: false });
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const limits = useQuery({ queryKey: ['chat-limits'], queryFn: () => api.get<{ maxFileBytes: number; maxFilesPerMessage: number }>('/chat/limits'), staleTime: Infinity });
  const addFiles = (list: FileList | File[] | null) => {
    if (!list) return;
    const max = limits.data?.maxFileBytes ?? 25 * 1024 * 1024;
    const maxN = limits.data?.maxFilesPerMessage ?? 10;
    const ok: File[] = [];
    for (const f of Array.from(list)) {
      if (f.size > max) toast(`"${f.name}" vượt quá ${Math.round(max / 1048576)} MB`, 'err');
      else ok.push(f);
    }
    setFiles((cur) => {
      const next = [...cur, ...ok];
      if (next.length > maxN) toast(`Mỗi tin nhắn gửi tối đa ${maxN} tệp`, 'err');
      return next.slice(0, maxN);
    });
  };
  const [hasMore, setHasMore] = useState(true);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [panel, setPanel] = useState<'members' | 'library' | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const loc = useLocation();
  const focusInput = () => inputRef.current?.focus({ preventScroll: true });
  const scrollEnd = (smooth: boolean) => scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  const r = room.data;

  const markRead = useCallback(() => api.post<{ unread: number }>(`/chat/rooms/${roomId}/read`).then((x) => {
    qc.setQueryData(['chat-unread'], x);
    qc.invalidateQueries({ queryKey: ['chat-rooms'] });
  }), [roomId, qc]);

  // Tải tin nhắn ban đầu
  useEffect(() => {
    api.get<Msg[]>(`/chat/rooms/${roomId}/messages`, { limit: 50 }).then((x) => {
      setMsgs(x);
      setHasMore(x.length === 50);
      setTimeout(() => scrollEnd(false), 30);
      markRead();
    }, () => undefined);
  }, [roomId, markRead]);

  // Realtime
  useEffect(() => {
    const offs = [
      subscribe('chat:message', (d: { roomId: string; message: Msg }) => {
        if (d.roomId !== roomId) return;
        setMsgs((x) => (x.some((m) => m.id === d.message.id) ? x : [...x, d.message]));
        qc.invalidateQueries({ queryKey: ['chat-library', roomId] });
        setTimeout(() => scrollEnd(true), 30);
        markRead();
      }),
      subscribe('chat:recall', (d: { roomId: string; messageId: string }) => {
        if (d.roomId !== roomId) return;
        setMsgs((x) => x.map((m) => (m.id === d.messageId ? { ...m, recalledAt: new Date().toISOString(), payload: null } : m)));
        qc.invalidateQueries({ queryKey: ['chat-library', roomId] });
      }),
      subscribe('chat:room', (d: { roomId: string; removed?: boolean }) => {
        if (d.roomId !== roomId) return;
        if (d.removed) {
          toast('Bạn không còn ở trong nhóm này', 'err');
          return nav('/chat');
        }
        qc.invalidateQueries({ queryKey: ['chat-room', roomId] });
      }),
    ];
    return () => offs.forEach((f) => f());
  }, [roomId, markRead, qc, nav, toast]);

  // Mở cuộc trò chuyện (kể cả bấm lại cuộc đang mở) thì nhảy thẳng vào ô gõ tin nhắn
  const ready = !!room.data;
  useEffect(() => {
    if (ready) focusInput();
  }, [ready, roomId, loc.key]);

  // Bấm vào vùng tin nhắn (không phải nút/liên kết, không đang bôi đen chữ) cũng đưa con trỏ về ô gõ
  const onAreaClick = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest('a,button,input,textarea,select,label,[role="button"]')) return;
    if (window.getSelection()?.toString()) return;
    focusInput();
  };

  const loadOlder = async () => {
    if (!msgs.length) return;
    const x = await api.get<Msg[]>(`/chat/rooms/${roomId}/messages`, { before: msgs[0].createdAt, limit: 50 });
    setMsgs((cur) => [...x, ...cur]);
    setHasMore(x.length === 50);
  };

  const send = async (): Promise<void> => {
    const text = draft.trim();
    if ((!text && !files.length) || !r) return;
    setSending(true);
    try {
      const metas = [];
      for (const f of files) metas.push(await uploadFile(roomId, f));
      const m = await sendMessage(roomId, { text, attachments: metas.map(({ size: _s, ...a }) => a) });
      setMsgs((x) => (x.some((y) => y.id === m.id) ? x : [...x, m]));
      qc.invalidateQueries({ queryKey: ['chat-library', roomId] });
      setDraft('');
      setFiles([]);
      setTimeout(() => scrollEnd(true), 30);
      qc.invalidateQueries({ queryKey: ['chat-rooms'] });
      focusInput();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setSending(false);
    }
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };

  if (room.isLoading) return <Spinner />;
  if (room.error || !r || !me) return <div className="p-6"><ErrorBox error={room.error ?? new Error('Không tìm thấy cuộc trò chuyện')} /></div>;
  const title = roomTitle(r, me.id);
  const byId = new Map(r.members.map((m) => [m.id, m]));
  const other = r.type === 'DIRECT' ? r.members.find((m) => m.id !== me.id) : null;

  return (
    <div className="relative flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-line px-3 py-2.5 sm:px-4">
          <Link to="/chat" className="btn-ghost min-h-10 px-2 lg:hidden" aria-label="Quay lại danh sách"><ArrowLeft className="size-5" /></Link>
          {r.type === 'GROUP' ? <span className="grid size-10 place-items-center rounded-full bg-ink text-white"><Users className="size-5" /></span> : <Avatar name={title} userId={other?.id} size="lg" />}
          <div className="min-w-0 flex-1">
            <h2 className="truncate font-semibold text-ink">{title}</h2>
            <p className="truncate text-xs text-muted">{r.type === 'GROUP' ? `${r.members.length} thành viên` : [other?.position?.name, other?.department?.name].filter(Boolean).join(', ')}</p>
          </div>
          <button className="btn-ghost min-h-10 px-2.5" onClick={() => setPanel((x) => (x === 'library' ? null : 'library'))} aria-expanded={panel === 'library'} aria-label="Ảnh, file, link đã gửi" title="Ảnh, file, link đã gửi"><FolderOpen className="size-5" /></button>
          {r.type === 'GROUP' && <button className="btn-ghost min-h-10 px-2.5" onClick={() => setPanel((x) => (x === 'members' ? null : 'members'))} aria-expanded={panel === 'members'} aria-label="Thành viên nhóm" title="Thành viên nhóm"><Users className="size-5" /></button>}
        </header>
        <div ref={scroller} onClick={onAreaClick} className="min-h-0 flex-1 overflow-y-auto bg-paper px-3 py-4 sm:px-5" aria-live="polite">
          {hasMore && msgs.length >= 50 && <div className="mb-3 text-center"><button className="btn-secondary min-h-8 text-xs" onClick={loadOlder}>Xem tin nhắn cũ hơn</button></div>}
          <div className="mb-4 flex justify-center"><span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs text-muted ring-1 ring-line"><ShieldCheck className="size-3.5 text-jade" /> Chỉ thành viên đọc được, kể cả quản trị viên cũng không xem được</span></div>
          {msgs.map((m, i) => {
            const prev = msgs[i - 1];
            const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
            const mine = m.senderId === me.id;
            const groupStart = !prev || prev.senderId !== m.senderId || newDay || !!prev.systemText;
            const t = m.payload;
            return (
              <div key={m.id}>
                {newDay && <div className="my-3 text-center text-xs text-muted">{isToday(new Date(m.createdAt)) ? 'Hôm nay' : format(new Date(m.createdAt), 'dd/MM/yyyy')}</div>}
                {m.systemText ? (
                  <div className="my-2 text-center text-xs text-muted">{m.systemText}</div>
                ) : (
                  <div className={clsx('group flex items-end gap-2', mine ? 'justify-end' : 'justify-start', groupStart ? 'mt-3' : 'mt-0.5')}>
                    {!mine && <span className={clsx('w-8 shrink-0', !groupStart && 'invisible')}><Avatar name={byId.get(m.senderId!)?.fullName ?? '?'} userId={m.senderId} size="sm" /></span>}
                    {mine && !m.recalledAt && Date.now() - new Date(m.createdAt).getTime() < 24 * 3600000 && (
                      <button
                        className="btn-ghost min-h-8 px-1.5 text-xs opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
                        title="Thu hồi"
                        aria-label="Thu hồi tin nhắn"
                        onClick={async () => {
                          await api.post(`/chat/rooms/${roomId}/messages/${m.id}/recall`).catch((e) => toast(e.message, 'err'));
                        }}
                      >
                        <Undo2 className="size-3.5" />
                      </button>
                    )}
                    <div className={clsx('max-w-[78%] rounded-2xl px-3.5 py-2 text-[15px] shadow-sm sm:max-w-[65%]', mine ? 'rounded-br-md bg-ink text-white' : 'rounded-bl-md bg-white text-lead ring-1 ring-line')}>
                      {!mine && r.type === 'GROUP' && groupStart && <div className="mb-0.5 text-xs font-semibold text-sky">{byId.get(m.senderId!)?.fullName ?? 'Thành viên cũ'}</div>}
                      {m.recalledAt ? (
                        <span className="italic opacity-70">Tin nhắn đã được thu hồi</span>
                      ) : m.legacy || !t ? (
                        <span className="italic opacity-70">{LEGACY_TEXT}</span>
                      ) : (
                        <>
                          {t?.k && <div className={clsx(t.t && 'mb-1.5')}><TaskCard task={t.k} mine={mine} /></div>}
                          {!!t?.f?.length && <div className={clsx(t.t && 'mb-1.5')}><Attachments roomId={roomId} files={t.f} mine={mine} /></div>}
                          {t?.t && <span className="whitespace-pre-wrap break-words"><LinkedText text={t.t} mine={mine} /></span>}
                        </>
                      )}
                      <div className={clsx('mt-0.5 text-right text-[11px]', mine ? 'text-white/60' : 'text-muted')}>{format(new Date(m.createdAt), 'HH:mm')}</div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
          <div
            onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
            onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); addFiles(e.dataTransfer.files); } }}
          >
          <PendingFiles files={files} onRemove={(i) => setFiles((x) => x.filter((_, j) => j !== i))} />
          <form className="flex items-end gap-2 border-t border-line bg-white p-2.5 sm:p-3" onSubmit={(e) => { e.preventDefault(); send(); }}>
            <input ref={fileInput} type="file" multiple className="sr-only" tabIndex={-1} onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
            <button type="button" className="btn-ghost min-h-11 min-w-11 px-2.5" onClick={() => fileInput.current?.click()} disabled={sending} aria-label="Đính kèm ảnh hoặc tệp" title="Đính kèm ảnh hoặc tệp"><Paperclip className="size-5" /></button>
            <label className="sr-only" htmlFor="chat-input">Soạn tin nhắn</label>
            <textarea
              id="chat-input"
              ref={inputRef}
              rows={1}
              className="input max-h-36 min-h-11 resize-none py-2.5"
              placeholder={`Nhắn tới ${title}`}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKey}
              onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); addFiles(e.clipboardData.files); } }}
              maxLength={10000}
            />
            <button className="btn-primary min-h-11 min-w-11 px-3" disabled={sending || (!draft.trim() && !files.length)} aria-label="Gửi">{sending && files.length ? <Spinner /> : <SendHorizontal className="size-5" />}</button>
          </form>
          </div>
      </div>
      {panel === 'members' && r.type === 'GROUP' && <MembersPanel room={r} onClose={() => setPanel(null)} />}
      {panel === 'library' && <LibraryPanel roomId={roomId} members={r.members} meId={me.id} onClose={() => setPanel(null)} />}
    </div>
  );
}

/** Chữ trong tin nhắn, link thành liên kết bấm được (mở thẻ mới) */
function LinkedText({ text, mine }: { text: string; mine: boolean }) {
  return (
    <>
      {splitLinks(text).map((p, i) =>
        p.link ? (
          <a key={i} href={linkHref(p.text)} target="_blank" rel="noopener noreferrer" className={clsx('[overflow-wrap:anywhere] underline underline-offset-2', mine ? 'text-white' : 'text-sky')}>{p.text}</a>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

function MembersPanel({ room, onClose }: { room: RoomDetail; onClose: () => void }) {
  const { me } = useAuth();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const users = useQuery({ queryKey: ['directory'], queryFn: () => api.get<UserLite[]>('/users/directory'), staleTime: 60000 });
  const [adding, setAdding] = useState<string[] | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const isOwner = room.myRole === 'OWNER';
  const refresh = () => qc.invalidateQueries({ queryKey: ['chat-room', room.id] });
  const add = async () => {
    if (!adding?.length) return;
    try {
      await api.post(`/chat/rooms/${room.id}/members`, { userIds: adding });
      setAdding(null);
      refresh();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  const remove = async (m: Member) => {
    const self = m.id === me!.id;
    if (!confirm(self ? 'Rời khỏi nhóm này?' : `Mời ${m.fullName} ra khỏi nhóm?`)) return;
    try {
      await api.del(`/chat/rooms/${room.id}/members/${m.id}`);
      if (self) {
        qc.invalidateQueries({ queryKey: ['chat-rooms'] });
        nav('/chat');
      } else refresh();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  const memberIds = useMemo(() => room.members.map((m) => m.id), [room.members]);
  return (
    <aside className="absolute inset-0 z-10 flex flex-col bg-white sm:static sm:w-80 sm:border-l sm:border-line">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h3 className="font-semibold text-ink">Thành viên ({room.members.length})</h3>
        <button className="btn-ghost min-h-9 px-2" onClick={onClose} aria-label="Đóng"><X className="size-4" /></button>
      </div>
      <div className="flex gap-2 px-4 py-3">
        <button className="btn-secondary min-h-9 flex-1 text-xs" onClick={() => setAdding([])}><UserPlus className="size-4" /> Thêm</button>
        <button className="btn-secondary min-h-9 flex-1 text-xs" onClick={() => setRenaming(room.name ?? '')}><Pencil className="size-4" /> Đổi tên</button>
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {room.members.map((m) => (
          <li key={m.id} className="flex items-center gap-2.5 px-4 py-2">
            <Avatar name={m.fullName} userId={m.id} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">{m.fullName}{m.id === me?.id && ' (bạn)'}</span>
              <span className="block truncate text-xs text-muted">{m.role === 'OWNER' ? 'Trưởng nhóm' : m.position?.name ?? ''}</span>
            </span>
            {isOwner && m.id !== me?.id && <button className="btn-ghost min-h-9 px-2 text-seal" onClick={() => remove(m)} aria-label={`Mời ${m.fullName} ra khỏi nhóm`}><UserMinus className="size-4" /></button>}
          </li>
        ))}
      </ul>
      <button className="btn-ghost m-3 text-seal" onClick={() => remove(room.members.find((m) => m.id === me!.id)!)}><LogOut className="size-4" /> Rời nhóm</button>
      <Modal open={adding !== null} onClose={() => setAdding(null)} title="Thêm thành viên" footer={<><button className="btn-secondary" onClick={() => setAdding(null)}>Hủy bỏ</button><button className="btn-primary" onClick={add}>Thêm vào nhóm</button></>}>
        <UserPicker users={users.data ?? []} value={adding ?? []} onChange={setAdding} exclude={memberIds} inline />
        <p className="mt-2 text-xs text-muted">Thành viên mới đọc được tin nhắn từ lúc được thêm vào.</p>
      </Modal>
      <Modal
        open={renaming !== null}
        onClose={() => setRenaming(null)}
        title="Đổi tên nhóm"
        footer={<><button className="btn-secondary" onClick={() => setRenaming(null)}>Hủy bỏ</button><button className="btn-primary" onClick={async () => { await api.put(`/chat/rooms/${room.id}`, { name: renaming }).then(refresh, (e) => toast(e.message, 'err')); setRenaming(null); }}>Lưu</button></>}
      >
        <Field label="Tên nhóm"><input className="input" value={renaming ?? ''} onChange={(e) => setRenaming(e.target.value)} maxLength={100} /></Field>
      </Modal>
    </aside>
  );
}
