/**
 * Đọc tệp Excel (.xlsx) ngay trên trình duyệt để xem trước: chỉ lấy giá trị ô, ô gộp và tên sheet.
 * Không chạy công thức, không tải tài nguyên ngoài. Module này chỉ được tải khi người dùng bấm xem.
 */
import JSZip from 'jszip';

export interface XlsxSheet {
  name: string;
  /** rows[r][c] là chuỗi hiển thị của ô; null là ô bị ô gộp che */
  rows: (string | null)[][];
  /** Ô gộp: khóa "r:c" của ô đầu → số dòng, số cột */
  spans: Map<string, { rs: number; cs: number }>;
  truncated: boolean;
}

export const MAX_ROWS = 2000;
export const MAX_COLS = 100;

const parseXml = (s: string) => new DOMParser().parseFromString(s, 'application/xml');
const all = (n: Document | Element, tag: string) => Array.from(n.getElementsByTagNameNS('*', tag));
const child = (n: Element, tag: string) => Array.from(n.children).find((c) => c.localName === tag);

/** "B12" → [11, 1] */
function ref(a: string): [number, number] {
  const m = /^([A-Z]+)(\d+)$/i.exec(a.replace(/\$/g, ''));
  if (!m) return [-1, -1];
  let c = 0;
  for (const ch of m[1].toUpperCase()) c = c * 26 + ch.charCodeAt(0) - 64;
  return [Number(m[2]) - 1, c - 1];
}

/** Ghép đường dẫn tương đối trong gói xlsx (vd. "worksheets/sheet1.xml" so với "xl/") */
function resolve(base: string, target: string) {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/').filter(Boolean);
  for (const p of target.split('/')) {
    if (p === '..') parts.pop();
    else if (p !== '.') parts.push(p);
  }
  return parts.join('/');
}

/** Bỏ phần trong ngoặc kép, [màu]/[điều kiện] và ký tự escape để nhận diện mã định dạng */
const bareFormat = (code: string) => code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '');
const BUILTIN_DATE = new Set([14, 15, 16, 17, 22, 27, 30, 36, 50, 57]);
const BUILTIN_TIME = new Set([18, 19, 20, 21, 45, 46, 47]);

type Fmt = 'date' | 'time' | 'datetime' | 'percent' | 'group' | 'general';
function classify(id: number, code?: string): Fmt {
  if (BUILTIN_DATE.has(id)) return id === 22 ? 'datetime' : 'date';
  if (BUILTIN_TIME.has(id)) return 'time';
  if (id === 9 || id === 10) return 'percent';
  if (id === 3 || id === 4 || (id >= 37 && id <= 40)) return 'group';
  if (!code) return 'general';
  const b = bareFormat(code.split(';')[0]).toLowerCase();
  const hasDate = /[dy]/.test(b) || (/m/.test(b) && !/[hs]/.test(b));
  const hasTime = /[hs]/.test(b);
  if (hasDate && hasTime) return 'datetime';
  if (hasDate) return 'date';
  if (hasTime) return 'time';
  if (b.includes('%')) return 'percent';
  if (b.includes('#,##')) return 'group';
  return 'general';
}

const pad = (n: number) => String(n).padStart(2, '0');
function formatNumber(v: number, f: Fmt, date1904: boolean): string {
  if (f === 'date' || f === 'time' || f === 'datetime') {
    const ms = Math.round((v + (date1904 ? 1462 : 0)) * 86400000) + Date.UTC(1899, 11, 30);
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return String(v);
    const day = `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
    const time = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
    return f === 'date' ? day : f === 'time' ? time : `${day} ${time}`;
  }
  const clean = Number(v.toPrecision(15));
  if (f === 'percent') return `${Number((clean * 100).toPrecision(12)).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}%`;
  if (f === 'group') return clean.toLocaleString('vi-VN', { maximumFractionDigits: 4 });
  return String(clean).replace('.', ',');
}

export async function readXlsx(data: Blob | ArrayBuffer): Promise<XlsxSheet[]> {
  const zip = await JSZip.loadAsync(data);
  const text = async (p: string) => {
    const f = zip.file(p);
    return f ? f.async('string') : null;
  };

  const wbXml = await text('xl/workbook.xml');
  if (!wbXml) throw new Error('Không đọc được nội dung tệp Excel');
  const wb = parseXml(wbXml);
  const date1904 = all(wb, 'workbookPr').some((e) => ['1', 'true'].includes(e.getAttribute('date1904') ?? ''));

  const rels = new Map<string, string>();
  const relsXml = await text('xl/_rels/workbook.xml.rels');
  if (relsXml) for (const r of all(parseXml(relsXml), 'Relationship')) rels.set(r.getAttribute('Id') ?? '', resolve('xl', r.getAttribute('Target') ?? ''));

  // Bảng chuỗi dùng chung (bỏ phần phiên âm <rPh>)
  const strings: string[] = [];
  const ssXml = await text('xl/sharedStrings.xml');
  if (ssXml) {
    for (const si of all(parseXml(ssXml), 'si')) {
      strings.push(all(si, 't').filter((t) => t.parentElement?.localName !== 'rPh').map((t) => t.textContent ?? '').join(''));
    }
  }

  // Kiểu định dạng số của từng style ô
  const fmts: Fmt[] = [];
  const stXml = await text('xl/styles.xml');
  if (stXml) {
    const st = parseXml(stXml);
    const codes = new Map(all(st, 'numFmt').map((n) => [Number(n.getAttribute('numFmtId')), n.getAttribute('formatCode') ?? '']));
    const xfs = all(st, 'cellXfs')[0];
    if (xfs) for (const xf of Array.from(xfs.children).filter((c) => c.localName === 'xf')) {
      const id = Number(xf.getAttribute('numFmtId') ?? 0);
      fmts.push(classify(id, codes.get(id)));
    }
  }

  const out: XlsxSheet[] = [];
  for (const s of all(wb, 'sheet')) {
    if (s.getAttribute('state') && s.getAttribute('state') !== 'visible') continue;
    const rid = s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ?? s.getAttribute('r:id') ?? '';
    const path = rels.get(rid);
    const xml = path ? await text(path) : null;
    const name = s.getAttribute('name') ?? `Sheet ${out.length + 1}`;
    if (!xml) {
      out.push({ name, rows: [], spans: new Map(), truncated: false });
      continue;
    }
    const doc = parseXml(xml);
    const rows: (string | null)[][] = [];
    let truncated = false;
    let maxCol = 0;
    const sheetData = all(doc, 'sheetData')[0];
    let nextRow = 0;
    for (const row of sheetData ? Array.from(sheetData.children).filter((c) => c.localName === 'row') : []) {
      const r = row.getAttribute('r') ? Number(row.getAttribute('r')) - 1 : nextRow;
      nextRow = r + 1;
      if (r >= MAX_ROWS) {
        truncated = true;
        break;
      }
      let nextCol = 0;
      for (const c of Array.from(row.children).filter((x) => x.localName === 'c')) {
        const col = c.getAttribute('r') ? ref(c.getAttribute('r')!)[1] : nextCol;
        nextCol = col + 1;
        if (col < 0) continue;
        if (col >= MAX_COLS) {
          truncated = true;
          continue;
        }
        const t = c.getAttribute('t') ?? 'n';
        const v = child(c, 'v')?.textContent ?? '';
        let val = '';
        if (t === 's') val = strings[Number(v)] ?? '';
        else if (t === 'inlineStr') val = all(c, 't').map((x) => x.textContent ?? '').join('');
        else if (t === 'b') val = v === '1' ? 'TRUE' : v === '' ? '' : 'FALSE';
        else if (t === 'str' || t === 'e' || t === 'd') val = v;
        else if (v !== '') {
          const n = Number(v);
          val = Number.isFinite(n) ? formatNumber(n, fmts[Number(c.getAttribute('s') ?? 0)] ?? 'general', date1904) : v;
        }
        if (val === '') continue;
        (rows[r] ??= [])[col] = val;
        maxCol = Math.max(maxCol, col + 1);
      }
    }

    // Ô gộp: mở rộng vùng hiển thị để bao trọn ô gộp (kể cả khi phần bị gộp không có dữ liệu)
    const merges: [number, number, number, number][] = [];
    for (const m of all(doc, 'mergeCell')) {
      const [a, b] = (m.getAttribute('ref') ?? '').split(':');
      if (!a || !b) continue;
      const [r1, c1] = ref(a);
      const [r2, c2] = ref(b);
      if (r1 < 0 || c1 < 0 || r2 < r1 || c2 < c1 || r1 >= MAX_ROWS || c1 >= MAX_COLS || !rows[r1]?.[c1]) continue;
      const m2: [number, number, number, number] = [r1, c1, Math.min(r2, MAX_ROWS - 1), Math.min(c2, MAX_COLS - 1)];
      merges.push(m2);
      maxCol = Math.max(maxCol, m2[3] + 1);
      if (rows.length <= m2[2]) rows.length = m2[2] + 1;
    }
    const spans = new Map<string, { rs: number; cs: number }>();
    const hidden = new Set<string>();
    for (const [r1, c1, r2, c2] of merges) {
      spans.set(`${r1}:${c1}`, { rs: r2 - r1 + 1, cs: c2 - c1 + 1 });
      for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (r !== r1 || c !== c1) hidden.add(`${r}:${c}`);
    }

    const grid: (string | null)[][] = [];
    for (let r = 0; r < rows.length; r++) {
      const line: (string | null)[] = [];
      for (let c = 0; c < maxCol; c++) line.push(hidden.has(`${r}:${c}`) ? null : (rows[r]?.[c] ?? ''));
      grid.push(line);
    }
    out.push({ name, rows: grid, spans, truncated });
  }
  return out;
}

