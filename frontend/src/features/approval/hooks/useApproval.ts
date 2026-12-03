import { notify } from '@/shared/utils/feedback';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { getTopicFiles } from '../../topics/api/topicApi';
import type { TopicFile } from '../../topics/types/topic.type';
import {
	approveTopic,
	getApprovals,
	getApprovalTopicDetail,
	getApprovalTopics,
	rejectTopic,
	requestSupplementTopic,
	type TopicApprovalStatus,
} from '../api/approval';
import type {
	ApprovalRecord,
	ApvStatus,
	ModalType,
	TabKey,
} from '../types/approval.type';
import { mapTopicToRecord, mergeTopicDetail } from '../utils/approvalHelpers';
import { useSignPreference } from '../../signing/hooks/useSignPreference';

// TabKey (hiển thị) ↔ topic.status (lưu DB) — điều hướng bộ lọc status gửi lên server
const TAB_TO_TOPIC_STATUS: Record<TabKey, TopicApprovalStatus> = {
	pending: 'submitted',
	approved: 'approved',
	rejected: 'rejected',
	info_requested: 'supplement',
};

export interface ApprovalState {
	records: ApprovalRecord[];
	/** Tải lại danh sách (nút "Thử lại" khi lỗi). */
	refreshData: () => void;
	activeTab: TabKey;
	search: string;
	selectedId: string | null;
	selected: ApprovalRecord | null;
	comment: string;
	modal: ModalType;
	loading: boolean;
	listLoading: boolean;
	detailLoading: boolean;
	error: string | null;
	checkedIds: Set<string>;
	bulkModal: 'bulkApprove' | 'bulkReject' | null;
	bulkComment: string;
	filesByTopic: Record<string, TopicFile[]>;
	fileViewer: { url: string; name: string; isWord: boolean } | null;

	// Derived
	stats: {
		pending: number;
		approved: number;
		rejected: number;
		info_requested: number;
	};
	filtered: ApprovalRecord[];
	isSelectableTab: boolean;
	checkedCount: number;
	allChecked: boolean;
	someChecked: boolean;
	TABS: { key: TabKey; label: string; count: number }[];

	// Actions
	setActiveTab: (tab: TabKey) => void;
	setSearch: (s: string) => void;
	setSelectedId: (id: string | null) => void;
	setComment: (v: string) => void;
	setModal: (m: ModalType) => void;
	setCheckedIds: React.Dispatch<React.SetStateAction<Set<string>>>;
	setBulkModal: (m: 'bulkApprove' | 'bulkReject' | null) => void;
	setBulkComment: (v: string) => void;
	setFileViewer: (
		v: { url: string; name: string; isWord: boolean } | null,
	) => void;
	openModal: (type: ModalType) => void;
	toggleAll: () => void;
	handleAction: () => Promise<void>;
	handleBulkAction: () => Promise<void>;
}

// React import needed for Dispatch type
import type React from 'react';
import { useDebouncedValue } from '@/shared/hooks/useDebouncedValue';
import { useAsyncAction } from '@/shared/hooks/useAsyncAction';

export function useApproval(): ApprovalState {
	const [records, setRecords] = useState<ApprovalRecord[]>([]);
	// Tổng quan số hồ sơ theo từng tab — server tính, không phụ thuộc tab/search đang xem
	const [stats, setStats] = useState({
		pending: 0,
		approved: 0,
		rejected: 0,
		info_requested: 0,
	});
	const [activeTab, setActiveTab] = useState<TabKey>('pending');
	const [search, setSearch] = useState('');
	// ?topic=<id> (mở từ "Việc của tôi") → chọn sẵn đúng đề tài đó.
	const [searchParams] = useSearchParams();
	const [selectedId, setSelectedId] = useState<string | null>(
		() => searchParams.get('topic'),
	);
	const [comment, setComment] = useState('');
	// Công tắc "Ký số" trong hộp xác nhận (ConfirmModal) — phiếu ký lưu vào tài liệu đề tài
	const [sign] = useSignPreference('topic-approval');
	// Tăng sau khi lưu phiếu ký số ⇒ tải lại danh sách tài liệu của đề tài
	const [filesVersion, setFilesVersion] = useState(0);
	const [modal, setModal] = useState<ModalType>(null);
	const { loading, run } = useAsyncAction();
	const [listLoading, setListLoading] = useState(true);
	const [detailLoading, setDetailLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
	const [bulkModal, setBulkModal] = useState<
		'bulkApprove' | 'bulkReject' | null
	>(null);
	const [bulkComment, setBulkComment] = useState('');
	const [filesByTopic, setFilesByTopic] = useState<Record<string, TopicFile[]>>(
		{},
	);
	const [fileViewer, setFileViewer] = useState<{
		url: string;
		name: string;
		isWord: boolean;
	} | null>(null);
	const [refreshKey, setRefreshKey] = useState(0);

	const refreshData = useCallback(() => setRefreshKey((k) => k + 1), []);
	useRealtimeUpdate('topic', refreshData);

	const selected = useMemo(
		() =>
			selectedId ? (records.find((r) => r.id === selectedId) ?? null) : null,
		[selectedId, records],
	);

	// Gõ xong 300ms mới gọi API
	const debouncedSearch = useDebouncedValue(search);

	// Chỉ tải đúng tab đang xem (server lọc theo status), thay vì lấy hết 4
	// trạng thái rồi tự lọc ở client. Số đếm trên tab vẫn đủ nhờ global_stats.
	useEffect(() => {
		let cancelled = false;
		const load = async () => {
			setListLoading(true);
			setError(null);
			try {
				const res = await getApprovalTopics({
					status: TAB_TO_TOPIC_STATUS[activeTab],
					search: debouncedSearch || undefined,
					limit: 0,
				});
				if (cancelled) return;
				const next = res.data.map(mapTopicToRecord);
				setRecords(next);
				setStats({
					pending: res.global_stats.submitted,
					approved: res.global_stats.approved,
					rejected: res.global_stats.rejected,
					info_requested: res.global_stats.supplement,
				});
				setSelectedId((cur) => {
					if (cur && next.some((r) => r.id === cur)) return cur;
					return next[0]?.id ?? null;
				});
			} catch (err) {
				if (!cancelled)
					setError(
						err instanceof Error
							? err.message
							: 'Không thể tải dữ liệu phê duyệt',
					);
			} finally {
				if (!cancelled) setListLoading(false);
			}
		};
		void load();
		return () => {
			cancelled = true;
		};
	}, [activeTab, debouncedSearch, refreshKey]);

	// Load topic detail on selection
	useEffect(() => {
		if (!selectedId) return;
		const record = records.find((r) => r.id === selectedId);
		if (!record || record.history.length > 0 || record.members.length > 0)
			return;
		let cancelled = false;
		const load = async () => {
			setDetailLoading(true);
			try {
				const [topic, approvals] = await Promise.all([
					getApprovalTopicDetail(selectedId),
					getApprovals(selectedId),
				]);
				if (cancelled) return;
				setRecords((prev) =>
					prev.map((r) =>
						r.id === selectedId ? mergeTopicDetail(r, topic, approvals) : r,
					),
				);
			} catch (err) {
				if (!cancelled)
					notify.error(
						err instanceof Error
							? err.message
							: 'Không thể tải chi tiết đề tài',
					);
			} finally {
				if (!cancelled) setDetailLoading(false);
			}
		};
		void load();
		return () => {
			cancelled = true;
		};
	}, [selectedId, records]);

	// Load files for selected topic
	useEffect(() => {
		if (!selectedId) return;
		let cancelled = false;
		const load = async () => {
			try {
				const res = await getTopicFiles(selectedId);
				if (!cancelled)
					setFilesByTopic((prev) => ({
						...prev,
						[selectedId]: res.data ?? [],
					}));
			} catch {
				if (!cancelled)
					setFilesByTopic((prev) => ({ ...prev, [selectedId]: [] }));
			}
		};
		void load();
		return () => {
			cancelled = true;
		};
	}, [selectedId, filesVersion]);

	// records đã được server lọc đúng tab (status) + search — chỉ còn sắp xếp khẩn lên đầu
	const filtered = useMemo(
		() =>
			[...records].sort((a, b) => {
				if (a.is_urgent && !b.is_urgent) return -1;
				if (!a.is_urgent && b.is_urgent) return 1;
				return 0;
			}),
		[records],
	);

	const isSelectableTab =
		activeTab === 'pending' || activeTab === 'info_requested';
	const checkedCount = filtered.filter((r) => checkedIds.has(r.id)).length;
	const allChecked = filtered.length > 0 && checkedCount === filtered.length;
	const someChecked = checkedCount > 0 && !allChecked;

	const TABS = [
		{ key: 'pending' as TabKey, label: 'Chờ duyệt', count: stats.pending },
		{
			key: 'info_requested' as TabKey,
			label: 'Bổ sung',
			count: stats.info_requested,
		},
		{ key: 'approved' as TabKey, label: 'Đã duyệt', count: stats.approved },
		{
			key: 'rejected' as TabKey,
			label: 'Từ chối',
			count: stats.rejected,
		},
	];

	const openModal = useCallback((type: ModalType) => {
		setComment('');
		setModal(type);
	}, []);

	const toggleAll = useCallback(() => {
		setCheckedIds((prev) => {
			const next = new Set(prev);
			if (allChecked) filtered.forEach((r) => next.delete(r.id));
			else filtered.forEach((r) => next.add(r.id));
			return next;
		});
	}, [allChecked, filtered]);

	const handleAction = useCallback(async () => {
		if (!selected || !modal) return;
		if ((modal === 'reject' || modal === 'request') && !comment.trim()) return;
		await run(async () => {
			if (modal === 'approve')
				await approveTopic(selected.id, comment.trim() || undefined, sign);
			else if (modal === 'request')
				await requestSupplementTopic(selected.id, comment.trim(), sign);
			else await rejectTopic(selected.id, comment.trim(), sign);

			const [topic, approvals] = await Promise.all([
				getApprovalTopicDetail(selected.id),
				getApprovals(selected.id),
			]);
			const newStatus: ApvStatus =
				modal === 'approve'
					? 'approved'
					: modal === 'request'
						? 'info_requested'
						: 'rejected';
			setRecords((prev) =>
				prev.map((r) =>
					r.id === selected.id
						? mergeTopicDetail(
								{ ...r, status: newStatus, is_urgent: false },
								topic,
								approvals,
							)
						: r,
				),
			);
			notify.success(
				(modal === 'approve'
					? 'Đã phê duyệt đề tài thành công'
					: modal === 'request'
						? 'Đã gửi yêu cầu bổ sung tới chủ nhiệm đề tài'
						: 'Đã không phê duyệt đề tài') + (sign ? ' — phiếu có chữ ký số đã lưu vào tài liệu đề tài' : ''),
			);
			if (sign) setFilesVersion((v) => v + 1);
			setModal(null);
			setComment('');
			// Ở lại tab đang xem (đề tài vừa xử lý rời khỏi danh sách) để duyệt tiếp đề tài kế
		}, 'Có lỗi xảy ra, vui lòng thử lại sau.');
	}, [run, selected, modal, comment, sign]);

	const handleBulkAction = useCallback(async () => {
		if (!bulkModal) return;
		const action = bulkModal === 'bulkApprove' ? 'approve' : 'reject';
		if (action === 'reject' && !bulkComment.trim()) return;
		const targetIds = filtered
			.filter((r) => checkedIds.has(r.id))
			.map((r) => r.id);
		if (!targetIds.length) return;
		await run(async () => {
			const decide = (id: string) =>
				action === 'approve'
					? approveTopic(id, bulkComment.trim() || undefined, sign)
					: rejectTopic(id, bulkComment.trim(), sign);
			// Có ký số: gọi lần lượt (mỗi phiếu một lần ký qua HSM, không dồn cùng lúc);
			// không ký: gửi song song như trước
			let results: PromiseSettledResult<unknown>[];
			if (sign) {
				results = [];
				for (const id of targetIds) {
					try {
						results.push({ status: 'fulfilled', value: await decide(id) });
					} catch (reason) {
						results.push({ status: 'rejected', reason });
					}
				}
			} else results = await Promise.allSettled(targetIds.map(decide));
			const okIds = new Set(
				targetIds.filter((_, i) => results[i].status === 'fulfilled'),
			);
			const failedCount = targetIds.length - okIds.size;
			const newStatus: ApvStatus = action === 'approve' ? 'approved' : 'rejected';
			setRecords((prev) =>
				prev.map((r) =>
					okIds.has(r.id) ? { ...r, status: newStatus, is_urgent: false } : r,
				),
			);
			// Chỉ bỏ tick các đề tài đã xử lý thành công — các đề tài lỗi vẫn được
			// chọn để user thử lại mà không cần tick lại từ đầu.
			setCheckedIds((prev) => {
				const next = new Set(prev);
				okIds.forEach((id) => next.delete(id));
				return next;
			});
			setBulkModal(null);
			setBulkComment('');
			if (sign && okIds.size > 0) setFilesVersion((v) => v + 1);
			const verb = action === 'approve' ? 'phê duyệt' : 'từ chối';
			const signed = sign && okIds.size > 0 ? ' — phiếu có chữ ký số đã lưu vào tài liệu đề tài' : '';
			if (failedCount)
				notify.error(
					`Đã ${verb} ${okIds.size} đề tài${signed}, ${failedCount} đề tài lỗi`,
				);
			else notify.success(`Đã ${verb} ${okIds.size} đề tài${signed}`);
		}, 'Xử lý thất bại');
	}, [run, bulkModal, bulkComment, filtered, checkedIds, sign]);

	return {
		records,
		refreshData,
		activeTab,
		search,
		selectedId,
		selected,
		comment,
		modal,
		loading,
		listLoading,
		detailLoading,
		error,
		checkedIds,
		bulkModal,
		bulkComment,
		filesByTopic,
		fileViewer,
		stats,
		filtered,
		isSelectableTab,
		checkedCount,
		allChecked,
		someChecked,
		TABS,
		setActiveTab,
		setSearch,
		setSelectedId,
		setComment,
		setModal,
		setCheckedIds,
		setBulkModal,
		setBulkComment,
		setFileViewer,
		openModal,
		toggleAll,
		handleAction,
		handleBulkAction,
	};
}
