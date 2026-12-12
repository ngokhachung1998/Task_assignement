import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Check, Search, Users } from 'lucide-react';
import { useMemo, useState } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { directRoom, sendMessage, type TaskRef } from '../lib/chat';
import type { UserLite } from '../lib/types';
import { Avatar, ErrorBox, Field, Modal, Spinner, UserPicker, useToast } from './ui';

interface RoomLite { id: string; type: 'DIRECT' | 'GROUP'; name: string | null; members: { id: string; fullName: string }[] }

/** Gửi nhanh một công việc vào tin nhắn: chọn cuộc trò chuyện có sẵn hoặc người nhận mới */
export function ShareTaskDialog({ task, onClose }: { task: TaskRef; onClose: () => void }) {
  const { me } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const rooms = useQuery({ queryKey: ['chat-rooms'], queryFn: () => api.get<RoomLite[]>('/chat/rooms') });
  const users = useQuery({ queryKey: ['directory'], queryFn: () => api.get<UserLite[]>('/users/directory'), staleTime: 60000 });
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [people, setPeople] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);

  const title = (r: RoomLite) => (r.type === 'GROUP' ? r.name ?? 'Nhóm' : r.members.find((m) => m.id !== me?.id)?.fullName ?? 'Trò chuyện');
  const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').toLowerCase();
  const list = useMemo(() => (rooms.data ?? []).filter((r) => norm(title(r)).includes(norm(q))), [rooms.data, q]); // eslint-disable-line
  // Người đã có cuộc trò chuyện riêng thì chọn ở danh sách trên, không lặp lại ở ô chọn người
  const directWith = new Set((rooms.data ?? []).filter((r) => r.type === 'DIRECT').flatMap((r) => r.members.map((m) => m.id)));
  const others = (users.data ?? []).filter((u) => u.id !== me?.id && !directWith.has(u.id));
  const toggle = (id: string) => setPicked((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));
  const total = picked.length + people.length;

  const send = async () => {
    if (!me || !total) return;
    setBusy(true);
    setErr(null);
    try {
      const targets = [...picked];
      for (const uid of people) targets.push(await directRoom(uid));
      const failed: string[] = [];
      for (const roomId of [...new Set(targets)]) {
        try {
          await sendMessage(roomId, { text: note.trim(), taskId: task.id });
        } catch (e) {
          const r = rooms.data?.find((x) => x.id === roomId);
          failed.push(`${r ? title(r) : 'Một cuộc trò chuyện'}: ${(e as Error).message}`);
        }
      }
      qc.invalidateQueries({ queryKey: ['chat-rooms'] });
      if (failed.length) {
        setErr(new Error(failed.join('\n')));
        return;
      }
      toast(total > 1 ? `Đã gửi công việc tới ${total} cuộc trò chuyện` : 'Đã gửi công việc vào tin nhắn');
      onClose();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Gửi công việc vào tin nhắn"
      footer={
        <>
          <button className="btn-secondary" onClick={onClose}>Hủy bỏ</button>
          <button className="btn-primary" disabled={busy || !total} onClick={send}>{busy ? 'Đang gửi…' : total > 1 ? `Gửi (${total})` : 'Gửi'}</button>
        </>
      }
    >
      <div className="mb-4 rounded-lg bg-paper px-3 py-2.5 ring-1 ring-line">
        <div className="text-xs tabular text-muted">{task.code}</div>
        <div className="font-medium text-ink">{task.title}</div>
      </div>
        <div className="space-y-4">
          <Field label="Cuộc trò chuyện">
            <div className="relative mb-2">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <input className="input min-h-9 pl-9" placeholder="Tìm theo tên" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tìm cuộc trò chuyện" />
            </div>
            <ul className="max-h-56 overflow-y-auto rounded-md border border-line" role="listbox" aria-multiselectable="true">
              {rooms.isLoading && <li className="p-3"><Spinner /></li>}
              {!rooms.isLoading && !list.length && <li className="px-3 py-2.5 text-sm text-muted">{rooms.data?.length ? 'Không tìm thấy' : 'Chưa có cuộc trò chuyện nào. Chọn người nhận ở bên dưới.'}</li>}
              {list.map((r) => {
                const on = picked.includes(r.id);
                const other = r.members.find((m) => m.id !== me?.id);
                return (
                  <li key={r.id}>
                    <button type="button" role="option" aria-selected={on} onClick={() => toggle(r.id)} className={clsx('flex w-full items-center gap-2.5 px-3 py-2 text-left cursor-pointer hover:bg-ink-50', on && 'bg-ink-50')}>
                      {r.type === 'GROUP' ? <span className="grid size-6 place-items-center rounded-full bg-ink text-white"><Users className="size-3.5" /></span> : <Avatar name={title(r)} userId={other?.id} size="sm" />}
                      <span className="min-w-0 flex-1 truncate text-sm">{title(r)}</span>
                      <span className={clsx('grid size-5 place-items-center rounded border', on ? 'border-ink bg-ink text-white' : 'border-line')} aria-hidden>{on && <Check className="size-3.5" />}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Field>
          <Field label="Hoặc gửi cho người khác" hint="Tạo cuộc trò chuyện riêng nếu chưa có">
            <UserPicker users={others} value={people} onChange={setPeople} multiple inline />
          </Field>
          <Field label="Lời nhắn (không bắt buộc)">
            <textarea className="textarea" rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ví dụ: Em xem giúp chị việc này nhé" />
          </Field>
          <p className="text-xs text-muted">Người nhận bấm vào thẻ để mở công việc. Ai không có quyền xem công việc thì chỉ thấy tên và mã.</p>
          <ErrorBox error={err} />
        </div>
    </Modal>
  );
}
