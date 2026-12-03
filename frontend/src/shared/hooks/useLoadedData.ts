import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { clearErrorToast, showToast } from '../utils/feedback';

interface Options<T> {
	/** Gọi API lấy dữ liệu (cả danh sách — lọc / phân trang phía client) */
	load: () => Promise<T>;
	/** Giá trị trước lần tải đầu */
	initial: T;
	/** Câu báo lỗi khi tải hỏng (tự gỡ khi lần tải sau thành công) */
	loadError: string;
	/** Tham số của `load` (giá trị đơn giản) — đổi là tải lại */
	filters?: readonly unknown[];
}

/**
 * Tải dữ liệu một lần + tải lại theo yêu cầu: cờ đang tải, toast lỗi, bỏ kết quả của lượt tải cũ.
 * Tải lại khi có cập nhật realtime: `useRealtimeUpdate('<thực thể>', refreshData)`.
 */
export function useLoadedData<T>({ load, initial, loadError, filters = [] }: Options<T>) {
	const [data, setData] = useState<T>(initial);
	const [isLoadingData, setIsLoadingData] = useState(true);
	// Lần tải đầu / sau khi đổi bộ lọc bị lỗi ⇒ `data` không phải dữ liệu thật: trang hiện
	// ErrorState + "Thử lại" thay vì "Chưa có … nào". Tải lại (realtime) lỗi thì giữ bảng cũ.
	const [loadFailed, setLoadFailed] = useState(false);
	const failedRef = useRef(false);
	const [refreshKey, setRefreshKey] = useState(0);
	const refreshData = useCallback(() => setRefreshKey((k) => k + 1), []);

	// load là closure mới mỗi lần render — giữ bản mới nhất, không đưa vào deps
	const loadRef = useRef(load);
	useLayoutEffect(() => {
		loadRef.current = load;
	});
	const filtersKey = JSON.stringify(filters);

	const lastFiltersKey = useRef<string | null>(null);

	useEffect(() => {
		let alive = true;
		// Đổi bộ lọc thì hiện lại trạng thái đang tải; tải lại (realtime / sau khi ghi) thì giữ bảng cũ
		// Đang ở trạng thái lỗi ("Thử lại") cũng coi như tải mới: hiện đang tải, lỗi tiếp thì vẫn báo lỗi
		const filtersChanged = lastFiltersKey.current !== filtersKey || failedRef.current;
		lastFiltersKey.current = filtersKey;
		void (async () => {
			if (filtersChanged) setIsLoadingData(true);
			try {
				const res = await loadRef.current();
				if (!alive) return;
				setData(res);
				failedRef.current = false;
				setLoadFailed(false);
				clearErrorToast(loadError);
			} catch {
				if (!alive) return;
				showToast('error', loadError);
				if (filtersChanged) {
					failedRef.current = true;
					setLoadFailed(true);
				}
			} finally {
				if (alive) setIsLoadingData(false);
			}
		})();
		return () => {
			alive = false;
		};
	}, [refreshKey, filtersKey, loadError]);

	return { data, setData, isLoadingData, loadFailed, refreshData };
}
