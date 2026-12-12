import { io, Socket } from 'socket.io-client';
import { getAccessToken } from './api';

let socket: Socket | null = null;
type Handler = (data: any) => void;
const handlers = new Map<string, Set<Handler>>();

/** Đăng ký nghe một sự kiện realtime; trả về hàm hủy đăng ký */
export function subscribe(event: string, fn: Handler) {
  if (!handlers.has(event)) handlers.set(event, new Set());
  handlers.get(event)!.add(fn);
  return () => void handlers.get(event)?.delete(fn);
}

export function connectSocket(
  onNotification: (n: { title: string; unread: number; taskId?: string }) => void,
  onPresence?: (p: { online: number }) => void,
) {
  socket?.disconnect();
  socket = io({ path: '/api/socket.io', auth: (cb) => cb({ token: getAccessToken() }), transports: ['websocket', 'polling'] });
  socket.on('notification', onNotification);
  if (onPresence) socket.on('presence', onPresence);
  socket.onAny((event: string, data: unknown) => handlers.get(event)?.forEach((f) => f(data)));
  return () => {
    socket?.disconnect();
    socket = null;
  };
}
