import { notify } from '../../../shared/utils/feedback';
import { hasPermission, isSuperuser as isSuperuserUser } from '../../../shared/utils/permissions';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { getStoredUser, type StoredUser } from '../../../shared/utils/storage';
import {
	getApprovalTopicDetail,
	getApprovals,
	type Approval as ApprovalHistory,
	type TopicApprovalDetail,
} from '../../approval/api/approval';
import { getDeadlines } from '../../round/api/roundApi';
import { useRegistrationOpen } from '../../round/hooks/useRegistrationOpen';
import type { RoundDeadline } from '../../round/types/round.type';
import {
	getCategories,
	getDepts,
	getLevels,
	getTopicFiles,
	getTopicMembers,
	getTopics,
	updateTopic,
	uploadTopicFiles,
	type SimpleItem,
} from '../../topics/api/topicApi';
import type {
	Topic,
	TopicFile,
} from '../../topics/types/topic.type';
import { formatFileSize } from '../../topics/utils/topicHelpers';
import { resubmitTopic } from '../utils/resubmitTopic';
import { getTopicPermissions } from '../services/topicDetailService';
import { useTopicMembers } from './useTopicMembers';
import type { CustomValues } from '@/shared/formConfig/types';
import { useFormConfig } from '@/shared/formConfig/useFormConfig';
import {
	type CategoryTab,
	type FilterTab,
	TABS,
	canSeeDeptTopics,
} from '../utils/myTopicsHelpers';

export function useMyTopics() {
	const userInfo = getStoredUser<StoredUser>();
	const fullName = userInfo?.full_name ?? userInfo?.username ?? 'Người dùng';
	const userRole = userInfo?.role ?? userInfo?.role_name ?? 'Thành viên';
	const currentUserId = userInfo?.id ?? '';
	const userDeptId = userInfo?.department_id ?? '';
	const isSuperuser = isSuperuserUser(userInfo);
	const canSeeDept = canSeeDeptTopics(userInfo);
	const canCreateTopic = hasPermission(userInfo, 'topics:create');
	// Nút "Đăng ký đề tài mới" chỉ hiện khi đang trong thời gian đăng ký của đợt.
	const { open: registrationOpen } = useRegistrationOpen(canCreateTopic);
	const canRegister = canCreateTopic && registrationOpen;

	const initials = fullName
		.split(' ')
		.map((w: string) => w[0])
		.filter(Boolean)
		.slice(-2)
		.join('')
		.toUpperCase();

	const [deptTopics, setDeptTopics] = useState<Topic[]>([]);
	const [myTopics, setMyTopics] = useState<Topic[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState('');
	const [search, setSearch] = useState('');
	// Mặc định 'Đề tài tôi tham gia': người vừa đăng ký phải thấy ngay đề tài của mình,
	// không phải danh sách khoa (có thể đang rỗng).
	const [category, setCategory] = useState<CategoryTab>('mine');
	// Thẻ số liệu ở trang chủ mở sẵn đúng tab (?tab=submitted…); không có thì tự chọn tab đầu còn đề tài.
	const [searchParams] = useSearchParams();
	const [_activeTab, setActiveTab] = useState<FilterTab | null>(() => {
		const t = searchParams.get('tab');
		return TABS.some((x) => x.key === t) ? (t as FilterTab) : null;
	});
	const [userSelectedId, setSelectedId] = useState<string | null>(null);
	const [detailLoading, setDetailLoading] = useState(false);
	const [detailTopic, setDetailTopic] = useState<TopicApprovalDetail | null>(
		null,
	);
	const [detailFiles, setDetailFiles] = useState<TopicFile[]>([]);
	const [detailHistory, setDetailHistory] = useState<ApprovalHistory[]>([]);
	const [fileViewer, setFileViewer] = useState<{
		url: string;
		name: string;
		isWord: boolean;
	} | null>(null);
	const [refreshKey, setRefreshKey] = useState(0);
	const [roundDeadlines, setRoundDeadlines] = useState<RoundDeadline[]>([]);
	const memberCtl = useTopicMembers(detailTopic?.id);
	const { members, setMembers } = memberCtl;
	const myRole = useMemo(
		() => members.find((m) => m.user_id === currentUserId)?.role ?? null,
		[members, currentUserId],
	);

	const [editOpen, setEditOpen] = useState(false);
	const [editForm, setEditForm] = useState({
		title: '',
		description: '',
		category_id: '',
		level_id: '',
		department_id: '',
	});
	const [editLoading, setEditLoading] = useState(false);
	const [editError, setEditError] = useState('');
	// Cấu hình form (nhãn / bắt buộc / trường tùy chỉnh) — biến thể cổng nhân viên
	const editCfg = useFormConfig('topic', 'portal');
	const [editCustom, setEditCustomState] = useState<CustomValues>({});
	const [editErrors, setEditErrors] = useState<Record<string, string>>({});
	const setEditCustom = (next: CustomValues) => {
		setEditCustomState(next);
		setEditErrors((e) => {
			const n = { ...e };
			Object.keys(next).forEach((k) => next[k] !== editCustom[k] && delete n[k]);
			return n;
		});
	};
	const [refData, setRefData] = useState<{
		categories: SimpleItem[];
		levels: SimpleItem[];
		depts: SimpleItem[];
	} | null>(null);
	const [refDataLoading, setRefDataLoading] = useState(false);

	const fileInputRef = useRef<HTMLInputElement>(null);
	const [pendingFiles, setPendingFiles] = useState<File[]>([]);
	const [batchNote, setBatchNote] = useState('');
	const [uploadLoading, setUploadLoading] = useState(false);
	const [uploadError, setUploadError] = useState('');

	const prevSelectedIdRef = useRef<string | null | undefined>(undefined);

	const refreshData = useCallback(() => setRefreshKey((k) => k + 1), []);
	useRealtimeUpdate(['topic', 'round'], refreshData);

	useEffect(() => {
		if (!currentUserId) return;
		const deptParams = userDeptId
			? { limit: 0, department_id: userDeptId }
			: { limit: 0 };

		async function fetchTopics() {
			setLoading(true);
			setError('');
			try {
				if (canSeeDept) {
					const [deptRes, myRes] = await Promise.all([
						getTopics(deptParams),
						getTopics({ limit: 0, participant_id: currentUserId }),
					]);
					setDeptTopics(deptRes.data);
					setMyTopics(myRes.data);
				} else {
					const res = await getTopics({
						limit: 0,
						participant_id: currentUserId,
					});
					setMyTopics(res.data);
				}
			} catch {
				setError('Không thể tải danh sách đề tài.');
			} finally {
				setLoading(false);
			}
		}
		void fetchTopics();
	}, [canSeeDept, currentUserId, userDeptId, refreshKey]);

	const activeTopics = canSeeDept
		? category === 'department'
			? deptTopics
			: myTopics
		: myTopics;

	const stats = useMemo(
		() => ({
			submitted: activeTopics.filter((t) => t.status === 'submitted').length,
			approved: activeTopics.filter((t) => t.status === 'approved').length,
			rejected: activeTopics.filter((t) => t.status === 'rejected').length,
			supplement: activeTopics.filter((t) => t.status === 'supplement').length,
			cancelled: activeTopics.filter((t) => t.status === 'cancelled').length,
		}),
		[activeTopics],
	);

	// Derive the active tab: if the user hasn't picked one yet, auto-pick the first
	// non-empty tab in priority order so the list is never blank on first load.
	const activeTab = useMemo<FilterTab>(() => {
		if (_activeTab !== null) return _activeTab;
		if (activeTopics.length === 0) return 'submitted';
		const order: FilterTab[] = [
			'supplement',
			'submitted',
			'approved',
			'rejected',
		];
		return (
			order.find((tab) => activeTopics.some((t) => t.status === tab)) ??
			'submitted'
		);
	}, [_activeTab, activeTopics]);

	const filtered = useMemo(() => {
		let list = activeTopics.filter((t) => t.status === activeTab);
		if (search.trim()) {
			const q = search.toLowerCase();
			list = list.filter(
				(t) =>
					t.title.toLowerCase().includes(q) || t.id.toLowerCase().includes(q),
			);
		}
		return list;
	}, [activeTopics, activeTab, search]);

	const selectedId = useMemo(() => {
		if (userSelectedId && filtered.some((t) => t.id === userSelectedId))
			return userSelectedId;
		return filtered[0]?.id ?? null;
	}, [userSelectedId, filtered]);
	// Đề tài đang mở, cho lượt lưu / tải file về muộn đối chiếu: đã chuyển sang đề tài khác
	// thì không ghi dữ liệu (hay xóa file đang chọn) của đề tài cũ lên màn đang mở
	const selectedIdRef = useRef(selectedId);
	useLayoutEffect(() => {
		selectedIdRef.current = selectedId;
	});

	useEffect(() => {
		let cancelled = false;
		void (async () => {
			// Only reset form/upload state when the topic actually changes, not on background refreshes
			// (refreshKey increments). This prevents pending file selections from being lost when an
			// unrelated SSE event triggers a reload of the same topic.
			if (selectedId !== prevSelectedIdRef.current) {
				prevSelectedIdRef.current = selectedId;
				setEditOpen(false);
				setPendingFiles([]);
				setBatchNote('');
				setUploadError('');
				setEditError('');
				// Lượt lưu / tải của đề tài cũ (nếu còn chạy) không khóa nút của đề tài mới
				setEditLoading(false);
				setUploadLoading(false);
			}
			setRoundDeadlines([]);
			setMembers([]);
			if (!selectedId) {
				setDetailTopic(null);
				setDetailFiles([]);
				setDetailHistory([]);
				return;
			}
			setDetailTopic(null);
			setDetailFiles([]);
			setDetailHistory([]);
			setDetailLoading(true);
			try {
				// Fetch topic first to get round_id, then fetch all remaining data in parallel
				const topic = await getApprovalTopicDetail(selectedId);
				if (cancelled) return;

				const [files, history, dl, mem] = await Promise.all([
					getTopicFiles(selectedId),
					getApprovals(selectedId).catch(() => [] as ApprovalHistory[]),
					topic.round_id
						? getDeadlines(topic.round_id)
						: Promise.resolve([] as RoundDeadline[]),
					getTopicMembers(selectedId).catch(() => []),
				]);
				if (cancelled) return;

				// Set all state in one batch so permissions are computed once with complete data
				setDetailTopic(topic);
				setDetailFiles(files.data ?? []);
				setDetailHistory(history);
				setRoundDeadlines(dl);
				setMembers(mem);
			} catch {
				if (!cancelled) {
					setDetailTopic(null);
					setDetailFiles([]);
					setDetailHistory([]);
				}
			} finally {
				if (!cancelled) setDetailLoading(false);
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [selectedId, refreshKey, currentUserId, setMembers]);

	useEffect(() => {
		if (!editOpen || refData !== null || refDataLoading) return;
		void (async () => {
			setRefDataLoading(true);
			try {
				const [cats, lvls, dpts] = await Promise.all([
					getCategories(),
					getLevels(),
					getDepts(),
				]);
				setRefData({
					categories: cats.data,
					levels: lvls.data,
					depts: dpts.data,
				});
			} catch {
				// silent
			} finally {
				setRefDataLoading(false);
			}
		})();
	}, [editOpen, refData, refDataLoading]);

	const latestApproval = detailHistory[0] ?? null;

	const perms = useMemo(
		() => getTopicPermissions(myRole, roundDeadlines, isSuperuser, detailTopic),
		[myRole, roundDeadlines, isSuperuser, detailTopic],
	);
	const canUploadFiles = perms.canAddFiles;
	const canEditTitle = perms.canEditTitle;
	const canEditInfo = perms.canEditInfo;
	const canEditMembers = perms.canEditMembers;

	function openEdit() {
		if (!detailTopic) return;
		setEditForm({
			title: detailTopic.title,
			description: detailTopic.description ?? '',
			category_id: detailTopic.category_id ?? '',
			level_id: detailTopic.level_id ?? '',
			department_id: detailTopic.department_id ?? '',
		});
		setEditCustomState(detailTopic.custom ?? {});
		setEditErrors({});
		setEditError('');
		memberCtl.setAddingMember(false);
		memberCtl.setEditingMemberId(null);
		memberCtl.setMemberErr('');
		setEditOpen(true);
	}

	async function handleSaveEdit() {
		if (!detailTopic || !editForm.title.trim()) return;
		// Chỉ gửi những trường mốc thời gian đang cho phép.
		const payload: Parameters<typeof updateTopic>[1] = {};
		if (canEditTitle) payload.title = editForm.title.trim();
		if (canEditInfo) {
			payload.description = editForm.description || undefined;
			payload.category_id = editForm.category_id || undefined;
			payload.department_id = editForm.department_id || undefined;
			payload.custom = editCustom;
		}
		// Chỉ kiểm các trường đang được sửa (mốc thời gian cho phép)
		const values: Record<string, unknown> = {};
		if (canEditTitle) values.title = editForm.title;
		if (canEditInfo) {
			values.description = editForm.description;
			values.category_id = editForm.category_id;
			values.department_id = editForm.department_id;
		}
		const errs = editCfg.validate(values, canEditInfo ? editCustom : undefined, { mode: 'edit' });
		setEditErrors(errs);
		if (Object.keys(errs).length) return;
		if (Object.keys(payload).length === 0) {
			setEditOpen(false);
			return;
		}
		const topicId = detailTopic.id;
		const topicTitle = detailTopic.title;
		const stillOpen = () => selectedIdRef.current === topicId;
		setEditLoading(true);
		setEditError('');
		try {
			await updateTopic(topicId, payload);
			if (!stillOpen()) {
				// Đã lưu xong nhưng người dùng đang xem đề tài khác — chỉ báo, không đụng màn đang mở
				refreshData();
				notify.success(`Đã lưu thay đổi đề tài "${topicTitle}"`);
				return;
			}
			const [topic, files] = await Promise.all([
				getApprovalTopicDetail(topicId),
				getTopicFiles(topicId),
			]);
			if (stillOpen()) {
				setDetailTopic(topic);
				setDetailFiles(files.data ?? []);
				setEditOpen(false);
			}
			refreshData();
			notify.success('Đã lưu thay đổi đề tài');
		} catch {
			if (stillOpen()) setEditError('Có lỗi xảy ra khi lưu. Vui lòng thử lại.');
			else notify.error(`Lưu thay đổi đề tài "${topicTitle}" thất bại. Mở lại đề tài để thử lại.`);
		} finally {
			if (stillOpen()) setEditLoading(false);
		}
	}

	async function handleResubmit() {
		if (detailTopic && (await resubmitTopic(detailTopic, pendingFiles.length))) refreshData();
	}

	async function handleUpload() {
		if (!detailTopic || pendingFiles.length === 0) return;
		const topicId = detailTopic.id;
		const topicTitle = detailTopic.title;
		const count = pendingFiles.length;
		// Đã chuyển đề tài thì không xóa file đang chọn / ghi danh sách file của đề tài cũ lên màn mới
		const stillOpen = () => selectedIdRef.current === topicId;
		setUploadLoading(true);
		setUploadError('');
		try {
			await uploadTopicFiles(topicId, pendingFiles, batchNote || undefined);
		} catch (error) {
			console.error('Tải lên file thất bại cho đề tài:', topicId, error);
			if (stillOpen()) {
				setUploadError('Tải lên thất bại. Vui lòng thử lại.');
				setUploadLoading(false);
			} else notify.error(`Tải lên file cho đề tài "${topicTitle}" thất bại. Mở lại đề tài để thử lại.`);
			return;
		}
		if (!stillOpen()) {
			notify.success(`Đã tải lên ${count} file cho đề tài "${topicTitle}"`);
			return;
		}
		setPendingFiles([]);
		setBatchNote('');
		try {
			const files = await getTopicFiles(topicId);
			if (stillOpen()) setDetailFiles(files.data ?? []);
		} catch {
			// upload succeeded — silently ignore list refresh failure
		} finally {
			if (stillOpen()) setUploadLoading(false);
		}
	}

	return {
		refreshData,
		// user info
		fullName,
		userRole,
		initials,
		canSeeDept,
		canRegister,
		canCreateTopic,
		// topics
		deptTopics,
		myTopics,
		loading,
		error,
		// filters
		search,
		setSearch,
		category,
		setCategory,
		activeTab,
		setActiveTab,
		stats,
		filtered,
		selectedId,
		setSelectedId,
		// detail
		detailLoading,
		detailTopic,
		detailFiles,
		detailHistory,
		latestApproval,
		canUploadFiles,
		canEditTitle,
		canEditInfo,
		canEditMembers,
		...memberCtl,
		// file viewer
		fileViewer,
		setFileViewer,
		// edit modal
		editOpen,
		setEditOpen,
		editForm,
		setEditForm,
		editLoading,
		editError,
		editCfg,
		editCustom,
		setEditCustom,
		editErrors,
		refData,
		refDataLoading,
		openEdit,
		handleSaveEdit,
		handleResubmit,
		// file upload
		fileInputRef,
		pendingFiles,
		setPendingFiles,
		batchNote,
		setBatchNote,
		uploadLoading,
		uploadError,
		handleUpload,
		// utils
		formatFileSize,
	};
}
