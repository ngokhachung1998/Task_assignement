type TypeLite = { id: string; name: string; isProduction?: boolean };

const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().trim();

/**
 * Loại công việc sau khi chọn khách hàng.
 * - Người dùng đang ở một loại có ô khách hàng (vd. "Dịch vụ") và tự chọn khách: giữ nguyên loại đó.
 * - Mở form từ trang khách hàng (chưa chọn loại nào có khách hàng): dùng loại mặc định của khách,
 *   nếu không có thì loại "Sản xuất" / loại đầu tiên có khách hàng.
 * Trả về undefined nếu không cần đổi.
 */
export function typeForCustomer(
  customer: { defaultTaskTypeId: string | null },
  types: TypeLite[],
  currentTypeId: string,
  keepCurrent: boolean,
): string | undefined {
  const current = types.find((t) => t.id === currentTypeId);
  if (keepCurrent && current?.isProduction) return undefined;
  const typeId = customer.defaultTaskTypeId ?? (types.find((t) => plain(t.name).includes('san xuat')) ?? types.find((t) => t.isProduction))?.id;
  if (!typeId || typeId === currentTypeId || !types.some((t) => t.id === typeId)) return undefined;
  return typeId;
}
