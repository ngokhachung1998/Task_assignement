import { io, Socket } from 'socket.io-client';
import { getAccessToken } from './api';

let socket: Socket | null = null;
export function connectSocket(onNotification: (n: { title: string; unread: number; taskId?: string }) => void) {
  socket?.disconnect();
  socket = io({ path: '/api/socket.io', auth: (cb) => cb({ token: getAccessToken() }), transports: ['websocket', 'polling'] });
  socket.on('notification', onNotification);
  return () => {
    socket?.disconnect();
    socket = null;
  };
}
