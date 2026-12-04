import { showToast } from '@/shared/utils/feedback';
import { useServerList } from '@/shared/hooks/useServerList';
import { useCallback, useEffect, useState } from 'react';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import {
	createUser,
	deleteUser as deleteUserApi,
	getDepts,
	getRolesList,
	getUsers,
	resetUserPassword,
	updateUser as updateUserApi,
	type SimpleItem,
	type UpdateUserPayload,
} from '../api/userApi';
import { bulkToast, runBulk } from '../../../shared/utils/runBulk';
import type { User, UserForm } from '../types/user.type';

export interface UserListState {
	users: User[];
	refreshData: () => void;
	departments: SimpleItem[];
	roles: SimpleItem[];
	isLoadingData: boolean;
	loadError: string | null;
	search: string;
	roleFilters: string[];
	deptFilters: string[];
	pageSize: number;
	currentPage: number;
	showCreate: boolean;
	editUser: User | null;
	deleteUser: User | null;
	resetUser: User | null;
	globalStats: {
		total: number;
		active: number;
		inactive: number;
		pwdWarn: number;
	};
	totalCount: number;
	roleCounts: Record<string, number>;
	deptCounts: Record<string, number>;
	totalPages: number;

	setSearch: (v: string) => void;
	setRoleFilters: React.Dispatch<React.SetStateAction<string[]>>;
	setDeptFilters: React.Dispatch<React.SetStateAction<string[]>>;
	setPageSize: (v: number) => void;
	setCurrentPage: (v: number) => void;
	setShowCreate: (v: boolean) => void;
	setEditUser: (u: User | null) => void;
	setDeleteUser: (u: User | null) => void;
	setResetUser: (u: User | null) => void;
	getRoleName: (id: string) => string;
	getDeptName: (id?: string) => string;
	handleCreate: (form: UserForm) => Promise<void>;
	handleEdit: (form: UserForm) => Promise<void>;
	handleDelete: () => Promise<void>;
	/** Trả về mật khẩu tạm do server sinh — modal hiển thị cho quản trị 1 lần */
	handleResetPassword: () => Promise<string>;
	handleToggleActive: (id: string) => Promise<void>;
	handleBulkDelete: (ids: string[]) => Promise<void>;
	handleBulkEdit: (ids: string[], payload: UpdateUserPayload) => Promise<void>;
}

import type React from 'react';

export function useUserList(): UserListState {
	const [departments, setDepartments] = useState<SimpleItem[]>([]);
	const [roles, setRoles] = useState<SimpleItem[]>([]);
	const [roleFilters, setRoleFilters] = useState<string[]>([]);
	const [deptFilters, setDeptFilters] = useState<string[]>([]);
	const [showCreate, setShowCreate] = useState(false);
	const [editUser, setEditUser] = useState<User | null>(null);
	const [deleteUser, setDeleteUser] = useState<User | null>(null);
	const [resetUser, setResetUser] = useState<User | null>(null);
	const [globalStats, setGlobalStats] = useState({
		total: 0,
		active: 0,
		inactive: 0,
		pwdWarn: 0,
	});
	const [roleCounts, setRoleCounts] = useState<Record<string, number>>({});
	const [deptCounts, setDeptCounts] = useState<Record<string, number>>({});

	// Bảng danh sách — meta=0: server bỏ qua thống kê + facet (tải riêng ở effect bên dưới) nên
	// chuyển trang chỉ chạy đúng 1 câu SELECT. Lỗi hiện ngay trong bảng (loadError), không toast.
	const list = useServerList<User>({
		load: (q) =>
			getUsers({
				...q,
				department_id: deptFilters.join(',') || undefined,
				role_id: roleFilters.join(',') || undefined,
				meta: 0,
			}),
		loadError: 'Có lỗi xảy ra',
		filters: [roleFilters, deptFilters],
		silentError: true,
	});
	const { rows: users, setRows: setUsers, debouncedSearch } = list;
	// Tải lại cả bảng lẫn thống kê (realtime / sau khi ghi)
	const [statsKey, setStatsKey] = useState(0);
	const reloadList = list.refreshData;
	const refreshData = useCallback(() => {
		reloadList();
		setStatsKey((k) => k + 1);
	}, [reloadList]);
	useRealtimeUpdate('user', refreshData);

	// Danh mục khoa/phòng + vai trò — tải một lần
	useEffect(() => {
		void (async () => {
			try {
				const [deptsRes, rolesRes] = await Promise.all([
					getDepts(),
					getRolesList(),
				]);
				setDepartments(deptsRes.data);
				// Tài khoản học viên cấp riêng ở mục Học viên, không thuộc tài khoản
				// nội viện ⇒ bỏ vai trò Học viên khỏi tab lọc và ô chọn vai trò.
				setRoles(
					rolesRes.data.filter((r) => (r as { code?: string | null }).code !== 'trainee'),
				);
			} catch {
				// Không chặn danh sách người dùng nếu tải danh mục lỗi
			}
		})();
	}, []);

	// Thống kê tổng + facet counts — KHÔNG phụ thuộc trang. Chỉ tải lại khi đổi
	// tìm kiếm/bộ lọc hoặc có realtime update; chuyển trang không kích hoạt lại.
	useEffect(() => {
		const controller = new AbortController();
		void (async () => {
			try {
				const res = await getUsers({
					page: 1,
					limit: 1,
					search: debouncedSearch || undefined,
					department_id: deptFilters.join(',') || undefined,
					role_id: roleFilters.join(',') || undefined,
					meta: 1,
				});
				if (controller.signal.aborted) return;
				if (res.global_stats) {
					setGlobalStats({
						total: res.global_stats.total,
						active: res.global_stats.active,
						inactive: res.global_stats.inactive,
						pwdWarn: res.global_stats.pwd_warn,
					});
				}
				if (res.role_counts) setRoleCounts(res.role_counts);
				if (res.dept_counts) setDeptCounts(res.dept_counts);
			} catch {
				// Không chặn bảng nếu tải thống kê lỗi
			}
		})();
		return () => controller.abort();
	}, [debouncedSearch, roleFilters, deptFilters, statsKey]);

	const getRoleName = useCallback(
		(id: string) => roles.find((r) => r.id === id)?.name ?? '—',
		[roles],
	);
	const getDeptName = useCallback(
		(id?: string) =>
			!id ? '—' : (departments.find((d) => d.id === id)?.name ?? '—'),
		[departments],
	);

	const handleCreate = useCallback(
		async (form: UserForm): Promise<void> => {
			const newUser = await createUser({
				username: form.username,
				staff_number: form.staff_number || undefined,
				full_name: form.full_name,
				email: form.email || undefined,
				department_id: form.department_id || undefined,
				role_id: form.role_id || undefined,
				password: form.password || undefined,
			});
			setShowCreate(false);
			refreshData();
			showToast('success', `Đã cấp tài khoản cho ${newUser.full_name}`);
		},
		[refreshData],
	);

	const handleEdit = useCallback(
		async (form: UserForm): Promise<void> => {
			if (!editUser) return;
			await updateUserApi(editUser.id, {
				staff_number: form.staff_number || undefined,
				full_name: form.full_name,
				email: form.email || undefined,
				department_id: form.department_id || undefined,
				role_id: form.role_id || undefined,

				is_active: form.is_active,
			});
			if (form.password) await resetUserPassword(editUser.id, form.password);
			setEditUser(null);
			refreshData();
			showToast('success', 'Đã cập nhật thông tin tài khoản');
		},
		[editUser, refreshData],
	);

	const handleDelete = useCallback(async (): Promise<void> => {
		if (!deleteUser) return;
		await deleteUserApi(deleteUser.id);
		setDeleteUser(null);
		refreshData();
		showToast('info', `Đã xóa tài khoản ${deleteUser.full_name}`);
	}, [deleteUser, refreshData]);

	// Server đặt mật khẩu = tên đăng nhập; modal
	// giữ mở để hiển thị mật khẩu, người dùng phải đổi ở lần đăng nhập tới.
	const handleResetPassword = useCallback(async (): Promise<string> => {
		if (!resetUser) return '';
		const result = await resetUserPassword(resetUser.id);
		showToast('info', `Đã đặt lại mật khẩu của ${resetUser.full_name}`);
		return result?.temporary_password ?? '';
	}, [resetUser]);

	const handleToggleActive = useCallback(
		async (id: string) => {
			const target = users.find((u) => u.id === id);
			if (!target) return;
			const setActive = async (isActive: boolean) => {
				const updated = await updateUserApi(id, { is_active: isActive });
				setUsers((prev) => prev.map((u) => (u.id === id ? updated : u)));
				refreshData();
				return updated;
			};
			try {
				const updated = await setActive(!target.is_active);
				if (updated.is_active) {
					showToast('info', `Đã kích hoạt tài khoản ${target.full_name}`);
				} else {
					// Khóa nhầm = người dùng bị chặn đăng nhập ngay → cho hoàn tác 1 chạm
					showToast('info', `Đã khóa tài khoản ${target.full_name}`, {
						label: 'Hoàn tác',
						onClick: () => {
							setActive(true)
								.then(() => showToast('success', `Đã mở lại tài khoản ${target.full_name}`))
								.catch(() => showToast('error', 'Không thể mở lại tài khoản'));
						},
					});
				}
			} catch {
				showToast('error', 'Không thể cập nhật trạng thái');
			}
		},
		[users, setUsers, refreshData],
	);

	const handleBulkDelete = useCallback(
		async (ids: string[]): Promise<void> => {
			if (!ids.length) return;
			const { okIds, failedCount } = await runBulk(ids, deleteUserApi);
			refreshData();
			showToast(failedCount ? 'error' : 'info', bulkToast('xóa', okIds.size, failedCount, 'tài khoản'));
		},
		[refreshData],
	);

	const handleBulkEdit = useCallback(
		async (ids: string[], payload: UpdateUserPayload): Promise<void> => {
			if (!ids.length || !Object.keys(payload).length) return;
			const { okIds, failedCount } = await runBulk(ids, (id) =>
				updateUserApi(id, payload),
			);
			refreshData();
			showToast(failedCount ? 'error' : 'success', bulkToast('cập nhật', okIds.size, failedCount, 'tài khoản'));
		},
		[refreshData],
	);

	return {
		users,
		refreshData,
		departments,
		roles,
		isLoadingData: list.isLoadingData,
		loadError: list.error,
		search: list.search,
		roleFilters,
		deptFilters,
		pageSize: list.pageSize,
		currentPage: list.page,
		showCreate,
		editUser,
		deleteUser,
		resetUser,
		globalStats,
		totalCount: list.total,
		roleCounts,
		deptCounts,
		totalPages: list.totalPages,
		setSearch: list.handleSearch,
		setRoleFilters,
		setDeptFilters,
		setPageSize: list.handlePageSize,
		setCurrentPage: list.setPage,
		setShowCreate,
		setEditUser,
		setDeleteUser,
		setResetUser,
		getRoleName,
		getDeptName,
		handleCreate,
		handleEdit,
		handleDelete,
		handleResetPassword,
		handleToggleActive,
		handleBulkDelete,
		handleBulkEdit,
	};
}
