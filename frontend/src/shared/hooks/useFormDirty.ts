import { useState } from 'react';

/**
 * Form có thay đổi so với lúc mở: so ảnh chụp JSON các giá trị ở lần render đầu (như
 * WorkflowFormModal). Dùng cho modal form gắn mới mỗi lần mở (state khởi tạo từ props):
 *
 *   const dirty = useFormDirty(form, custom);
 *   <Modal dirty={dirty} …>
 *
 * Chỉ truyền state người dùng sửa — không truyền dữ liệu nạp bất đồng bộ sau khi mở
 * (danh mục, gợi ý…), nếu không vừa mở đã bị coi là có thay đổi.
 */
export function useFormDirty(...values: unknown[]): boolean {
	const snapshot = JSON.stringify(values);
	const [initial] = useState(snapshot);
	return snapshot !== initial;
}
