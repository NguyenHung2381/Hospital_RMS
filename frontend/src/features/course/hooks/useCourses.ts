import { clearErrorToast, showToast } from '@/shared/utils/feedback';
import { useCallback, useEffect, useState } from 'react';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { bulkToast, runBulk } from '../../../shared/utils/runBulk';
import { createCourse, deleteCourse, getCourses, updateCourse } from '../api/courseApi';
import { EMPTY_FORM, TRAINING_TYPE, type Course, type CourseFormData, type ModalType } from '../types/course.type';
import { DEFAULT_PAGE_SIZE } from '@/shared/utils/constants';

const LOAD_ERROR = 'Không thể tải danh sách khóa học';

/** Lọc theo tab loại khóa; tab "Tất cả" ('') bỏ đợt GPHN — đợt GPHN ở mục Thực hành GPHN (tab Đợt thực hành). */
export const courseTypeFilter = (trainingTypeId: string) =>
	trainingTypeId ? { training_type_id: trainingTypeId } : { exclude_training_type_id: TRAINING_TYPE.GPHN };

/** trainingTypeId: lọc theo loại khóa (tab), '' = tất cả trừ GPHN. */
export function useCourses(trainingTypeId = '') {
	// Chỉ chứa các dòng của TRANG hiện tại — server lo tìm kiếm & phân trang
	const [courses, setCourses] = useState<Course[]>([]);
	const [total, setTotal] = useState(0);
	const [isLoadingData, setIsLoadingData] = useState(true);
	const [search, setSearch] = useState('');
	const [debouncedSearch, setDebouncedSearch] = useState('');
	// '' = mọi trạng thái
	const [statusFilter, setStatusFilter] = useState('');
	const [modal, setModal] = useState<ModalType>(null);
	const [editingCourse, setEditingCourse] = useState<Course | null>(null);
	const [deletingCourse, setDeletingCourse] = useState<Course | null>(null);
	const [loading, setLoading] = useState(false);
	const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
	const [page, setPage] = useState(1);
	const [refreshKey, setRefreshKey] = useState(0);

	const refreshData = useCallback(() => setRefreshKey((prev) => prev + 1), []);
	useRealtimeUpdate('course', refreshData);

	// Debounce ô tìm kiếm 300ms rồi mới gọi API
	useEffect(() => {
		const t = setTimeout(() => setDebouncedSearch(search), 300);
		return () => clearTimeout(t);
	}, [search]);

	useEffect(() => {
		const controller = new AbortController();
		void (async () => {
			setIsLoadingData(true);
			try {
				const res = await getCourses({
					page,
					limit: pageSize,
					search: debouncedSearch || undefined,
					display_status: statusFilter || undefined,
					...courseTypeFilter(trainingTypeId),
				});
				if (controller.signal.aborted) return;
				setCourses(res.data);
				clearErrorToast(LOAD_ERROR);
				setTotal(res.pagination.total);
				const lastPage = pageSize === 0 ? 1 : Math.max(1, Math.ceil(res.pagination.total / pageSize));
				if (page > lastPage) setPage(1);
			} catch {
				if (!controller.signal.aborted) showToast('error', LOAD_ERROR);
			} finally {
				if (!controller.signal.aborted) setIsLoadingData(false);
			}
		})();
		return () => controller.abort();
	}, [page, pageSize, debouncedSearch, statusFilter, trainingTypeId, refreshKey]);

	const totalPages = pageSize === 0 ? 1 : Math.max(1, Math.ceil(total / pageSize));
	const safePage = Math.min(page, totalPages);

	const handleSearch = useCallback((v: string) => {
		setSearch(v);
		setPage(1);
	}, []);

	const handleStatusFilter = useCallback((v: string) => {
		setStatusFilter(v);
		setPage(1);
	}, []);

	const handlePageSize = useCallback((v: number) => {
		setPageSize(v);
		setPage(1);
	}, []);

	const handleAdd = useCallback(
		async (data: CourseFormData) => {
			setLoading(true);
			try {
				const created = await createCourse(data);
				setModal(null);
				showToast('success', `Đã thêm "${created.name}"`);
				created.warnings?.forEach((w) => showToast('error', w));
				refreshData();
			} catch (err) {
				showToast('error', err instanceof Error ? err.message : 'Thêm thất bại');
			} finally {
				setLoading(false);
			}
		},
		[refreshData],
	);

	const handleEdit = useCallback(
		async (data: CourseFormData) => {
			if (!editingCourse) return;
			setLoading(true);
			try {
				const updated = await updateCourse(editingCourse.id, data);
				setModal(null);
				setEditingCourse(null);
				showToast('success', `Đã cập nhật "${updated.name}"`);
				refreshData();
			} catch (err) {
				showToast('error', err instanceof Error ? err.message : 'Cập nhật thất bại');
			} finally {
				setLoading(false);
			}
		},
		[editingCourse, refreshData],
	);

	const handleDelete = useCallback(async () => {
		if (!deletingCourse) return;
		setLoading(true);
		try {
			await deleteCourse(deletingCourse.id);
			setModal(null);
			setDeletingCourse(null);
			showToast('success', `Đã xóa "${deletingCourse.name}"`);
			refreshData();
		} catch (err) {
			showToast('error', err instanceof Error ? err.message : 'Xóa thất bại');
		} finally {
			setLoading(false);
		}
	}, [deletingCourse, refreshData]);

	const handleBulkDelete = useCallback(
		async (ids: string[]) => {
			if (!ids.length) return;
			setLoading(true);
			try {
				const { okIds, failedCount, results } = await runBulk(ids, deleteCourse);
				setModal(null);
				// Kèm lý do của lỗi đầu tiên (vd khóa đã cấp giấy chứng nhận nên không xóa được)
				const firstError = results.find((r) => r.status === 'rejected');
				const reason = firstError?.reason instanceof Error ? ` — ${firstError.reason.message}` : '';
				showToast(
					failedCount ? 'error' : 'success',
					bulkToast('xóa', okIds.size, failedCount, 'khóa học') + reason,
				);
				refreshData();
			} finally {
				setLoading(false);
			}
		},
		[refreshData],
	);

	return {
		refreshData,
		courses,
		isLoadingData,
		search,
		statusFilter,
		handleStatusFilter,
		modal,
		editingCourse,
		deletingCourse,
		loading,
		pageSize,
		page,
		total,
		totalPages,
		safePage,
		paged: courses,
		EMPTY_FORM,
		setModal,
		setEditingCourse,
		setDeletingCourse,
		setPage,
		handleSearch,
		handlePageSize,
		handleAdd,
		handleEdit,
		handleDelete,
		handleBulkDelete,
	};
}
