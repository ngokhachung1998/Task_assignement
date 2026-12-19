import clsx from 'clsx';
import { Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { XlsxSheet } from '../lib/xlsx';

/** Loại tệp Office xem trước được ngay trên trình duyệt (.doc/.xls đời cũ vẫn chỉ tải về) */
export type OfficeKind = 'docx' | 'xlsx';
export function officeKind(name: string): OfficeKind | null {
  const ext = name.split('.').pop()?.toLowerCase();
  return ext === 'docx' || ext === 'xlsx' ? ext : null;
}

/**
 * Hiển thị nội dung tệp Word/Excel. Thư viện đọc tệp chỉ được tải khi component này hiện ra,
 * nên các trang khác không nặng thêm. Mọi xử lý diễn ra trên máy người xem, không gửi tệp ra ngoài.
 */
export function OfficePreview({ blob, kind }: { blob: Blob; kind: OfficeKind }) {
  return kind === 'docx' ? <DocxView blob={blob} /> : <XlsxView blob={blob} />;
}

function Status({ err }: { err?: string | null }) {
  return (
    <div className="grid h-[60vh] place-items-center text-sm text-muted">
      {err ? <p className="max-w-sm text-center">{err}</p> : <span className="inline-flex items-center gap-2"><Loader2 className="size-5 animate-spin" /> Đang mở tệp…</span>}
    </div>
  );
}

const FAIL = 'Không xem trước được tệp này (có thể tệp bị hỏng hoặc có định dạng đặc biệt). Bạn hãy tải về để mở.';

/**
 * Tài liệu Word được dựng trong một iframe sandbox không cho chạy script:
 * kiểu dáng của tài liệu không ảnh hưởng giao diện app và nội dung trong tệp không thể chạy mã.
 */
function DocxView({ blob }: { blob: Blob }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');
  useEffect(() => {
    let alive = true;
    setState('loading');
    (async () => {
      try {
        const { renderAsync } = await import('docx-preview');
        const doc = frame.current?.contentDocument;
        if (!alive || !doc) return;
        doc.open();
        doc.write('<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#eef0f3}.docx-wrapper{background:#eef0f3!important;padding:16px!important}.docx-wrapper>section.docx{box-shadow:0 1px 4px rgba(0,0,0,.15);margin-bottom:16px!important}@media (max-width:640px){.docx-wrapper{padding:8px!important}}</style></head><body><div id="s"></div><div id="b"></div></body></html>');
        doc.close();
        await renderAsync(blob, doc.getElementById('b')!, doc.getElementById('s')!, {
          renderAltChunks: false,
          renderComments: false,
          renderChanges: false,
          experimental: false,
          useBase64URL: false,
        });
        if (!alive) return;
        // Chỉ giữ liên kết http(s)/mailto, mở ở tab mới; liên kết khác bị gỡ
        for (const a of Array.from(doc.querySelectorAll('a'))) {
          const href = a.getAttribute('href') ?? '';
          if (/^(https?:|mailto:)/i.test(href)) {
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
          } else if (!href.startsWith('#')) a.removeAttribute('href');
        }
        setState('ok');
      } catch {
        if (alive) setState('error');
      }
    })();
    return () => {
      alive = false;
    };
  }, [blob]);
  return (
    <>
      {state !== 'ok' && <Status err={state === 'error' ? FAIL : null} />}
      <iframe
        ref={frame}
        title="Xem trước tài liệu Word"
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        className={clsx('h-[70vh] w-full rounded border border-line bg-ink-50', state !== 'ok' && 'hidden')}
      />
    </>
  );
}

function XlsxView({ blob }: { blob: Blob }) {
  const [sheets, setSheets] = useState<XlsxSheet[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [idx, setIdx] = useState(0);
  useEffect(() => {
    let alive = true;
    setSheets(null);
    setErr(null);
    setIdx(0);
    import('../lib/xlsx')
      .then(({ readXlsx }) => readXlsx(blob))
      .then((s) => alive && setSheets(s), () => alive && setErr(FAIL));
    return () => {
      alive = false;
    };
  }, [blob]);
  if (err || !sheets) return <Status err={err} />;
  if (!sheets.length) return <Status err="Tệp Excel không có sheet nào để hiển thị." />;
  const sh = sheets[Math.min(idx, sheets.length - 1)];
  return (
    <div className="flex h-[70vh] flex-col overflow-hidden rounded border border-line">
      <div className="min-h-0 flex-1 overflow-auto bg-white">
        {sh.rows.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted">Sheet này không có dữ liệu.</p>
        ) : (
          <SheetTable sheet={sh} />
        )}
      </div>
      {sh.truncated && <p className="border-t border-line bg-amber-50 px-3 py-1.5 text-xs text-amber-800">Sheet quá lớn nên chỉ hiện 2.000 dòng và 100 cột đầu. Tải tệp về để xem đầy đủ.</p>}
      {sheets.length > 1 && (
        <div className="flex shrink-0 gap-1 overflow-x-auto border-t border-line bg-ink-50 px-2 py-1.5" role="tablist" aria-label="Các sheet">
          {sheets.map((s, i) => (
            <button
              key={i}
              role="tab"
              aria-selected={i === idx}
              onClick={() => setIdx(i)}
              className={clsx('shrink-0 rounded px-3 py-1 text-sm whitespace-nowrap cursor-pointer', i === idx ? 'bg-white font-medium text-ink shadow-sm ring-1 ring-line' : 'text-muted hover:bg-white/70')}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 0 → "A", 27 → "AB" */
function colName(i: number) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function SheetTable({ sheet }: { sheet: XlsxSheet }) {
  const cols = sheet.rows[0]?.length ?? 0;
  return (
    <table className="border-collapse text-[13px] leading-snug">
      <thead>
        <tr>
          <th className="sticky top-0 left-0 z-20 min-w-10 border border-line bg-ink-50" />
          {Array.from({ length: cols }, (_, c) => (
            <th key={c} className="sticky top-0 z-10 border border-line bg-ink-50 px-2 py-0.5 font-normal text-muted">{colName(c)}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {sheet.rows.map((row, r) => (
          <tr key={r}>
            <th className="sticky left-0 z-10 border border-line bg-ink-50 px-2 py-0.5 text-right font-normal text-muted">{r + 1}</th>
            {row.map((v, c) => {
              if (v === null) return null;
              const span = sheet.spans.get(`${r}:${c}`);
              const num = /^-?[\d.,]+%?$/.test(v);
              return (
                <td key={c} rowSpan={span?.rs} colSpan={span?.cs} className={clsx('max-w-80 border border-line px-2 py-0.5 align-top whitespace-pre-wrap break-words', num ? 'text-right tabular-nums whitespace-nowrap' : v.length > 0 && 'min-w-24')}>
                  {v}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
