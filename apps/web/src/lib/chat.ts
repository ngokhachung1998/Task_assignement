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
