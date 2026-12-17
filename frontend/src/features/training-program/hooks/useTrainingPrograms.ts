import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { useCrudActions } from '@/shared/hooks/useCrudActions';
import { useLoadedData } from '@/shared/hooks/useLoadedData';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiClient } from '../../../shared/api/axios';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import {
	createTrainingProgram,
	deleteTrainingProgram,
	getTrainingPrograms,
	syncProgramRotations,
	updateTrainingProgram,
} from '../api/trainingProgramApi';
import type { DetailTab } from '../components/TrainingProgramDetailModal';
import { getLessonState, matchesLessonFilter, type LessonStateFilter } from '../utils/lessonState';
import {
	EMPTY_FORM,
	getProgramStatus,
	type DocumentFilter,
	type ModalType,
	type ProgramStatusFilter,
	type TrainingProgram,
	type TrainingProgramFormData,
} from '../types/trainingProgram.type';
import { getDepartmentOptions } from '@/features/department/api/departmentApi';

// Lưu chương trình kèm đồng bộ các vòng thực hành (gắn / gỡ / sửa bài học)
const API = {
	create: async (data: TrainingProgramFormData) => {
		const created = await createTrainingProgram(data);
		await syncProgramRotations(created.id, data.code, [], data.rotations);
		return created;
	},
	update: async (id: string, data: TrainingProgramFormData, before: TrainingProgram) => {
		const updated = await updateTrainingProgram(id, data);
		await syncProgramRotations(id, data.code, before.rotations ?? [], data.rotations);
		return updated;
	},
	remove: deleteTrainingProgram,
};

export interface SimpleItem {
	id: string;
	name: string;
}

export function useTrainingPrograms() {
	const [departments, setDepartments] = useState<SimpleItem[]>([]);
	const [traineeTypes, setTraineeTypes] = useState<SimpleItem[]>([]);
	const [trainingTypes, setTrainingTypes] = useState<SimpleItem[]>([]);
	const [trainingTypeFilter, setTrainingTypeFilter] = useState('all');
	const [search, setSearch] = useState('');
	const [departmentFilter, setDepartmentFilter] = useState('all');
	const [traineeTypeFilter, setTraineeTypeFilter] = useState('all');
	const [statusFilter, setStatusFilter] = useState<ProgramStatusFilter>('all');
	const [lessonFilter, setLessonFilter] = useState<LessonStateFilter>('all');
	const [documentFilter, setDocumentFilter] = useState<DocumentFilter>('all');
	const [detailProgram, setDetailProgram] = useState<TrainingProgram | null>(null);
	const [detailTab, setDetailTab] = useState<DetailTab>('info');

	const { data: programs, isLoadingData, refreshData } = useLoadedData<TrainingProgram[]>({
		load: async () => (await getTrainingPrograms()).data,
		initial: [],
		loadError: 'Không thể tải danh sách chương trình đào tạo',
	});
	useRealtimeUpdate('training_program', refreshData);
	useRealtimeUpdate('program_lesson', refreshData);
	// Thêm / xóa tài liệu đổi document_count — bộ lọc "Chưa có tài liệu"
	useRealtimeUpdate('program_document', refreshData);

	const crud = useCrudActions<TrainingProgram, TrainingProgramFormData, NonNullable<ModalType>>({
		api: API,
		nameOf: (p) => p.name,
		noun: 'chương trình',
		onChanged: refreshData,
	});

	useEffect(() => {
		getDepartmentOptions<SimpleItem>().then(setDepartments).catch(() => {});
		apiClient.get<{ data: SimpleItem[] }>('/trainee-types?limit=0').then((r) => setTraineeTypes(r.data)).catch(() => {});
		apiClient.get<{ data: SimpleItem[] }>('/training-types?limit=0').then((r) => setTrainingTypes(r.data)).catch(() => {});
	}, []);

	// Chỉ đưa vào dropdown các khoa đang thực sự phụ trách ít nhất 1 chương trình,
	// tránh danh sách dài toàn bộ phòng ban.
	const departmentOptions = useMemo(() => {
		const map = new Map<string, string>();
		for (const p of programs) {
			if (p.department_id) map.set(p.department_id, p.department_name ?? p.department_id);
			for (const r of p.rotations ?? []) {
				const ids = r.department_ids?.split(',') ?? [];
				const names = r.department_names?.split(' / ') ?? [];
				ids.forEach((id, i) => map.set(id, names[i] ?? id));
			}
		}
		return [...map].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
	}, [programs]);

	const filtered = useMemo(() => {
		const q = search.trim().toLowerCase();
		return programs.filter((p) => {
			if (
				q &&
				!p.name.toLowerCase().includes(q) &&
				!(p.code ?? '').toLowerCase().includes(q) &&
				!(p.description ?? '').toLowerCase().includes(q)
			)
				return false;
			const deptIds = [p.department_id, ...(p.rotations ?? []).flatMap((r) => r.department_ids?.split(',') ?? [])].filter(Boolean);
			if (departmentFilter === 'none' ? deptIds.length : departmentFilter !== 'all' && !deptIds.includes(departmentFilter))
				return false;
			const typeIds = p.trainee_type_ids ?? [];
			if (traineeTypeFilter === 'none' ? typeIds.length : traineeTypeFilter !== 'all' && !typeIds.includes(traineeTypeFilter))
				return false;
			if (statusFilter !== 'all' && getProgramStatus(p) !== statusFilter) return false;
			if (!matchesLessonFilter(getLessonState(p), lessonFilter)) return false;
			const hasDocs = (p.document_count ?? 0) > 0;
			if (documentFilter === 'none' ? hasDocs : documentFilter === 'has' && !hasDocs) return false;
			if (
				trainingTypeFilter === 'none'
					? p.training_type_id
					: trainingTypeFilter !== 'all' && p.training_type_id !== trainingTypeFilter
			)
				return false;
			return true;
		});
	}, [programs, search, departmentFilter, traineeTypeFilter, statusFilter, trainingTypeFilter, lessonFilter, documentFilter]);

	const hasActiveFilter =
		!!search.trim() ||
		departmentFilter !== 'all' ||
		traineeTypeFilter !== 'all' ||
		statusFilter !== 'all' ||
		lessonFilter !== 'all' ||
		documentFilter !== 'all' ||
		trainingTypeFilter !== 'all';

	const { page, setPage, pageSize, handlePageSize, totalPages, safePage, paged } =
		useClientPaging(filtered);

	const handleSearch = useCallback((v: string) => {
		setSearch(v);
		setPage(1);
	}, [setPage]);

	const handleDepartmentFilter = useCallback((v: string) => {
		setDepartmentFilter(v);
		setPage(1);
	}, [setPage]);

	const handleTraineeTypeFilter = useCallback((v: string) => {
		setTraineeTypeFilter(v);
		setPage(1);
	}, [setPage]);

	const handleTrainingTypeFilter = useCallback((v: string) => {
		setTrainingTypeFilter(v);
		setPage(1);
	}, [setPage]);

	const handleStatusFilter = useCallback((v: ProgramStatusFilter) => {
		setStatusFilter(v);
		setPage(1);
	}, [setPage]);

	const handleLessonFilter = useCallback((v: LessonStateFilter) => {
		setLessonFilter(v);
		setPage(1);
	}, [setPage]);

	const handleDocumentFilter = useCallback((v: DocumentFilter) => {
		setDocumentFilter(v);
		setPage(1);
	}, [setPage]);

	const clearFilters = useCallback(() => {
		setSearch('');
		setDepartmentFilter('all');
		setTraineeTypeFilter('all');
		setStatusFilter('all');
		setLessonFilter('all');
		setDocumentFilter('all');
		setTrainingTypeFilter('all');
		setPage(1);
	}, [setPage]);

	const openDetail = useCallback((program: TrainingProgram, tab: DetailTab = 'info') => {
		setDetailProgram(program);
		setDetailTab(tab);
	}, []);

	return {
		refreshData,
		programs,
		departments,
		traineeTypes,
		trainingTypes,
		trainingTypeFilter,
		isLoadingData,
		search,
		departmentFilter,
		traineeTypeFilter,
		statusFilter,
		lessonFilter,
		documentFilter,
		departmentOptions,
		hasActiveFilter,
		...crud,
		editingProgram: crud.editing,
		deletingProgram: crud.deleting,
		detailProgram,
		detailTab,
		pageSize,
		page,
		filtered,
		totalPages,
		safePage,
		paged,
		EMPTY_FORM,
		setEditingProgram: crud.setEditing,
		setDeletingProgram: crud.setDeleting,
		setDetailProgram,
		setDetailTab,
		openDetail,
		setPage,
		handleSearch,
		handleDepartmentFilter,
		handleTraineeTypeFilter,
		handleStatusFilter,
		handleLessonFilter,
		handleDocumentFilter,
		handleTrainingTypeFilter,
		clearFilters,
		handlePageSize,
	};
}
