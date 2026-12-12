/** Tiện ích cho cây loại công việc 2 cấp (nhóm → loại chi tiết) */
export interface TypeLite { id: string; code: string; name: string; parentId: string | null; sortOrder: number; isActive: boolean; selectable?: boolean; departmentIds?: string[] }

const byOrder = (a: TypeLite, b: TypeLite) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'vi');

/** Sắp xếp thành [nhóm, loại con[]] theo thứ tự hiển thị */
export function typeTree<T extends TypeLite>(types: T[]): { group: T; children: T[] }[] {
  const roots = types.filter((t) => !t.parentId || !types.some((p) => p.id === t.parentId)).sort(byOrder);
  return roots.map((g) => ({ group: g, children: types.filter((t) => t.parentId === g.id).sort(byOrder) }));
}

/** Tên đầy đủ "Nhóm / Loại" */
export function typeLabel(types: TypeLite[], id: string) {
  const t = types.find((x) => x.id === id);
  if (!t) return '';
  const p = t.parentId ? types.find((x) => x.id === t.parentId) : null;
  return p ? `${p.name} / ${t.name}` : t.name;
}

/**
 * Danh sách chọn loại công việc khi giao việc: nhóm thành optgroup, chỉ chọn được loại chi tiết.
 * Loại gắn với phòng ban của người dùng được đưa lên nhóm "Hay dùng ở phòng bạn".
 */
export function TypeOptions({ types, departmentId }: { types: TypeLite[]; departmentId?: string | null }) {
  const tree = typeTree(types);
  const suggested = departmentId ? types.filter((t) => t.selectable && t.departmentIds?.includes(departmentId)) : [];
  return (
    <>
      {suggested.length > 0 && (
        <optgroup label="Hay dùng ở phòng bạn">
          {suggested.map((t) => <option key={`s-${t.id}`} value={t.id}>{typeLabel(types, t.id)}</option>)}
        </optgroup>
      )}
      {tree.map(({ group, children }) =>
        children.length ? (
          <optgroup key={group.id} label={group.name}>
            {children.filter((c) => c.selectable !== false).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </optgroup>
        ) : group.selectable !== false ? (
          <option key={group.id} value={group.id}>{group.name}</option>
        ) : null,
      )}
    </>
  );
}

/** Danh sách lọc: chọn nhóm (gồm cả loại con) hoặc từng loại chi tiết */
export function TypeFilterOptions({ types }: { types: TypeLite[] }) {
  return (
    <>
      {typeTree(types).map(({ group, children }) => [
        <option key={group.id} value={group.id}>{children.length ? `${group.name} (cả nhóm)` : group.name}</option>,
        ...children.map((c) => <option key={c.id} value={c.id}>{'    '}{c.name}</option>),
      ])}
    </>
  );
}
