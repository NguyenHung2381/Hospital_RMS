import { RowAction, RowActions } from '@/shared/components/Table/TableToolbar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRSvg, BookOpenSvg, CalendarSvg, ClipboardCheckSvg, ClockSvg, DocPlusSvg, LayersSvg, UsersSvg } from '@/assets/icons';
import { Badge, Button, Card, EmptyState, ErrorState, InlineLoading } from '@/shared/components';
import { daysUntil, formatDateVN } from '@/shared/utils/formatDate';
import { courseDates, dateRange as range } from '../../trainee-portal/utils/traineePaths';
import { notify } from '@/shared/utils/feedback';
import UserLayout from '../../../layouts/UserLayout';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { DISPLAY_STATUS_CFG, ENROLLMENT_STATUS_CFG } from '../../course/types/course.type';
import {
	getMyCourseRegistrations,
	getMyDepartmentProposals,
	myTrainingQuery,
	registerMyCourse,
	type MyCourseRegistration,
	type MyDepartmentProposal,
	type MyEnrolledCourse,
	type MyTeachingLesson,
	type OpenCourse,
} from '../api/meApi';
import { CourseProgramPicker } from '../../public/components/CourseProgramPicker';
import { GradingPanel } from '../../exam/components/GradingPanel';
import { EXAM_PART_LABEL, type ExamAttemptDetail } from '../../exam/types/exam.type';
import { Modal } from '@/shared/components/Modal';
import { teachingApi, type PendingGrading } from '../api/teachingApi';
import { MyTraineeDocumentsCard } from '../components/MyTraineeDocumentsCard';
import { DepartmentProposalsCard, MyRegistrationsCard } from '../components/MyCourseRegistrations';
import { TraineeScheduleTab } from '../../trainee/components/TraineeScheduleTab';
import { TraineeAttendanceTab } from '../../trainee/components/TraineeAttendanceTab';
import { TraineeResultsTab } from '../../trainee/components/TraineeResultsTab';
import styles from './SelfService.module.css';
import tbl from '@/shared/components/Table/Table.module.css';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { Pagination } from '@/shared/components/Table/Pagination';

const WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const cfgBadge = (cfg?: { label: string; color: string; bg: string }) =>
	cfg && <Badge style={{ color: cfg.color, background: cfg.bg }}>{cfg.label}</Badge>;
const time = (t: string | null) => (t ? t.slice(0, 5) : '');
const num = (v: number | null) => (v == null ? '—' : v);

/** Lịch học / điểm danh / kết quả của chính mình — dùng lại các tab hồ sơ học viên (traineeId bỏ trống = /me). */
function MyStudyCard() {
	const [tab, setTab] = useState<'schedule' | 'attendance' | 'results'>('schedule');
	return (
		<Card>
			<div
				className={styles.tabs}
				role='tablist'
			>
				{(
					[
						['schedule', 'Lịch học', <CalendarSvg key='i' />],
						['attendance', 'Điểm danh', <ClockSvg key='i' />],
						['results', 'Kết quả & điểm', <LayersSvg key='i' />],
					] as const
				).map(([key, label, icon]) => (
					<button
						key={key}
						type='button'
						role='tab'
						aria-selected={tab === key}
						className={`${styles.tab} ${tab === key ? styles.tabActive : ''}`}
						onClick={() => setTab(key)}
					>
						{icon}
						{label}
					</button>
				))}
			</div>
			<Card.Body>
				{tab === 'schedule' && <TraineeScheduleTab />}
				{tab === 'attendance' && <TraineeAttendanceTab />}
				{tab === 'results' && <TraineeResultsTab />}
			</Card.Body>
		</Card>
	);
}

function EnrolledItem({ c }: { c: MyEnrolledCourse }) {
	const navigate = useNavigate();
	const grades = c.grades.filter(
		(g) => g.score != null || g.theory_score != null || g.practice_score != null || g.final_score != null || g.result,
	);
	// Lượt có điểm TX/GK/CK cũ thì hiện cột cũ, còn lại hiện Lý thuyết / Thực hành
	const legacy = grades.some((g) => g.regular_score != null || g.midterm_score != null || g.final_score != null);
	const part = (score: number | null, flag: 'absent' | 'exempt' | null) =>
		flag === 'absent' ? 'Vắng thi' : flag === 'exempt' ? 'Miễn thi' : num(score);
	const pg = useClientPaging(grades);
	return (
		<div
			className={`${styles.item} ${styles.clickable}`}
			role='link'
			tabIndex={0}
			// Bỏ qua cú bấm / phím từ nút bên trong thẻ (phân trang bảng điểm…) — trước đây bấm
			// đổi trang cũng nhảy sang chi tiết khóa
			onClick={(e) => {
				if ((e.target as HTMLElement).closest('button, a, input, select, textarea, [role="button"]')) return;
				navigate(`/user/khoa-hoc/${c.id}`);
			}}
			onKeyDown={(e) => e.target === e.currentTarget && e.key === 'Enter' && navigate(`/user/khoa-hoc/${c.id}`)}
		>
			<div className={styles.itemHead}>
				<div className={styles.itemTitle}>{c.name}</div>
				<div className={styles.badges}>
					{c.open_exam_count > 0 && <Badge tone='pink'>{c.open_exam_count} bài kiểm tra đang mở</Badge>}
					{c.enrollment_status !== 'approved' && cfgBadge(ENROLLMENT_STATUS_CFG[c.enrollment_status])}
					{c.waitlist_position != null && <Badge tone='amber'>Chờ khóa sau · vị trí {c.waitlist_position}</Badge>}
					{cfgBadge(DISPLAY_STATUS_CFG[c.display_status])}
				</div>
			</div>
			<div className={styles.meta}>
				<span>
					{/* Khóa GPHN mở liên tục: thời gian thực hành của hồ sơ mình */}
					Thời gian: <b>{courseDates(c)}</b>
				</span>
				{c.program_name && (
					<span>
						Chương trình: <b>{c.program_name}</b>
						{c.class_no != null && (
							<>
								{' '}
								· <b>Lớp {c.class_no}</b>
							</>
						)}
					</span>
				)}
				{c.enrollment_status === 'approved' && c.session_count > 0 && (
					<span>
						Điểm danh:{' '}
						<b>
							{c.attended_count}/{c.session_count} buổi
						</b>
					</span>
				)}
				{c.enrollment_status === 'approved' && (
					<span>
						Tài liệu: <b>{c.document_count}</b>
					</span>
				)}
				{c.cert_no && (
					<span>
						Chứng chỉ:{' '}
						<b>
							{c.cert_no}
							{c.cert_status === 'revoked'
								? ' (đã thu hồi)'
								: c.cert_issue_date && ` — cấp ${formatDateVN(c.cert_issue_date)}`}
						</b>
					</span>
				)}
			</div>
			{grades.length > 0 && (
				<div className={styles.tableWrap}>
					<table className={styles.table}>
						<thead>
							<tr>
								<th className={tbl.thIdx}>STT</th>
								<th>Bài học</th>
								{legacy ? (
									<>
										<th>Thường xuyên</th>
										<th>Giữa kỳ</th>
										<th>Cuối kỳ</th>
									</>
								) : (
									<>
										<th>Lý thuyết</th>
										<th>Thực hành</th>
									</>
								)}
								<th>Tổng kết</th>
								<th>Kết quả</th>
							</tr>
						</thead>
						<tbody>
							{pg.paged.map((g, i) => (
								<tr key={i}>
									<td className={tbl.tdIdx}>{pg.offset + i + 1}</td>
									<td><span className={tbl.cellTitle}>{g.subject_name ?? 'Toàn khóa'}</span></td>
									{legacy ? (
										<>
											<td>{num(g.regular_score)}</td>
											<td>{num(g.midterm_score)}</td>
											<td>{num(g.final_score)}</td>
										</>
									) : (
										<>
											<td>{part(g.theory_score, g.theory_flag)}</td>
											<td>{part(g.practice_score, g.practice_flag)}</td>
										</>
									)}
									<td>
										<b>{num(g.score)}</b>
									</td>
									<td>{g.classification ?? (g.result === 'pass' ? 'Đạt' : g.result === 'fail' ? 'Chưa đạt' : (g.result ?? '—'))}</td>
								</tr>
							))}
						</tbody>
					</table>
					<Pagination
						{...pg.pagination}
						itemLabel='môn'
					/>
				</div>
			)}
		</div>
	);
}

/** Bài tôi dạy — bài + khóa được phân công (GV chính / phụ, số tiết, số buổi đã xếp) */
function TeachingLessons({ lessons }: { lessons: MyTeachingLesson[] }) {
	const pg = useClientPaging(lessons);
	return (
		<Card>
			<Card.Header
				icon={<BookOpenSvg />}
				title='Bài tôi dạy'
				sub={`${lessons.length} bài`}
			/>
			<Card.Body>
				<div className={styles.tableWrap}>
					<table className={styles.table}>
						<thead>
							<tr>
								<th className={tbl.thIdx}>STT</th>
								<th>Bài học</th>
								<th>Khóa học</th>
								<th>Vai trò</th>
								<th>Số tiết</th>
								<th>Số buổi đã xếp</th>
							</tr>
						</thead>
						<tbody>
							{pg.paged.map((l, i) => (
								<tr key={l.id}>
									<td className={tbl.tdIdx}>{pg.offset + i + 1}</td>
									<td>
										<span className={tbl.cellTitle}>{l.lesson_title}</span>
										{l.lesson_code && <div className={tbl.cellCode}>{l.lesson_code}</div>}
									</td>
									<td>
										{l.course_name}
										<div className={tbl.cellSub}>{range(l.start_date, l.end_date)}</div>
									</td>
									<td>
										<Badge tone={l.role === 'main' ? 'purple' : 'gray'}>
											{l.role === 'main' ? 'GV chính' : 'GV phụ'}
										</Badge>
									</td>
									<td>{num(l.hours)}</td>
									<td>{l.session_count}</td>
								</tr>
							))}
						</tbody>
					</table>
					<Pagination
						{...pg.pagination}
						itemLabel='bài'
					/>
				</div>
			</Card.Body>
		</Card>
	);
}

export function OpenCourseCard({ course: c, onOpen }: { course: OpenCourse; onOpen: () => void }) {
	// Số ngày còn lại tới hạn đăng ký — ngày lịch giờ VN, dùng chung với các màn khác
	const left = daysUntil(c.enrollment_end_date);
	return (
		<button
			type='button'
			className={styles.openCard}
			onClick={onOpen}
		>
			<div className={styles.openTop}>
				<span className={styles.openIcon}>
					<BookOpenSvg />
				</span>
				{left == null ? (
					<Badge tone='green'>Đang nhận đăng ký</Badge>
				) : left <= 7 ? (
					<Badge tone='amber'>{left <= 0 ? 'Hết hạn hôm nay' : `Còn ${left} ngày`}</Badge>
				) : (
					<Badge tone='green'>Hạn {formatDateVN(c.enrollment_end_date)}</Badge>
				)}
			</div>
			<div className={styles.openName}>{c.name}</div>
			<ul className={styles.openInfo}>
				<li>
					<CalendarSvg />
					{range(c.start_date, c.end_date)}
				</li>
				<li>
					<LayersSvg />
					{c.programs.length > 1
						? `${c.programs.length} chương trình để chọn`
						: (c.program_name ?? 'Chưa chia chương trình')}
				</li>
				{left != null && left <= 7 && (
					<li>
						<ClockSvg />
						Hạn đăng ký {formatDateVN(c.enrollment_end_date)}
					</li>
				)}
			</ul>
			<span className={styles.openCta}>
				Xem chương trình & đăng ký <ArrowRSvg />
			</span>
		</button>
	);
}

// Mở 1 khóa đang tuyển ⇒ xem chi tiết, chọn 1 chương trình rồi gửi đăng ký
export function OpenCourseDetail({ course, onBack, onDone }: { course: OpenCourse; onBack: () => void; onDone: () => void }) {
	const [programId, setProgramId] = useState(course.programs.length === 1 ? course.programs[0].id : '');
	const [saving, setSaving] = useState(false);

	const submit = async () => {
		setSaving(true);
		try {
			await registerMyCourse(course.id, programId || undefined);
			notify.success('Đã gửi đăng ký, vui lòng chờ phòng Đào tạo duyệt.');
			onDone();
		} catch (err) {
			notify.error(err instanceof Error ? err.message : 'Đăng ký thất bại');
			setSaving(false);
		}
	};

	return (
		<Card>
			<Card.Body>
				<CourseProgramPicker
					course={course}
					value={programId}
					onChange={setProgramId}
					onBack={onBack}
					backLabel='Khóa học của tôi'
					footer={
						<Button
							loading={saving}
							disabled={course.programs.length > 0 && !programId}
							onClick={submit}
						>
							Gửi đăng ký
						</Button>
					}
				/>
			</Card.Body>
		</Card>
	);
}

/** Bài chờ chấm — bài tự luận của đề mình là người chấm (giai đoạn 4.4) */
function PendingGradingCard({ onCount }: { onCount?: (n: number) => void }) {
	const [items, setItems] = useState<PendingGrading[]>([]);
	const [attempt, setAttempt] = useState<ExamAttemptDetail | null>(null);
	const load = useCallback(() => {
		teachingApi
			.listPendingGrading()
			.then(setItems)
			.catch(() => setItems([]));
	}, []);
	useEffect(() => onCount?.(items.length), [items.length, onCount]);
	useEffect(load, [load]);
	useRealtimeUpdate(['exam_attempt'], load);
	const pg = useClientPaging(items);

	// Chỉ nhận phản hồi của lần mở gần nhất: bấm bài khác hoặc đóng hộp thoại khi bài
	// trước còn đang tải thì phản hồi muộn không mở lại / đè lên
	const openSeq = useRef(0);
	// Chuyển bài ngay trong hộp thoại: giữ bài đang mở tới khi bài mới về (hộp thoại không đóng/mở lại)
	const openAttempt = (id: string) => {
		const seq = ++openSeq.current;
		return teachingApi
			.getAttempt(id)
			.then((detail) => {
				if (seq === openSeq.current) setAttempt(detail);
			})
			.catch((err) => {
				if (seq === openSeq.current) notify.error(err instanceof Error ? err.message : 'Không mở được bài làm');
			});
	};
	const closeAttempt = () => {
		openSeq.current++;
		setAttempt(null);
		load();
	};

	if (!items.length && !attempt) return null;
	return (
		<Card>
			<Card.Header
				icon={<LayersSvg />}
				title='Bài chờ chấm'
				sub={`${items.length} bài tự luận`}
			/>
			<Card.Body>
				<div className={styles.tableWrap}>
					<table className={styles.table}>
						<thead>
							<tr>
								<th className={tbl.thIdx}>STT</th>
								<th>Đề thi</th>
								<th>Khóa học</th>
								<th>Bài làm</th>
								<th>Câu chưa chấm</th>
								<th />
							</tr>
						</thead>
						<tbody>
							{pg.paged.map((p, i) => (
								<tr key={p.attempt_id}>
									<td className={tbl.tdIdx}>{pg.offset + i + 1}</td>
									<td>
										<span className={tbl.cellTitle}>{p.paper_title}</span>
										<div className={tbl.cellSub}>{EXAM_PART_LABEL[p.exam_part]}</div>
									</td>
									<td>{p.course_name}</td>
									<td>{p.trainee_name ?? <span className={tbl.cellCode}>{p.attempt_id}</span>}</td>
									<td>{p.pending_count}</td>
									<td>
										<RowActions>
											<RowAction
												title='Chấm bài'
												aria-label={`Chấm bài ${p.paper_title}${p.trainee_name ? ` của ${p.trainee_name}` : ''}`}
												tone='success'
												onClick={() => void openAttempt(p.attempt_id)}
											>
												<ClipboardCheckSvg />
											</RowAction>
										</RowActions>
									</td>
								</tr>
							))}
						</tbody>
					</table>
					<Pagination
						{...pg.pagination}
						itemLabel='bài'
					/>
				</div>
			</Card.Body>
			<Modal
				open={!!attempt}
				onClose={closeAttempt}
				title='Chấm bài tự luận'
				size='xl'
			>
				{attempt && (
					<GradingPanel
						key={attempt.id}
						attempt={attempt}
						gradeAnswer={teachingApi.gradeAnswer}
						inModal
						onGraded={(updated) => setAttempt((prev) => (prev && prev.id === updated.id ? updated : prev))}
						siblings={items.map((p) => ({ id: p.attempt_id, pending: p.pending_count > 0 }))}
						onOpen={(id) => void openAttempt(id)}
					/>
				)}
			</Modal>
		</Card>
	);
}

export default function MyTraining() {
	const { data, error: loadError, refetch } = useQuery(myTrainingQuery);
	const error = loadError ? loadError.message || 'Không thể tải dữ liệu khóa học' : '';
	const [pendingGrading, setPendingGrading] = useState(0);
	// Đơn đăng ký khóa ĐTLT của tôi + nhóm cùng lớp trong khoa (lỗi tải thì coi như không có)
	const [regs, setRegs] = useState<MyCourseRegistration[]>([]);
	const [groups, setGroups] = useState<MyDepartmentProposal[]>([]);
	const [params, setParams] = useSearchParams();
	const navigate = useNavigate();

	const loadRegs = useCallback(() => {
		getMyCourseRegistrations()
			.then(setRegs)
			.catch(() => setRegs([]));
		getMyDepartmentProposals()
			.then(setGroups)
			.catch(() => setGroups([]));
	}, []);
	// Lần đầu useQuery tự tải /me/training (hoặc dùng cache của trang chủ) — chỉ tải 2 danh sách đơn
	useEffect(loadRegs, [loadRegs]);
	const load = useCallback(() => {
		void refetch();
		loadRegs();
	}, [refetch, loadRegs]);
	useRealtimeUpdate(['course', 'course_enrollment', 'lecturer_assignment'], load);

	// Nhân viên đăng ký qua form công khai (cùng form với ngoại viện, chọn sẵn khóa + nội viện):
	// khai đủ thông tin, tải Đơn đăng ký học để in, ký và nộp ngày khai giảng.
	const open = (c: OpenCourse) =>
		navigate(`/dang-ky-khoa-hoc?${new URLSearchParams({ khoa: c.id, 'doi-tuong': 'noi-vien' })}`);

	const empty =
		data &&
		!data.enrolled.length &&
		!data.teaching.length &&
		!data.upcoming_sessions.length &&
		!data.open_courses.length &&
		!regs.length &&
		!groups.length;
	// Vừa học vừa dạy thì tách 2 tab; chỉ một vai trò thì hiện thẳng các mục của vai trò đó
	const isLearner =
		!!data && (data.enrolled.length > 0 || data.open_courses.length > 0 || regs.length > 0 || groups.length > 0);
	const isTeacher = !!data && (data.teaching.length > 0 || data.teaching_lessons.length > 0);
	const split = isLearner && isTeacher;
	const view: 'learning' | 'teaching' = split ? (params.get('tab') === 'giang-day' ? 'teaching' : 'learning') : isTeacher ? 'teaching' : 'learning';
	const showLearning = !split || view === 'learning';
	const showTeaching = !split || view === 'teaching';

	return (
		<UserLayout
			pageTitle='Khóa học của tôi'
			pageSubtitle='Lịch học, kết quả học tập, chứng chỉ và các khóa bạn giảng dạy'
		>
			{error && !data && (
				<ErrorState
					desc={error}
					onRetry={load}
				/>
			)}
			{!data && !error && <InlineLoading />}
			{empty && (
				<EmptyState
					icon={<BookOpenSvg />}
					title='Bạn chưa tham gia khóa học nào'
					desc='Khi được ghi danh hoặc phân công giảng dạy, khóa học sẽ hiện ở đây.'
				/>
			)}

			{data && !empty && (
				<div className={styles.stack}>
					{data.upcoming_sessions.length > 0 && (
						<Card>
							<Card.Header
								icon={<CalendarSvg />}
								title='Lịch học 30 ngày tới'
								sub={`${data.upcoming_sessions.length} buổi`}
							/>
							<Card.Body>
								<div className={`${styles.list} ${styles.rowList}`}>
									{data.upcoming_sessions.map((s) => {
										const d = new Date(s.session_date);
										return (
											<div
												key={s.id}
												className={`${styles.item} ${styles.session}`}
											>
												<div className={styles.dateBox}>
													<span>{WEEKDAYS[d.getDay()]}</span>
													<strong>{formatDateVN(s.session_date).slice(0, 5)}</strong>
												</div>
												<div style={{ flex: 1, minWidth: 0 }}>
													<div className={styles.itemHead}>
														<div className={styles.itemTitle}>{s.course_name}</div>
														<Badge tone={s.my_role === 'teaching' ? 'purple' : 'green'}>
															{s.my_role === 'teaching' ? 'Giảng dạy' : 'Học'}
														</Badge>
													</div>
													<div className={styles.meta}>
														{(s.start_time || s.end_time) && (
															<span>
																<b>
																	{time(s.start_time)} – {time(s.end_time)}
																</b>
															</span>
														)}
														{s.subject_name && <span>Bài: {s.subject_name}</span>}
														{s.room && <span>Phòng: {s.room}</span>}
														{s.lecturer_name && s.my_role === 'learning' && (
															<span>Giảng viên: {s.lecturer_name}</span>
														)}
													</div>
												</div>
											</div>
										);
									})}
								</div>
							</Card.Body>
						</Card>
					)}

					{split && (
						<Card>
							<div
								className={styles.tabs}
								role='tablist'
							>
								{[
									{ key: 'learning' as const, label: 'Học tập', icon: <BookOpenSvg />, count: data.enrolled.length, alert: false },
									{
										key: 'teaching' as const,
										label: 'Giảng dạy',
										icon: <UsersSvg />,
										count: pendingGrading || data.teaching.length,
										alert: pendingGrading > 0,
									},
								].map((t) => (
									<button
										key={t.key}
										type='button'
										role='tab'
										aria-selected={view === t.key}
										className={`${styles.tab} ${view === t.key ? styles.tabActive : ''}`}
										title={t.alert ? `${pendingGrading} bài tự luận chờ chấm` : undefined}
										onClick={() => setParams(t.key === 'teaching' ? { tab: 'giang-day' } : {}, { replace: true })}
									>
										{t.icon}
										{t.label}
										<span className={`${styles.tabCount} ${t.alert ? styles.tabCountPending : ''}`}>{t.count}</span>
									</button>
								))}
							</div>
						</Card>
					)}

					{showLearning && regs.length > 0 && (
						<MyRegistrationsCard
							items={regs}
							onChanged={load}
						/>
					)}

					{showLearning && groups.length > 0 && <DepartmentProposalsCard groups={groups} />}

					{showLearning && data.enrolled.length > 0 && (
						<Card>
							<Card.Header
								icon={<BookOpenSvg />}
								title='Khóa học đang tham gia'
								sub={`${data.enrolled.length} khóa · bấm vào khóa để xem tài liệu và làm bài kiểm tra`}
							/>
							<Card.Body>
								<div className={`${styles.list} ${styles.rowList}`}>
									{data.enrolled.map((c) => (
										<EnrolledItem
											key={c.enrollment_id}
											c={c}
										/>
									))}
								</div>
							</Card.Body>
						</Card>
					)}

					{showLearning && data.enrolled.some((c) => c.enrollment_status === 'approved') && <MyStudyCard />}

					{showTeaching && data.teaching.length > 0 && (
						<Card>
							<Card.Header
								icon={<UsersSvg />}
								title='Khóa học giảng dạy'
								sub={`${data.teaching.length} khóa`}
							/>
							<Card.Body>
								<div className={`${styles.list} ${styles.rowList}`}>
									{data.teaching.map((c) => (
										<div
											key={c.id}
											className={styles.item}
										>
											<div className={styles.itemHead}>
												<div className={styles.itemTitle}>{c.name}</div>
												{cfgBadge(DISPLAY_STATUS_CFG[c.display_status])}
											</div>
											<div className={styles.meta}>
												<span>
													Thời gian: <b>{range(c.start_date, c.end_date)}</b>
												</span>
												{c.subjects && (
													<span>
														Bài phụ trách: <b>{c.subjects}</b>
													</span>
												)}
												<span>
													Học viên: <b>{c.approved_count}</b>
												</span>
												<span>
													Số buổi: <b>{c.session_count}</b>
												</span>
											</div>
											<div>
												<Button
													size='sm'
													variant='secondary'
													onClick={() => navigate(`/user/giang-day/${c.id}/diem`)}
												>
													Nhập điểm
												</Button>
											</div>
										</div>
									))}
								</div>
							</Card.Body>
						</Card>
					)}

					{showLearning && data.enrolled.length > 0 && <MyTraineeDocumentsCard />}

					{/* Luôn mount để đếm bài chờ chấm cho tab; ẩn khi đang ở tab Học tập */}
					{data.teaching.length > 0 && (
						<div style={{ display: showTeaching ? 'contents' : 'none' }}>
							<PendingGradingCard onCount={setPendingGrading} />
						</div>
					)}

					{showTeaching && data.teaching_lessons.length > 0 && <TeachingLessons lessons={data.teaching_lessons} />}

					{showLearning && data.open_courses.length > 0 && (
						<Card>
							<Card.Header
								icon={<DocPlusSvg />}
								title='Khóa học đang mở đăng ký'
								sub='Đăng ký bằng form đăng ký khóa học — tải đơn để in, phòng Đào tạo xét duyệt'
							/>
							<Card.Body>
								<div className={styles.openGrid}>
									{data.open_courses.map((c) => (
										<OpenCourseCard
											key={c.id}
											course={c}
											onOpen={() => open(c)}
										/>
									))}
								</div>
							</Card.Body>
						</Card>
					)}
				</div>
			)}
		</UserLayout>
	);
}
