import { useCrudActions } from '@/shared/hooks/useCrudActions';
import { useServerList } from '@/shared/hooks/useServerList';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { createDepartment, deleteDepartment, getDepartments, updateDepartment } from '../api/departmentApi';
import { EMPTY_FORM, type Department, type DeptFormData, type ModalType } from '../types/department.type';

const API = { create: createDepartment, update: updateDepartment, remove: deleteDepartment };

export function useDepartments() {
	// Chỉ chứa các dòng của TRANG hiện tại — server lo tìm kiếm & phân trang
	const list = useServerList<Department>({
		load: (q) => getDepartments(q),
		loadError: 'Không thể tải danh sách khoa/phòng',
	});
	useRealtimeUpdate('department', list.refreshData);

	const crud = useCrudActions<Department, DeptFormData, NonNullable<ModalType>>({
		api: API,
		nameOf: (d) => d.name,
		noun: 'khoa/phòng',
		onChanged: list.refreshData,
	});

	return {
		...list,
		...crud,
		depts: list.rows,
		paged: list.rows,
		editingDept: crud.editing,
		setEditingDept: crud.setEditing,
		deletingDept: crud.deleting,
		setDeletingDept: crud.setDeleting,
		EMPTY_FORM,
	};
}
