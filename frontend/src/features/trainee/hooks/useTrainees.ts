import { showToast } from '@/shared/utils/feedback';
import { errorMessage } from '@/shared/utils/errorMessage';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { useCrudActions } from '@/shared/hooks/useCrudActions';
import { useLoadedData } from '@/shared/hooks/useLoadedData';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiClient } from '../../../shared/api/axios';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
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
import type { TraineeDocState } from '../api/traineeRecordApi';
import { getDepartmentOptions } from '@/features/department/api/departmentApi';

export interface SimpleItem {
	id: string;
	name: string;
}

const API = { create: createTrainee, update: updateTrainee, remove: deleteTrainee };
type TraineeList = Awaited<ReturnType<typeof getTrainees>>;

/** Cách xem danh sách nằm ngoài URL — nhớ lại khi quay về từ trang hồ sơ (useListViewMemory) */
export interface TraineeListView {
	search: string;
	docFilter: TraineeDocState | '';
	page: number;
	pageSize: number;
}

/**
 * query: bộ lọc gửi server (loại hình, đợt/khóa, năm, trạng thái, đối tượng, khoa — xem
 * useTraineeFilters). Tìm kiếm và trạng thái hồ sơ PDF lọc tại chỗ trên danh sách đã tải.
 * initialView: cách xem đã nhớ của mục lịch sử này (quay lại từ hồ sơ học viên).
 */
export function useTrainees(query: TraineeListQuery = {}, initialView?: TraineeListView | null) {
	const queryKey = JSON.stringify(query);
	const [traineeTypes, setTraineeTypes] = useState<SimpleItem[]>([]);
	const [departments, setDepartments] = useState<SimpleItem[]>([]);
	const [search, setSearch] = useState(initialView?.search ?? '');
	// Lọc theo trạng thái hồ sơ PDF ('' = tất cả)
	const [docFilter, setDocFilter] = useState<TraineeDocState | ''>(initialView?.docFilter ?? '');
	const [grantedAccounts, setGrantedAccounts] = useState<GrantedTraineeAccount[]>([]);
	const [granting, setGranting] = useState(false);

	const { data, setData, isLoadingData, refreshData } = useLoadedData<Pick<TraineeList, 'data' | 'type_counts'>>({
		load: () => getTrainees(JSON.parse(queryKey) as TraineeListQuery, { lite: true }),
		initial: { data: [] },
		loadError: 'Không thể tải danh sách học viên',
		filters: [queryKey],
	});
	const trainees = data.data;
	const setTrainees = useCallback(
		(update: (prev: Trainee[]) => Trainee[]) => setData((d) => ({ ...d, data: update(d.data) })),
		[setData],
	);
	useRealtimeUpdate('trainee', refreshData);
	// Nộp / duyệt / xóa file hồ sơ đổi màu trạng thái ở danh sách
	useRealtimeUpdate('trainee_document', refreshData);

	useEffect(() => {
		apiClient
			.get<{ data: SimpleItem[] }>('/trainee-types?limit=0')
			.then((res) => setTraineeTypes(res.data))
			.catch(() => {});
		getDepartmentOptions<SimpleItem>()
			.then(setDepartments)
			.catch(() => {});
	}, []);

	const crud = useCrudActions<Trainee, TraineeFormData, NonNullable<ModalType>>({
		api: API,
		nameOf: (t) => t.full_name,
		noun: 'học viên',
		onChanged: refreshData,
	});

	const filtered = useMemo(() => {
		const base = docFilter ? trainees.filter((t) => (t.doc_state ?? 'missing') === docFilter) : trainees;
		if (!search.trim()) return base;
		const q = search.toLowerCase();
		return base.filter(
			(t) =>
				t.full_name.toLowerCase().includes(q) ||
				t.id.toLowerCase().includes(q) ||
				(t.legacy_code ?? '').toLowerCase().includes(q) ||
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

	// Danh sách tải bản gọn ⇒ xuất Excel lấy bản đầy đủ (cùng bộ lọc server), giữ đúng các dòng
	// và thứ tự đang lọc tại chỗ (từ khóa, trạng thái hồ sơ)
	const getExportRows = useCallback(async () => {
		const full = await getTrainees(JSON.parse(queryKey) as TraineeListQuery);
		const byId = new Map(full.data.map((t) => [t.id, t]));
		return filtered.map((t) => byId.get(t.id) ?? t);
	}, [queryKey, filtered]);

	const { page, setPage, pageSize, handlePageSize, totalPages, safePage, paged } = useClientPaging(
		filtered,
		initialView?.pageSize,
		initialView?.page,
	);

	// Đổi bộ lọc thì về trang 1 (làm mới do realtime thì giữ trang đang xem)
	const [pageQueryKey, setPageQueryKey] = useState(queryKey);
	if (pageQueryKey !== queryKey) {
		setPageQueryKey(queryKey);
		setPage(1);
	}

	const handleSearch = useCallback(
		(v: string) => {
			setSearch(v);
			setPage(1);
		},
		[setPage],
	);

	const handleGrantAccounts = useCallback(
		async (ids: string[]) => {
			if (ids.length === 0) return;
			setGranting(true);
			try {
				const result = await grantTraineeAccounts(ids);
				if (result.credentials.length > 0) {
					const grantedIds = new Set(result.credentials.map((c) => c.trainee_id));
					setTrainees((prev) => prev.map((t) => (grantedIds.has(t.id) ? { ...t, account_granted: true } : t)));
					setGrantedAccounts(result.credentials);
				}
				// Nội viện: không cấp tài khoản học viên — dùng tài khoản nhân viên (vừa gắn hoặc gắn sẵn)
				const staff = result.staff_accounts ?? [];
				const linked = new Map(staff.filter((s) => s.newly_linked).map((s) => [s.trainee_id, s]));
				if (linked.size > 0)
					setTrainees((prev) =>
						prev.map((t) => {
							const s = linked.get(t.id);
							return s ? { ...t, staff_user_id: s.user_id, staff_username: s.username } : t;
						}),
					);
				const staffNote =
					staff.length > 0
						? ` ${staff.length} học viên nội viện dùng tài khoản nhân viên${linked.size > 0 ? ` (vừa gắn ${linked.size})` : ''}, không cấp tài khoản học viên.`
						: '';
				const ok = result.credentials.length > 0 || staff.length > 0;
				if (result.skipped.length > 0) {
					// Gom lý do bỏ qua: "Học viên đã có tài khoản: 3; Hồ sơ học viên đã bị xóa: 1"
					const reasons = new Map<string, number>();
					for (const s of result.skipped) reasons.set(s.reason, (reasons.get(s.reason) ?? 0) + 1);
					const detail = [...reasons].map(([r, n]) => `${r}: ${n}`).join('; ');
					showToast(
						ok ? 'success' : 'error',
						`Cấp được ${result.credentials.length} tài khoản, bỏ qua ${result.skipped.length} (${detail}).${staffNote}`,
					);
				} else if (result.credentials.length > 0) {
					showToast('success', `Đã cấp ${result.credentials.length} tài khoản mới.${staffNote}`);
				} else if (staff.length > 0) {
					showToast('success', staffNote.trim());
				} else {
					showToast('error', 'Không có học viên nào cần cấp tài khoản.');
				}
			} catch (err) {
				showToast('error', errorMessage(err, 'Cấp tài khoản thất bại'));
			} finally {
				setGranting(false);
			}
		},
		[setTrainees],
	);

	return {
		...crud,
		trainees,
		/** Số học viên theo loại hình (key '' = tất cả) cho tab loại hình */
		typeCounts: data.type_counts ?? {},
		traineeTypes,
		departments,
		isLoadingData,
		search,
		editingTrainee: crud.editing,
		setEditingTrainee: crud.setEditing,
		deletingTrainee: crud.deleting,
		setDeletingTrainee: crud.setDeleting,
		docFilter,
		setDocFilter,
		docCounts,
		getExportRows,
		/** Thêm vào đầu danh sách học viên vừa tạo ở nơi khác (vd modal thêm nhanh) */
		prependTrainee: (t: Trainee) => setTrainees((prev) => [t, ...prev.filter((x) => x.id !== t.id)]),
		pageSize,
		page,
		filtered,
		totalPages,
		safePage,
		paged,
		EMPTY_FORM,
		setPage,
		handleSearch,
		handlePageSize,
		refreshData,
		grantedAccounts,
		setGrantedAccounts,
		granting,
		handleGrantAccounts,
	};
}
