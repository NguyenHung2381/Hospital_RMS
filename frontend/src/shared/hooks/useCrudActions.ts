import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { showToast } from '../utils/feedback';
import { bulkToast, runBulk } from '../utils/runBulk';
import { useAsyncAction } from './useAsyncAction';

interface CrudApi<T, F> {
	create: (data: F) => Promise<T>;
	/** item: bản ghi đang sửa (trước khi sửa) — cho API cần so trước/sau */
	update: (id: string, data: F, item: T) => Promise<T>;
	remove: (id: string) => Promise<unknown>;
}

interface Options<T, F> {
	api: CrudApi<T, F>;
	/** Tên hiện trong toast: Đã thêm "<tên>" */
	nameOf: (item: T) => string;
	/** Danh từ cho toast xóa hàng loạt: "Đã xóa 3 <noun>" */
	noun: string;
	/** Gọi sau mỗi lần ghi thành công (thường là tải lại danh sách) */
	onChanged: () => void;
	/** Việc thêm sau khi tạo xong (vd hiện cảnh báo server trả kèm) */
	onCreated?: (item: T) => void;
}

/**
 * Trạng thái modal + thêm / sửa / xóa / xóa hàng loạt cho trang danh mục kiểu "bảng + modal".
 * `M` là loại modal của trang ('add' | 'edit' | 'delete' | …); handler tự đóng modal, toast, gọi onChanged.
 */
export function useCrudActions<T extends { id: string }, F, M extends string = 'add' | 'edit' | 'delete'>({
	api,
	nameOf,
	noun,
	onChanged,
	onCreated,
}: Options<T, F>) {
	const [modal, setModal] = useState<M | null>(null);
	const [editing, setEditing] = useState<T | null>(null);
	const [deleting, setDeleting] = useState<T | null>(null);
	const { loading, setLoading, run } = useAsyncAction();
	const { create, update, remove } = api;
	// nameOf thường là arrow viết tại chỗ — giữ bản mới nhất, không đưa vào deps
	const nameOfRef = useRef(nameOf);
	const onCreatedRef = useRef(onCreated);
	useLayoutEffect(() => {
		nameOfRef.current = nameOf;
		onCreatedRef.current = onCreated;
	});

	const handleAdd = useCallback(
		(data: F) =>
			run(async () => {
				const created = await create(data);
				setModal(null);
				showToast('success', `Đã thêm "${nameOfRef.current(created)}"`);
				onCreatedRef.current?.(created);
				onChanged();
				return created;
			}, 'Thêm thất bại'),
		[run, create, onChanged],
	);

	const handleEdit = useCallback(
		async (data: F) => {
			if (!editing) return;
			await run(async () => {
				const updated = await update(editing.id, data, editing);
				setModal(null);
				setEditing(null);
				showToast('success', `Đã cập nhật "${nameOfRef.current(updated)}"`);
				onChanged();
			}, 'Cập nhật thất bại');
		},
		[run, update, editing, onChanged],
	);

	const handleDelete = useCallback(async () => {
		if (!deleting) return;
		await run(async () => {
			await remove(deleting.id);
			setModal(null);
			setDeleting(null);
			showToast('success', `Đã xóa "${nameOfRef.current(deleting)}"`);
			onChanged();
		}, 'Xóa thất bại');
	}, [run, remove, deleting, onChanged]);

	const handleBulkDelete = useCallback(
		async (ids: string[]) => {
			if (!ids.length) return;
			await run(async () => {
				const { okIds, failedCount, results } = await runBulk(ids, remove);
				setModal(null);
				// Kèm lý do của lỗi đầu tiên (vd bản ghi đang được dùng nên không xóa được)
				const firstError = results.find((r) => r.status === 'rejected');
				const reason = firstError?.reason instanceof Error ? ` — ${firstError.reason.message}` : '';
				showToast(failedCount ? 'error' : 'success', bulkToast('xóa', okIds.size, failedCount, noun) + reason);
				onChanged();
			}, 'Xóa thất bại');
		},
		[run, remove, noun, onChanged],
	);

	return {
		modal,
		setModal,
		editing,
		setEditing,
		deleting,
		setDeleting,
		loading,
		setLoading,
		run,
		handleAdd,
		handleEdit,
		handleDelete,
		handleBulkDelete,
	};
}
