import PortalHomeHeader from '@/shared/components/PortalHomeHeader';
import { Link } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { AlertSvg, ArrowRSvg, BadgeSvg, BookOpenSvg, CalendarSvg, DocPlusSvg, FileTextSvg, QrSvg, WalletSvg } from '@/assets/icons';
import { Card, EmptyState, ErrorState, InlineLoading } from '@/shared/components';
import { formatDateVN } from '@/shared/utils/formatDate';
import { getStoredUser, type StoredUser } from '@/shared/utils/storage';
import TraineeLayout from '../../../layouts/TraineeLayout';
import { TRAINEE_HOME } from '../../../app/router/authHelpers';
import { CourseCard, SessionItem } from '../components/TraineeCards';
import { useMyTraining } from '../hooks/useMyTraining';
import { coursePath } from '../utils/traineePaths';
import { myTuitionApi } from '../../tuition/api/tuitionApi';
import { formatVnd, type TuitionItem } from '../../tuition/types/tuition.type';
import { useModules } from '@/shared/hooks/useModules';
import { DISPLAY_STATUS_ORDER } from '../../course/types/course.type';
import styles from './TraineePortal.module.css';

/** Trang chủ cổng học viên: việc cần làm hôm nay + khóa đang học + lịch sắp tới. */
export default function TraineeHome() {
	const { data, error, reload } = useMyTraining();
	// Học phí còn phải nộp (chưa tính khoản đang chờ xác nhận) — nhắc ở "Việc cần chú ý"
	const [unpaidRaw, setUnpaid] = useState<TuitionItem[]>([]);
	// Thu học phí tắt ở Cấu hình hệ thống ⇒ không nhắc (API cũng trả 403)
	const tuitionOn = useModules().tuition;
	const unpaid = tuitionOn ? unpaidRaw : [];
	useEffect(() => {
		if (!tuitionOn) return;
		myTuitionApi
			.get()
			.then((t) => setUnpaid(t.items.filter((i) => i.remaining - i.pending > 0)))
			.catch(() => setUnpaid([]));
	}, [tuitionOn]);
	const name = getStoredUser<StoredUser>()?.full_name ?? '';

	const enrolled = data?.enrolled ?? [];
	// Trang chủ: khóa đang học lên trước, khóa đã xong xuống cuối (API xếp theo ngày khai giảng)
	const byStatus = [...enrolled].sort((a, b) => DISPLAY_STATUS_ORDER[a.display_status] - DISPLAY_STATUS_ORDER[b.display_status]);
	const sessions = (data?.upcoming_sessions ?? []).filter((s) => s.my_role === 'learning');
	const next = sessions[0];
	// Chỉ khóa đang diễn ra — khóa sắp khai giảng / đang mở đăng ký chưa phải "đang học"
	const active = enrolled.filter((c) => c.enrollment_status === 'approved' && c.display_status === 'in_progress');
	const examCourses = enrolled.filter((c) => c.open_exam_count > 0);
	const openExams = examCourses.reduce((t, c) => t + c.open_exam_count, 0);
	const pending = enrolled.filter((c) => c.enrollment_status === 'pending' || c.enrollment_status === 'waitlisted');
	const certs = enrolled.filter((c) => c.cert_no && c.cert_status !== 'revoked').length;
	const openCourses = data?.open_courses.length ?? 0;

	const stats = [
		{ to: `${TRAINEE_HOME}/khoa-hoc`, icon: <BookOpenSvg />, value: active.length, label: 'Khóa đang học' },
		{ to: `${TRAINEE_HOME}/lich-hoc`, icon: <CalendarSvg />, value: sessions.length, label: 'Buổi học 30 ngày tới' },
		{
			to: examCourses[0] ? coursePath(examCourses[0].id, 'exams') : `${TRAINEE_HOME}/khoa-hoc`,
			icon: <FileTextSvg />,
			value: openExams,
			label: 'Bài kiểm tra cần làm',
			alert: openExams > 0,
		},
		{ to: `${TRAINEE_HOME}/ket-qua`, icon: <BadgeSvg />, value: certs, label: 'Chứng chỉ đã cấp' },
	];

	return (
		<TraineeLayout>
			<PortalHomeHeader label={name ? 'Cổng học viên · ' + name : 'Cổng học viên'} title='Tổng quan học tập' detail={formatDateVN(new Date())}>
				{data && <>
					<p>Buổi học tiếp theo</p>
					<h2>{next ? next.subject_name || next.course_name : 'Chưa có lịch trong 30 ngày tới'}</h2>
					{next && <p>{[formatDateVN(next.session_date), next.start_time?.slice(0, 5), next.room].filter(Boolean).join(' · ')}</p>}
				</>}
				<div className={styles.heroActions}>
					<Link
						to={`${TRAINEE_HOME}/diem-danh`}
						className={styles.heroBtn}
					>
						<QrSvg /> Quét QR điểm danh
					</Link>
					<Link
						to={`${TRAINEE_HOME}/lich-hoc`}
						className={`${styles.heroBtn} ${styles.heroBtnGhost}`}
					>
						<CalendarSvg /> Lịch học
					</Link>
				</div>
			</PortalHomeHeader>

			{error && !data && (
				<ErrorState
					desc={error}
					onRetry={reload}
				/>
			)}
			{!data && !error && <InlineLoading />}

			{data && (
				<>
					{/* Việc cần làm — chỉ hiện khi có */}
					{(examCourses.length > 0 || unpaid.length > 0 || pending.length > 0 || openCourses > 0) && (
						<Card>
							<Card.Header
								icon={<AlertSvg />}
								title='Việc cần chú ý'
							/>
							<Card.Body className={styles.todoBody}>
								{examCourses.map((c) => (
									<Link
										key={c.enrollment_id}
										to={coursePath(c.id, 'exams')}
										className={`${styles.todo} ${styles.todoPending}`}
									>
										<FileTextSvg />
										<span>
											<b>{c.open_exam_count} bài kiểm tra</b> đang mở ở khóa {c.name}
										</span>
										<ArrowRSvg />
									</Link>
								))}
								{unpaid.map((t) => (
									<Link
										key={`tuition-${t.enrollment_id}`}
										to={`${TRAINEE_HOME}/hoc-phi`}
										className={`${styles.todo} ${styles.todoAmber}`}
									>
										<WalletSvg />
										<span>
											Học phí khóa {t.course_name}: còn <b>{formatVnd(t.remaining - t.pending)}</b>
											{t.start_date ? `, hạn nộp ngày khai giảng ${formatDateVN(t.start_date)}` : ''}
										</span>
										<ArrowRSvg />
									</Link>
								))}
								{pending.map((c) => (
									<Link
										key={c.enrollment_id}
										to={coursePath(c.id)}
										className={`${styles.todo} ${styles.todoAmber}`}
									>
										<BookOpenSvg />
										<span>
											{c.enrollment_status === 'waitlisted'
												? `Khóa ${c.name}: lớp đã đủ, bạn ở danh sách chờ${c.waitlist_position ? ` (vị trí ${c.waitlist_position})` : ''}`
												: `Đăng ký khóa ${c.name} đang chờ phòng Đào tạo duyệt`}
										</span>
										<ArrowRSvg />
									</Link>
								))}
								{openCourses > 0 && (
									<Link
										to={`${TRAINEE_HOME}/khoa-hoc?tab=dang-ky`}
										className={`${styles.todo} ${styles.todoGreen}`}
									>
										<DocPlusSvg />
										<span>
											<b>{openCourses} khóa học</b> đang mở đăng ký
										</span>
										<ArrowRSvg />
									</Link>
								)}
							</Card.Body>
						</Card>
					)}

					<div className={styles.stats}>
						{stats.map((s) => (
							<Link
								key={s.label}
								to={s.to}
								className={`${styles.stat} ${s.alert ? styles.statAlert : ''}`}
							>
								<span className={styles.statIcon}>{s.icon}</span>
								<span className={styles.statText}>
									<strong>{s.value}</strong>
									<span>{s.label}</span>
								</span>
							</Link>
						))}
					</div>

					{/* Chưa có buổi nào trong 30 ngày tới (banner đã báo) ⇒ khóa học chiếm hết chiều ngang,
					    không để 1 cột lịch trống bên phải */}
					<div className={sessions.length ? styles.twoCol : undefined}>
						<Card>
							<Card.Header
								icon={<BookOpenSvg />}
								title='Khóa học của tôi'
								sub={`${enrolled.length} khóa`}
								actions={
									<Link
										to={`${TRAINEE_HOME}/khoa-hoc`}
										className={styles.more}
									>
										Tất cả
									</Link>
								}
							/>
							<Card.Body>
								{enrolled.length === 0 ? (
									<EmptyState
										icon={<BookOpenSvg />}
										title='Bạn chưa tham gia khóa học nào'
										desc={openCourses ? 'Xem các khóa đang mở đăng ký để đăng ký học.' : 'Khi được ghi danh, khóa học sẽ hiện ở đây.'}
									/>
								) : (
									<div className={styles.courseRows}>
										{byStatus.slice(0, 4).map((c) => (
											<CourseCard
												key={c.enrollment_id}
												c={c}
											/>
										))}
									</div>
								)}
							</Card.Body>
						</Card>

						{sessions.length > 0 && (
						<Card>
							<Card.Header
								icon={<CalendarSvg />}
								title='Lịch sắp tới'
								actions={
									<Link
										to={`${TRAINEE_HOME}/lich-hoc`}
										className={styles.more}
									>
										Xem lịch
									</Link>
								}
							/>
							<Card.Body>
								<div className={styles.sessionList}>
									{sessions.slice(0, 6).map((s, i) => (
										<SessionItem
											key={s.id}
											s={s}
											highlight={i === 0}
										/>
									))}
								</div>
							</Card.Body>
						</Card>
						)}
					</div>
				</>
			)}
		</TraineeLayout>
	);
}
