import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DEFAULT_PAGE_SIZE } from '../utils/constants';
import { errorMessage } from '../utils/errorMessage';
import { clearErrorToast, showToast } from '../utils/feedback';
import { useDebouncedValue } from './useDebouncedValue';

export interface ServerListQuery {
	page: number;
	limit: number;
	/** Từ khóa đã debounce; rỗng ⇒ undefined */
	search?: string;
}

interface PagedResponse<T> {
	data: T[];
	pagination: { total: number };
}

interface Options<T, R extends PagedResponse<T>> {
	/** Gọi API một trang. Có thể đọc thêm bộ lọc của hook gọi — nhớ đưa chúng vào `filters`. */
	load: (q: ServerListQuery) => Promise<R>;
	/** Câu báo lỗi khi tải hỏng (tự gỡ khi lần tải sau thành công) */
	loadError: string;
	/** Bộ lọc ngoài search / trang (giá trị đơn giản) — đổi là tải lại */
	filters?: readonly unknown[];
	/** Đọc thêm phần khác của response (vd thống kê) */
	onLoaded?: (res: R) => void;
	/** true: không toast khi tải lỗi — trang tự hiện `error` trong bảng */
	silentError?: boolean;
}

/**
 * Danh sách phân trang + tìm kiếm phía SERVER: debounce ô tìm kiếm, hủy request cũ khi đổi trang /
 * lọc, tự về trang 1 khi trang hiện tại vượt số trang. pageSize = 0 nghĩa là lấy tất cả.
 * Tải lại khi có cập nhật realtime: `useRealtimeUpdate('<thực thể>', list.refreshData)`.
 */
export function useServerList<T, R extends PagedResponse<T> = PagedResponse<T>>({ load, loadError, filters = [], onLoaded, silentError = false }: Options<T, R>) {
	const [rows, setRows] = useState<T[]>([]);
	const [total, setTotal] = useState(0);
	const [isLoadingData, setIsLoadingData] = useState(true);
	// Câu lỗi của lần tải gần nhất (null khi tải được)
	const [error, setError] = useState<string | null>(null);
	const [search, setSearch] = useState('');
	const debouncedSearch = useDebouncedValue(search);
	const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
	const [page, setPage] = useState(1);
	const [refreshKey, setRefreshKey] = useState(0);

	// load / onLoaded là closure mới mỗi lần render — giữ bản mới nhất, không đưa vào deps
	const loadRef = useRef(load);
	const onLoadedRef = useRef(onLoaded);
	useLayoutEffect(() => {
		loadRef.current = load;
		onLoadedRef.current = onLoaded;
	});
	const filtersKey = JSON.stringify(filters);

	const refreshData = useCallback(() => setRefreshKey((k) => k + 1), []);

	useEffect(() => {
		const controller = new AbortController();
		void (async () => {
			setIsLoadingData(true);
			try {
				const res = await loadRef.current({ page, limit: pageSize, search: debouncedSearch || undefined });
				if (controller.signal.aborted) return;
				setRows(res.data);
				setTotal(res.pagination.total);
				onLoadedRef.current?.(res);
				setError(null);
				clearErrorToast(loadError);
				// Trang hiện tại vượt quá số trang thực tế (vừa xóa / đổi tìm kiếm) — về trang 1
				const lastPage = pageSize === 0 ? 1 : Math.max(1, Math.ceil(res.pagination.total / pageSize));
				if (page > lastPage) setPage(1);
			} catch (err) {
				if (controller.signal.aborted) return;
				setError(errorMessage(err, loadError));
				if (!silentError) showToast('error', loadError);
			} finally {
				if (!controller.signal.aborted) setIsLoadingData(false);
			}
		})();
		return () => controller.abort();
	}, [page, pageSize, debouncedSearch, filtersKey, refreshKey, loadError, silentError]);

	const totalPages = pageSize === 0 ? 1 : Math.max(1, Math.ceil(total / pageSize));
	const safePage = Math.min(page, totalPages);

	const handleSearch = useCallback((v: string) => {
		setSearch(v);
		setPage(1);
	}, []);

	const handlePageSize = useCallback((v: number) => {
		setPageSize(v);
		setPage(1);
	}, []);

	return {
		rows,
		/** Sửa tại chỗ dòng đang hiện (vd đổi trạng thái) trước khi tải lại */
		setRows,
		total,
		isLoadingData,
		error,
		search,
		/** Từ khóa đã debounce (để gọi API phụ cùng bộ lọc, vd thống kê) */
		debouncedSearch,
		handleSearch,
		page,
		setPage,
		pageSize,
		handlePageSize,
		totalPages,
		safePage,
		refreshData,
	};
}
