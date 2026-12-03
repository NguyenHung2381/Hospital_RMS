import { useCallback, useState } from 'react';
import { errorMessage } from '../utils/errorMessage';
import { showToast } from '../utils/feedback';

/**
 * Chạy một thao tác (thêm / sửa / xóa / đọc file…) có cờ `loading`. Lỗi ⇒ câu lỗi của server (không có
 * thì `failMsg`) đi vào `onError` nếu truyền (vd `setError` của modal hiện lỗi tại chỗ), không thì toast.
 * Việc sau khi thành công (đóng modal, toast, tải lại) đặt luôn trong `task`.
 * Trả về kết quả của `task`, hoặc undefined nếu lỗi.
 *
 *   const { loading, run } = useAsyncAction();
 *   const handleDelete = () => run(async () => { await api.remove(id); showToast('success', 'Đã xóa'); refresh(); }, 'Xóa thất bại');
 *   const preview = () => run(async () => setPreview(await api.dryRun(file)), 'Đọc file thất bại', setError);
 */
export function useAsyncAction() {
	const [loading, setLoading] = useState(false);
	const run = useCallback(
		async <R>(task: () => Promise<R>, failMsg: string, onError?: (message: string) => void): Promise<R | undefined> => {
			setLoading(true);
			try {
				return await task();
			} catch (err) {
				const message = errorMessage(err, failMsg);
				if (onError) onError(message);
				else showToast('error', message);
				return undefined;
			} finally {
				setLoading(false);
			}
		},
		[],
	);
	return { loading, setLoading, run };
}
