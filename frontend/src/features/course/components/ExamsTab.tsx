import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ChevLSvg, ClipboardCheckSvg, PlusSvg as IcPlus } from '@/assets/icons';
import { examApi } from '../../exam/api/examApi';
import type {
	AttemptStatus,
	ExamAttemptDetail,
	ExamAttemptSummary,
	ExamPaper,
	PaperStatus,
	PaperType,
} from '../../exam/types/exam.type';
import { CODE_MODE_LABEL, EXAM_PART_LABEL, POOL_LABEL } from '../../exam/types/exam.type';
import { Button, confirmDialog, EmptyState, RowAction, RowActions } from '../../../shared/components';
import { GradingPanel } from '../../exam/components/GradingPanel';
import styles from '../pages/Courses.module.css';

const STATUS_LABEL: Record<PaperStatus, string> = {
	draft: 'Nháp',
	published: 'Đang mở',
	closed: 'Đã đóng',
};
const PAPER_TYPE_LABEL: Record<PaperType, string> = {
	multiple_choice: 'Trắc nghiệm',
	essay: 'Tự luận',
};
const ATTEMPT_STATUS_LABEL: Record<AttemptStatus, string> = {
	in_progress: 'Đang làm',
	submitted: 'Chờ chấm tự luận',
	graded: 'Đã có điểm',
};

type View = 'list' | 'attempts' | 'grading';

/** `programId`: đang làm việc trong 1 chương trình — chỉ hiện đề của lớp đó + đề chung cả khóa; đề mới chọn sẵn lớp. */
export function ExamsTab({ courseId, programId }: { courseId: string; programId?: string }) {
	const [papers, setPapers] = useState<ExamPaper[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState('');

	const navigate = useNavigate();
	// Đề đang xem bài làm (?paper=) và bài đang chấm (?attempt=) nằm trên URL: nút Back của
	// trình duyệt quay lại đúng bước (bài làm → danh sách bài làm → danh sách đề) thay vì
	// thoát khỏi trang khóa học; tải lại / gửi link vẫn mở đúng bài.
	const [params, setParams] = useSearchParams();
	const selectedPaperId = params.get('paper');
	const attemptId = params.get('attempt');
	const view: View = attemptId ? 'grading' : selectedPaperId ? 'attempts' : 'list';
	const go = (paper: string | null, attempt: string | null) =>
		setParams((p) => {
			if (paper) p.set('paper', paper);
			else p.delete('paper');
			if (attempt) p.set('attempt', attempt);
			else p.delete('attempt');
			return p;
		});

	const [attempts, setAttempts] = useState<ExamAttemptSummary[]>([]);
	const [gradingAttempt, setGradingAttempt] = useState<ExamAttemptDetail | null>(null);

	const loadPapers = () => {
		setLoading(true);
		examApi
			.listPapers(courseId)
			.then(setPapers)
			.catch(() => setError('Không thể tải danh sách đề thi'))
			.finally(() => setLoading(false));
	};

	useEffect(() => {
		async function run() {
			loadPapers();
		}
		void run();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [courseId]);

	// Tạo / sửa đề ở trang riêng; ?program= giữ lớp đang làm việc để quay lại đúng chỗ
	const programQs = programId ? `?program=${programId}` : '';
	const openBuilder = (paper: ExamPaper | null) =>
		navigate(`/admin/courses/${courseId}/exams/${paper ? `${paper.id}/edit` : 'new'}${programQs}`);

	// Mỗi lần đổi đề / bài (hoặc quay lại) phản hồi về muộn của lượt cũ bị bỏ (cờ `stale`),
	// để mạng chậm không đưa bài của học viên/đề trước lên màn
	const [subLoading, setSubLoading] = useState(false);
	const [subError, setSubError] = useState('');
	const [detailError, setDetailError] = useState('');
	// Tăng khi quay lại danh sách bài làm từ bài vừa chấm → tải lại điểm mới
	const [attemptsKey, setAttemptsKey] = useState(0);
	// Đề của danh sách bài làm đang giữ: đổi đề thì xóa danh sách cũ ngay, tải lại cùng đề thì giữ
	const attemptsPaper = useRef<string | null>(null);

	// Danh sách bài làm tải cả khi đang chấm (mở thẳng link ?attempt=): màn chấm dùng nó để
	// chuyển bài trước / sau / bài chưa chấm kế tiếp
	useEffect(() => {
		if (!selectedPaperId) return;
		let stale = false;
		void (async () => {
			if (attemptsPaper.current !== selectedPaperId) setAttempts([]);
			setSubError('');
			setSubLoading(true);
			try {
				const rows = await examApi.listAttempts(selectedPaperId);
				if (!stale) {
					attemptsPaper.current = selectedPaperId;
					setAttempts(rows);
				}
			} catch {
				if (!stale) setSubError('Không thể tải danh sách bài làm');
			} finally {
				if (!stale) setSubLoading(false);
			}
		})();
		return () => {
			stale = true;
		};
	}, [selectedPaperId, attemptsKey]);

	// Chuyển sang bài khác thì giữ bài đang mở tới khi bài mới về (không nháy màn "Đang tải")
	useEffect(() => {
		if (!attemptId) return;
		let stale = false;
		void (async () => {
			setDetailError('');
			try {
				const detail = await examApi.getAttempt(attemptId);
				if (!stale) setGradingAttempt(detail);
			} catch {
				if (!stale) setDetailError('Không thể tải bài làm');
			}
		})();
		return () => {
			stale = true;
		};
	}, [attemptId]);

	// Lưu điểm: cập nhật bài đang mở và dòng của nó trong danh sách (số câu chờ chấm, tổng điểm)
	const applyGraded = (updated: ExamAttemptDetail) => {
		setGradingAttempt((prev) => (prev && prev.id === updated.id ? updated : prev));
		setAttempts((rows) =>
			rows.map((r) =>
				r.id === updated.id
					? {
							...r,
							status: updated.status,
							manual_score: updated.manual_score,
							score10: updated.score10,
							pending_count: updated.answers.filter((a) => a.score_awarded == null).length,
						}
					: r,
			),
		);
	};

	const openAttempts = (paper: ExamPaper) => go(paper.id, null);
	const openGrading = (id: string) => go(selectedPaperId, id);
	const backTo = (next: View) => {
		setGradingAttempt(null);
		if (next === 'attempts') {
			setAttemptsKey((k) => k + 1);
			go(selectedPaperId, null);
		} else go(null, null);
	};

	if (view === 'attempts' && selectedPaperId) {
		return (
			<div>
				<button type='button'
					className={styles.btnGhost}
					onClick={() => backTo('list')}
					style={{ marginBottom: 12 }}
				>
					<ChevLSvg aria-hidden='true' /> Quay lại danh sách đề thi
				</button>
				{subError ? (
					<div className={styles.errorBanner}>{subError}</div>
				) : subLoading ? (
					<div className={styles.subEmpty}>Đang tải...</div>
				) : attempts.length === 0 ? (
					<div className={styles.subEmpty}>Chưa có học viên nào làm bài thi này.</div>
				) : (
					<div className={styles.subList}>
						{attempts.map((a) => (
							<div
								key={a.id}
								className={styles.subRow}
							>
								<div className={styles.subRowMain}>
									<div className={styles.subRowName}>{a.trainee_name}</div>
									<div style={{ fontSize: 12, color: 'var(--color-gray-500)' }}>
										{(a.attempt_no ?? 1) > 1 && `Thi lại lần ${(a.attempt_no ?? 1) - 1} · `}
										{a.code_no != null && `Mã đề ${a.code_no} · `}
										{ATTEMPT_STATUS_LABEL[a.status]}
										{a.score10 != null && ` · ${String(a.score10).replace('.', ',')}/10`}
										{a.auto_score != null && ` · Tự động: ${a.auto_score} điểm`}
										{a.manual_score != null && ` · Tổng: ${a.manual_score} điểm`}
										{a.pending_count > 0 && ` · ${a.pending_count} câu chờ chấm`}
									</div>
								</div>
								{a.status !== 'in_progress' && (
									<button type='button'
										className={styles.btnGhost}
										onClick={() => openGrading(a.id)}
									>
										{a.status === 'graded' ? 'Xem bài' : 'Chấm bài'}
									</button>
								)}
							</div>
						))}
					</div>
				)}
			</div>
		);
	}

	const shownPapers = programId ? papers.filter((p) => !p.program_id || p.program_id === programId) : papers;

	if (view === 'grading') {
		if (!gradingAttempt) {
			return (
				<div>
					<Button
						variant='secondary'
						size='sm'
						icon={<ChevLSvg />}
						onClick={() => backTo('attempts')}
						style={{ marginBottom: 12 }}
					>
						Danh sách bài làm
					</Button>
					{detailError ? (
						<div className={styles.errorBanner}>{detailError}</div>
					) : (
						<div className={styles.subEmpty}>Đang tải bài làm...</div>
					)}
				</div>
			);
		}
		return (
			<GradingPanel
				// key: đổi bài thì dựng lại panel, ô điểm không mang giá trị của bài trước
				key={gradingAttempt.id}
				attempt={gradingAttempt}
				onBack={() => backTo('attempts')}
				// Lưu điểm xong mà người chấm đã chuyển bài khác thì không đè lên bài đang mở
				onGraded={applyGraded}
				siblings={attempts
					.filter((a) => a.status !== 'in_progress')
					.map((a) => ({ id: a.id, pending: a.pending_count > 0 }))}
				onOpen={openGrading}
			/>
		);
	}

	return (
		<div>
			{/* Nút chính bên phải như các tab khác — chưa có đề thì nút nằm trong khối trống */}
			{(loading || shownPapers.length > 0) && (
				<div className={styles.subToolbar} style={{ justifyContent: 'flex-end' }}>
					<Button
						icon={<IcPlus />}
						onClick={() => openBuilder(null)}
					>
						Tạo đề thi mới
					</Button>
				</div>
			)}
			{error && <div className={styles.errorBanner}>{error}</div>}
			{loading ? (
				<div className={styles.subEmpty}>Đang tải...</div>
			) : shownPapers.length === 0 ? (
				<EmptyState
					icon={<ClipboardCheckSvg />}
					title={`Chưa có đề thi nào cho ${programId ? 'chương trình' : 'khóa học'} này`}
					desc='Đề thi trực tuyến: học viên làm bài ở cổng học viên, điểm tự điền vào bảng điểm.'
					action={
						<Button
							icon={<IcPlus />}
							onClick={() => openBuilder(null)}
						>
							Tạo đề thi mới
						</Button>
					}
				/>
			) : (
				<div className={styles.subList}>
					{shownPapers.map((p) => (
						<div
							key={p.id}
							className={styles.subRow}
						>
							<div className={styles.subRowMain}>
								<div className={styles.subRowName}>{p.title}</div>
								<div style={{ fontSize: 12, color: 'var(--color-gray-500)' }}>
									{POOL_LABEL[p.purpose ?? 'final']}
									{p.program_code ? ` · Lớp ${p.program_code}` : ''} ·{' '}
									{p.purpose === 'entrance' ? '' : `${EXAM_PART_LABEL[p.exam_part] ?? 'Lý thuyết'} · `}
									{p.paper_type ? PAPER_TYPE_LABEL[p.paper_type] : 'TN + TL'}
									{p.weight != null && p.purpose !== 'entrance' && p.exam_part === 'theory' ? ` (${p.weight}% điểm LT)` : ''} ·{' '}
									{STATUS_LABEL[p.status]} ·{' '}
									{p.code_mode
										? `Ngẫu nhiên ${[p.gen_mc_count ? `${p.gen_mc_count} TN` : '', p.gen_essay_count ? `${p.gen_essay_count} TL` : '']
												.filter(Boolean)
												.join(' + ')} · ${CODE_MODE_LABEL[p.code_mode]}${p.code_mode === 'codes' ? ` (${p.code_count})` : ''}`
										: `${p.question_count} câu`}{' '}
									· {p.duration_minutes} phút ·{' '}
									{p.attempt_count} lượt làm · Người chấm: {p.grader_names || 'GV được phân công bài học'}
								</div>
							</div>
							<RowActions
								itemName={`đề thi ${p.title}`}
								editLabel='Sửa đề thi'
								onEdit={() => openBuilder(p)}
								deleteLabel='Xóa đề thi'
								onDelete={async () => {
									const ok = await confirmDialog({
										title: 'Xóa đề thi?',
										message: `Xóa đề thi "${p.title}"?`,
										confirmLabel: 'Xóa',
										tone: 'danger',
										onConfirm: () => examApi.removePaper(p.id),
									});
									if (ok) loadPapers();
								}}
							>
								<RowAction
									title={`Bài làm (${p.attempt_count})`}
									aria-label={`Bài làm của đề thi ${p.title}`}
									onClick={() => openAttempts(p)}
								>
									<ClipboardCheckSvg />
								</RowAction>
							</RowActions>
						</div>
					))}
				</div>
			)}
		</div>
	);
}
