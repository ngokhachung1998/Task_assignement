import { TaskStatus } from '@prisma/client';

/** Mục hàng hóa lưu trong công việc (bản chụp khi giao việc) */
export interface StoredItem {
  productId: string;
  parentProductId: string | null;
  name: string;
  model: string | null;
  unit: string;
  quantity: number;
  doneQuantity?: number;
  custom?: true;
}

export type BusinessPhase = 'done' | 'doing' | 'todo';

/**
 * Giai đoạn của công việc: Hoàn thành = đã làm; đã tiếp nhận (đang thực hiện, chờ duyệt, từ chối nghiệm thu, tạm dừng sau khi nhận) = đang làm;
 * chưa tiếp nhận (Việc cần làm, tạm dừng khi chưa nhận) = chưa làm; đã hủy không tính.
 */
export function phaseOf(status: TaskStatus, statusBeforeHold?: TaskStatus | null): BusinessPhase | null {
  switch (status) {
    case 'COMPLETED': return 'done';
    case 'IN_PROGRESS':
    case 'PENDING_APPROVAL':
    case 'REJECTED': return 'doing';
    case 'TODO': return 'todo';
    case 'ON_HOLD': return statusBeforeHold === 'TODO' ? 'todo' : 'doing';
    default: return null;
  }
}

export interface BusinessRow {
  key: string;
  productId: string | null;
  name: string;
  model: string | null;
  unit: string;
  custom: boolean;
  /** Việc hoàn thành trong kỳ + số đã xong theo báo cáo tiến độ của việc đang làm */
  done: number;
  /** Việc đã tiếp nhận: phần chưa tích tiến độ */
  doing: number;
  /** Việc chưa tiếp nhận */
  todo: number;
  total: number;
  /** Số công việc có mặt hàng này */
  tasks: number;
}
export interface BusinessMainRow extends BusinessRow {
  accessories: BusinessRow[];
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const emptyRow = (key: string, i: StoredItem): BusinessRow => ({
  key, productId: i.custom ? null : i.productId, name: i.name, model: i.model ?? null, unit: i.unit, custom: !!i.custom,
  done: 0, doing: 0, todo: 0, total: 0, tasks: 0,
});

/** Chia số lượng một mục hàng theo giai đoạn công việc */
export function split(phase: BusinessPhase, i: StoredItem) {
  const q = Math.max(0, Number(i.quantity) || 0);
  if (phase === 'done') return { done: q, doing: 0, todo: 0, q };
  if (phase === 'todo') return { done: 0, doing: 0, todo: q, q };
  const d = Math.min(q, Math.max(0, Number(i.doneQuantity) || 0));
  return { done: d, doing: q - d, todo: 0, q };
}

/**
 * Cộng số lượng hàng hóa theo đã làm / đang làm / chưa làm. Hàng trong danh mục gộp theo mã hàng; hàng ngoài danh mục gộp theo tên và đơn vị.
 * Phụ kiện gộp dưới hàng chính đi kèm trong cùng công việc.
 */
export function aggregateBusiness(tasks: { status: TaskStatus; statusBeforeHold?: TaskStatus | null; items: unknown }[]) {
  const mains = new Map<string, BusinessMainRow>();
  const accs = new Map<string, Map<string, BusinessRow>>();
  const summary = { done: 0, doing: 0, todo: 0, tasks: { done: 0, doing: 0, todo: 0 } };

  const add = (row: BusinessRow, phase: BusinessPhase, i: StoredItem) => {
    const s = split(phase, i);
    row.done += s.done;
    row.doing += s.doing;
    row.todo += s.todo;
    row.total += s.q;
    row.tasks++;
    return s;
  };

  for (const t of tasks) {
    const phase = phaseOf(t.status, t.statusBeforeHold);
    const items = Array.isArray(t.items) ? (t.items as StoredItem[]) : [];
    if (!phase || !items.length) continue;
    summary.tasks[phase]++;
    const keyOf = (i: StoredItem) => (i.custom ? `custom:${norm(i.name)}|${norm(i.unit)}` : i.productId);
    const mainKey = new Map<string, string>();
    for (const i of items.filter((x) => !x.parentProductId)) {
      const k = keyOf(i);
      mainKey.set(i.productId, k);
      const row = mains.get(k) ?? { ...emptyRow(k, i), accessories: [] };
      const s = add(row, phase, i);
      mains.set(k, row);
      summary.done += s.done;
      summary.doing += s.doing;
      summary.todo += s.todo;
    }
    for (const i of items.filter((x) => x.parentProductId)) {
      const pk = mainKey.get(i.parentProductId!);
      if (!pk) continue;
      const k = keyOf(i);
      const m = accs.get(pk) ?? new Map<string, BusinessRow>();
      const row = m.get(k) ?? emptyRow(k, i);
      add(row, phase, i);
      m.set(k, row);
      accs.set(pk, m);
    }
  }

  const byTotal = (a: BusinessRow, b: BusinessRow) => b.total - a.total || a.name.localeCompare(b.name, 'vi');
  const rows = [...mains.values()]
    .map((r) => ({ ...r, accessories: [...(accs.get(r.key)?.values() ?? [])].sort(byTotal) }))
    .sort(byTotal);
  return { summary, rows };
}
