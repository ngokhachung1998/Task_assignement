import { useEffect, useState } from 'react';

/**
 * Bộ thông số dùng chung cho mọi biểu đồ (Recharts).
 * Bảng màu đã kiểm tra bằng công cụ đo độ phân biệt cho người mù màu (CVD ΔE ≥ 15) và độ tương phản ≥ 3:1 trên nền trắng.
 * Chữ luôn dùng màu chữ hệ thống; màu dữ liệu chỉ nằm trên vạch, cột, đường.
 */
export const CHART = {
  done: '#1E8A5A', // hoàn thành, đúng hạn
  open: '#2563A8', // đang mở, giao mới
  late: '#C17A12', // trễ hạn, chờ duyệt
  danger: '#C2362B', // quá hạn
  neutral: '#64748B',
  plum: '#6B5B95',
  soft: '#B5BBC4',
  grid: '#EEF1F5',
  text: '#5B6675',
};

export const axisProps = {
  tick: { fontSize: 12, fill: CHART.text },
  tickLine: false,
  axisLine: false,
} as const;

export const gridProps = { stroke: CHART.grid, strokeDasharray: undefined } as const;

/** Khoảng trắng 2px giữa các đoạn cột chồng */
export const segGap = { stroke: '#fff', strokeWidth: 2 } as const;

/** Chú thích tự dựng: ô màu cạnh chữ, chữ dùng màu chữ thường */
export function ChartLegend({ items }: { items: { label: string; color: string; line?: boolean }[] }) {
  return (
    <ul className="mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-muted">
      {items.map((i) => (
        <li key={i.label} className="inline-flex items-center gap-1.5">
          <span aria-hidden className={i.line ? 'h-0.5 w-3.5 rounded-full' : 'size-2.5 rounded-sm'} style={{ background: i.color }} />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

/** Hộp gợi ý khi rê chuột/chạm vào biểu đồ */
export function ChartTooltip({ active, payload, label, unit = 'việc' }: any) {
  if (!active || !payload?.length) return null;
  const title = label ?? payload[0]?.payload?.name;
  return (
    <div className="rounded-md border border-line bg-white px-3 py-2 text-xs shadow-lg">
      {title != null && <div className="mb-1 font-medium text-lead">{title}</div>}
      <ul className="space-y-0.5">
        {payload.map((p: any) => (
          <li key={p.dataKey} className="flex items-center gap-2">
            <span aria-hidden className="size-2 rounded-sm" style={{ background: p.payload?.fill && payload.length === 1 ? p.payload.fill : p.color }} />
            <span className="text-muted">{p.name}</span>
            <span className="ml-auto pl-3 font-semibold tabular text-lead">{p.value} {unit}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export const tooltipProps = { cursor: { fill: 'rgba(31,58,95,0.05)' }, content: <ChartTooltip /> } as const;

/** true khi màn hình hẹp (điện thoại) để thu gọn trục nhãn */
export function useNarrow(bp = 640) {
  const q = `(max-width: ${bp - 1}px)`;
  const [narrow, set] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const h = () => set(m.matches);
    m.addEventListener('change', h);
    return () => m.removeEventListener('change', h);
  }, [q]);
  return narrow;
}
