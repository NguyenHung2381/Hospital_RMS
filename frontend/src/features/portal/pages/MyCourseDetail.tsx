import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { BookOpenSvg, CalendarSvg, ChevLSvg, ClipboardSvg, ClockSvg, DeptSvg, FileSvg, FileTextSvg, LinkSvg, QrSvg } from '@/assets/icons';
import { Badge, Button, Card, EmptyState, ErrorState, InlineLoading } from '@/shared/components';
import { FileViewerModal } from '@/shared/components/FileViewerModal';
import { formatDateRange, formatDateVN } from '@/shared/utils/formatDate';
import { notify } from '@/shared/utils/feedback';
import { saveBlob } from '@/shared/utils/saveBlob';
import UserLayout from '../../../layouts/UserLayout';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { DISPLAY_STATUS_CFG, DOC_TYPE_CFG, ENROLLMENT_STATUS_CFG, EXAM_TYPE_CFG } from '../../course/types/course.type';
import ExamTaking from '../../exam/components/ExamTaking';
import { examApi } from '../../exam/api/examApi';
import type { StartAttemptResult } from '../../exam/types/exam.type';
import { formatFileSize } from '../../topics/utils/topicHelpers';
import {
	getMyCourse,
	markDocumentOpened,
	type MyCourseDetail as Data,
} from '../api/meApi';
import { isTraineeAccount, isTraineePath, TRAINEE_HOME } from '../../../app/router/authHelpers';
import { TraineeAttendanceTab } from '../../trainee/components/TraineeAttendanceTab';
import { CurriculumPanel } from '../components/CurriculumPanel';
import { MyPracticePanel } from '../components/MyPracticePanel';
import { MyTraineeDocumentsCard } from '../components/MyTraineeDocumentsCard';
import { MyZaloGroupsCard } from '../components/MyZaloGroupsCard';
import styles from './SelfService.module.css';

const ATTEMPT_LABEL: Record<string, { label: string; tone: 'amber' | 'blue' | 'green' }> = {
	in_progress: { label: 'Đang làm dở', tone: 'amber' },
	submitted: { label: 'Đã nộp — chờ chấm tự luận', tone: 'blue' },
	graded: { label: 'Đã có điểm', tone: 'green' },
};

// Xem ngay trong trang được: PDF, Word (.docx), ảnh. Còn lại (video, pptx, liên kết) mở tab mới.
const VIEWABLE = /\.(pdf|docx|png|jpe?g|gif|webp)$/i;

type Doc = Data['documents'][number];

const docMeta = (doc: Pick<Doc, 'source_type' | 'file_name' | 'file_size'>) =>
	doc.source_type === 'link'
		? 'Liên kết ngoài'
		: `${doc.file_name ?? ''}${doc.file_size ? ` · ${formatFileSize(doc.file_size)}` : ''}`;

// practice / records: chỉ khóa thực hành GPHN (mở liên tục) — lịch vòng thay bài học, giấy tờ hồ sơ.
type Tab = 'practice' | 'lessons' | 'documents' | 'exams' | 'attendance' | 'records';
const TABS: Tab[] = ['practice', 'lessons', 'documents', 'exams', 'attendance', 'records'];
interface TabDef {
	key: Tab;
	label: string;
	icon: ReactNode;
	count: number | string;
	alert?: boolean;
}

export default function MyCourseDetail() {
	const { id = '' } = useParams();
	const navigate = useNavigate();
	const { pathname } = useLocation();
	// Tab giữ trên URL (?tab=) — tải lại / quay lại vẫn đúng tab đang xem.
	const [params, setParams] = useSearchParams();
	const setTab = (t: Tab) => setParams({ tab: t }, { replace: true });
	const [data, setData] = useState<Data | null>(null);
	const rolling = !!data?.is_rolling;
	const tab: Tab = TABS.find((t) => t === params.get('tab')) ?? (rolling ? 'practice' : 'lessons');
	const [error, setError] = useState('');
	const [viewer, setViewer] = useState<{
		url: string;
		name: string;
		isWord: boolean;
	} | null>(null);
	const [taking, setTaking] = useState<{
		paperId: string;
		data: StartAttemptResult;
	} | null>(null);
	const [starting, setStarting] = useState('');

	const load = useCallback(() => {
		getMyCourse(id)
			.then(setData)
			.catch((err) => setError(err instanceof Error ? err.message : 'Không thể tải khóa học'));
	}, [id]);
	useEffect(load, [load]);
	useRealtimeUpdate(
		['course', 'course_enrollment', 'course_document', 'program_lesson', 'program_document', 'training_program'],
		load,
	);
	// Điện thoại: hàng tab cuộn ngang ⇒ đưa tab đang chọn vào giữa (mở từ ô số liệu / ?tab= ở cuối hàng vẫn thấy)
	const tabsRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const box = tabsRef.current;
		const el = box?.querySelector<HTMLElement>('[aria-selected="true"]');
		if (!box || !el || box.scrollWidth <= box.clientWidth) return;
		const offset = el.getBoundingClientRect().left - box.getBoundingClientRect().left;
		box.scrollLeft += offset - (box.clientWidth - el.offsetWidth) / 2;
	}, [tab, data]);
	const passed = data?.rotations.filter((r) => r.result === 'pass').length ?? 0;
	const currentRound = data?.rotations.find((r) => r.phase === 'current');

	const openDoc = async (doc: Doc) => {
		const kind = doc.kind;
		const name = doc.file_name ?? doc.title;
		if (doc.source_type === 'file' && /\.xlsx?$/i.test(name)) {
			try {
				if (!doc.file_url) {
					notify.error('Không tìm thấy tệp Excel. Vui lòng liên hệ giảng viên.');
					return;
				}
				const response = await fetch(doc.file_url);
				if (response.status === 404) {
					notify.error('Không tìm thấy tệp Excel. Vui lòng liên hệ giảng viên.');
					return;
				}
				if (!response.ok) throw new Error('Không thể tải tệp Excel');
				saveBlob(await response.blob(), name);
				void markDocumentOpened(doc.id, kind).catch(() => {});
			} catch {
				notify.error('Không thể tải tệp Excel. Vui lòng thử lại.');
			}
			return;
		}
		void markDocumentOpened(doc.id, kind).catch(() => {});
		if (doc.source_type === 'file' && doc.file_url && VIEWABLE.test(name)) {
			setViewer({ url: doc.file_url, name, isWord: /\.docx$/i.test(name) });
			return;
		}
		const url = doc.source_type === 'link' ? doc.external_url : doc.file_url;
		if (url) window.open(url, '_blank', 'noopener,noreferrer');
	};

	const startExam = async (paperId: string) => {
		setStarting(paperId);
		try {
			setTaking({ paperId, data: await examApi.startAttempt(paperId) });
		} catch (err) {
			notify.error(err instanceof Error ? err.message : 'Không thể bắt đầu làm bài');
		} finally {
			setStarting('');
		}
	};

	// Tài khoản học viên: cổng /hoc-vien (TraineeLayout tự có nút quay lại).
	const trainee = isTraineeAccount() || isTraineePath(pathname);
	const listPath = trainee ? `${TRAINEE_HOME}/khoa-hoc` : '/user/khoa-hoc';
	const checkInPath = trainee ? `${TRAINEE_HOME}/diem-danh` : '/user/diem-danh';
	// Cổng học viên: mục cuối có path = nút "‹ Khóa học của tôi". Cổng cá nhân: UserLayout lấy
	// nhãn cuối làm trang con (sau mục "Khóa học của tôi" của menu) ⇒ nhãn cuối là tên khóa,
	// không lặp "Khóa học của tôi › Khóa học của tôi".
	const layout = {
		breadcrumbs: trainee
			? [{ label: 'Khóa học của tôi', path: listPath }]
			: [{ label: 'Khóa học của tôi', path: listPath }, { label: data?.name ?? 'Chi tiết khóa học' }],
		pageTitle: data?.name ?? 'Chi tiết khóa học',
	};

	if (taking) {
		return (
			<UserLayout
				{...layout}
				pageSubtitle='Làm bài trong thời gian quy định'
			>
				<ExamTaking
					paperId={taking.paperId}
					data={taking.data}
					onCancel={() => setTaking(null)}
					onDone={() => {
						setTaking(null);
						notify.success('Đã nộp bài thi thành công.');
						load();
					}}
				/>
			</UserLayout>
		);
	}

	const status = data && DISPLAY_STATUS_CFG[data.display_status];
	const approved = data?.enrollment_status === 'approved';
	const lessonsDone = data?.lessons.filter((l) => l.progress_status === 'done').length ?? 0;
	const openExams = data?.papers.filter((p) => !p.attempt_status || p.attempt_status === 'in_progress').length ?? 0;
	const allTabs: TabDef[] = data
		? [
				rolling
					? {
							key: 'practice',
							label: 'Thực hành',
							icon: <DeptSvg />,
							count: `${passed}/${data.rotations.length}`,
						}
					: {
							key: 'lessons',
							label: 'Chương trình',
							icon: <BookOpenSvg />,
							count: `${lessonsDone}/${data.lessons.length}`,
						},
				{
					key: 'documents',
					label: 'Tài liệu',
					icon: <FileSvg />,
					count: data.documents.length,
				},
				{
					key: 'exams',
					label: 'Bài kiểm tra',
					icon: <FileTextSvg />,
					count: data.papers.length,
					alert: openExams > 0,
				},
				{
					key: 'attendance',
					label: 'Điểm danh',
					icon: <ClockSvg />,
					count: `${data.attended_count}/${data.session_count}`,
				},
				{
					key: 'records',
					label: 'Giấy tờ',
					icon: <ClipboardSvg />,
					count: '',
				},
			]
		: [];
	// Khóa GPHN: không có buổi học thì ẩn "Điểm danh"; khóa thường không có tab "Giấy tờ"
	const tabs = allTabs.filter(
		(t) => (t.key !== 'attendance' || !rolling || data?.session_count) && (t.key !== 'records' || rolling),
	);

	return (
		<UserLayout
			{...layout}
			headerActions={
				!trainee && <Button
					variant='secondary'
					size='sm'
					icon={<ChevLSvg />}
					onClick={() => navigate(listPath)}
				>
					Quay lại
				</Button>
			}
		>
			{error && !data && (
				<ErrorState
					title='Không thể tải khóa học'
					desc={error}
					onRetry={() => {
						setError('');
						load();
					}}
				/>
			)}
			{!data && !error && <InlineLoading />}

			{data && (
				<div className={styles.stack}>
					{/* Tóm tắt khóa: trạng thái, thời gian, mô tả + số liệu nhanh (bấm để chuyển tab) */}
					<Card>
						<Card.Body>
							<div className={styles.summary}>
								<div className={styles.summaryInfo}>
									<div className={styles.badges}>
										{status && <Badge style={{ color: status.color, background: status.bg }}>{status.label}</Badge>}
										{!approved && (
											<Badge
												style={{
													color: ENROLLMENT_STATUS_CFG[data.enrollment_status].color,
													background: ENROLLMENT_STATUS_CFG[data.enrollment_status].bg,
												}}
											>
												{ENROLLMENT_STATUS_CFG[data.enrollment_status].label}
											</Badge>
										)}
										{/* Chương trình mở thêm lớp: học viên biết mình học lớp nào */}
										{data.class_no != null && <Badge tone='blue'>Lớp {data.class_no}</Badge>}
									</div>
									<div className={styles.summaryDates}>
										<CalendarSvg />
										{/* Khóa GPHN mở liên tục: thời gian thực hành của hồ sơ mình, không phải của đợt */}
										{/* Lớp mở thêm có ngày học riêng ⇒ ngày của lớp mình */}
										{formatDateRange(
											rolling ? data.practice_start : (data.class_start ?? data.start_date),
											rolling ? data.practice_end : (data.class_end ?? data.end_date),
										) ?? 'Chưa xếp lịch'}
									</div>
									{data.description && <p className={styles.lessonDesc}>{data.description}</p>}
								</div>
								{approved && (
									<div className={styles.stats}>
										{[
											rolling
												? {
														key: 'practice' as Tab,
														value: `${passed}/${data.rotations.length}`,
														label: currentRound
															? `Vòng đạt · đang ở ${currentRound.department_name || currentRound.round_title}`
															: 'Vòng đã đạt',
													}
												: {
														key: 'lessons' as Tab,
														value: `${lessonsDone}/${data.lessons.length}`,
														label: 'Bài đã hoàn thành',
													},
											{
												key: 'documents' as Tab,
												value: data.documents.length,
												label: 'Tài liệu',
											},
											{
												key: 'exams' as Tab,
												value: openExams,
												label: 'Bài kiểm tra cần làm',
											},
											{
												key: 'attendance' as Tab,
												value: `${data.attended_count}/${data.session_count}`,
												label: 'Buổi có mặt',
											},
										]
											.filter((s) => tabs.some((t) => t.key === s.key))
											.map((s) => (
											<button
												key={s.key}
												type='button'
												className={`${styles.stat} ${s.key === 'exams' && openExams > 0 ? styles.statPending : ''}`}
												onClick={() => setTab(s.key)}
											>
												<strong>{s.value}</strong>
												<span>{s.label}</span>
											</button>
										))}
									</div>
								)}
							</div>
						</Card.Body>
					</Card>

					{approved && <MyZaloGroupsCard groups={data.zalo_groups ?? []} />}

					{!approved ? (
						<EmptyState
							title='Đăng ký của bạn chưa được duyệt'
							desc='Bài học, tài liệu và bài kiểm tra sẽ hiện ở đây sau khi phòng Đào tạo duyệt đăng ký.'
						/>
					) : (
						<Card>
							<div
								ref={tabsRef}
								className={styles.tabs}
								role='tablist'
							>
								{tabs.map((t) => (
									<button
										key={t.key}
										type='button'
										role='tab'
										aria-selected={tab === t.key}
										className={`${styles.tab} ${tab === t.key ? styles.tabActive : ''}`}
										onClick={() => setTab(t.key)}
									>
										{t.icon}
										{t.label}
										{t.count !== '' && (
											<span className={`${styles.tabCount} ${t.alert ? styles.tabCountPending : ''}`}>{t.count}</span>
										)}
									</button>
								))}
							</div>
							<Card.Body>
								{tab === 'practice' && <MyPracticePanel data={data} />}
								{tab === 'records' && (
									<MyTraineeDocumentsCard
										empty={<EmptyState title='Chưa có yêu cầu giấy tờ nào' desc='Hồ sơ không yêu cầu nộp thêm giấy tờ.' />}
									/>
								)}
								{tab === 'lessons' && (
									<CurriculumPanel
										lessons={data.lessons}
										grade={data.grade}
									/>
								)}

								{tab === 'documents' &&
									(data.documents.length === 0 ? (
										<EmptyState title='Giảng viên chưa đăng tài liệu nào' />
									) : (
										<div className={`${styles.list} ${styles.rowList}`}>
											{data.documents.map((doc) => (
												<button
													key={doc.id}
													type='button'
													className={`${styles.item} ${styles.clickable}`}
													onClick={() => openDoc(doc)}
												>
													<div className={styles.itemHead}>
														<div className={styles.itemTitle}>
															{doc.source_type === 'link' ? <LinkSvg /> : <FileSvg />} {doc.title}
														</div>
														<Badge tone={doc.doc_type === 'material' ? 'blue' : 'teal'}>
															{DOC_TYPE_CFG[doc.doc_type]}
															{doc.exam_type ? ` · ${EXAM_TYPE_CFG[doc.exam_type]}` : ''}
														</Badge>
													</div>
													<div className={styles.meta}>
														{doc.program_name && <span>{doc.program_name}</span>}
														<span>{docMeta(doc)}</span>
														<span>Đăng ngày {formatDateVN(doc.created_at)}</span>
													</div>
												</button>
											))}
										</div>
									))}

								{tab === 'exams' &&
									(data.papers.length === 0 ? (
										<EmptyState title='Chưa có bài kiểm tra nào đang mở' />
									) : (
										<div className={`${styles.list} ${styles.rowList}`}>
											{data.papers.map((p) => {
												const att = p.attempt_status ? ATTEMPT_LABEL[p.attempt_status] : null;
												const canTake = !p.attempt_status || p.attempt_status === 'in_progress';
												return (
													<div
														key={p.id}
														className={styles.item}
													>
														<div className={styles.itemHead}>
															<div>
																<div className={styles.itemTitle}>{p.title}</div>
																<div className={styles.meta}>
																	<span>Thời gian làm bài: {p.duration_minutes} phút</span>
																	{p.purpose === 'entrance' && <Badge tone='blue'>Kiểm tra đầu vào</Badge>}
																	{p.retake_no && <Badge tone='amber'>Thi lại lần {p.retake_no - 1}</Badge>}
																	{att && <Badge tone={att.tone}>{att.label}</Badge>}
																</div>
															</div>
															{canTake && (
																<Button
																	size='sm'
																	loading={starting === p.id}
																	disabled={!!starting}
																	onClick={() => void startExam(p.id)}
																>
																	{p.attempt_status === 'in_progress' ? 'Tiếp tục làm bài' : 'Bắt đầu làm bài'}
																</Button>
															)}
														</div>
													</div>
												);
											})}
										</div>
									))}

								{tab === 'attendance' && (
									<>
										<div className={styles.tabToolbar}>
											<span className={styles.meta}>
												Đến lớp, quét mã QR giảng viên chiếu trên màn hình để điểm danh.
											</span>
											<Button
												size='sm'
												icon={<QrSvg />}
												onClick={() => navigate(checkInPath)}
											>
												Quét QR điểm danh
											</Button>
										</div>
										<TraineeAttendanceTab courseId={data.id} />
									</>
								)}
							</Card.Body>
						</Card>
					)}
				</div>
			)}

			{viewer && (
				<FileViewerModal
					file={viewer}
					onClose={() => setViewer(null)}
				/>
			)}
		</UserLayout>
	);
}
