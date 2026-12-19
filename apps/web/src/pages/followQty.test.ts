import { describe, expect, it } from 'vitest';
import { followQty } from './TaskFormPage';

describe('followQty', () => {
  it('phụ kiện 1 cái/bộ đổi theo số bộ', () => {
    expect(followQty(1, 1, 3)).toBe(3);
    expect(followQty(3, 3, 2)).toBe(2);
  });
  it('giữ định mức nhiều cái/bộ', () => {
    expect(followQty(4, 2, 5)).toBe(10);
  });
  it('số đã sửa lệch định mức thì giữ nguyên', () => {
    expect(followQty(3, 2, 4)).toBe(3);
  });
});
