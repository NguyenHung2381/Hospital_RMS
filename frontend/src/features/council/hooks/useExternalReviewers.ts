import { useCrudActions } from '@/shared/hooks/useCrudActions';
import { useLoadedData } from '@/shared/hooks/useLoadedData';
import { showToast } from '@/shared/utils/feedback';
import { useCallback, useMemo, useState } from 'react';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { bulkToast, runBulk } from '../../../shared/utils/runBulk';
import {
	createExternalReviewer,
	deleteExternalReviewer,
	getExternalReviewers,
	patchExternalReviewer,
	updateExternalReviewer,
	type ExternalReviewerPatch,
} from '../api/externalReviewerApi';
import { EMPTY_EXTERNAL_REVIEWER_FORM, type ExternalReviewer, type ExternalReviewerForm } from '../types/council.type';

const API = { create: createExternalReviewer, update: updateExternalReviewer, remove: deleteExternalReviewer };
const NOUN = 'chuyên gia ngoài viện';

export function useExternalReviewers() {
	const [search, setSearch] = useState('');
	const { data: reviewers, isLoadingData, refreshData } = useLoadedData<ExternalReviewer[]>({
		load: () => getExternalReviewers({ active_only: false }),
		initial: [],
		loadError: 'Không thể tải danh sách chuyên gia ngoài viện',
	});
	useRealtimeUpdate('external_reviewer', refreshData);

	const crud = useCrudActions<ExternalReviewer, ExternalReviewerForm>({
		api: API,
		nameOf: (r) => r.full_name,
		noun: NOUN,
		onChanged: refreshData,
	});
	const { run, setModal } = crud;

	const filtered = useMemo(() => {
		if (!search.trim()) return reviewers;
		const q = search.toLowerCase();
		return reviewers.filter(
			(r) =>
				r.full_name.toLowerCase().includes(q) ||
				(r.organization ?? '').toLowerCase().includes(q) ||
				(r.specialty_group ?? '').toLowerCase().includes(q),
		);
	}, [reviewers, search]);

	const handleBulkEdit = useCallback(
		async (ids: string[], patch: ExternalReviewerPatch) => {
			if (!ids.length || !Object.keys(patch).length) return;
			await run(async () => {
				const { okIds, failedCount } = await runBulk(ids, (id) => patchExternalReviewer(id, patch));
				setModal(null);
				refreshData();
				showToast(failedCount ? 'error' : 'success', bulkToast('cập nhật', okIds.size, failedCount, NOUN));
			}, 'Cập nhật thất bại');
		},
		[run, setModal, refreshData],
	);

	return {
		...crud,
		reviewers,
		refreshData,
		isLoadingData,
		search,
		setSearch,
		editingReviewer: crud.editing,
		setEditingReviewer: crud.setEditing,
		deletingReviewer: crud.deleting,
		setDeletingReviewer: crud.setDeleting,
		filtered,
		EMPTY_EXTERNAL_REVIEWER_FORM,
		handleBulkEdit,
	};
}
