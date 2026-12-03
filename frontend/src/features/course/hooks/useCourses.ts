import { showToast } from '@/shared/utils/feedback';
import { useCrudActions } from '@/shared/hooks/useCrudActions';
import { useServerList } from '@/shared/hooks/useServerList';
import { useCallback, useState } from 'react';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { createCourse, deleteCourse, getCourses, updateCourse } from '../api/courseApi';
import { EMPTY_FORM, TRAINING_TYPE, type Course, type CourseFormData, type ModalType } from '../types/course.type';

/** Lọc theo tab loại khóa; tab "Tất cả" ('') bỏ đợt GPHN — đợt GPHN ở mục Thực hành GPHN (tab Đợt thực hành). */
export const courseTypeFilter = (trainingTypeId: string) =>
	trainingTypeId ? { training_type_id: trainingTypeId } : { exclude_training_type_id: TRAINING_TYPE.GPHN };

const API = { create: createCourse, update: updateCourse, remove: deleteCourse };

/** trainingTypeId: lọc theo loại khóa (tab), '' = tất cả trừ GPHN. */
export function useCourses(trainingTypeId = '') {
	// '' = mọi trạng thái
	const [statusFilter, setStatusFilter] = useState('');

	// Chỉ chứa các dòng của TRANG hiện tại — server lo tìm kiếm & phân trang
	const list = useServerList<Course>({
		load: (q) => getCourses({ ...q, display_status: statusFilter || undefined, ...courseTypeFilter(trainingTypeId) }),
		loadError: 'Không thể tải danh sách khóa học',
		filters: [statusFilter, trainingTypeId],
	});
	useRealtimeUpdate('course', list.refreshData);
	const { setPage } = list;

	const handleStatusFilter = useCallback(
		(v: string) => {
			setStatusFilter(v);
			setPage(1);
		},
		[setPage],
	);

	const crud = useCrudActions<Course & { warnings?: string[] }, CourseFormData, NonNullable<ModalType>>({
		api: API,
		nameOf: (c) => c.name,
		noun: 'khóa học',
		onChanged: list.refreshData,
		// Khóa ĐÃ tạo nhưng bước phụ (nhận người từ danh sách chờ) lỗi
		onCreated: (c) => c.warnings?.forEach((w) => showToast('error', w)),
	});

	return {
		...list,
		...crud,
		courses: list.rows,
		paged: list.rows,
		statusFilter,
		handleStatusFilter,
		editingCourse: crud.editing,
		setEditingCourse: crud.setEditing,
		deletingCourse: crud.deleting,
		setDeletingCourse: crud.setDeleting,
		EMPTY_FORM,
	};
}
