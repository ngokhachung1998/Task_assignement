import { describe, expect, it } from 'vitest';
import { applyOrder, moveKey } from './BusinessStatsPage';

const rows = (...k: string[]) => k.map((key) => ({ key }));
describe('thứ tự hàng hóa tự sắp xếp', () => {
  it('xếp theo thứ tự đã lưu, hàng mới nằm sau theo thứ tự mặc định', () => {
    expect(applyOrder(rows('a', 'b', 'c', 'd'), ['c', 'a']).map((r) => r.key)).toEqual(['c', 'a', 'b', 'd']);
    expect(applyOrder(rows('a', 'b'), undefined).map((r) => r.key)).toEqual(['a', 'b']);
  });
  it('kéo xuống và kéo lên', () => {
    expect(moveKey(['a', 'b', 'c'], 'a', 'b')).toEqual(['b', 'a', 'c']);
    expect(moveKey(['a', 'b', 'c'], 'c', 'a')).toEqual(['c', 'a', 'b']);
  });
});
