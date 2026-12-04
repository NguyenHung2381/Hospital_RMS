import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
	ArrowRSvg,
	BadgeSvg,
	BookOpenSvg,
	CalendarSvg,
	ChevLSvg,
	ClipboardCheckSvg,
	EditSvg,
	FileTextSvg,
	ListChecksSvg,
	UserCheckSvg,
} from '@/assets/icons';
import { apiClient } from '@/shared/api/axios';
import { ApiError, userMessage } from '@/shared/api/http';
import { ErrorState, InlineLoading } from '@/shared/components';
import { avatarColor, getInitials } from '@/shared/utils';
import { usePermission } from '@/shared/hooks/usePermission';
import { showToast } from '@/shared/utils/feedback';
import AdminLayout from '../../../layouts/AdminLayout';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { getTrainee, updateTrainee } from '../api/traineeApi';
import { TraineeAttendanceTab } from '../components/TraineeAttendanceTab';
import { TraineeDocumentsTab } from '../components/TraineeDocumentsTab';
import { TraineeEnrollmentsTab } from '../components/TraineeEnrollmentsTab';
import { TraineeFormModal } from '../components/TraineeFormModal';
import { TraineeInfoTab } from '../components/TraineeInfoTab';
import { TraineeScheduleTab } from '../components/TraineeScheduleTab';
import { TraineeCertificatesTab, TraineeResultsTab } from '../components/TraineeResultsTab';
import type { SimpleItem } from '../hooks/useTrainees';
import type { Trainee, TraineeFormData } from '../types/trainee.type';
import { readTraineeDetailState } from '../utils/detailNav';
import styles from './Trainees.module.css';
import ds from './TraineeDetail.module.css';
import { getDepartmentOptions } from '@/features/department/api/departmentApi';

export type TraineeDetailTab = 'info' | 'documents' | 'courses' | 'schedule' | 'attendance' | 'results' | 'certificates';

const TABS: { key: TraineeDetailTab; label: string; icon: ReactNode }[] = [
	{ key: 'info', label: 'Thông tin cá nhân', icon: <UserCheckSvg /> },
	{ key: 'documents', label: 'Giấy tờ', icon: <FileTextSvg /> },
	{ key: 'courses', label: 'Khóa học', icon: <BookOpenSvg /> },
	{ key: 'schedule', label: 'Lịch học', icon: <CalendarSvg /> },
	{ key: 'attendance', label: 'Điểm danh', icon: <ListChecksSvg /> },
	{ key: 'results', label: 'Kết quả', icon: <ClipboardCheckSvg /> },
	// Giữ đủ 2 ý: người dùng tìm chứng chỉ và tín chỉ CME ở cùng mục này
	{ key: 'certificates', label: 'Chứng chỉ / CME', icon: <BadgeSvg /> },
];

/** Vì sao không hiện được hồ sơ: chỉ báo "không tồn tại / không có quyền" khi máy chủ nói vậy */
type LoadFailure = { key: string; kind: 'notFound' | 'forbidden' | 'failed'; message: string };

const failureOf = (key: string, err: unknown): LoadFailure => {
	const status = err instanceof ApiError ? err.status : undefined;
	if (status === 404 || status === 400) return { key, kind: 'notFound', message: '' };
	if (status === 403) return { key, kind: 'forbidden', message: '' };
	return {
		key,
		kind: 'failed',
		message: err instanceof ApiError ? err.message : userMessage(err, 'Không tải được hồ sơ học viên'),
	};
};

/** Hồ sơ học viên đầy đủ (giai đoạn 3) — trang riêng /admin/trainees/:id?tab=… thay cho modal 3 tab. */
export default function TraineeDetail() {
	const { id = '' } = useParams();
	const tabUid = useId();
	const navigate = useNavigate();
	const location = useLocation();
	const [params, setParams] = useSearchParams();
	const { has } = usePermission();
	// Hồ sơ kèm mã trên URL đã dùng để tải. Chuyển A → B trên cùng tuyến thì bản của A
	// không còn khớp URL — ẩn đi (kể cả nút sửa) cho tới khi B tải xong.
	const [loaded, setLoaded] = useState<{ key: string; data: Trainee } | null>(null);
	const [failure, setFailure] = useState<LoadFailure | null>(null);
	const [retrying, setRetrying] = useState(false);
	// Mã hồ sơ lúc mở form sửa — lưu luôn vào đúng hồ sơ đó, không lấy mã từ URL lúc bấm lưu
	const [editingKey, setEditingKey] = useState<string | null>(null);
	// Hồ sơ đang lưu — form của hồ sơ khác không bị khóa theo lượt lưu này
	const [savingKey, setSavingKey] = useState<string | null>(null);
	// Sang hồ sơ khác khi form đang mở thì đóng form (lượt lưu đang chạy vẫn ghi vào hồ sơ cũ)
	if (editingKey !== null && editingKey !== id) setEditingKey(null);
	const trainee = loaded?.key === id ? loaded.data : null;
	const failed = failure?.key === id ? failure : null;
	// Mã đang trên URL, cho phản hồi về muộn đối chiếu
	const idRef = useRef(id);
	useLayoutEffect(() => {
		idRef.current = id;
	});
	const [traineeTypes, setTraineeTypes] = useState<SimpleItem[]>([]);
	const [departments, setDepartments] = useState<SimpleItem[]>([]);

	// File hồ sơ là dữ liệu nhạy cảm — backend chặn bằng trainees:read_sensitive
	const tabs = TABS.filter((t) => t.key !== 'documents' || has('trainees:read_sensitive'));
	const tab = tabs.find((t) => t.key === params.get('tab'))?.key ?? 'info';

	const load = useCallback(
		() =>
			getTrainee(id)
				.then((data) => {
					// Đã rời sang hồ sơ khác thì bỏ — không đè dữ liệu của hồ sơ đang mở
					if (idRef.current !== id) return;
					setLoaded({ key: id, data });
					setFailure(null);
				})
				.catch((err) => {
					if (idRef.current === id) setFailure(failureOf(id, err));
				}),
		[id],
	);
	useEffect(() => {
		void load();
	}, [load]);
	useRealtimeUpdate('trainee', load);

	const retry = () => {
		setRetrying(true);
		void load().finally(() => setRetrying(false));
	};

	const editing = editingKey !== null;
	useEffect(() => {
		if (!editing || traineeTypes.length) return;
		apiClient
			.get<{ data: SimpleItem[] }>('/trainee-types?limit=0')
			.then((r) => setTraineeTypes(r.data))
			.catch(() => {});
		getDepartmentOptions<SimpleItem>().then(setDepartments)
			.catch(() => {});
	}, [editing, traineeTypes.length]);

	const handleEdit = async (form: TraineeFormData) => {
		const key = editingKey;
		if (!key) return;
		setSavingKey(key);
		try {
			const updated = await updateTrainee(key, form);
			if (idRef.current === key) setLoaded({ key, data: updated });
			// Chỉ đóng form của chính hồ sơ vừa lưu — đã sang hồ sơ khác và mở form của nó
			// thì để nguyên, không làm mất phần đang nhập
			setEditingKey((k) => (k === key ? null : k));
			showToast('success', `Đã cập nhật học viên ${updated.full_name}`);
		} catch (err) {
			showToast('error', err instanceof Error ? err.message : 'Cập nhật thất bại');
		} finally {
			setSavingKey((k) => (k === key ? null : k));
		}
	};

	// Mở từ 1 danh sách (danh bạ, học viên của khóa, kết quả khóa...): nơi mở gửi kèm nhãn,
	// quay lại đúng mục lịch sử đó (danh sách tự khôi phục lọc + vị trí). Vào thẳng link /
	// tải lại trang mất lịch sử ⇒ về danh bạ chung, ghi đúng tên đích.
	const from = readTraineeDetailState(location.state);
	const canGoBack = !!from && window.history.state?.idx > 0;
	const back = (
		<button
			type='button'
			className={ds.backLink}
			onClick={() => (canGoBack ? navigate(-1) : navigate('/admin/trainees'))}
		>
			<ChevLSvg /> {canGoBack ? from.backLabel : 'Về danh bạ học viên'}
		</button>
	);

	// Lỗi tạm thời khi đang có dữ liệu (vd làm mới do realtime) thì giữ nguyên hồ sơ đang xem
	if (failed && (failed.kind !== 'failed' || !trainee)) {
		const title =
			failed.kind === 'notFound'
				? 'Không tìm thấy học viên'
				: failed.kind === 'forbidden'
					? 'Không có quyền xem hồ sơ'
					: 'Không tải được hồ sơ học viên';
		return (
			<AdminLayout pageTitle={title}>
				{back}
				{failed.kind === 'failed' ? (
					<ErrorState
						title={title}
						desc={failed.message}
						onRetry={retry}
						retrying={retrying}
					/>
				) : (
					<ErrorState
						title={title}
						desc={
							failed.kind === 'notFound'
								? 'Hồ sơ học viên này không còn trong hệ thống — có thể đã bị xóa hoặc gộp vào hồ sơ khác.'
								: 'Tài khoản của bạn không được xem hồ sơ học viên này. Liên hệ quản trị nếu cần quyền.'
						}
					/>
				)}
			</AdminLayout>
		);
	}

	// Đổi tab giữ nguyên state điều hướng (nhãn nút quay lại)
	const go = (t: TraineeDetailTab) => setParams({ tab: t }, { replace: true, state: location.state });
	const canEdit = has('trainees:update');

	return (
		<AdminLayout
			pageTitle={trainee?.full_name ?? 'Hồ sơ học viên'}
			breadcrumbs={[{ label: 'Đào tạo' }]}
			headerActions={
				trainee &&
				canEdit && (
					<button
						type='button'
						className={styles.btnGhost}
						onClick={() => setEditingKey(id)}
					>
						<EditSvg /> Chỉnh sửa thông tin
					</button>
				)
			}
		>
			{back}
			{!trainee && (
				<div className={ds.loadingCard}>
					<InlineLoading label='Đang tải hồ sơ học viên…' />
				</div>
			)}
			{trainee && (
				<>
					<TraineeSummary
						trainee={trainee}
						showDocs={tabs.some((t) => t.key === 'documents')}
						canReview={canEdit}
						onOpen={go}
					/>
					<div className={ds.panel}>
						<div
							className={ds.tabs}
							role='tablist'
							aria-label='Các phần của hồ sơ học viên'
						>
							{tabs.map((t) => (
								<button
									type='button'
									key={t.key}
									role='tab'
									id={`${tabUid}-tab-${t.key}`}
									aria-controls={`${tabUid}-panel`}
									aria-selected={tab === t.key}
									className={`${styles.detailTabBtn} ${tab === t.key ? styles.detailTabBtnActive : ''}`}
									onClick={() => go(t.key)}
								>
									{t.icon} {t.label}
								</button>
							))}
						</div>
						<div
							className={ds.body}
							role='tabpanel'
							id={`${tabUid}-panel`}
							aria-labelledby={`${tabUid}-tab-${tab}`}
						>
							{tab === 'info' && (
								<TraineeInfoTab
									trainee={trainee}
									canManageAccount={has('trainees:manage')}
									onChanged={() => void load()}
								/>
							)}
							{tab === 'documents' && (
								<TraineeDocumentsTab
									traineeId={id}
									canEdit={canEdit}
								/>
							)}
							{tab === 'courses' && <TraineeEnrollmentsTab traineeId={id} />}
							{tab === 'schedule' && <TraineeScheduleTab traineeId={id} />}
							{tab === 'attendance' && <TraineeAttendanceTab traineeId={id} />}
							{tab === 'results' && <TraineeResultsTab traineeId={id} />}
							{tab === 'certificates' && <TraineeCertificatesTab traineeId={id} />}
						</div>
					</div>
				</>
			)}
			{/* Form chỉ mở khi hồ sơ đang hiển thị đúng là hồ sơ đã bấm sửa */}
			{trainee && editingKey === id && (
				<TraineeFormModal
					mode='edit'
					trainee={trainee}
					traineeTypes={traineeTypes}
					departments={departments}
					onClose={() => setEditingKey(null)}
					onSave={handleEdit}
					loading={savingKey === id}
				/>
			)}
		</AdminLayout>
	);
}

/** Nhãn trạng thái ghi rõ đối tượng ("Trạng thái hồ sơ: …", "Tài khoản đăng nhập: …") */
function StatusChip({ subject, value, className }: { subject: string; value: string; className: string }) {
	return (
		<span className={className}>
			<span className={ds.chipSubject}>{subject}:</span> {value}
		</span>
	);
}

/**
 * Thẻ tóm tắt đầu trang — chỉ những gì cần nhận diện nhanh: mã, trạng thái, đơn vị, 1 cách
 * liên hệ. Thông tin đầy đủ ở tab "Thông tin cá nhân". Bên phải là lối tắt có tên hành động.
 * Chỉ trạng thái cần xử lý mới có màu (hồ sơ ngừng hoạt động, tài khoản bị khóa).
 */
function TraineeSummary({
	trainee,
	showDocs,
	canReview,
	onOpen,
}: {
	trainee: Trainee;
	showDocs: boolean;
	/** Người xem duyệt được giấy tờ ⇒ giấy tờ chờ duyệt là việc của họ (màu "chờ bạn xử lý") */
	canReview: boolean;
	onOpen: (tab: TraineeDetailTab) => void;
}) {
	const c = avatarColor(trainee.id);
	const unit = trainee.department_name ?? trainee.workplace;
	const contact = trainee.phone ? { label: 'Điện thoại', value: trainee.phone } : { label: 'Email', value: trainee.email };
	const enrollments = trainee.enrollment_count ?? 0;
	const accountValue = !trainee.account_granted
		? trainee.staff_user_id
			? 'TK nhân viên'
			: trainee.is_employee
				? 'Chưa gắn TK nhân viên'
				: 'Chưa cấp'
		: trainee.account_active === false
			? 'Đã khóa'
			: 'Đang dùng';
	const docState = trainee.doc_state ?? 'missing';
	const docShortcut =
		docState === 'pending'
			? 'Xem giấy tờ chờ duyệt'
			: docState === 'done'
				? 'Xem giấy tờ đã duyệt'
				: canReview
					? 'Tải lên giấy tờ'
					: 'Xem giấy tờ (chưa nộp)';
	return (
		<div className={ds.summaryCard}>
			<div className={ds.identity}>
				<div
					className={ds.avatar}
					style={{ background: c.bg, color: c.color }}
				>
					{getInitials(trainee.full_name)}
				</div>
				<div className={ds.identityText}>
					<div className={ds.code}>
						Mã học viên {trainee.id}
						{trainee.legacy_code ? ` · Mã cũ ${trainee.legacy_code}` : ''}
					</div>
					<div className={ds.tags}>
						<StatusChip
							subject='Trạng thái hồ sơ'
							value={trainee.is_active ? 'Hoạt động' : 'Ngừng hoạt động'}
							className={trainee.is_active ? ds.chipPlain : ds.chipWarn}
						/>
						<StatusChip
							subject='Tài khoản đăng nhập'
							value={accountValue}
							className={accountValue === 'Đã khóa' ? ds.chipMissing : ds.chipPlain}
						/>
						{trainee.trainee_type_name && <span className={ds.chipInfo}>{trainee.trainee_type_name}</span>}
						{trainee.is_employee && <span className={ds.chipInfo}>Nhân viên BV</span>}
					</div>
					<dl className={ds.facts}>
						<div className={ds.fact}>
							<dt className={ds.factLabel}>{trainee.is_employee ? 'Khoa / Phòng' : 'Đơn vị công tác'}</dt>
							<dd className={ds.factValue}>{unit ?? '—'}</dd>
						</div>
						<div className={ds.fact}>
							<dt className={ds.factLabel}>{contact.label}</dt>
							<dd className={ds.factValue}>{contact.value ?? '—'}</dd>
						</div>
					</dl>
				</div>
			</div>
			<div className={ds.shortcuts}>
				{enrollments > 0 ? (
					<Shortcut
						icon={<BookOpenSvg />}
						onClick={() => onOpen('courses')}
					>
						Xem {enrollments} lượt ghi danh
					</Shortcut>
				) : (
					<span className={ds.shortcutNote}>Chưa ghi danh khóa nào</span>
				)}
				{showDocs && (
					<Shortcut
						icon={<FileTextSvg />}
						attention={docState === 'pending' && canReview}
						onClick={() => onOpen('documents')}
					>
						{docShortcut}
					</Shortcut>
				)}
			</div>
		</div>
	);
}

function Shortcut({
	icon,
	attention,
	onClick,
	children,
}: {
	icon: ReactNode;
	attention?: boolean;
	onClick: () => void;
	children: ReactNode;
}) {
	return (
		<button
			type='button'
			className={attention ? `${ds.shortcut} ${ds.shortcutAttention}` : ds.shortcut}
			onClick={onClick}
		>
			{icon}
			<span className={ds.shortcutLabel}>{children}</span>
			<ArrowRSvg className={ds.shortcutArrow} />
		</button>
	);
}
