import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { useCrudActions } from '@/shared/hooks/useCrudActions';
import { useLoadedData } from '@/shared/hooks/useLoadedData';
import { errorMessage } from '@/shared/utils/errorMessage';
import { showToast } from '@/shared/utils/feedback';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { publicUrl } from '../../../shared/utils/publicUrl';
import { surveyApi, type SimpleRole } from '../api/surveyApi';
import type { ModalType, Survey, SurveyFormData, SurveyResults } from '../types/survey.type';

export const EMPTY_FORM: SurveyFormData = {
	title: '',
	description: '',
	status: 'draft',
	target_role: '',
	questions: [],
};

const STATUS_LABEL: Record<string, string> = {
	draft: 'Nháp',
	active: 'Đang mở',
	closed: 'Đã đóng',
};

const toPayload = (data: SurveyFormData) => ({
	title: data.title.trim(),
	description: data.description.trim() || null,
	status: data.status,
	target_role: data.target_role || null,
	questions: data.questions
		.filter((q) => q.question_text.trim())
		.map((q) => ({
			question_text: q.question_text.trim(),
			question_type: q.question_type,
			options: q.question_type === 'text' ? [] : q.options.filter((o) => o.trim()),
		})),
});

const API = {
	create: (data: SurveyFormData) => surveyApi.create(toPayload(data)),
	update: (id: string, data: SurveyFormData) => surveyApi.update(id, toPayload(data)),
	remove: (id: string) => surveyApi.remove(id),
};

export function useSurvey() {
	const [roles, setRoles] = useState<SimpleRole[]>([]);
	const [search, setSearch] = useState('');
	const [results, setResults] = useState<SurveyResults | null>(null);

	const { data: items, isLoadingData, refreshData } = useLoadedData<Survey[]>({
		load: async () => (await surveyApi.list()).data,
		initial: [],
		loadError: 'Không thể tải danh sách khảo sát',
	});
	useRealtimeUpdate('survey', refreshData);

	useEffect(() => {
		surveyApi
			.getRoles()
			.then((res) => setRoles(res.data))
			.catch(() => {});
	}, []);

	const crud = useCrudActions<Survey, SurveyFormData, NonNullable<ModalType>>({
		api: API,
		nameOf: (s) => s.title,
		noun: 'khảo sát',
		onChanged: refreshData,
	});
	const { setModal } = crud;

	const filtered = useMemo(() => {
		if (!search.trim()) return items;
		const q = search.toLowerCase();
		return items.filter((d) => d.title.toLowerCase().includes(q) || (d.description ?? '').toLowerCase().includes(q));
	}, [items, search]);

	const { page, setPage, pageSize, handlePageSize, totalPages, safePage, paged } = useClientPaging(filtered);

	const handleSearch = useCallback(
		(v: string) => {
			setSearch(v);
			setPage(1);
		},
		[setPage],
	);

	const openResults = useCallback(
		async (survey: Survey) => {
			setModal('results');
			setResults(null);
			try {
				setResults(await surveyApi.getResults(survey.id));
			} catch (err) {
				showToast('error', errorMessage(err, 'Không thể tải kết quả'));
				setModal(null);
			}
		},
		[setModal],
	);

	const copyRespondLink = useCallback(async (survey: Survey) => {
		const link = publicUrl(`/user/khao-sat/${survey.id}`);
		try {
			await navigator.clipboard.writeText(link);
			showToast(
				'success',
				survey.status === 'active'
					? 'Đã sao chép link khảo sát'
					: 'Đã sao chép link — khảo sát chưa ở trạng thái "Đang mở" nên người dùng chưa trả lời được',
			);
		} catch {
			showToast('error', `Không sao chép được, link: ${link}`);
		}
	}, []);

	return {
		...crud,
		items,
		roles,
		isLoadingData,
		search,
		editingItem: crud.editing,
		setEditingItem: crud.setEditing,
		deletingItem: crud.deleting,
		setDeletingItem: crud.setDeleting,
		results,
		pageSize,
		page,
		filtered,
		totalPages,
		safePage,
		paged,
		statusLabel: STATUS_LABEL,
		setPage,
		handleSearch,
		handlePageSize,
		openResults,
		copyRespondLink,
	};
}
