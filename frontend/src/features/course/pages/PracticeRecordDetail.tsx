import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CheckSvg, ChevLSvg, LayersSvg, XSvg } from '@/assets/icons';
import AdminLayout from '../../../layouts/AdminLayout';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { Button, confirmDialog, InlineLoading } from '@/shared/components';
import crud from '@/shared/components/Table/CrudPage.module.css';
import { usePermission } from '@/shared/hooks/usePermission';
import { showToast } from '@/shared/utils/feedback';
import { formatDateVN } from '@/shared/utils/formatDate';
import { ProgressBar, ProgressLegend } from '@/features/practice/components/ProgressBar';
import { decideEnrollment, getCourse, getEnrollment, getProgramLinks, getRotations } from '../api/courseApi';
import { PracticeDocumentsBar } from '../components/PracticeDocumentsBar';
import { PracticeRecordInfo } from '../components/PracticeRecordInfo';
import { RegistrationReviewTab } from '../components/RegistrationReviewTab';
import { RotationsPanel } from '../components/RotationsPanel';
import {
	ENROLLMENT_STATUS_CFG,
	PROGRESS_LABEL,
	type Course,
	type CourseProgramLink,
	type Enrollment,
	type EnrollmentRotation,
	type EnrollmentUpdate,
} from '../types/course.type';
import styles from './Courses.module.css';
import local from './PracticeRecords.module.css';

type Tab = 'info' | 'registration' | 'rotations';
const NO_LINKS: CourseProgramLink[] = [];
const TABS: { key: Tab; label: string }[] = [
	{ key: 'info', label: 'Thông tin hồ sơ' },
	// Chỉ hiện khi lượt ghi danh tạo từ form /dang-ky-khoa-hoc (có bản khai + hồ sơ đính kèm)
	{ key: 'registration', label: 'Đơn đăng ký' },
	{ key: 'rotations', label: 'Vòng khoa & giấy tờ' },
];

/** Trang 1 hồ sơ thực hành GPHN (thay modal): thanh tiến độ các vòng khoa ở đầu trang · thông tin
 *  hồ sơ tự lưu · đơn đăng ký (nếu có) · vòng khoa kèm giấy tờ (link cũ ?tab=documents về đây). */
export default function PracticeRecordDetail() {
	const { enrollmentId = '' } = useParams();
	const navigate = useNavigate();
	const [params, setParams] = useSearchParams();
	// Lượt ghi danh + khóa học + chương trình nạp cùng một lúc, kèm mã hồ sơ trên URL đã dùng
	// để tải — không bao giờ ghép tên học viên của hồ sơ này với khóa học của hồ sơ khác
	const [record, setRecord] = useState<{
		key: string;
		enrollment: Enrollment;
		course: Course;
		links: CourseProgramLink[];
	} | null>(null);
	// Lượt tải gần nhất lỗi (theo mã hồ sơ): KHÔNG kết luận "không tồn tại" — lỗi mạng ở bước tải
	// khóa học / chương trình, hay lần làm mới tự động thất bại, không có nghĩa hồ sơ đã mất
	const [loadError, setLoadError] = useState<{ key: string; message: string } | null>(null);
	const current = record?.key === enrollmentId ? record : null;
	const enrollment = current?.enrollment ?? null;
	const course = current?.course ?? null;
	const links = current?.links ?? NO_LINKS;
	const failed = loadError?.key === enrollmentId ? loadError.message : null;
	// Ghi danh hộ / nhập Excel không có bản khai ⇒ không có tab "Đơn đăng ký" (link ?tab=registration về tab đầu)
	const tabs = TABS.filter((t) => t.key !== 'registration' || !!enrollment?.registration);
	const tabParam = params.get('tab') === 'documents' ? 'rotations' : params.get('tab');
	const tab: Tab = tabs.find((t) => t.key === tabParam)?.key ?? 'info';
	const [busy, setBusy] = useState(false);
	const perm = usePermission();
	const canEdit = perm.has('courses:update');
	const canApprove = perm.has('courses:approve');

	// Chỉ lượt tải mới nhất được ghi: chuyển hồ sơ hoặc 2 lượt tải (realtime) về lệch thứ tự
	// thì phản hồi cũ bị bỏ
	const loadSeq = useRef(0);
	const load = useCallback(() => {
		const seq = ++loadSeq.current;
		return getEnrollment(enrollmentId)
			.then((e) =>
				Promise.all([getCourse(e.course_id), getProgramLinks(e.course_id)]).then(([c, l]) => {
					if (seq !== loadSeq.current) return;
					setRecord({ key: enrollmentId, enrollment: e, course: c, links: l });
					setLoadError(null);
				}),
			)
			.catch((err) => {
				if (seq === loadSeq.current)
					setLoadError({
						key: enrollmentId,
						message: err instanceof Error && err.message ? err.message : 'Lỗi kết nối, vui lòng thử lại.',
					});
			});
	}, [enrollmentId]);
	useEffect(() => {
		void load();
	}, [load]);
	useRealtimeUpdate(['course_enrollment', 'course'], load);

	// Vòng khoa cho thanh tiến độ — nạp lại mỗi khi hồ sơ đổi (sửa vòng ⇒ onSaved ⇒ load)
	const [bar, setBar] = useState<{ key: string; rows: EnrollmentRotation[] } | null>(null);
	useEffect(() => {
		if (!enrollment || enrollment.status !== 'approved') return;
		let cancelled = false;
		getRotations(enrollment.id)
			.then((r) => !cancelled && setBar({ key: enrollment.id, rows: r.rows }))
			.catch(() => !cancelled && setBar(null));
		return () => {
			cancelled = true;
		};
	}, [enrollment]);
	const barRows = bar?.key === enrollmentId ? bar.rows : null;

	// Về màn Thực hành GPHN, đúng chương trình của hồ sơ
	const back = () =>
		navigate(enrollment?.program_id ? `/admin/gphn?program=${encodeURIComponent(enrollment.program_id)}` : '/admin/gphn');
	const goTab = (key: Tab) => setParams(key === 'info' ? {} : { tab: key }, { replace: true });
	const onSaved = (patch?: EnrollmentUpdate) => {
		if (patch)
			setRecord((r) => (r && r.key === enrollmentId ? { ...r, enrollment: { ...r.enrollment, ...patch } } : r));
		void load();
	};

	const decide = async (status: 'approved' | 'rejected') => {
		if (!enrollment) return;
		if (status === 'rejected' && !(await confirmDialog({
				title: 'Từ chối hồ sơ?',
				message: `Từ chối hồ sơ của ${enrollment.trainee_name}?`,
				confirmLabel: 'Từ chối',
				tone: 'danger',
			}))) return;
		setBusy(true);
		try {
			await decideEnrollment(enrollment.id, status);
			showToast('success', status === 'approved' ? 'Đã duyệt — bước tiếp: xếp lịch thực hành' : 'Đã từ chối hồ sơ');
			await load();
			if (status === 'approved') goTab('rotations');
		} catch (e) {
			showToast('error', (e as Error).message || 'Cập nhật thất bại');
		} finally {
			setBusy(false);
		}
	};

	// Chưa có dữ liệu nào của hồ sơ này mà tải lỗi: báo đúng lỗi máy chủ trả (không tìm thấy / không có
	// quyền / lỗi kết nối) kèm nút thử lại
	if (failed && !current) {
		return (
			<AdminLayout pageTitle='Không tải được hồ sơ'>
				<button type='button'
					className={styles.backLink}
					onClick={back}
				>
					<ChevLSvg /> Thực hành GPHN
				</button>
				<div className={styles.emptyState}>
					<div className={styles.emptyTitle}>Không tải được hồ sơ thực hành</div>
					<p>{failed}</p>
					<Button
						variant='secondary'
						onClick={() => void load()}
					>
						Thử lại
					</Button>
				</div>
			</AdminLayout>
		);
	}

	const status = enrollment ? ENROLLMENT_STATUS_CFG[enrollment.status] : null;
	const approved = enrollment?.status === 'approved';
	const who = enrollment ? enrollment.practice_code || enrollment.trainee_name : '';
	// Còn nộp bổ sung được (chờ duyệt / danh sách chờ) mà chưa đủ hồ sơ bắt buộc
	const filesMissing =
		!!enrollment?.registration &&
		!enrollment.registration.has_dossier &&
		(enrollment.status === 'pending' || enrollment.status === 'waitlisted');

	return (
		<AdminLayout
			pageTitle={enrollment ? `Hồ sơ thực hành — ${enrollment.trainee_name}` : 'Hồ sơ thực hành'}
			breadcrumbs={[{ label: 'Đào tạo' }]}
			headerActions={
				<div className={styles.detailActions}>
					<Button
						variant='secondary'
						icon={<ChevLSvg />}
						onClick={back}
					>
						Danh sách
					</Button>
					{course && (
						<Button
							variant='secondary'
							icon={<LayersSvg />}
							onClick={() => navigate(`/admin/courses/${course.id}`)}
							title='Mở sổ thực hành (khóa GPHN) chứa hồ sơ'
						>
							Mở sổ
						</Button>
					)}
				</div>
			}
		>
			{!enrollment ? (
				<InlineLoading />
			) : (
				<>
					{failed && (
						// Đang có dữ liệu mà lần làm mới lỗi: giữ nguyên nội dung, chỉ báo có thể chưa mới nhất
						<div
							className={styles.errorBanner}
							role='status'
						>
							Không làm mới được hồ sơ ({failed}) — nội dung bên dưới có thể chưa phải mới nhất.{' '}
							<button
								type='button'
								className={styles.btnGhost}
								onClick={() => void load()}
							>
								Thử lại
							</button>
						</div>
					)}
					<div className={styles.summaryCard}>
						<div className={styles.summaryChips}>
							{status && (
								<span
									className={styles.badge}
									style={{ background: status.bg, color: status.color }}
								>
									{status.label}
								</span>
							)}
							{approved && (
								<span className={styles.summaryChip}>{PROGRESS_LABEL[enrollment.progress_status ?? 'in_progress']}</span>
							)}
							{enrollment.practice_code && <span className={styles.summaryChip}>Mã {enrollment.practice_code}</span>}
							<span className={styles.summaryChip}>
								{enrollment.program_code || enrollment.program_name || 'Chưa chọn chương trình'}
							</span>
							{course && <span className={styles.summaryChip}>{course.name}</span>}
							{(enrollment.start_date || enrollment.end_date) && (
								<span className={styles.summaryChip}>
									{formatDateVN(enrollment.start_date) || '…'} – {formatDateVN(enrollment.end_date) || '…'}
								</span>
							)}
							{approved && !enrollment.rotation_total && (
								<span className={`${styles.summaryChip} ${local.warn}`}>Chưa xếp lịch</span>
							)}
						</div>
						{enrollment.status === 'pending' && canApprove && (
							<div className={styles.summaryChips}>
								<span className={styles.hint}>Hồ sơ đang chờ duyệt — duyệt xong mới xếp lịch thực hành.</span>
								<Button
									size='sm'
									icon={<CheckSvg />}
									loading={busy}
									onClick={() => void decide('approved')}
								>
									Duyệt hồ sơ
								</Button>
								<Button
									size='sm'
									variant='secondary'
									icon={<XSvg />}
									disabled={busy}
									onClick={() => void decide('rejected')}
								>
									Từ chối
								</Button>
							</div>
						)}
					</div>

					{approved && barRows && barRows.length > 0 && (
						<div className={local.panel}>
							<ProgressBar
								size='lg'
								segments={barRows}
								from={enrollment.start_date}
								to={enrollment.end_date}
								ariaLabel='Các vòng khoa'
								onSelect={() => goTab('rotations')}
							/>
							<div style={{ marginTop: 'var(--space-3)' }}>
								<ProgressLegend />
							</div>
						</div>
					)}

					<div
						className={crud.tabs}
						role='tablist'
					>
						{tabs.map((t) => (
							<button
								key={t.key}
								type='button'
								role='tab'
								aria-selected={tab === t.key}
								className={`${crud.tabBtn} ${tab === t.key ? crud.tabBtnActive : ''}`}
								onClick={() => goTab(t.key)}
							>
								{t.label}
								{t.key === 'rotations' && <span>({enrollment.rotation_total})</span>}
								{t.key === 'registration' && filesMissing && <span className={local.warn}>Thiếu hồ sơ</span>}
							</button>
						))}
					</div>

					{tab === 'info' && (
						<PracticeRecordInfo
							key={enrollment.id}
							enrollment={enrollment}
							programLinks={links}
							canEdit={canEdit}
							onSaved={onSaved}
						/>
					)}
					{tab === 'registration' && (
						<div className={local.panel}>
							<RegistrationReviewTab
								key={enrollment.id}
								enrollmentId={enrollment.id}
								traineeName={enrollment.trainee_name}
							/>
						</div>
					)}
					{tab === 'rotations' && (
						<div className={local.panel}>
							<div className={local.docsBlock}>
								<div className={local.sectionTitle}>Giấy tờ chung của hồ sơ</div>
								<PracticeDocumentsBar
									enrollmentId={enrollment.id}
									who={who}
									refreshKey={enrollment}
								/>
							</div>
							<RotationsPanel
								enrollmentId={enrollment.id}
								who={who}
								hasProgram={!!enrollment.program_id}
								approved={approved}
								enrollmentStart={enrollment.start_date ? enrollment.start_date.slice(0, 10) : null}
								onChanged={() => onSaved()}
							/>
						</div>
					)}
				</>
			)}
		</AdminLayout>
	);
}
