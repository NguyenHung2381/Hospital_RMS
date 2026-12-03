import { useCrudActions } from '@/shared/hooks/useCrudActions';
import { useServerList } from '@/shared/hooks/useServerList';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { createLecturer, deleteLecturer, getLecturers, updateLecturer } from '../api/lecturerApi';
import { EMPTY_FORM, type Lecturer, type LecturerFormData, type ModalType } from '../types/lecturer.type';

const API = { create: createLecturer, update: updateLecturer, remove: deleteLecturer };

export function useLecturers() {
	// Chỉ chứa các dòng của TRANG hiện tại — server lo tìm kiếm & phân trang
	const list = useServerList<Lecturer>({
		load: (q) => getLecturers({ ...q, active_only: false }),
		loadError: 'Không thể tải danh sách giảng viên',
	});
	useRealtimeUpdate('lecturer', list.refreshData);

	const crud = useCrudActions<Lecturer, LecturerFormData, NonNullable<ModalType>>({
		api: API,
		nameOf: (l) => l.full_name,
		noun: 'giảng viên',
		onChanged: list.refreshData,
	});

	return {
		...list,
		...crud,
		lecturers: list.rows,
		paged: list.rows,
		editingLecturer: crud.editing,
		setEditingLecturer: crud.setEditing,
		deletingLecturer: crud.deleting,
		setDeletingLecturer: crud.setDeleting,
		EMPTY_FORM,
	};
}
