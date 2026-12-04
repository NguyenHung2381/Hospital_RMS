import { useCallback, useEffect, useState } from 'react';
import { useRealtimeUpdate } from '@/layouts/hooks/useRealtime';
import { DEFAULT_PAGE_SIZE } from '@/shared/utils/constants';
import { showToast } from '@/shared/utils/feedback';
import type { EthicsListParams, EthicsListResponse } from '../types/ethics.type';

/**
 * Danh sách phân trang + tìm kiếm + lọc năm / thiếu file của 1 danh mục Hội đồng Đạo đức
 * (quyết định, thư mời họp, quy trình hoặc giấy chứng nhận). Tự tải lại khi máy chủ báo dữ liệu đổi.
 */
export function useEthicsList<T>(fetcher: (p: EthicsListParams) => Promise<EthicsListResponse<T>>, label: string) {
	const [items, setItems] = useState<T[]>([]);
	const [total, setTotal] = useState(0);
	const [years, setYears] = useState<number[]>([]);
	const [isLoading, setIsLoading] = useState(true);
	const [search, setSearch] = useState('');
	const [debouncedSearch, setDebouncedSearch] = useState('');
	const [year, setYear] = useState('');
	const [file, setFile] = useState('');
	const [page, setPage] = useState(1);
	const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
	const [refreshKey, setRefreshKey] = useState(0);

	const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);
	useRealtimeUpdate('ethics_council', refresh);

	useEffect(() => {
		const t = setTimeout(() => setDebouncedSearch(search), 300);
		return () => clearTimeout(t);
	}, [search]);

	useEffect(() => {
		const controller = new AbortController();
		void (async () => {
			setIsLoading(true);
			try {
				const res = await fetcher({ page, limit: pageSize, search: debouncedSearch, year, file });
				if (controller.signal.aborted) return;
				setItems(res.data);
				setTotal(res.pagination.total);
				setYears(res.years ?? []);
				if (page > Math.max(1, Math.ceil(res.pagination.total / pageSize))) setPage(1);
			} catch {
				if (!controller.signal.aborted) showToast('error', `Không thể tải danh sách ${label}`);
			} finally {
				if (!controller.signal.aborted) setIsLoading(false);
			}
		})();
		return () => controller.abort();
	}, [fetcher, label, page, pageSize, debouncedSearch, year, file, refreshKey]);

	// Đổi bộ lọc → về trang 1
	const withReset =
		<V>(set: (v: V) => void) =>
		(v: V) => {
			set(v);
			setPage(1);
		};

	return {
		items,
		total,
		years,
		isLoading,
		search,
		year,
		file,
		page,
		pageSize,
		totalPages: Math.max(1, Math.ceil(total / pageSize)),
		setPage,
		setSearch: withReset(setSearch),
		setYear: withReset(setYear),
		setFile: withReset(setFile),
		setPageSize: withReset(setPageSize),
		refresh,
		/** Tham số lọc hiện tại (để xuất Excel đúng như đang xem) */
		filters: { search: debouncedSearch, year, file },
	};
}

export type EthicsList<T> = ReturnType<typeof useEthicsList<T>>;
