import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ActionMenu } from '@/shared/components/ActionMenu';
import {
	CalendarSvg,
	ChevDSvg,
	ClockSvg,
	ChevLSvg,
	CopySvg,
	DownloadSvg,
	EditSvg,
	HistorySvg,
	KeySvg,
	LockSvg,
	MoreVSvg,
	QrSvg,
} from '@/assets/icons';
import { CourseCloneModal } from '../components/CourseCloneModal';
import AdminLayout from '../../../layouts/AdminLayout';
import { alertDialog, Button, confirmDialog, ErrorState, HelpTip, InlineLoading, promptDialog } from '@/shared/components';
import { ApiError } from '@/shared/api/http';
import { showToast } from '@/shared/utils/feedback';
import { formatDateRange, formatStamp } from '@/shared/utils';
import { usePermission } from '@/shared/hooks/usePermission';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { closeCourse, getCourse, getCourseClosingLog, reopenCourse, updateCourse } from '../api/courseApi';
import { AttendanceModal } from '../components/AttendanceModal';
import { CourseDocumentsTab } from '../components/CourseDocumentsTab';
import { CourseProgramList, type ProgramStats } from '../components/CourseProgramList';
import { classesOf, programClassStatus, programDates } from '../utils/programClass';
import { CourseFormModal } from '../components/CourseFormModal';
import { CourseRegisterLinkModal } from '../components/CourseRegisterLinkModal';
import { EnrollmentsTab } from '../components/EnrollmentsTab';
import { FingerprintTab } from '../components/FingerprintTab';
import { TimesheetTab } from '../components/TimesheetTab';
import { EnrollmentExportModal } from '../components/EnrollmentExportModal';
import { ExamsTab } from '../components/ExamsTab';
import { ResultsTab } from '../components/ResultsTab';
import { SessionsTab } from '../components/SessionsTab';
import { TuitionTab } from '../components/TuitionTab';
import { useCourseDetail, type DetailTab } from '../hooks/useCourseDetail';
import { CLASS_TYPES, DISPLAY_STATUS_CFG, TRAINING_TYPE, type Course, type CourseFormData } from '../types/course.type';
import { CourseTt32Strip } from '../components/CourseTt32Strip';
import { exportCourseDossier } from '../api/courseApi';
import { saveBlob } from '@/shared/utils/saveBlob';
import { ATTENDANCE_MODE } from '@/shared/utils/attendanceMode';
import ProgramTags from '../components/ProgramTags';
import { ProgramDocumentsPanel } from '../../training-program/components/ProgramDocumentsPanel';
import styles from './Courses.module.css';
import { CustomValuesInline, useFormConfig } from '@/shared/formConfig';
import { useModules } from '@/shared/hooks/useModules';

type Step = DetailTab;

// Các phần việc của khóa (?tab=). label = tên nút chọn trong tab gộp (GROUPS).
const STEPS: { key: Step; label: string }[] = [
	{ key: 'enrollments', label: 'Danh sách học viên' },
	{ key: 'fingerprints', label: 'Vân tay' },
	{ key: 'tuition', label: 'Học phí' },
	{ key: 'sessions', label: 'Bài học & lịch học' },
	{ key: 'timesheet', label: 'Bảng chấm công' },
	{ key: 'documents', label: 'Tài liệu' },
	{ key: 'exams', label: 'Đề thi trực tuyến' },
	{ key: 'results', label: 'Bảng điểm & chứng chỉ' },
];
// 8 phần việc gom thành 5 tab theo luồng làm việc: ghi danh → lịch → chấm công → tài liệu → thi & kết quả.
// Phần đi cặp (học viên – học phí, chấm công – vân tay, bảng điểm – đề thi) chung 1 tab, đổi bằng nút
// chọn dưới thanh tab. ?tab= vẫn là phần việc ⇒ link cũ (vd ?tab=sessions&attend=) vẫn đúng.
const GROUPS: { key: string; label: string; title: string; steps: Step[] }[] = [
	{ key: 'students', label: 'Học viên', title: 'Học viên, hồ sơ ghi danh và học phí', steps: ['enrollments', 'tuition'] },
	{ key: 'schedule', label: 'Bài học & lịch học', title: 'Bài học, buổi học và giảng viên phụ trách', steps: ['sessions'] },
	{
		key: 'attendance',
		label: 'Chấm công',
		title: 'Bảng chấm công theo buổi / ngày và vân tay học viên trên máy chấm công',
		steps: ['timesheet', 'fingerprints'],
	},
	{ key: 'documents', label: 'Tài liệu', title: 'Tài liệu học tập của khóa', steps: ['documents'] },
	{ key: 'assessment', label: 'Thi & kết quả', title: 'Đề thi trực tuyến, bảng điểm và chứng chỉ', steps: ['exams', 'results'] },
];
// Khóa GPHN: mỗi học viên có lịch vòng riêng, kết quả theo vòng ⇒ không có lịch chung / thi / bảng điểm.
const PRACTICE_STEPS = new Set<Step>(['enrollments', 'fingerprints', 'tuition', 'timesheet', 'documents']);
const isPracticeCourse = (c: Course | null) => !!c && (c.is_rolling || c.training_type_id === TRAINING_TYPE.GPHN);

const range = formatDateRange;

/** Trang chi tiết khóa học.
 *  Khóa nhiều chương trình (ĐTLT / CTCV): tầng đầu là danh sách chương trình; chọn 1 chương trình (?program=)
 *  thì mỗi phần việc của chương trình đó là 1 tab. "Xem toàn khóa" = ?tab= không kèm program (mọi chương trình).
 *  Khóa 0–1 chương trình và khóa GPHN: vào thẳng các tab. */
export default function CourseDetail() {
	const { id = '' } = useParams();
	const navigate = useNavigate();
	const [params, setParams] = useSearchParams();
	const tabParam = params.get('tab');

	const [course, setCourse] = useState<Course | null>(null);
	const [notFound, setNotFound] = useState(false);
	const [loadError, setLoadError] = useState('');
	// Đổi khóa (vd Nhân bản → mở khóa mới): bỏ dữ liệu khóa cũ ngay, không hiện tạm tên / học viên khóa trước
	const [shownId, setShownId] = useState(id);
	if (shownId !== id) {
		setShownId(id);
		setCourse(null);
		setNotFound(false);
		setLoadError('');
	}
	// Trường tùy chỉnh (Cấu hình form 'course')
	const customCfg = useFormConfig('course', 'admin');
	const [editing, setEditing] = useState(false);
	const [saving, setSaving] = useState(false);
	const [sharing, setSharing] = useState(false);
	const [cloning, setCloning] = useState(false);
	const [exporting, setExporting] = useState(false);
	const d = useCourseDetail(id);
	// Thu học phí tắt ở Cấu hình hệ thống ⇒ bỏ tab Học phí
	const modules = useModules();
	const tuitionOn = modules.tuition;
	// Công tắc Thông tư 32 (Cấu hình hệ thống → Phân hệ chức năng)
	const tt32On = modules.tt32;
	const { reload, loading: detailLoading, sessions, setAttendanceSessionId } = d;
	// ?attend=<buổi> (từ popup Lịch học): mở thẳng hộp điểm danh của buổi đó, không phải tìm trong danh sách bài
	const attendParam = params.get('attend');
	useEffect(() => {
		if (!attendParam || detailLoading) return;
		if (sessions.some((x) => x.id === attendParam)) setAttendanceSessionId(attendParam);
		setParams(
			(p) => {
				p.delete('attend');
				return p;
			},
			{ replace: true },
		);
	}, [attendParam, detailLoading, sessions, setAttendanceSessionId, setParams]);

	const loadCourse = useCallback(
		() =>
			getCourse(id)
				.then((c) => {
					setCourse(c);
					setLoadError('');
				})
				// Chỉ 404/403 mới là "không tồn tại / không có quyền"; mất mạng, lỗi máy chủ → báo lỗi + Thử lại
				.catch((e) => {
					if (e instanceof ApiError && (e.status === 404 || e.status === 403)) setNotFound(true);
					else setLoadError(e instanceof Error ? e.message : 'Không tải được khóa học');
				}),
		[id],
	);
	useEffect(() => {
		void loadCourse();
	}, [loadCourse]);
	useRealtimeUpdate('course', loadCourse);

	const handleEdit = async (form: CourseFormData) => {
		setSaving(true);
		try {
			setCourse(await updateCourse(id, form));
			setEditing(false);
			showToast('success', 'Đã cập nhật khóa học');
			void reload();
		} catch (err) {
			showToast('error', err instanceof Error ? err.message : 'Cập nhật thất bại');
		} finally {
			setSaving(false);
		}
	};

	// Chốt sổ: khóa đã kết thúc → khóa điểm danh / điểm / ghi danh (CSDL chặn ghi). Mở lại cần lý do, có nhật ký.
	const { has } = usePermission();
	const handleCloseBook = () =>
		confirmDialog({
			title: 'Chốt sổ khóa học?',
			message:
				'Sau khi chốt, điểm danh, điểm và ghi danh của khóa không sửa được nữa. Chỉ người có quyền "Mở lại sổ khóa học" mới mở lại được (bắt buộc ghi lý do).',
			confirmLabel: 'Chốt sổ',
			icon: <LockSvg />,
			onConfirm: async () => {
				await closeCourse(id);
				showToast('success', 'Đã chốt sổ khóa học');
				void loadCourse();
				void reload();
			},
		});
	// Gói hồ sơ lưu trữ (TT 32/2023 Điều 9 khoản 4): Excel học viên / lịch / điểm danh / giấy + PDF giấy
	const handleExportDossier = async () => {
		if (!course) return;
		try {
			saveBlob(await exportCourseDossier(course.id), `ho-so-khoa-hoc-${course.id}.zip`);
		} catch (err) {
			showToast('error', err instanceof Error ? err.message : 'Không tải được hồ sơ khóa học');
		}
	};
	const handleReopenBook = () =>
		promptDialog({
			title: 'Mở lại sổ khóa học',
			message: 'Mở lại để sửa điểm danh / điểm / ghi danh. Lý do được lưu vào nhật ký chốt sổ.',
			label: 'Lý do mở lại sổ',
			multiline: true,
			required: true,
			maxLength: 500,
			validate: (v) => (v.trim().length < 5 ? 'Ghi lý do ít nhất 5 ký tự' : null),
			confirmLabel: 'Mở lại sổ',
			icon: <KeySvg />,
			onConfirm: async (reason) => {
				await reopenCourse(id, reason.trim());
				showToast('success', 'Đã mở lại sổ khóa học');
				void loadCourse();
				void reload();
			},
		});
	const showClosingLog = async () => {
		try {
			const log = await getCourseClosingLog(id);
			await alertDialog({
				title: 'Nhật ký chốt sổ',
				icon: <HistorySvg />,
				message: log.length ? (
					<ul className={styles.closingLog}>
						{log.map((r) => (
							<li key={r.id}>
								<strong>{r.action === 'close' ? 'Chốt sổ' : 'Mở lại sổ'}</strong>
								{' · '}
								{formatStamp(r.created_at)}
								{r.actor_name ? ` · ${r.actor_name}` : ''}
								{r.reason && <div className={styles.closingLogReason}>Lý do: {r.reason}</div>}
							</li>
						))}
					</ul>
				) : (
					'Khóa học chưa từng chốt sổ.'
				),
			});
		} catch (err) {
			showToast('error', err instanceof Error ? err.message : 'Không tải được nhật ký chốt sổ');
		}
	};

	if (loadError && !course) {
		return (
			<AdminLayout pageTitle='Chi tiết khóa học'>
				<button
					type='button'
					className={styles.backLink}
					onClick={() => navigate(-1)}
				>
					<ChevLSvg /> Quay lại
				</button>
				<ErrorState
					desc={loadError}
					onRetry={() => {
						setLoadError('');
						void loadCourse();
					}}
				/>
			</AdminLayout>
		);
	}

	if (notFound) {
		return (
			<AdminLayout pageTitle='Không tìm thấy'>
				<button type='button'
					className={styles.backLink}
					onClick={() => navigate(-1)}
				>
					<ChevLSvg /> Quay lại
				</button>
				<div className={styles.emptyState}>
					<div className={styles.emptyTitle}>Khóa học không tồn tại hoặc bạn không có quyền xem</div>
				</div>
			</AdminLayout>
		);
	}

	const practice = isPracticeCourse(course);
	const links = d.programLinks;
	// Tầng chương trình chỉ có ở khóa nhiều chương trình (GPHN: hồ sơ theo vòng, không chia chương trình).
	const programMode = !practice && links.length > 1;
	const programParam = params.get('program');
	const selected = programMode ? (links.find((l) => l.program_id === programParam) ?? null) : null;
	// Chưa chọn chương trình và chưa chọn tab ⇒ hiện danh sách chương trình
	const showList = programMode && !selected && !tabParam && programParam !== '_none';
	const scope = selected?.program_id;
	// Đang ở trong tab (1 chương trình / toàn khóa): phần tóm tắt khóa thu gọn để bảng nằm ngay màn đầu
	const compactHead = !showList;

	const steps = (practice ? STEPS.filter((s) => PRACTICE_STEPS.has(s.key)) : STEPS).filter(
		(s) => tuitionOn || s.key !== 'tuition',
	);
	const tab = steps.find((s) => s.key === tabParam)?.key ?? 'enrollments';
	const groups = GROUPS.map((g) => ({ ...g, steps: g.steps.filter((k) => steps.some((s) => s.key === k)) })).filter(
		(g) => g.steps.length,
	);
	const group = groups.find((g) => g.steps.includes(tab)) ?? groups[0];

	const programsOf = (ids: string | null) => (ids ?? '').split(',');
	const statsOf = (programId: string | undefined): ProgramStats & { waiting: number } => {
		const ens = programId ? d.enrollments.filter((e) => e.program_id === programId) : d.enrollments;
		const enIds = new Set(ens.map((e) => e.id));
		const lessons = programId
			? d.courseLessons.filter((l) => programsOf(l.program_ids).includes(programId))
			: d.courseLessons;
		const lessonIds = new Set(lessons.map((l) => l.id));
		return {
			approved: ens.filter((e) => e.status === 'approved').length,
			pending: ens.filter((e) => e.status === 'pending').length,
			waiting: ens.filter((e) => e.status === 'waitlisted').length,
			lessons: lessons.length,
			sessions: programId
				? d.sessions.filter((x) => x.subject_id && lessonIds.has(x.subject_id)).length
				: d.sessions.length,
			issued: d.certificates.filter((c) => c.status === 'active' && enIds.has(c.enrollment_id)).length,
		};
	};

	const scoped = statsOf(scope);
	const { approved, pending, waiting, issued, lessons: lessonCount } = scoped;
	// Tài liệu lấy từ chương trình (gán ở Chương trình đào tạo); đang chọn 1 chương trình thì chỉ của nó.
	const programDocs = scope ? d.programDocuments.filter((x) => x.program_id === scope) : d.programDocuments;
	// Chương trình đang làm việc (chọn 1 chương trình, hoặc khóa chỉ có 1) — tab Tài liệu sửa thẳng tài liệu
	// của chương trình đó nếu có quyền, khỏi phải sang Chương trình đào tạo › Tài liệu.
	const docProgramId = scope ?? (links.length === 1 ? links[0].program_id : undefined);
	const canEditProgramDocs = !!docProgramId && has('training_programs:update');
	const linkedIds = new Set(links.map((l) => l.program_id));
	const unassigned = d.enrollments.filter((e) => !e.program_id || !linkedIds.has(e.program_id)).length;
	// Khóa ĐTLT / CTCV: mỗi chương trình là 1 lớp (hoặc nhiều lớp khi mở thêm) — đếm lớp đã mở.
	const classes = (selected ? [selected] : links).filter((l) => l.class_rule).flatMap(classesOf);
	const opened = classes.filter((k) => k.class_opened_at).length;
	// Giảng viên khác nhau được phân công (đang chọn 1 chương trình: bài của chương trình đó + phân công cả khóa).
	const scopedLessonIds = new Set(
		(scope ? d.courseLessons.filter((l) => programsOf(l.program_ids).includes(scope)) : d.courseLessons).map((l) => l.id),
	);
	const lecturerCount = new Set(
		d.assignments
			.filter((a) => !scope || !a.subject_id || scopedLessonIds.has(a.subject_id))
			.map((a) => a.lecturer_id),
	).size;
	// Trên thanh tab chỉ giữ tín hiệu có việc cần làm (alert = đăng ký chờ duyệt). Thống kê đủ đơn vị
	// nằm ở dòng tóm tắt đầu nội dung tab (summary); title = chú thích khi rê chuột lên tab.
	const tabInfo: Record<Step, { title: string; alert?: number; summary?: string; help?: string }> = {
		enrollments: {
			alert: pending,
			title: [
				`${approved} đã duyệt`,
				pending ? `${pending} chờ duyệt` : null,
				waiting ? `${waiting} chờ khóa sau` : null,
			]
				.filter(Boolean)
				.join(' · '),
			// Số học viên theo nhóm đã có ở bộ chọn nhóm trong tab — ở đây chỉ thêm tình trạng mở lớp.
			summary: classes.length > 1 ? `Đã mở ${opened}/${classes.length} lớp` : undefined,
		},
		fingerprints: { title: 'Học viên đã / chưa đăng ký vân tay trên máy chấm công' },
		tuition: { title: 'Học phí: phải thu, đã thu, xác nhận khoản học viên báo đã chuyển khoản' },
		sessions: {
			title: 'Bài học, buổi học và giảng viên phụ trách',
			summary: `${lessonCount} bài học · ${scoped.sessions} buổi học · ${lecturerCount} giảng viên được phân công`,
		},
		timesheet: { title: 'Bảng chấm công: học viên theo từng buổi học / từng ngày, kèm cột tổng' },
		documents: {
			title: 'Tài liệu học tập của khóa',
			summary: [
				`${programDocs.length} tài liệu từ chương trình đào tạo`,
				d.documents.length ? `${d.documents.length} tài liệu riêng của khóa` : null,
			]
				.filter(Boolean)
				.join(' · ')
				.concat(
					canEditProgramDocs
						? ''
						: docProgramId
							? ' — tài liệu do người quản lý chương trình đào tạo thêm.'
							: ' — chọn một chương trình để thêm, xóa tài liệu của chương trình đó.',
				),
			help: 'Mọi khóa học áp dụng chương trình dùng chung tài liệu của chương trình. Tài liệu công khai thì học viên đã được duyệt xem được ở cổng học viên.',
		},
		exams: { title: 'Đề thi trực tuyến' },
		results: {
			title: 'Bảng điểm, kết quả và chứng chỉ',
			summary: approved
				? `Đã cấp chứng chỉ cho ${issued}/${approved} học viên đã duyệt`
				: 'Chưa có học viên đã duyệt',
		},
	};
	const attendanceSession = d.sessions.find((s) => s.id === d.attendanceSessionId);
	const status = course ? DISPLAY_STATUS_CFG[course.display_status] : null;

	// Khóa thuộc loại nào thì tô sáng mục menu loại đó và "Danh sách" quay về đúng trang loại đó.
	const menuKey = practice ? 'gphn' : course?.training_type_id === TRAINING_TYPE.CTCV ? 'ctcv' : 'dtlt';
	const backTo = {
		gphn: '/admin/practice-batches',
		ctcv: '/admin/ctcv',
		dtlt: '/admin/dtlt',
	}[menuKey];
	// Đổi tab chỉ thay ?tab=: giữ chương trình đang chọn (?program=) và bộ lọc của
	// từng tab (vd ?list=pending của Học viên) để quay lại tab cũ vẫn đúng nhóm đang xem.
	const goStep = (key: Step) =>
		setParams(
			(p) => {
				p.set('tab', key);
				return p;
			},
			{ replace: true },
		);
	// Vào / đổi chương trình: giữ tab và bộ lọc đang mở. Lưu lịch sử để nút Back của trình duyệt quay về danh sách.
	const openProgram = (programId: string) =>
		setParams((p) => {
			p.set('program', programId);
			return p;
		});
	const openWholeCourse = (program?: string) =>
		setParams((p) => {
			if (program) p.set('program', program);
			else p.delete('program');
			p.set('tab', program ? 'enrollments' : (tabParam ?? 'enrollments'));
			return p;
		});
	// Về danh sách chương trình (cần bỏ ?tab=); vẫn giữ nhóm học viên đang xem.
	const backToPrograms = () =>
		setParams((p) => {
			const next = new URLSearchParams();
			const list = p.get('list');
			if (list) next.set('list', list);
			return next;
		});
	const groupLabel = (g: (typeof GROUPS)[number]) =>
		g.key === 'students' && practice ? 'Học viên & hồ sơ thực hành' : g.label;
	const selectedClass = selected ? programClassStatus(selected) : null;
	const selectedDates = selected ? programDates(selected) : null;

	return (
		<AdminLayout
			pageTitle={course?.name ?? 'Chi tiết khóa học'}
			breadcrumbs={[{ label: 'Đào tạo' }]}
			// "Đào tạo / Đào tạo liên tục (về danh sách) / <tên khóa>"
			currentCrumb={course?.name ?? 'Chi tiết khóa học'}
			activeKey={course ? menuKey : undefined}
			headerActions={
				<div className={styles.detailActions}>
					<Button
						variant='secondary'
						icon={<ChevLSvg />}
						onClick={() => navigate(backTo)}
					>
						Danh sách
					</Button>
					{/* Thao tác ít dùng gom vào menu "…" cho thanh tiêu đề gọn */}
					{course && (
						<ActionMenu
							label='Thao tác khác'
							items={[
								...(course.is_public_registration
									? [
											{
												key: 'share',
												icon: <QrSvg width={14} />,
												label: practice ? 'Chia sẻ đợt này' : 'Chia sẻ khóa này',
											},
										]
									: []),
								{
									key: 'clone',
									icon: <CopySvg width={14} />,
									label: practice ? 'Nhân bản đợt' : 'Nhân bản khóa học',
								},
								// Chốt sổ chỉ cho khóa đã kết thúc (CSDL cũng ràng buộc)
								...(!course.closed_at && course.display_status === 'completed' && has('courses:update')
									? [{ key: 'close-book', icon: <LockSvg width={14} />, label: 'Chốt sổ khóa học' }]
									: []),
								...(course.closed_at && has('courses:reopen')
									? [{ key: 'reopen-book', icon: <KeySvg width={14} />, label: 'Mở lại sổ khóa học' }]
									: []),
								...(course.display_status === 'completed'
									? [{ key: 'closing-log', icon: <HistorySvg width={14} />, label: 'Nhật ký chốt sổ' }]
									: []),
								...(tt32On && course.training_type_id && CLASS_TYPES.has(course.training_type_id) && has('courses:approve')
									? [{ key: 'dossier', icon: <DownloadSvg width={14} />, label: 'Tải hồ sơ lưu trữ' }]
									: []),
							]}
							onSelect={(key) => {
								if (key === 'share') setSharing(true);
								else if (key === 'clone') setCloning(true);
								else if (key === 'close-book') void handleCloseBook();
								else if (key === 'reopen-book') void handleReopenBook();
								else if (key === 'closing-log') void showClosingLog();
								else if (key === 'dossier') void handleExportDossier();
							}}
						>
							<Button
								variant='secondary'
								aria-label='Thao tác khác'
								title='Thao tác khác'
								icon={<MoreVSvg />}
							/>
						</ActionMenu>
					)}
					{/* Nút chính đứng cuối (quy ước chung của hệ thống) */}
					{course && (
						<Button
							icon={<EditSvg />}
							onClick={() => setEditing(true)}
						>
							Sửa thông tin
						</Button>
					)}
				</div>
			}
		>
			{!course ? (
				<InlineLoading />
			) : (
				<>
					{/* Tóm tắt khóa: 1 hàng nhãn + chương trình — gọn để bước làm việc nằm ngay màn đầu */}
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
							{course.closed_at && (
								<span
									className={`${styles.summaryChip} ${styles.summaryLocked}`}
									title='Điểm danh, điểm và ghi danh đã khóa — mở lại sổ để sửa'
								>
									<LockSvg />
									Đã chốt sổ {formatStamp(course.closed_at)}
								</span>
							)}
							{course.training_type_name && <span className={styles.summaryChip}>{course.training_type_name}</span>}
							<span className={styles.summaryChip}>
								<CalendarSvg />
								{range(course.start_date, course.end_date) ?? 'Chưa đặt ngày học'}
							</span>
							{course.training_form_name && <span className={styles.summaryChip}>{course.training_form_name}</span>}
							<AttendanceChip course={course} />
							{/* Phạm vi + trạng thái đăng ký gộp 1 nhãn, có chữ "Đăng ký" đứng đầu —
							    tránh 2 nhãn trạng thái ("Đang học" và "Đang nhận đăng ký") trông như mâu thuẫn */}
							<span
								className={`${styles.summaryChip} ${course.enrollment_open ? styles.summaryOpen : styles.summaryClosed}`}
								title={
									course.is_public_registration
										? 'Có trang đăng ký công khai cho người ngoài bệnh viện'
										: 'Chỉ ghi danh nội bộ, không hiện trên trang đăng ký công khai'
								}
							>
								Đăng ký {course.is_public_registration ? 'công khai' : 'nội bộ'} ·{' '}
								{course.enrollment_open ? 'đang mở' : 'đã đóng'}
							</span>
						</div>
						{/* Nhiều chương trình: chọn ở danh sách chương trình bên dưới — ở đây chỉ hiện khi 0–1 chương trình */}
						{!d.loading && d.programLinks.length <= 1 && (
							<div className={styles.summaryPrograms}>
								<span className={styles.summaryLabel}>Chương trình</span>
								<ProgramTags
									names={course.program_names}
									max={12}
									empty='Chưa áp dụng chương trình'
								/>
							</div>
						)}
						{/* Mô tả / trường tùy chỉnh chỉ ở màn tổng quan khóa — trong tab thì nhường chỗ cho bảng */}
						{!compactHead && course.description && <p className={styles.infoDesc}>{course.description}</p>}
						{!compactHead && (
							<CustomValuesInline
								cfg={customCfg}
								data={course.custom}
								className={styles.infoDesc}
							/>
						)}
						{tt32On && course.training_type_id && CLASS_TYPES.has(course.training_type_id) && (
							<CourseTt32Strip
								courseId={course.id}
								collapsed={compactHead}
							/>
						)}
					</div>

					{d.loading ? (
						<div className={styles.stepPanel}>
							<InlineLoading />
						</div>
					) : showList ? (
						<div className={styles.stepPanel}>
							{d.error && <div className={styles.errorBanner}>{d.error}</div>}
							<CourseProgramList
								links={links}
								statsOf={statsOf}
								unassigned={unassigned}
								onOpen={openProgram}
								onOpenAll={() => openWholeCourse()}
								onOpenUnassigned={() => openWholeCourse('_none')}
								onExport={() => setExporting(true)}
							/>
						</div>
					) : (
						<div className={styles.stepPanel}>
							{/* Đang làm việc trong 1 chương trình (hoặc toàn khóa): quay lại danh sách / đổi nhanh chương trình */}
							{programMode && (
								<div className={styles.programBar}>
									<button
										type='button'
										className={styles.programBack}
										onClick={backToPrograms}
									>
										<ChevLSvg /> Về danh sách chương trình
									</button>
									<div className={styles.programHead}>
										<span className={styles.programViewing}>Đang xem:</span>
										{selected ? (
											<>
												{selected.program_code && <span className={styles.programCode}>{selected.program_code}</span>}
												<span className={styles.programName}>{selected.program_name}</span>
												{selectedClass && (
													<span className={`${styles.programStatus} ${styles[`programTone_${selectedClass.tone}`]}`}>
														{selectedClass.label} · {selectedClass.detail}
													</span>
												)}
												{selectedDates && (
													<span className={styles.programMeta}>
														<CalendarSvg aria-hidden />
														{selectedDates}
													</span>
												)}
											</>
										) : (
											<span className={styles.programName}>Toàn khóa · {links.length} chương trình</span>
										)}
									</div>
									<ActionMenu
										label='Đổi chương trình'
										selectedKey={scope ?? '_all'}
										items={[
											...links.map((l) => ({
												key: l.program_id,
												label: l.program_code ? `${l.program_code} — ${l.program_name}` : l.program_name,
											})),
											{ type: 'divider' as const },
											{ key: '_all', label: 'Toàn khóa (mọi chương trình)' },
										]}
										onSelect={(key) => (key === '_all' ? openWholeCourse() : openProgram(key))}
									>
										<Button
											variant='secondary'
											size='sm'
											icon={<ChevDSvg />}
										>
											Đổi chương trình
										</Button>
									</ActionMenu>
								</div>
							)}
							<nav
								className={styles.detailTabs}
								aria-label={selected ? 'Các phần của chương trình' : 'Các phần của khóa học'}
							>
								{groups.map((g) => {
									const active = g.key === group.key;
									const alert = g.steps.reduce((n, k) => n + (tabInfo[k].alert ?? 0), 0);
									return (
										<button
											key={g.key}
											type='button'
											className={`${styles.detailTab} ${active ? styles.detailTabActive : ''}`}
											aria-current={active ? 'page' : undefined}
											title={g.steps.length > 1 ? g.title : tabInfo[g.steps[0]].title}
											// Bấm lại tab đang mở thì giữ phần đang xem
											onClick={() => !active && goStep(g.steps[0])}
										>
											{groupLabel(g)}
											{!!alert && (
												<span
													className={styles.detailTabAlert}
													title={`${alert} đăng ký chờ duyệt`}
												>
													{alert} chờ duyệt
												</span>
											)}
										</button>
									);
								})}
							</nav>
							{(group.steps.length > 1 || tabInfo[tab].summary) && (
								// Nút chọn phần trong tab gộp + dòng tóm tắt chung 1 hàng
								<div className={styles.subViewBar}>
									{group.steps.length > 1 && (
										<div
											className={styles.subViews}
											role='group'
											aria-label={`Các phần của tab ${groupLabel(group)}`}
										>
											{group.steps.map((k) => (
												<button
													key={k}
													type='button'
													className={`${styles.subView} ${tab === k ? styles.subViewActive : ''}`}
													aria-pressed={tab === k}
													title={tabInfo[k].title}
													onClick={() => goStep(k)}
												>
													{steps.find((s) => s.key === k)?.label}
													{!!tabInfo[k].alert && <span className={styles.subViewAlert}>{tabInfo[k].alert}</span>}
												</button>
											))}
										</div>
									)}
									{tabInfo[tab].summary && (
										<p className={styles.subViewSummary}>
											{tabInfo[tab].summary}
											{tabInfo[tab].help && <HelpTip>{tabInfo[tab].help}</HelpTip>}
										</p>
									)}
								</div>
							)}
							{d.error && <div className={styles.errorBanner}>{d.error}</div>}
							{/* key theo chương trình: đổi chương trình thì tab dựng lại (trang, bộ lọc nội bộ về mặc định) */}
							{tab === 'enrollments' ? (
								<EnrollmentsTab
									key={scope ?? '_all'}
									scopeProgramId={scope}
									enrollments={d.enrollments}
									trainees={d.trainees}
									course={course}
									programLinks={d.programLinks}
									busy={d.busy}
									onRegister={d.registerTrainee}
									onSaved={() => void d.reload()}
									onDecide={d.decideEnrollment}
									onDecideBulk={d.decideEnrollmentsBulk}
									onRemove={d.removeEnrollment}
								/>
							) : tab === 'fingerprints' ? (
								<FingerprintTab
									key={scope ?? '_all'}
									courseId={id}
									programId={scope}
								/>
							) : tab === 'timesheet' ? (
								<TimesheetTab
									key={scope ?? '_all'}
									courseId={id}
									programId={scope}
								/>
							) : tab === 'tuition' ? (
								<TuitionTab
									key={scope ?? '_all'}
									courseId={id}
									programId={scope}
								/>
							) : tab === 'sessions' ? (
								<SessionsTab
									key={scope ?? '_all'}
									d={d}
									scopeProgramId={scope}
									courseName={course.name}
								/>
							) : tab === 'documents' ? (
								<>
									{canEditProgramDocs && docProgramId ? (
										<ProgramDocumentsPanel
											key={docProgramId}
											programId={docProgramId}
											showNote={false}
										/>
									) : (
									<CourseDocumentsTab
										// Khóa 1 chương trình / đang chọn 1 chương trình thì không cần nhãn tên chương trình
										documents={
											scope || links.length <= 1
												? programDocs.map((x) => ({ ...x, program_name: undefined }))
												: programDocs
										}
										emptyText='Chương trình chưa có tài liệu nào.'
									/>
									)}
									{d.documents.length > 0 && (
										<>
											<h3 className={styles.docSectionTitle}>Tài liệu riêng của khóa (dùng chung cho mọi chương trình)</h3>
											<CourseDocumentsTab
												documents={d.documents}
												busy={d.busy}
												onRemove={d.removeDocument}
												onOpen={d.incrementDocumentDownload}
											/>
										</>
									)}
								</>
							) : tab === 'exams' ? (
								<ExamsTab
									key={scope ?? '_all'}
									courseId={id}
									programId={scope}
								/>
							) : (
								<ResultsTab
									key={scope ?? '_all'}
									courseId={id}
									d={d}
									programId={scope}
								/>
							)}
						</div>
					)}
				</>
			)}

			{editing && course && (
				<CourseFormModal
					mode='edit'
					course={course}
					onClose={() => setEditing(false)}
					onSave={handleEdit}
					loading={saving}
				/>
			)}
			{cloning && course && (
				<CourseCloneModal
					course={course}
					onClose={() => setCloning(false)}
				/>
			)}
			{exporting && course && (
				<EnrollmentExportModal
					courseId={course.id}
					courseName={course.name}
					programs={links.map((l) => ({ id: l.program_id, code: l.program_code ?? null, name: l.program_name }))}
					onClose={() => setExporting(false)}
				/>
			)}
			{sharing && course && (
				<CourseRegisterLinkModal
					course={course}
					noun={practice ? 'đợt' : 'khóa'}
					onClose={() => setSharing(false)}
				/>
			)}
			{attendanceSession && (
				<AttendanceModal
					session={attendanceSession}
					onClose={() => d.setAttendanceSessionId(null)}
				/>
			)}
		</AdminLayout>
	);
}

// Kiểu chấm công + mẫu ca tuần đang áp dụng (khóa ⇒ loại hình ⇒ mẫu mặc định, backend courseSelect)
function AttendanceChip({ course }: { course: Course }) {
	const mode = course.attendance_mode ?? course.type_attendance_mode ?? 'both';
	if (mode === 'none') return <span className={styles.summaryChip}>Không chấm công</span>;
	const shifts = mode === 'shift' || mode === 'both';
	const name = course.applied_shift_pattern_name;
	const source = course.shift_pattern_id
		? 'gán riêng cho khóa'
		: course.type_shift_pattern_id
			? 'theo loại hình đào tạo'
			: 'mẫu mặc định toàn viện';
	return (
		<span
			className={styles.summaryChip}
			title={shifts ? (name ? `Mẫu ca tuần: ${name} (${source})` : 'Chưa có mẫu ca tuần nào — học viên điểm danh tự do') : ATTENDANCE_MODE[mode].hint}
		>
			<ClockSvg />
			Chấm công {ATTENDANCE_MODE[mode].short.toLowerCase()}
			{shifts && ` · mẫu ca ${name ?? 'chưa có'}`}
		</span>
	);
}
