import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
	BadgeSvg,
	BookOpenSvg,
	CalendarSvg,
	ChevLSvg,
	ClipboardCheckSvg,
	EditSvg,
	FileTextSvg,
	UserCheckSvg,
} from '@/assets/icons';
import { apiClient } from '@/shared/api/axios';
import { avatarColor, getInitials } from '@/shared/utils';
import { usePermission } from '@/shared/hooks/usePermission';
import { showToast } from '@/shared/utils/feedback';
import AdminLayout from '../../../layouts/AdminLayout';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { getTrainee, updateTrainee } from '../api/traineeApi';
import { TraineeAttendanceTab } from '../components/TraineeAttendanceTab';
import { TraineeDocumentsTab } from '../components/TraineeDocumentsTab';
import { TraineeDocStateBadge } from '../components/TraineeDocState';
import { TraineeEnrollmentsTab } from '../components/TraineeEnrollmentsTab';
import { TraineeFormModal } from '../components/TraineeFormModal';
import { TraineeInfoTab } from '../components/TraineeInfoTab';
import { TraineeScheduleTab } from '../components/TraineeScheduleTab';
import { TraineeCertificatesTab, TraineeResultsTab } from '../components/TraineeResultsTab';
import type { SimpleItem } from '../hooks/useTrainees';
import type { Trainee, TraineeFormData } from '../types/trainee.type';
import styles from './Trainees.module.css';
import ds from './TraineeDetail.module.css';
import { getDepartmentOptions } from '@/features/department/api/departmentApi';

export type TraineeDetailTab = 'info' | 'documents' | 'courses' | 'schedule' | 'attendance' | 'results' | 'certificates';

const TABS: { key: TraineeDetailTab; label: string; icon: ReactNode }[] = [
	{ key: 'info', label: 'Thông tin cá nhân', icon: <UserCheckSvg /> },
	{ key: 'documents', label: 'Hồ sơ PDF', icon: <FileTextSvg /> },
	{ key: 'courses', label: 'Khóa học / chương trình', icon: <BookOpenSvg /> },
	{ key: 'schedule', label: 'Lịch học', icon: <CalendarSvg /> },
	{ key: 'attendance', label: 'Điểm danh', icon: <CalendarSvg /> },
	{ key: 'results', label: 'Kết quả & điểm', icon: <ClipboardCheckSvg /> },
	{ key: 'certificates', label: 'Chứng chỉ / CME', icon: <BadgeSvg /> },
];

/** Hồ sơ học viên đầy đủ (giai đoạn 3) — trang riêng /admin/trainees/:id?tab=… thay cho modal 3 tab. */
export default function TraineeDetail() {
	const { id = '' } = useParams();
	const tabUid = useId();
	const navigate = useNavigate();
	const [params, setParams] = useSearchParams();
	const { has } = usePermission();
	// Hồ sơ kèm mã trên URL đã dùng để tải. Chuyển A → B trên cùng tuyến thì bản của A
	// không còn khớp URL — ẩn đi (kể cả nút sửa) cho tới khi B tải xong.
	const [loaded, setLoaded] = useState<{ key: string; data: Trainee } | null>(null);
	const [notFoundKey, setNotFoundKey] = useState<string | null>(null);
	// Mã hồ sơ lúc mở form sửa — lưu luôn vào đúng hồ sơ đó, không lấy mã từ URL lúc bấm lưu
	const [editingKey, setEditingKey] = useState<string | null>(null);
	// Hồ sơ đang lưu — form của hồ sơ khác không bị khóa theo lượt lưu này
	const [savingKey, setSavingKey] = useState<string | null>(null);
	// Sang hồ sơ khác khi form đang mở thì đóng form (lượt lưu đang chạy vẫn ghi vào hồ sơ cũ)
	if (editingKey !== null && editingKey !== id) setEditingKey(null);
	const trainee = loaded?.key === id ? loaded.data : null;
	const notFound = notFoundKey === id;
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
					setNotFoundKey(null);
				})
				.catch(() => {
					if (idRef.current === id) setNotFoundKey(id);
				}),
		[id],
	);
	useEffect(() => {
		void load();
	}, [load]);
	useRealtimeUpdate('trainee', load);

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

	const back = (
		<button type='button'
			className={ds.backLink}
			// Quay lại trang vừa mở (Học viên của 1 loại / Tất cả học viên); vào thẳng link thì về danh bạ chung
			onClick={() => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/admin/trainees'))}
		>
			<ChevLSvg /> Danh sách học viên
		</button>
	);

	if (notFound)
		return (
			<AdminLayout pageTitle='Không tìm thấy'>
				{back}
				<div className={styles.subEmpty}>Học viên không tồn tại hoặc bạn không có quyền xem.</div>
			</AdminLayout>
		);

	const go = (t: TraineeDetailTab) => setParams({ tab: t }, { replace: true });
	const canEdit = has('trainees:update');

	return (
		<AdminLayout
			pageTitle={trainee?.full_name ?? 'Hồ sơ học viên'}
			breadcrumbs={[{ label: 'Đào tạo' }]}
			headerActions={
				trainee &&
				canEdit && (
					<button type='button'
						className={styles.btnGhost}
						onClick={() => setEditingKey(id)}
					>
						<EditSvg /> Chỉnh sửa thông tin
					</button>
				)
			}
		>
			{back}
			{trainee && (
				<>
					<TraineeSummary
						trainee={trainee}
						showDocs={tabs.some((t) => t.key === 'documents')}
						onOpen={go}
					/>
					<div className={ds.panel}>
						<div
							className={ds.tabs}
							role='tablist'
							aria-label='Các phần của hồ sơ học viên'
						>
							{tabs.map((t) => (
								<button type='button'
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

/** Thẻ tóm tắt đầu trang: định danh nhanh + số khóa / giấy tờ bắt buộc (bấm để sang tab tương ứng). */
function TraineeSummary({
	trainee,
	showDocs,
	onOpen,
}: {
	trainee: Trainee;
	showDocs: boolean;
	onOpen: (tab: TraineeDetailTab) => void;
}) {
	const c = avatarColor(trainee.id);
	const unit = trainee.department_name ?? trainee.workplace;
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
						{trainee.id}
						{trainee.legacy_code ? ` · Mã cũ ${trainee.legacy_code}` : ''}
					</div>
					<div className={ds.tags}>
						{trainee.trainee_type_name && <span className={ds.chipInfo}>{trainee.trainee_type_name}</span>}
						<span className={trainee.is_active ? ds.chipDone : ds.chipMuted}>
							{trainee.is_active ? 'Hoạt động' : 'Ngừng hoạt động'}
						</span>
						{trainee.account_granted && trainee.account_active === false ? (
							<span className={ds.chipMissing}>Tài khoản đã khóa</span>
						) : (
							<span className={trainee.account_granted ? ds.chipDone : ds.chipMuted}>
								{trainee.account_granted ? 'Đã cấp tài khoản' : 'Chưa cấp tài khoản'}
							</span>
						)}
						{trainee.is_employee && <span className={ds.chipInfo}>Nhân viên BV</span>}
					</div>
				</div>
			</div>
			<div className={ds.facts}>
				<Fact label={trainee.is_employee ? 'Khoa / Phòng' : 'Đơn vị công tác'}>{unit ?? '—'}</Fact>
				<Fact label='Điện thoại'>{trainee.phone ?? '—'}</Fact>
				<Fact label='Trình độ'>{trainee.qualification ?? '—'}</Fact>
				<Fact
					label='Khóa học'
					onClick={() => onOpen('courses')}
				>
					{trainee.enrollment_count ?? 0} lượt ghi danh
				</Fact>
				{showDocs && (
					<Fact
						label='Hồ sơ PDF'
						onClick={() => onOpen('documents')}
					>
						<TraineeDocStateBadge state={trainee.doc_state} />
					</Fact>
				)}
			</div>
		</div>
	);
}

function Fact({ label, children, onClick }: { label: string; children: ReactNode; onClick?: () => void }) {
	const body = (
		<>
			<span className={ds.factLabel}>{label}</span>
			<span className={ds.factValue}>{children}</span>
		</>
	);
	return onClick ? (
		<button
			type='button'
			className={`${ds.fact} ${ds.factLink}`}
			onClick={onClick}
		>
			{body}
		</button>
	) : (
		<div className={ds.fact}>{body}</div>
	);
}
