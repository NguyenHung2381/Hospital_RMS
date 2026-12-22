import { ApiError } from '@/shared/api/http';
import { showToast } from '@/shared/utils/feedback';
import { promptDialog } from '@/shared/components';
import { useCallback, useEffect, useState } from 'react';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { runBulk } from '../../../shared/utils/runBulk';
import {
	addParticipant,
	bulkCmeStatus,
	deleteParticipant,
	getSeminar,
	issueCme,
	revokeCme,
	updateParticipant,
} from '../api/seminarApi';
import type {
	ParticipantForm,
	Seminar,
	SeminarParticipant,
} from '../types/seminar.type';
import { useAsyncAction } from '@/shared/hooks/useAsyncAction';

export function useSeminarDetail(id: string) {
	const [seminar, setSeminar] = useState<Seminar | null>(null);
	const [loadingData, setLoadingData] = useState(true);
	const { loading, run } = useAsyncAction();
	const [notFound, setNotFound] = useState(false);
	const [loadError, setLoadError] = useState('');
	const [refreshKey, setRefreshKey] = useState(0);

	const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);
	useRealtimeUpdate('seminar', refresh);

	useEffect(() => {
		let alive = true;
		const load = () => {
			setLoadingData(true);
			getSeminar(id)
				.then((s) => {
					if (!alive) return;
					setLoadError('');
					if (!s) setNotFound(true);
					else setSeminar(s);
				})
				// 404/403 mới là "không tồn tại"; lỗi mạng / máy chủ → báo lỗi + Thử lại
				.catch((e) => {
					if (!alive) return;
					if (e instanceof ApiError && (e.status === 404 || e.status === 403)) setNotFound(true);
					else setLoadError(e instanceof Error ? e.message : 'Không tải được sự kiện');
				})
				.finally(() => alive && setLoadingData(false));
		};
		load();
		return () => {
			alive = false;
		};
	}, [id, refreshKey]);

	const participants: SeminarParticipant[] = seminar?.participants ?? [];

	/** Ghi kết quả vừa lưu vào danh sách ngay, không chờ tải lại — nút không nhảy về trạng thái cũ */
	const patchParticipants = useCallback((ids: string[], patch: Partial<SeminarParticipant>) => {
		const set = new Set(ids);
		setSeminar((s) =>
			s && {
				...s,
				participants: s.participants?.map((p) => (set.has(p.id) ? { ...p, ...patch } : p)),
			},
		);
	}, []);

	const addOne = useCallback(
		async (form: ParticipantForm) =>
			(await run(async () => {
				await addParticipant(id, form);
				showToast('success', `Đã thêm "${form.full_name}"`);
				refresh();
				return true;
			}, 'Thêm thất bại')) ?? false,
		[run, id, refresh],
	);

	const editOne = useCallback(
		async (pid: string, form: ParticipantForm) =>
			(await run(async () => {
				await updateParticipant(id, pid, form);
				showToast('success', 'Đã cập nhật');
				refresh();
				return true;
			}, 'Cập nhật thất bại')) ?? false,
		[run, id, refresh],
	);

	const removeOne = useCallback(
		async (pid: string) => {
			await run(async () => {
				await deleteParticipant(id, pid);
				showToast('success', 'Đã xóa');
				refresh();
			}, 'Xóa thất bại');
		},
		[run, id, refresh],
	);

	const removeMany = useCallback(
		async (ids: string[]) => {
			if (!ids.length) return;
			await run(async () => {
				const { okIds, failedCount } = await runBulk(ids, (pid) => deleteParticipant(id, pid));
				showToast(
					failedCount ? 'error' : 'success',
					failedCount ? `Đã xóa ${okIds.size}, lỗi ${failedCount}` : `Đã xóa ${okIds.size} người`,
				);
				refresh();
			}, 'Xóa thất bại');
		},
		[run, id, refresh],
	);

	const issue = useCallback(
		async (ids: string[], year?: number) =>
			(await run(async () => {
				const res = await issueCme(id, ids, year);
				showToast(
					'success',
					(res.issued
						? `Đã cấp ${res.issued} số CME (${String(res.from).padStart(4, '0')}–${String(res.to).padStart(4, '0')} / ${res.year})`
						: 'Không có người nào được cấp số') +
						(res.skipped ? ` · ${res.skipped} người chưa điểm danh / chưa làm hoặc chưa đạt bài kiểm tra` : ''),
				);
				refresh();
				return true;
			}, 'Cấp CME thất bại')) ?? false,
		[run, id, refresh],
	);

	const revoke = useCallback(
		async (pid: string) => {
			// Lý do lưu vào sổ số đã thu hồi (TT 32 Điều 9 khoản 4)
			const reason = await promptDialog({
				title: 'Thu hồi số CME?',
				label: 'Lý do thu hồi (ghi vào sổ, số này không được cấp lại)',
				required: true,
				multiline: true,
				confirmLabel: 'Thu hồi',
			});
			if (reason === null) return;
			await run(async () => {
				await revokeCme(id, pid, reason.trim());
				showToast('success', 'Đã thu hồi số CME');
				refresh();
			}, 'Thu hồi thất bại');
		},
		[run, id, refresh],
	);

	const setStatus = useCallback(
		async (ids: string[], status: 'issued' | 'signed') => {
			if (!ids.length) return;
			const apply = (next: 'issued' | 'signed') =>
				run(async () => {
					const res = await bulkCmeStatus(id, ids, next);
					patchParticipants(ids, { cme_status: next });
					if (next === 'signed')
						showToast('success', `Đã ký nhận ${res.updated} người`, {
							label: 'Hoàn tác',
							onClick: () => void apply('issued'),
						});
					else showToast('success', `Đã bỏ ký nhận ${res.updated} người`);
					refresh();
				}, 'Cập nhật thất bại');
			await apply(status);
		},
		[run, id, refresh, patchParticipants],
	);

	return {
		seminar,
		participants,
		loadingData,
		loading,
		notFound,
		loadError,
		refresh,
		patchParticipants,
		addOne,
		editOne,
		removeOne,
		removeMany,
		issue,
		revoke,
		setStatus,
	};
}
