import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { clearErrorToast, showToast } from '@/shared/utils/feedback';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { bulkToast, runBulk } from '../../../shared/utils/runBulk';
import { deleteLesson, getAllLessons, getTrainingPrograms } from '../api/trainingProgramApi';
import type { Lesson, TrainingProgram } from '../types/trainingProgram.type';

const LOAD_ERROR = 'Không thể tải danh sách bài học';

export function useLessons() {
	const [lessons, setLessons] = useState<Lesson[]>([]);
	const [programs, setPrograms] = useState<TrainingProgram[]>([]);
	const [isLoadingData, setIsLoadingData] = useState(true);
	const [search, setSearch] = useState('');
	/** '' = tất cả, 'none' = chưa thuộc chương trình nào, còn lại = id chương trình */
	const [programFilter, setProgramFilter] = useState('');
	const [statusFilter, setStatusFilter] = useState<'' | 'active' | 'inactive'>('');
	const [formModal, setFormModal] = useState<{ mode: 'add' | 'edit'; lesson?: Lesson } | null>(null);
	const [deletingLesson, setDeletingLesson] = useState<Lesson | null>(null);
	const [loading, setLoading] = useState(false);
	const [refreshKey, setRefreshKey] = useState(0);

	const refreshData = useCallback(() => setRefreshKey((prev) => prev + 1), []);
	useRealtimeUpdate('program_lesson', refreshData);

	const load = useCallback(() => {
		return getAllLessons()
			.then((data) => {
				setLessons(data);
				clearErrorToast(LOAD_ERROR);
			})
			.catch(() => showToast('error', LOAD_ERROR))
			.finally(() => setIsLoadingData(false));
	}, []);

	useEffect(() => {
		load();
	}, [load, refreshKey]);

	useEffect(() => {
		getTrainingPrograms()
			.then((res) => setPrograms(res.data))
			.catch(() => {});
	}, []);

	const filtered = useMemo(() => {
		const q = search.trim().toLowerCase();
		return lessons.filter((l) => {
			const ids = l.program_ids ? l.program_ids.split(',') : [];
			return (
				(!q || l.title.toLowerCase().includes(q) || (l.code ?? '').toLowerCase().includes(q)) &&
				(!programFilter || (programFilter === 'none' ? ids.length === 0 : ids.includes(programFilter))) &&
				(!statusFilter || l.is_active === (statusFilter === 'active'))
			);
		});
	}, [lessons, search, programFilter, statusFilter]);
	const hasFilter = !!(search || programFilter || statusFilter);
	const unusedCount = useMemo(() => lessons.filter((l) => !l.program_ids).length, [lessons]);

	const { page, setPage, pageSize, handlePageSize, totalPages, safePage, paged } =
		useClientPaging(filtered);

	const handleSearch = useCallback((v: string) => {
		setSearch(v);
		setPage(1);
	}, [setPage]);


	const handleProgramFilter = useCallback(
		(v: string) => {
			setProgramFilter(v);
			setPage(1);
		},
		[setPage],
	);
	const handleStatusFilter = useCallback(
		(v: '' | 'active' | 'inactive') => {
			setStatusFilter(v);
			setPage(1);
		},
		[setPage],
	);
	const clearFilters = useCallback(() => {
		setSearch('');
		setProgramFilter('');
		setStatusFilter('');
		setPage(1);
	}, [setPage]);

	const handleDelete = useCallback(async () => {
		if (!deletingLesson) return;
		setLoading(true);
		try {
			await deleteLesson(deletingLesson.id);
			setDeletingLesson(null);
			showToast('success', `Đã xóa "${deletingLesson.title}"`);
			await load();
		} catch (err) {
			showToast('error', err instanceof Error ? err.message : 'Xóa thất bại');
		} finally {
			setLoading(false);
		}
	}, [deletingLesson, load]);

	const handleBulkDelete = useCallback(
		async (ids: string[]) => {
			if (!ids.length) return;
			setLoading(true);
			try {
				const { okIds, failedCount } = await runBulk(ids, deleteLesson);
				showToast(failedCount ? 'error' : 'success', bulkToast('xóa', okIds.size, failedCount, 'bài học'));
				await load();
			} finally {
				setLoading(false);
			}
		},
		[load],
	);

	return {
		lessons,
		refreshData,
		programs,
		isLoadingData,
		search,
		programFilter,
		statusFilter,
		hasFilter,
		unusedCount,
		handleProgramFilter,
		handleStatusFilter,
		clearFilters,
		formModal,
		deletingLesson,
		loading,
		pageSize,
		page,
		filtered,
		totalPages,
		safePage,
		paged,
		setFormModal,
		setDeletingLesson,
		setPage,
		handleSearch,
		handlePageSize,
		handleDelete,
		handleBulkDelete,
		reload: load,
	};
}
