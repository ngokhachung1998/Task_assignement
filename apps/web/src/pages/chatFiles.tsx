import clsx from 'clsx';
import { Download, Eye, File as FileIcon, FileArchive, FileImage, FileSpreadsheet, FileText, Loader2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { OfficePreview, officeKind, type OfficeKind } from '../components/OfficePreview';
import { Modal } from '../components/ui';
import { api } from '../lib/api';
import type { FileMeta } from '../lib/chat';
import { fSize as fileSize } from '../lib/format';

/** Loại ảnh hiển thị trực tiếp trong khung chat (SVG được coi là tệp thường để an toàn) */
export const PREVIEW_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
export const isPreviewable = (f: { type: string }) => PREVIEW_TYPES.includes(f.type);

/** Thu nhỏ ảnh lớn (cạnh dài tối đa 2048px) để gửi nhanh; ảnh GIF và ảnh nhỏ giữ nguyên */
async function prepareImage(file: File): Promise<{ bytes: Uint8Array; type: string; name: string; w?: number; h?: number }> {
  const original = { bytes: new Uint8Array(await file.arrayBuffer()), type: file.type, name: file.name };
  if (!isPreviewable(file)) return original;
  try {
    const bmp = await createImageBitmap(file);
    const { width: w, height: h } = bmp;
    const MAX = 2048;
    if (file.type === 'image/gif' || (Math.max(w, h) <= MAX && file.size <= 1.5 * 1024 * 1024)) {
      bmp.close();
      return { ...original, w, h };
    }
    const scale = Math.min(1, MAX / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.round(w * scale);
    c.height = Math.round(h * scale);
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.85));
    if (!blob || blob.size >= file.size) return { ...original, w, h };
    return { bytes: new Uint8Array(await blob.arrayBuffer()), type: 'image/jpeg', name: file.name.replace(/\.[^.]+$/, '') + '.jpg', w: c.width, h: c.height };
  } catch {
    return original;
  }
}

/** Tải tệp lên; trả về thông tin tệp để gửi kèm tin nhắn */
export async function uploadFile(roomId: string, file: File): Promise<FileMeta> {
  const p = await prepareImage(file);
  const fd = new FormData();
  fd.append('file', new Blob([p.bytes as BlobPart], { type: p.type || 'application/octet-stream' }), p.name || 'tep');
  const r = await api.upload<{ id: string; size: number }>(`/chat/rooms/${roomId}/attachments`, fd);
  return { id: r.id, name: p.name.slice(0, 200) || 'tep', type: (p.type || 'application/octet-stream').slice(0, 100), size: r.size, w: p.w, h: p.h };
}

// Bộ nhớ đệm tệp đã tải trong phiên làm việc
const cache = new Map<string, Promise<Blob>>();
export function fetchFile(roomId: string, f: FileMeta): Promise<Blob> {
  let p = cache.get(f.id);
  if (!p) {
    p = api
      .blob(`/chat/rooms/${roomId}/attachments/${f.id}`)
      .then((b) => new Blob([b], { type: isPreviewable(f) ? f.type : 'application/octet-stream' }));
    p.catch(() => cache.delete(f.id));
    cache.set(f.id, p);
  }
  return p;
}
export async function saveFile(roomId: string, f: FileMeta) {
  const blob = await fetchFile(roomId, f);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = f.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export function fileLabel(f: FileMeta[]) {
  if (!f.length) return '';
  const imgs = f.filter(isPreviewable).length;
  if (imgs === f.length) return imgs > 1 ? `[${imgs} ảnh]` : '[Ảnh]';
  return f.length > 1 ? `[${f.length} tệp]` : `[Tệp] ${f[0].name}`;
}

function iconFor(f: { name: string; type: string }) {
  if (f.type.startsWith('image/')) return FileImage;
  if (/\.(xlsx?|csv|ods)$/i.test(f.name)) return FileSpreadsheet;
  if (/\.(zip|rar|7z|gz|tar)$/i.test(f.name)) return FileArchive;
  if (/\.(pdf|docx?|txt|odt|pptx?)$/i.test(f.name)) return FileText;
  return FileIcon;
}

function useBlobUrl(roomId: string, f: FileMeta) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let u: string | null = null;
    let alive = true;
    fetchFile(roomId, f).then(
      (b) => {
        if (!alive) return;
        u = URL.createObjectURL(b);
        setUrl(u);
      },
      () => alive && setErr(true),
    );
    return () => {
      alive = false;
      if (u) URL.revokeObjectURL(u);
    };
  }, [roomId, f]);
  return { url, err };
}

export function ImageThumb({ roomId, f, onOpen }: { roomId: string; f: FileMeta; onOpen: (url: string) => void }) {
  const { url, err } = useBlobUrl(roomId, f);
  return (
    <button type="button" className="block aspect-square w-full overflow-hidden rounded-md bg-ink-50 cursor-zoom-in" onClick={() => url && onOpen(url)} aria-label={`Xem ảnh ${f.name}`}>
      {url ? <img src={url} alt={f.name} className="size-full object-cover" loading="lazy" /> : <span className="grid size-full place-items-center text-muted">{err ? <FileImage className="size-5" /> : <Loader2 className="size-5 animate-spin" />}</span>}
    </button>
  );
}

function ImageAttachment({ roomId, f, onOpen }: { roomId: string; f: FileMeta; onOpen: (url: string) => void }) {
  const { url, err } = useBlobUrl(roomId, f);
  const ratio = f.w && f.h ? `${f.w} / ${f.h}` : '4 / 3';
  // Ảnh dọc rất cao: thu hẹp bề ngang để chiều cao không quá 320px (giữ đúng tỉ lệ, không cắt ảnh)
  const width = f.w && f.h ? `min(260px, 60vw, ${Math.max(80, Math.round((320 * f.w) / f.h))}px)` : 'min(260px, 60vw)';
  if (err) return <FileAttachment roomId={roomId} f={f} mine={false} />;
  return (
    <button type="button" className="block max-w-full overflow-hidden rounded-xl bg-ink-50 cursor-zoom-in" style={{ aspectRatio: ratio, width }} onClick={() => url && onOpen(url)} aria-label={`Xem ảnh ${f.name}`}>
      {url ? <img src={url} alt={f.name} className="size-full object-cover" /> : <span className="grid size-full place-items-center text-muted"><Loader2 className="size-5 animate-spin" /></span>}
    </button>
  );
}

/** Thẻ tệp: Word/Excel bấm để xem trước, tệp khác bấm để tải. `meta` thay dòng phụ (dùng trong kho lưu trữ) */
export function FileAttachment({ roomId, f, mine, meta, className }: { roomId: string; f: FileMeta; mine: boolean; meta?: string; className?: string }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);
  const [view, setView] = useState<{ blob: Blob; kind: OfficeKind } | null>(null);
  const Icon = iconFor(f);
  const kind = officeKind(f.name);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(false);
    try {
      await fn();
    } catch {
      setErr(true);
    } finally {
      setBusy(false);
    }
  };
  // Word/Excel: bấm vào thẻ để xem trước; tệp khác: bấm để tải về
  const open = () => run(kind ? async () => setView({ blob: await fetchFile(roomId, f), kind }) : () => saveFile(roomId, f));
  return (
    <>
      <button
        type="button"
        className={clsx(className ?? 'w-64 max-w-full', 'flex items-center gap-2.5 rounded-xl px-3 py-2 text-left cursor-pointer', mine ? 'bg-white/10 hover:bg-white/15' : 'bg-paper ring-1 ring-line hover:bg-ink-50')}
        onClick={open}
        aria-label={kind ? `Xem trước ${f.name}` : `Tải xuống ${f.name}`}
      >
        <Icon className="size-8 shrink-0 opacity-80" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{f.name}</span>
          <span className={clsx('block text-xs', mine ? 'text-white/70' : 'text-muted')}>{err ? 'Không tải được tệp' : meta ? `${fileSize(f.size)} · ${meta}` : kind ? `${fileSize(f.size)} · Bấm để xem` : fileSize(f.size)}</span>
        </span>
        {busy ? <Loader2 className="size-4 animate-spin" /> : kind ? <Eye className="size-4 opacity-70" aria-hidden /> : <Download className="size-4 opacity-70" aria-hidden />}
      </button>
      {/* Đưa ra ngoài bong bóng tin nhắn để không kế thừa màu chữ và không kích hoạt thao tác của khung chat */}
      {view && createPortal(
        <div className="text-lead text-base" onClick={(e) => e.stopPropagation()}>
        <Modal
          open
          onClose={() => setView(null)}
          title={f.name}
          xl
          footer={<button className="btn-secondary" onClick={() => saveFile(roomId, f)}><Download className="size-4" /> Tải xuống</button>}
        >
          <OfficePreview blob={view.blob} kind={view.kind} />
        </Modal>
        </div>,
        document.body,
      )}
    </>
  );
}

export function Attachments({ roomId, files, mine }: { roomId: string; files: FileMeta[]; mine: boolean }) {
  const [open, setOpen] = useState<{ url: string; f: FileMeta } | null>(null);
  const imgs = files.filter(isPreviewable);
  const others = files.filter((f) => !isPreviewable(f));
  return (
    <div className="space-y-1.5">
      {imgs.length > 0 && (
        <div className={clsx('flex flex-wrap gap-1.5', mine ? 'justify-end' : 'justify-start')}>
          {imgs.map((f) => <ImageAttachment key={f.id} roomId={roomId} f={f} onOpen={(url) => setOpen({ url, f })} />)}
        </div>
      )}
      {others.map((f) => <FileAttachment key={f.id} roomId={roomId} f={f} mine={mine} />)}
      {open && <Lightbox url={open.url} f={open.f} roomId={roomId} onClose={() => setOpen(null)} />}
    </div>
  );
}

export function Lightbox({ url, f, roomId, onClose }: { url: string; f: FileMeta; roomId: string; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-lead/90" role="dialog" aria-modal="true" aria-label={f.name} onClick={onClose}>
      <div className="flex items-center gap-2 p-3 text-white" onClick={(e) => e.stopPropagation()}>
        <span className="min-w-0 flex-1 truncate text-sm">{f.name}</span>
        <button className="btn-ghost min-h-10 px-3 text-white hover:bg-white/10" onClick={() => saveFile(roomId, f)}><Download className="size-4" /> Tải xuống</button>
        <button className="btn-ghost min-h-10 px-2.5 text-white hover:bg-white/10" onClick={onClose} aria-label="Đóng"><X className="size-5" /></button>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-4">
        {/* Luôn co ảnh vừa màn hình (trừ thanh tiêu đề phía trên), không cắt, giữ tỉ lệ */}
        <img src={url} alt={f.name} className="max-w-full rounded-md object-contain" style={{ maxHeight: 'calc(100dvh - 6rem)' }} onClick={(e) => e.stopPropagation()} />
      </div>
    </div>
  );
}

/** Tệp đang chờ gửi trong ô soạn tin */
export function PendingFiles({ files, onRemove }: { files: File[]; onRemove: (i: number) => void }) {
  const [thumbs, setThumbs] = useState<(string | null)[]>([]);
  useEffect(() => {
    const urls = files.map((f) => (isPreviewable(f) ? URL.createObjectURL(f) : null));
    setThumbs(urls);
    return () => urls.forEach((u) => u && URL.revokeObjectURL(u));
  }, [files]);
  if (!files.length) return null;
  return (
    <ul className="flex gap-2 overflow-x-auto border-t border-line bg-paper px-3 pt-3.5 pb-1.5" aria-label="Tệp sẽ gửi">
      {files.map((f, i) => {
        const Icon = iconFor(f);
        return (
          <li key={`${f.name}-${i}`} className="relative shrink-0">
            {thumbs[i] ? (
              <img src={thumbs[i]!} alt={f.name} className="size-16 rounded-lg object-cover ring-1 ring-line" />
            ) : (
              <span className="flex h-16 w-40 items-center gap-2 rounded-lg bg-white px-2.5 ring-1 ring-line">
                <Icon className="size-6 shrink-0 text-muted" aria-hidden />
                <span className="min-w-0">
                  <span className="block truncate text-xs font-medium">{f.name}</span>
                  <span className="block text-[11px] text-muted">{fileSize(f.size)}</span>
                </span>
              </span>
            )}
            <button type="button" className="absolute -right-1.5 -top-1.5 grid size-6 place-items-center rounded-full bg-lead text-white ring-2 ring-paper cursor-pointer" onClick={() => onRemove(i)} aria-label={`Bỏ ${f.name}`}>
              <X className="size-3.5" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
