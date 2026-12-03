import { showToast } from '@/shared/utils/feedback';
import { useCrudActions } from '@/shared/hooks/useCrudActions';
import { useServerList } from '@/shared/hooks/useServerList';
import { useCallback, useState } from 'react';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { cloneRole, createRole, deleteRole, getRoles, updateRole } from '../api/roleApi';
import type { ModalType, Role, RoleFormData, RoleStats } from '../types/role.type';

const EMPTY_STATS: RoleStats = { total: 0, withUsers: 0, totalUsers: 0 };
const API = { create: createRole, update: updateRole, remove: deleteRole };

export function useRoles() {
	// Tổng quan toàn bộ vai trò (server tính, không phụ thuộc search/phân trang)
	const [stats, setStats] = useState<RoleStats>(EMPTY_STATS);
	const [permRole, setPermRole] = useState<Role | null>(null);
	// Vai trò đang được nhân bản / xem danh sách người dùng
	const [actionRole, setActionRole] = useState<Role | null>(null);
	const [permCountMap, setPermCountMap] = useState<Record<string, number>>({});

	// Chỉ chứa các dòng của TRANG hiện tại — server lo tìm kiếm & phân trang
	const list = useServerList<Role, Awaited<ReturnType<typeof getRoles>>>({
		load: (q) => getRoles(q),
		loadError: 'Không thể tải danh sách vai trò',
		onLoaded: (res) => setStats(res.stats),
	});
	const { refreshData } = list;
	useRealtimeUpdate('role', refreshData);

	const crud = useCrudActions<Role, RoleFormData, NonNullable<ModalType>>({
		api: API,
		nameOf: (r) => r.name,
		noun: 'vai trò',
		onChanged: refreshData,
	});
	const { run, setModal } = crud;

	const handleClone = useCallback(
		async (data: RoleFormData) => {
			if (!actionRole) return;
			await run(async () => {
				const created = await cloneRole(actionRole.id, data);
				setModal(null);
				setActionRole(null);
				showToast('success', `Đã nhân bản thành "${created.name}" (${created.permission_count ?? 0} quyền)`);
				refreshData();
			}, 'Nhân bản thất bại');
		},
		[run, setModal, actionRole, refreshData],
	);

	const handlePermSaved = useCallback((roleId: string, ids: string[]) => {
		setPermCountMap((prev) => ({ ...prev, [roleId]: ids.length }));
		showToast('success', 'Đã lưu phân quyền thành công');
	}, []);

	return {
		...list,
		...crud,
		roles: list.rows,
		paged: list.rows,
		setSearch: list.handleSearch,
		setPageSize: list.handlePageSize,
		editingRole: crud.editing,
		setEditingRole: crud.setEditing,
		deletingRole: crud.deleting,
		setDeletingRole: crud.setDeleting,
		permRole,
		setPermRole,
		actionRole,
		setActionRole,
		permCountMap,
		stats,
		handleClone,
		handlePermSaved,
	};
}
