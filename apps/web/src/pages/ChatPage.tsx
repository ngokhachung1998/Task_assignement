import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { format, isToday, isYesterday } from 'date-fns';
import { ArrowLeft, Lock, Paperclip, LogOut, MessageCirclePlus, Pencil, Search, SendHorizontal, ShieldCheck, Undo2, UserMinus, UserPlus, Users, X } from 'lucide-react';
import { FormEvent, KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Avatar, Empty, ErrorBox, Field, Modal, Spinner, Tabs, UserPicker, useToast } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import {
  currentKey, decryptPayload, encryptPayload, type ChatPayload, loadKey, newRoomKey, onKeyChange, publicKeys, resetKeys, roomKey, unlockWithPassword, wrapRoomKey, WrongKeyPasswordError, type RoomKey,
} from '../lib/chatCrypto';
import { subscribe } from '../lib/socket';
import { Attachments, fileLabel, PendingFiles, uploadEncrypted } from './chatFiles';
import { UserLite } from '../lib/types';

interface Member { id: string; fullName: string; department?: { name: string } | null; position?: { name: string } | null; role: 'OWNER' | 'MEMBER'; hasKey?: boolean }
interface KeyRow { roomId: string; version: number; userId: string; keyId: string; wrappedKey: string; iv: string; ephemeralPublicKey: unknown }
interface Msg { id: string; senderId: string | null; keyVersion: number | null; iv: string | null; ciphertext: string | null; systemText: string | null; recalledAt: string | null; createdAt: string }
interface RoomItem { id: string; type: 'DIRECT' | 'GROUP'; name: string | null; lastMessageAt: string; unread: number; members: Member[]; lastMessage: Msg | null; keys: KeyRow[] }
interface RoomDetail { id: string; type: 'DIRECT' | 'GROUP'; name: string | null; currentKeyVersion: number; needsRotation: boolean; myRole: 'OWNER' | 'MEMBER'; members: Member[]; keys: KeyRow[] }

const roomTitle = (r: { type: string; name: string | null; members: Member[] }, meId: string) =>
  r.type === 'GROUP' ? r.name ?? 'Nhóm' : r.members.find((m) => m.id !== meId)?.fullName ?? 'Trò chuyện';
const shortTime = (d: string) => {
  const x = new Date(d);
  return isToday(x) ? format(x, 'HH:mm') : isYesterday(x) ? 'Hôm qua' : format(x, 'dd/MM');
};

/** Giải mã một tin nhắn bằng khóa phòng tương ứng */
async function decryptMsg(roomId: string, keys: KeyRow[], m: Msg): Promise<ChatPayload | null> {
  if (m.systemText) return { t: m.systemText };
  if (m.recalledAt || !m.ciphertext || !m.iv) return null;
  const row = keys.find((k) => k.version === m.keyVersion);
  if (!row) throw new Error('NO_KEY');
  return decryptPayload(await roomKey(roomId, row), m.iv, m.ciphertext);
}

function useChatKey() {
  const { me } = useAuth();
  const [key, setKey] = useState(currentKey());
  const [checking, setChecking] = useState(!currentKey());
  useEffect(() => onKeyChange(() => setKey(currentKey())), []);
  useEffect(() => {
    if (currentKey() || !me) return void setChecking(false);
    loadKey(me.id).finally(() => setChecking(false));
  }, [me]);
  return { key, checking };
}

export function ChatPage() {
  const { roomId } = useParams();
  const { me } = useAuth();
  const { key, checking } = useChatKey();
  const qc = useQueryClient();
  const rooms = useQuery({ queryKey: ['chat-rooms'], queryFn: () => api.get<RoomItem[]>('/chat/rooms'), enabled: !!key });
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
  if (checking) return <Spinner />;
  if (!key) return <Unlock />;

  const list = (rooms.data ?? []).filter((r) => roomTitle(r, me.id).toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="card grid h-[calc(100dvh-11rem)] min-h-[420px] overflow-hidden lg:h-[calc(100dvh-8.5rem)] lg:grid-cols-[320px_1fr]">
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
        <p className="flex items-center gap-1.5 border-t border-line px-4 py-2.5 text-xs text-muted"><ShieldCheck className="size-3.5 text-jade" /> Mã hóa đầu-cuối. Quản trị viên không đọc được.</p>
      </aside>
      <section className={clsx('min-h-0', !roomId && 'hidden lg:block')}>
        {roomId ? <Conversation key={roomId} roomId={roomId} /> : <div className="grid h-full place-items-center p-6"><Empty title="Chọn một cuộc trò chuyện" hint="Hoặc bấm Mới để bắt đầu." /></div>}
      </section>
      {creating && <NewChat onClose={() => setCreating(false)} />}
    </div>
  );
}

function RoomRow({ r, active, meId }: { r: RoomItem; active: boolean; meId: string }) {
  const [preview, setPreview] = useState<string>('');
  const sender = r.lastMessage?.senderId ? (r.lastMessage.senderId === meId ? 'Bạn: ' : r.type === 'GROUP' ? `${r.members.find((m) => m.id === r.lastMessage!.senderId)?.fullName.split(' ').pop()}: ` : '') : '';
  useEffect(() => {
    const m = r.lastMessage;
    if (!m) return setPreview('Chưa có tin nhắn');
    if (m.recalledAt) return setPreview('Tin nhắn đã được thu hồi');
    decryptMsg(r.id, r.keys, m).then((p) => setPreview(p ? p.t || fileLabel(p.f ?? []) : ''), () => setPreview('Tin nhắn đã mã hóa'));
  }, [r]);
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

// ================= Mở khóa trên máy mới =================
function Unlock() {
  const { me } = useAuth();
  const [pw, setPw] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [canReset, setCanReset] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const v = await api.post<{ ok: boolean }>('/auth/verify-password', { password: pw });
      if (!v.ok) throw new Error('Mật khẩu không đúng');
      try {
        await unlockWithPassword(me!.id, pw);
      } catch (e) {
        if (!(e instanceof WrongKeyPasswordError)) throw e;
        setCanReset(true);
        throw new Error('Khóa tin nhắn được tạo bằng mật khẩu cũ (trước khi mật khẩu được cấp lại), nên không mở được bằng mật khẩu hiện tại.');
      }
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card mx-auto mt-6 max-w-md p-6">
      <span className="grid size-11 place-items-center rounded-full bg-ink-50 text-ink"><Lock className="size-5" /></span>
      <h1 className="mt-3 text-lg font-semibold text-ink">Mở khóa tin nhắn</h1>
      <p className="mt-1 text-sm text-muted">Tin nhắn được mã hóa đầu-cuối. Nhập mật khẩu đăng nhập để mở khóa trên thiết bị này. Mật khẩu không được gửi đi để giải mã; chỉ trình duyệt của bạn dùng nó.</p>
      {!window.isSecureContext && (
        <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber">Trang đang mở qua http. Tin nhắn vẫn được mã hóa, nhưng nên bật HTTPS để mật khẩu đăng nhập không bị lộ trên đường truyền.</p>
      )}
      <form onSubmit={submit} className="mt-4 space-y-3">
        <Field label="Mật khẩu đăng nhập"><input className="input" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required /></Field>
        <ErrorBox error={err} />
        <button className="btn-primary w-full" disabled={busy}>{busy ? 'Đang mở khóa…' : 'Mở khóa'}</button>
      </form>
      {canReset && (
        <div className="mt-4 rounded-md border border-amber/30 bg-amber-50 p-3 text-sm">
          <p>Bạn có thể tạo khóa mới. Thành viên khác trong các cuộc trò chuyện sẽ tự động chia sẻ lại khóa khi họ mở cuộc trò chuyện, sau đó bạn đọc lại được tin nhắn.</p>
          <button className="btn-secondary mt-2" onClick={() => resetKeys(me!.id, pw).catch(setErr)}>Tạo khóa mới</button>
        </div>
      )}
    </div>
  );
}

// ================= Tạo cuộc trò chuyện =================
async function wrapForMembers(roomK: RoomKey, userIds: string[]) {
  const pubs = await publicKeys(userIds);
  return Promise.all(pubs.map((p) => wrapRoomKey(roomK, p)));
}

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
      const k = await newRoomKey();
      const keys = await wrapForMembers(k, [me!.id, ...ids]);
      const r = await api.post<{ id: string }>('/chat/rooms', { type: tab, name: tab === 'GROUP' ? name : undefined, memberIds: ids, keys });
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
  const [texts, setTexts] = useState<Record<string, ChatPayload | null | false>>({});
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
  const [panel, setPanel] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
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

  // Giải mã những tin chưa giải mã
  useEffect(() => {
    if (!r) return;
    for (const m of msgs) {
      if (m.id in texts && texts[m.id] !== false) continue;
      decryptMsg(roomId, r.keys, m).then((t) => setTexts((x) => ({ ...x, [m.id]: t })), () => setTexts((x) => (x[m.id] === false ? x : { ...x, [m.id]: false })));
    }
  }, [msgs, r, roomId, texts]);

  // Đổi khóa phòng khi có người rời nhóm; chia sẻ khóa cho thành viên còn thiếu
  useEffect(() => {
    if (!r || !me) return;
    (async () => {
      try {
        if (r.needsRotation) {
          const k = await newRoomKey();
          const keys = await wrapForMembers(k, r.members.map((m) => m.id));
          await api.post(`/chat/rooms/${roomId}/rotate`, { version: r.currentKeyVersion + 1, keys });
          qc.invalidateQueries({ queryKey: ['chat-room', roomId] });
          return;
        }
        const reqs = await api.get<{ userId: string; keyId: string; publicKey: JsonWebKey; version: number }[]>(`/chat/rooms/${roomId}/key-requests`);
        const shareable = [];
        for (const q of reqs) {
          const mine = r.keys.find((k) => k.version === q.version);
          if (!mine || q.userId === me.id) continue;
          const k = await roomKey(roomId, mine).catch(() => null);
          if (k) shareable.push({ ...(await wrapRoomKey(k, q)), version: q.version });
        }
        if (shareable.length) await api.post(`/chat/rooms/${roomId}/keys`, { keys: shareable });
      } catch {
        /* người khác đã xử lý trước; dữ liệu sẽ được làm mới qua realtime */
      }
    })();
  }, [r, me, roomId, qc]);

  // Realtime
  useEffect(() => {
    const offs = [
      subscribe('chat:message', (d: { roomId: string; message: Msg }) => {
        if (d.roomId !== roomId) return;
        setMsgs((x) => (x.some((m) => m.id === d.message.id) ? x : [...x, d.message]));
        setTimeout(() => scrollEnd(true), 30);
        markRead();
      }),
      subscribe('chat:recall', (d: { roomId: string; messageId: string }) => {
        if (d.roomId !== roomId) return;
        setMsgs((x) => x.map((m) => (m.id === d.messageId ? { ...m, recalledAt: new Date().toISOString(), ciphertext: null, iv: null } : m)));
        setTexts((x) => ({ ...x, [d.messageId]: null }));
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

  const loadOlder = async () => {
    if (!msgs.length) return;
    const x = await api.get<Msg[]>(`/chat/rooms/${roomId}/messages`, { before: msgs[0].createdAt, limit: 50 });
    setMsgs((cur) => [...x, ...cur]);
    setHasMore(x.length === 50);
  };

  const currentRow = r?.keys.find((k) => k.version === r.currentKeyVersion);
  const send = async (retry = true): Promise<void> => {
    const text = draft.trim();
    if ((!text && !files.length) || !r || !currentRow) return;
    setSending(true);
    try {
      const k = await roomKey(roomId, currentRow);
      const metas = [];
      for (const f of files) metas.push(await uploadEncrypted(roomId, f));
      const payload: ChatPayload = metas.length ? { t: text, f: metas } : { t: text };
      const body = await encryptPayload(k, payload);
      const m = await api.post<Msg>(`/chat/rooms/${roomId}/messages`, { keyVersion: r.currentKeyVersion, ...body, attachmentIds: metas.map((x) => x.id) });
      setTexts((x) => ({ ...x, [m.id]: payload }));
      setMsgs((x) => (x.some((y) => y.id === m.id) ? x : [...x, m]));
      setDraft('');
      setFiles([]);
      setTimeout(() => scrollEnd(true), 30);
      qc.invalidateQueries({ queryKey: ['chat-rooms'] });
    } catch (e) {
      if (retry && e instanceof ApiError && e.code === 'ROTATE_REQUIRED') {
        await room.refetch();
        setSending(false);
        return;
      }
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
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-line px-3 py-2.5 sm:px-4">
          <Link to="/chat" className="btn-ghost min-h-10 px-2 lg:hidden" aria-label="Quay lại danh sách"><ArrowLeft className="size-5" /></Link>
          {r.type === 'GROUP' ? <span className="grid size-10 place-items-center rounded-full bg-ink text-white"><Users className="size-5" /></span> : <Avatar name={title} userId={other?.id} size="lg" />}
          <div className="min-w-0 flex-1">
            <h2 className="truncate font-semibold text-ink">{title}</h2>
            <p className="truncate text-xs text-muted">{r.type === 'GROUP' ? `${r.members.length} thành viên` : [other?.position?.name, other?.department?.name].filter(Boolean).join(', ')}</p>
          </div>
          {r.type === 'GROUP' && <button className="btn-ghost min-h-10 px-2.5" onClick={() => setPanel((x) => !x)} aria-expanded={panel} aria-label="Thành viên nhóm"><Users className="size-5" /></button>}
        </header>
        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto bg-paper px-3 py-4 sm:px-5" aria-live="polite">
          {hasMore && msgs.length >= 50 && <div className="mb-3 text-center"><button className="btn-secondary min-h-8 text-xs" onClick={loadOlder}>Xem tin nhắn cũ hơn</button></div>}
          <div className="mb-4 flex justify-center"><span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs text-muted ring-1 ring-line"><ShieldCheck className="size-3.5 text-jade" /> Tin nhắn được mã hóa đầu-cuối</span></div>
          {msgs.map((m, i) => {
            const prev = msgs[i - 1];
            const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
            const mine = m.senderId === me.id;
            const groupStart = !prev || prev.senderId !== m.senderId || newDay || !!prev.systemText;
            const t = texts[m.id];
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
                      ) : t === false ? (
                        <span className="inline-flex items-center gap-1 italic opacity-70"><Lock className="size-3.5" /> Chưa có khóa để đọc tin này</span>
                      ) : t === undefined ? (
                        <span className="opacity-60">…</span>
                      ) : (
                        <>
                          {!!t?.f?.length && <div className={clsx(t.t && 'mb-1.5')}><Attachments roomId={roomId} files={t.f} mine={mine} /></div>}
                          {t?.t && <span className="whitespace-pre-wrap break-words">{t.t}</span>}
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
        {currentRow ? (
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
        ) : (
          <p className="border-t border-line bg-amber-50 px-4 py-3 text-sm text-amber">Đang chờ thành viên khác chia sẻ khóa mã hóa cho bạn. Việc này diễn ra tự động khi họ mở cuộc trò chuyện.</p>
        )}
      </div>
      {panel && r.type === 'GROUP' && <MembersPanel room={r} onClose={() => setPanel(false)} />}
    </div>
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
  const current = room.keys.find((k) => k.version === room.currentKeyVersion);
  const add = async () => {
    if (!adding?.length || !current) return;
    try {
      const k = await roomKey(room.id, current);
      const keys = await wrapForMembers(k, adding);
      await api.post(`/chat/rooms/${room.id}/members`, { userIds: adding, keys });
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
              <span className="block truncate text-xs text-muted">{m.role === 'OWNER' ? 'Trưởng nhóm' : m.position?.name ?? ''}{m.hasKey === false && ' · chưa kích hoạt tin nhắn'}</span>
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
