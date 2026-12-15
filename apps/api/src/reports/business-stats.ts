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

/** Hoàn thành = đã làm; đang thực hiện, chờ duyệt, bị từ chối nghiệm thu = đang làm; chưa bắt đầu, tạm dừng = sẽ làm; đã hủy không tính */
export function phaseOf(status: TaskStatus): BusinessPhase | null {
  switch (status) {
    case 'COMPLETED': return 'done';
    case 'IN_PROGRESS':
    case 'PENDING_APPROVAL':
    case 'REJECTED': return 'doing';
    case 'TODO':
    case 'ON_HOLD': return 'todo';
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
  done: number;
  doing: number;
  /** Phần đã xong (theo báo cáo tiến độ) trong số đang làm */
  doingDone: number;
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
  done: 0, doing: 0, doingDone: 0, todo: 0, total: 0, tasks: 0,
});

/**
 * Cộng số lượng hàng hóa theo giai đoạn. Hàng trong danh mục gộp theo mã hàng; hàng ngoài danh mục gộp theo tên và đơn vị.
 * Phụ kiện gộp dưới hàng chính đi kèm trong cùng công việc.
 */
export function aggregateBusiness(tasks: { status: TaskStatus; items: unknown }[]) {
  const mains = new Map<string, BusinessMainRow>();
  const accs = new Map<string, Map<string, BusinessRow>>();
  const summary = { done: 0, doing: 0, doingDone: 0, todo: 0, tasks: { done: 0, doing: 0, todo: 0 } };

  const add = (row: BusinessRow, phase: BusinessPhase, i: StoredItem) => {
    const q = Math.max(0, Number(i.quantity) || 0);
    row[phase] += q;
    row.total += q;
    if (phase === 'doing') row.doingDone += Math.min(q, Math.max(0, Number(i.doneQuantity) || 0));
    row.tasks++;
  };

  for (const t of tasks) {
    const phase = phaseOf(t.status);
    const items = Array.isArray(t.items) ? (t.items as StoredItem[]) : [];
    if (!phase || !items.length) continue;
    summary.tasks[phase]++;
    const keyOf = (i: StoredItem) => (i.custom ? `custom:${norm(i.name)}|${norm(i.unit)}` : i.productId);
    const mainKey = new Map<string, string>();
    for (const i of items.filter((x) => !x.parentProductId)) {
      const k = keyOf(i);
      mainKey.set(i.productId, k);
      const row = mains.get(k) ?? { ...emptyRow(k, i), accessories: [] };
      add(row, phase, i);
      mains.set(k, row);
      const q = Math.max(0, Number(i.quantity) || 0);
      summary[phase] += q;
      if (phase === 'doing') summary.doingDone += Math.min(q, Math.max(0, Number(i.doneQuantity) || 0));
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
