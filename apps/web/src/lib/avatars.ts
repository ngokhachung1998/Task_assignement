import { useQuery } from '@tanstack/react-query';
import { api } from './api';

/** Bản đồ { userId: phiên bản ảnh } của những người đã đặt ảnh đại diện. Cập nhật realtime qua sự kiện "avatar". */
export const AVATARS_KEY = ['avatars'] as const;
export function useAvatars() {
  return useQuery({ queryKey: AVATARS_KEY, queryFn: () => api.get<Record<string, number>>('/avatars'), staleTime: 10 * 60_000 });
}
export const avatarUrl = (userId: string, version: number) => `/api/v1/avatars/${userId}?v=${version}`;

/** Cắt giữa và thu nhỏ ảnh thành hình vuông 256px (JPEG) trước khi tải lên, để ảnh nhẹ và hiện nhanh */
export async function squareImage(file: File, size = 256): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Không đọc được ảnh. Hãy chọn tệp PNG, JPG hoặc WEBP.'));
      i.src = url;
    });
    const s = Math.min(img.naturalWidth, img.naturalHeight);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
    return await new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('Không xử lý được ảnh'))), 'image/jpeg', 0.88));
  } finally {
    URL.revokeObjectURL(url);
  }
}
