import { useCallback, useState } from 'react';

/**
 * Chọn nhiều dòng trong bảng — lưu theo id nên vẫn giữ lựa chọn khi đổi trang.
 * `pageIds` là id của các dòng đang hiển thị (dùng cho ô "chọn tất cả").
 * `resetKey` (tùy chọn): đổi giá trị thì bỏ hết lựa chọn — truyền chuỗi ghép các bộ lọc để
 * thao tác hàng loạt không dính dòng đã bị bộ lọc mới ẩn đi.
 */
export function useRowSelection(pageIds: string[], resetKey?: string) {
	const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
	// Điều chỉnh khi render (không dùng effect): bộ lọc đổi → bỏ chọn ngay trong lần vẽ này
	const [prevResetKey, setPrevResetKey] = useState(resetKey);
	if (prevResetKey !== resetKey) {
		setPrevResetKey(resetKey);
		setSelectedIds(new Set());
	}

	const allPageSelected =
		pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));
	const somePageSelected = pageIds.some((id) => selectedIds.has(id));

	const isSelected = useCallback(
		(id: string) => selectedIds.has(id),
		[selectedIds],
	);

	const toggleSelect = useCallback((id: string) => {
		setSelectedIds((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	}, []);

	const toggleSelectAll = useCallback(() => {
		setSelectedIds((prev) => {
			const allOn =
				pageIds.length > 0 && pageIds.every((id) => prev.has(id));
			const next = new Set(prev);
			for (const id of pageIds) {
				if (allOn) next.delete(id);
				else next.add(id);
			}
			return next;
		});
	}, [pageIds]);

	const clearSelection = useCallback(() => setSelectedIds(new Set()), []);

	return {
		selectedIds,
		selectedCount: selectedIds.size,
		allPageSelected,
		somePageSelected,
		isSelected,
		toggleSelect,
		toggleSelectAll,
		clearSelection,
	};
}
