import { clearErrorToast, showToast } from '@/shared/utils/feedback';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiClient } from '../../../shared/api/axios';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { bulkToast, runBulk } from '../../../shared/utils/runBulk';
import {
	createTrainee,
	deleteTrainee,
	getTrainees,
	grantTraineeAccounts,
	updateTrainee,
	type GrantedTraineeAccount,
} from '../api/traineeApi';
import {
	EMPTY_FORM,
	type ModalType,
	type Trainee,
	type TraineeFormData,
	type TraineeListQuery,
} from '../types/trainee.type';
import { DEFAULT_PAGE_SIZE } from '@/shared/utils/constants';
import type { TraineeDocState } from '../api/traineeRecordApi';
import { getDepartmentOptions } from '@/features/department/api/departmentApi';

const LOAD_ERROR = 'Không thể tải danh sách học viên';

export interface SimpleItem {
	id: string;
	name: string;
}

/**
 * query: bộ lọc gửi server (loại hình, đợt/khóa, năm, trạng thái, đối tượng, khoa — xem
 * useTraineeFilters). Tìm kiếm và trạng thái hồ sơ PDF lọc tại chỗ trên danh sách đã tải.
 */
export function useTrainees(query: TraineeListQuery = {}) {
	const queryKey = JSON.stringify(query);
	const [trainees, setTrainees] = useState<Trainee[]>([]);
	const [typeCounts, setTypeCounts] = useState<Record<string, number>>({});
	const [traineeTypes, setTraineeTypes] = useState<SimpleItem[]>([]);
	const [departments, setDepartments] = useState<SimpleItem[]>([]);
	const [isLoadingData, setIsLoadingData] = useState(true);
	const [search, setSearch] = useState('');
	const [modal, setModal] = useState<ModalType>(null);
	const [editingTrainee, setEditingTrainee] = useState<Trainee | null>(null);
	const [deletingTrainee, setDeletingTrainee] = useState<Trainee | null>(null);
	// Lọc theo trạng thái hồ sơ PDF ('' = tất cả)
	const [docFilter, setDocFilter] = useState<TraineeDocState | ''>('');
	const [loading, setLoading] = useState(false);
	const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
	const [page, setPage] = useState(1);
	const [refreshKey, setRefreshKey] = useState(0);
	const [grantedAccounts, setGrantedAccounts] = useState<GrantedTraineeAccount[]>([]);
	const [granting, setGranting] = useState(false);

	const refreshData = useCallback(() => setRefreshKey((prev) => prev + 1), []);
	useRealtimeUpdate('trainee', refreshData);
	// Nộp / duyệt / xóa file hồ sơ đổi màu trạng thái ở danh sách
	useRealtimeUpdate('trainee_document', refreshData);

	// Đổi bộ lọc thì về trang 1 (làm mới do realtime thì giữ trang đang xem)
	const [pageQueryKey, setPageQueryKey] = useState(queryKey);
	if (pageQueryKey !== queryKey) {
		setPageQueryKey(queryKey);
		setPage(1);
	}

	useEffect(() => {
		let stale = false;
		void (async () => {
			setIsLoadingData(true);
			try {
				const res = await getTrainees(JSON.parse(queryKey) as TraineeListQuery);
				if (stale) return;
				setTrainees(res.data);
				setTypeCounts(res.type_counts ?? {});
				clearErrorToast(LOAD_ERROR);
			} catch {
				if (!stale) showToast('error', LOAD_ERROR);
			} finally {
				if (!stale) setIsLoadingData(false);
			}
		})();
		return () => {
			stale = true;
		};
	}, [queryKey, refreshKey]);

	useEffect(() => {
		apiClient
			.get<{ data: SimpleItem[] }>('/trainee-types?limit=0')
			.then((res) => setTraineeTypes(res.data))
			.catch(() => {});
		getDepartmentOptions<SimpleItem>().then(setDepartments)
			.catch(() => {});
	}, []);

	const filtered = useMemo(() => {
		const base = docFilter ? trainees.filter((t) => (t.doc_state ?? 'missing') === docFilter) : trainees;
		if (!search.trim()) return base;
		const q = search.toLowerCase();
		return base.filter(
			(t) =>
				t.full_name.toLowerCase().includes(q) ||
				(t.national_id ?? '').toLowerCase().includes(q) ||
				(t.phone ?? '').toLowerCase().includes(q) ||
				(t.email ?? '').toLowerCase().includes(q),
		);
	}, [trainees, search, docFilter]);

	// Số học viên theo trạng thái hồ sơ (trên toàn danh sách, chưa lọc từ khóa)
	const docCounts = useMemo(() => {
		const c: Record<TraineeDocState, number> = { done: 0, pending: 0, missing: 0 };
		for (const t of trainees) c[t.doc_state ?? 'missing'] += 1;
		return c;
	}, [trainees]);

	const totalPages = pageSize === 0 ? 1 : Math.ceil(filtered.length / pageSize);
	const safePage = Math.min(page, totalPages || 1);

	const paged = useMemo(() => {
		if (pageSize === 0) return filtered;
		const start = (safePage - 1) * pageSize;
		return filtered.slice(start, start + pageSize);
	}, [filtered, safePage, pageSize]);


	const handleSearch = useCallback((v: string) => {
		setSearch(v);
		setPage(1);
	}, []);

	const handlePageSize = useCallback((v: number) => {
		setPageSize(v);
		setPage(1);
	}, []);

	const handleAdd = useCallback(
		async (data: TraineeFormData) => {
			setLoading(true);
			try {
				const created = await createTrainee(data);
				setTrainees((prev) => [created, ...prev]);
				setModal(null);
				showToast('success', `Đã thêm "${created.full_name}"`);
			} catch (err) {
				showToast('error', err instanceof Error ? err.message : 'Thêm thất bại');
			} finally {
				setLoading(false);
			}
		},
		[],
	);

	const handleEdit = useCallback(
		async (data: TraineeFormData) => {
			if (!editingTrainee) return;
			setLoading(true);
			try {
				const updated = await updateTrainee(editingTrainee.id, data);
				setTrainees((prev) => prev.map((t) => (t.id === editingTrainee.id ? updated : t)));
				setModal(null);
				setEditingTrainee(null);
				showToast('success', `Đã cập nhật "${updated.full_name}"`);
			} catch (err) {
				showToast('error', err instanceof Error ? err.message : 'Cập nhật thất bại');
			} finally {
				setLoading(false);
			}
		},
		[editingTrainee],
	);

	const handleDelete = useCallback(async () => {
		if (!deletingTrainee) return;
		setLoading(true);
		try {
			await deleteTrainee(deletingTrainee.id);
			setTrainees((prev) => prev.filter((t) => t.id !== deletingTrainee.id));
			setModal(null);
			setDeletingTrainee(null);
			showToast('success', `Đã xóa "${deletingTrainee.full_name}"`);
		} catch (err) {
			showToast('error', err instanceof Error ? err.message : 'Xóa thất bại');
		} finally {
			setLoading(false);
		}
	}, [deletingTrainee]);

	const handleBulkDelete = useCallback(
		async (ids: string[]) => {
			if (!ids.length) return;
			setLoading(true);
			try {
				const { okIds, failedCount } = await runBulk(ids, deleteTrainee);
				setTrainees((prev) => prev.filter((t) => !okIds.has(t.id)));
				setModal(null);
				showToast(failedCount ? 'error' : 'success', bulkToast('xóa', okIds.size, failedCount, 'học viên'));
			} finally {
				setLoading(false);
			}
		},
		[],
	);

	const handleGrantAccounts = useCallback(
		async (ids: string[]) => {
			if (ids.length === 0) return;
			setGranting(true);
			try {
				const result = await grantTraineeAccounts(ids);
				if (result.credentials.length > 0) {
					const grantedIds = new Set(result.credentials.map((c) => c.trainee_id));
					setTrainees((prev) =>
						prev.map((t) => (grantedIds.has(t.id) ? { ...t, account_granted: true } : t)),
					);
					setGrantedAccounts(result.credentials);
				}
				if (result.skipped.length > 0) {
					// Gom lý do bỏ qua: "Học viên đã có tài khoản: 3; Hồ sơ học viên đã bị xóa: 1"
					const reasons = new Map<string, number>();
					for (const s of result.skipped) reasons.set(s.reason, (reasons.get(s.reason) ?? 0) + 1);
					const detail = [...reasons].map(([r, n]) => `${r}: ${n}`).join('; ');
					showToast(
						result.credentials.length > 0 ? 'success' : 'error',
						`Cấp được ${result.credentials.length} tài khoản, bỏ qua ${result.skipped.length} (${detail}).`,
					);
				} else if (result.credentials.length > 0) {
					showToast('success', `Đã cấp ${result.credentials.length} tài khoản mới.`);
				} else {
					showToast('error', 'Không có học viên nào cần cấp tài khoản.');
				}
			} catch (err) {
				showToast('error', err instanceof Error ? err.message : 'Cấp tài khoản thất bại');
			} finally {
				setGranting(false);
			}
		},
		[],
	);

	return {
		trainees,
		/** Số học viên theo loại hình (key '' = tất cả) cho tab loại hình */
		typeCounts,
		traineeTypes,
		departments,
		isLoadingData,
		search,
		modal,
		editingTrainee,
		deletingTrainee,
		docFilter,
		setDocFilter,
		docCounts,
		/** Thêm vào đầu danh sách học viên vừa tạo ở nơi khác (vd modal thêm nhanh) */
		prependTrainee: (t: Trainee) => setTrainees((prev) => [t, ...prev.filter((x) => x.id !== t.id)]),
		loading,
		pageSize,
		page,
		filtered,
		totalPages,
		safePage,
		paged,
		EMPTY_FORM,
		setModal,
		setEditingTrainee,
		setDeletingTrainee,
		setPage,
		handleSearch,
		handlePageSize,
		handleAdd,
		handleEdit,
		handleDelete,
		handleBulkDelete,
		refreshData,
		grantedAccounts,
		setGrantedAccounts,
		granting,
		handleGrantAccounts,
	};
}
