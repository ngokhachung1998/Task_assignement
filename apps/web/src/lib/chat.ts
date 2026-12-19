import { api } from './api';

/** Tệp đính kèm trong tin nhắn (tệp được máy chủ mã hóa khi lưu) */
export interface FileMeta { id: string; name: string; type: string; size: number; w?: number; h?: number }
/** Công việc gửi kèm tin nhắn; người nhận bấm để mở, máy chủ vẫn kiểm tra quyền xem */
export interface TaskRef { id: string; code: string; title: string; status: string; dueAt?: string | null }
export interface ChatPayload { t: string; f?: FileMeta[]; k?: TaskRef }

export interface ChatMessage {
  id: string;
  senderId: string | null;
  systemText: string | null;
  recalledAt: string | null;
  createdAt: string;
  /** Tin nhắn cũ thời mã hóa đầu-cuối, không còn xem được */
  legacy: boolean;
  payload: ChatPayload | null;
}

export interface SendBody { text?: string; attachments?: Omit<FileMeta, 'size'>[]; taskId?: string }

/** Lấy (hoặc tạo) cuộc trò chuyện riêng với một người */
export async function directRoom(userId: string) {
  const r = await api.post<{ id: string }>('/chat/rooms', { type: 'DIRECT', memberIds: [userId] });
  return r.id;
}

export const sendMessage = (roomId: string, body: SendBody) => api.post<ChatMessage>(`/chat/rooms/${roomId}/messages`, body);

/** Xóa khóa mã hóa đầu-cuối cũ còn lưu trong trình duyệt (tính năng đã bỏ) */
export function clearLegacyChatKeys() {
  try {
    indexedDB.deleteDatabase('tms-chat');
  } catch {
    /* trình duyệt không hỗ trợ: bỏ qua */
  }
}

/** Link trong tin nhắn (http(s)://… hoặc www.…), cùng quy tắc với máy chủ */
const LINK_RE = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;
function trimLink(raw: string) {
  let url = raw.replace(/[.,;:!?'"»”’]+$/, '');
  while (/[)\]}]$/.test(url)) {
    const close = url.slice(-1);
    const open = close === ')' ? '(' : close === ']' ? '[' : '{';
    if (url.split(open).length >= url.split(close).length) break;
    url = url.slice(0, -1);
  }
  return url;
}
/** Địa chỉ mở được: thêm https:// cho link bắt đầu bằng www. */
export const linkHref = (url: string) => (/^https?:\/\//i.test(url) ? url : `https://${url}`);
/** Tách đoạn chữ thành các phần chữ thường và link */
export function splitLinks(text: string): { text: string; link?: boolean }[] {
  const out: { text: string; link?: boolean }[] = [];
  let last = 0;
  for (const m of text.matchAll(LINK_RE)) {
    const url = trimLink(m[0]);
    if (url.length <= 8) continue;
    if (m.index! > last) out.push({ text: text.slice(last, m.index) });
    out.push({ text: url, link: true });
    last = m.index! + url.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** Một mục trong kho lưu trữ (ảnh, tệp hoặc link) */
export interface LibraryItem { messageId: string; senderId: string | null; createdAt: string; file?: FileMeta; url?: string; text?: string }
export type LibraryKind = 'media' | 'file' | 'link';
