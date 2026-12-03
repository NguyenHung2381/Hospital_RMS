import { useCrudActions } from '@/shared/hooks/useCrudActions';
import { useServerList } from '@/shared/hooks/useServerList';
import { useState } from 'react';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { createSeminar, deleteSeminar, getSeminars, updateSeminar } from '../api/seminarApi';
import type { Seminar, SeminarForm, SeminarModal } from '../types/seminar.type';

const API = { create: createSeminar, update: updateSeminar, remove: deleteSeminar };

/** hospitalTraining: trang Tập huấn bệnh viện (chỉ buổi tập huấn BV tổ chức); trang Hội thảo loại các buổi này ra. */
export function useSeminars(hospitalTraining = false) {
	const [scope, setScope] = useState('');
	const [eventType, setEventType] = useState('');
	const [year, setYear] = useState('');
	const [onlyCme, setOnlyCme] = useState(false);

	const list = useServerList<Seminar>({
		load: (q) =>
			getSeminars({
				...q,
				scope: scope || undefined,
				event_type: eventType || undefined,
				year: year || undefined,
				grants_cme: onlyCme ? '1' : undefined,
				hospital_training: hospitalTraining ? '1' : '0',
			}),
		loadError: 'Không tải được danh sách hội thảo',
		filters: [scope, eventType, year, onlyCme, hospitalTraining],
	});
	useRealtimeUpdate('seminar', list.refreshData);

	const crud = useCrudActions<Seminar, SeminarForm, NonNullable<SeminarModal>>({
		api: API,
		nameOf: (s) => s.title,
		noun: 'sự kiện',
		onChanged: list.refreshData,
	});

	return {
		...list,
		...crud,
		loadingData: list.isLoadingData,
		setSearch: list.handleSearch,
		setPageSize: list.handlePageSize,
		refresh: list.refreshData,
		scope,
		setScope,
		eventType,
		setEventType,
		year,
		setYear,
		onlyCme,
		setOnlyCme,
	};
}
