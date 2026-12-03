import { clearErrorToast, showToast } from '@/shared/utils/feedback';
import { useCallback, useEffect, useState } from 'react';
import { useRealtimeUpdate } from '@/layouts/hooks/useRealtime';
import { DEFAULT_PAGE_SIZE } from '@/shared/utils/constants';
import {
	createStaffLicense,
	deleteStaffLicense,
	getStaffLicenses,
	updateStaffLicense,
} from '../api/staffLicenseApi';
import type { StaffLicense, StaffLicenseFormData } from '../types/staffLicense.type';
import { getDepartmentOptions } from '@/features/department/api/departmentApi';
import { useDebouncedValue } from '@/shared/hooks/useDebouncedValue';
import { useAsyncAction } from '@/shared/hooks/useAsyncAction';

const LOAD_ERROR = 'Không thể tải danh sách chứng chỉ hành nghề';

type Option = { id: string; name: string };

export function useStaffLicenses() {
	const [items, setItems] = useState<StaffLicense[]>([]);
	const [total, setTotal] = useState(0);
	const [isLoadingData, setIsLoadingData] = useState(true);
	const [loadFailed, setLoadFailed] = useState(false);
	const [search, setSearch] = useState('');
	const [departmentId, setDepartmentId] = useState('');
	const [hasLicense, setHasLicense] = useState('');
	const [mentorEligible, setMentorEligible] = useState('');
	const [departments, setDepartments] = useState<Option[]>([]);
	const [page, setPage] = useState(1);
	const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
	const [refreshKey, setRefreshKey] = useState(0);
	const { loading, run } = useAsyncAction();

	const refreshData = useCallback(() => setRefreshKey((k) => k + 1), []);
	useRealtimeUpdate('staff_license', refreshData);

	useEffect(() => {
		getDepartmentOptions<Option>().then(setDepartments)
			.catch(() => {});
	}, []);

	// Gõ xong 300ms mới gọi API
	const debouncedSearch = useDebouncedValue(search);

	useEffect(() => {
		const controller = new AbortController();
		void (async () => {
			setIsLoadingData(true);
			try {
				const res = await getStaffLicenses({
					page,
					limit: pageSize,
					search: debouncedSearch,
					department_id: departmentId,
					has_license: hasLicense,
					mentor_eligible: mentorEligible,
				});
				if (controller.signal.aborted) return;
				setItems(res.data);
				setLoadFailed(false);
				clearErrorToast(LOAD_ERROR);
				setTotal(res.pagination.total);
				if (page > Math.max(1, Math.ceil(res.pagination.total / pageSize))) setPage(1);
			} catch {
				if (!controller.signal.aborted) {
					setLoadFailed(true);
					showToast('error', LOAD_ERROR);
				}
			} finally {
				if (!controller.signal.aborted) setIsLoadingData(false);
			}
		})();
		return () => controller.abort();
	}, [page, pageSize, debouncedSearch, departmentId, hasLicense, mentorEligible, refreshKey]);

	// Đổi bộ lọc → về trang 1
	const withReset =
		<T,>(set: (v: T) => void) =>
		(v: T) => {
			set(v);
			setPage(1);
		};

	const save = useCallback(
		async (form: StaffLicenseFormData, editing: StaffLicense | null) =>
			(await run(async () => {
				const saved = editing ? await updateStaffLicense(editing.id, form) : await createStaffLicense(form);
				showToast('success', `Đã lưu CCHN của "${saved.user_full_name}"`);
				refreshData();
				return true;
			}, 'Lưu thất bại')) ?? false,
		[run, refreshData],
	);

	const remove = useCallback(
		async (item: StaffLicense) => {
			await deleteStaffLicense(item.id);
			showToast('success', `Đã xóa hồ sơ CCHN của "${item.user_full_name}"`);
			refreshData();
		},
		[refreshData],
	);

	return {
		items,
		total,
		isLoadingData,
		loadFailed,
		loading,
		search,
		departmentId,
		hasLicense,
		mentorEligible,
		departments,
		page,
		pageSize,
		totalPages: Math.max(1, Math.ceil(total / pageSize)),
		setPage,
		setSearch: withReset(setSearch),
		setDepartmentId: withReset(setDepartmentId),
		setHasLicense: withReset(setHasLicense),
		setMentorEligible: withReset(setMentorEligible),
		setPageSize: withReset(setPageSize),
		refreshData,
		save,
		remove,
	};
}
