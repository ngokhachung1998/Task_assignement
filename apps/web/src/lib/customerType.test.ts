import { describe, expect, it } from 'vitest';
import { typeForCustomer } from './customerType';

const types = [
  { id: 'sc', name: 'Sửa chữa/Bảo hành', isProduction: true },
  { id: 'dv', name: 'Dịch vụ', isProduction: true },
  { id: 'sx', name: 'Sản xuất', isProduction: true },
  { id: 'hc', name: 'Hành chính', isProduction: false },
];

describe('typeForCustomer', () => {
  it('giữ loại "Dịch vụ" khi chọn khách hàng có loại mặc định khác', () => {
    expect(typeForCustomer({ defaultTaskTypeId: 'sc' }, types, 'dv', true)).toBeUndefined();
  });

  it('giữ loại "Dịch vụ" khi khách hàng không có loại mặc định', () => {
    expect(typeForCustomer({ defaultTaskTypeId: null }, types, 'dv', true)).toBeUndefined();
  });

  it('mở form từ khách hàng: dùng loại mặc định của khách', () => {
    expect(typeForCustomer({ defaultTaskTypeId: 'sc' }, types, 'hc', false)).toBe('sc');
    expect(typeForCustomer({ defaultTaskTypeId: 'sc' }, types, 'dv', false)).toBe('sc');
  });

  it('không có loại mặc định: chọn loại "Sản xuất"', () => {
    expect(typeForCustomer({ defaultTaskTypeId: null }, types, 'hc', false)).toBe('sx');
  });

  it('loại hiện tại không có ô khách hàng thì vẫn đổi dù keepCurrent', () => {
    expect(typeForCustomer({ defaultTaskTypeId: 'dv' }, types, 'hc', true)).toBe('dv');
  });

  it('bỏ qua loại mặc định không còn tồn tại', () => {
    expect(typeForCustomer({ defaultTaskTypeId: 'xoa' }, types, 'hc', false)).toBeUndefined();
  });
});
