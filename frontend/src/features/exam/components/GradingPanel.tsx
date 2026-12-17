import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { CheckSmSvg, CheckSvg, ChevLSvg, ChevRSvg, XSvg } from '@/assets/icons';
import { examApi } from '../api/examApi';
import type { AttemptStatus, ExamAttemptAnswer, ExamAttemptDetail } from '../types/exam.type';
import { Button, QuestionImageView, QuestionText } from '../../../shared/components';
import { errorMessage } from '../../../shared/utils/errorMessage';
import { formatStamp } from '../../../shared/utils/formatDate';
import styles from './GradingPanel.module.css';

const ATTEMPT_STATUS_LABEL: Record<AttemptStatus, string> = {
	in_progress: 'Đang làm',
	submitted: 'Chờ chấm tự luận',
	graded: 'Đã có điểm',
};

/** Một bài làm khác cùng danh sách — để chuyển bài trước / sau / bài chưa chấm kế tiếp. */
export interface GradingSibling {
	id: string;
	pending: boolean;
}

type RowState = { saving?: boolean; error?: string; saved?: boolean };
type Filter = 'essay' | 'all';

/** 7,5 — điểm lưu 1 chữ số thập phân (DECIMAL(4,1)), hiển thị dấu phẩy. */
const fmt = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');

function parseScore(raw: string, max: number): { value: number | null; error?: string } {
	const s = raw.trim().replace(',', '.');
	if (s === '') return { value: null };
	const v = Number(s);
	if (!Number.isFinite(v)) return { value: null, error: 'Điểm phải là số' };
	if (v < 0 || v > max) return { value: null, error: `Điểm từ 0 đến ${fmt(max)}` };
	if (Math.abs(Math.round(v * 10) - v * 10) > 1e-9) return { value: null, error: 'Chỉ lẻ tới 0,1 điểm' };
	return { value: Math.round(v * 10) / 10 };
}

/** Nút điểm nhanh: câu ≤ 2 điểm theo bước 0,5; ≤ 5 điểm theo bước 1; còn lại 0 / nửa / tối đa. */
function quickScores(points: number): number[] {
	const step = points <= 2 ? 0.5 : points <= 5 ? 1 : 0;
	if (step && Number.isInteger(points / step)) return Array.from({ length: points / step + 1 }, (_, i) => i * step);
	return [...new Set([0, Math.round(points * 5) / 10, points])];
}

// ─── Chấm bài ────────────────────────────────────────────────────────────────
// Dùng chung: cán bộ (exams:manage, tab Kiểm tra của khóa học) và GV ở cổng cá nhân
// (gradeAnswer = API /me/teaching, mở trong hộp thoại).
export function GradingPanel({
	attempt,
	onBack,
	onGraded,
	gradeAnswer = examApi.gradeAnswer,
	backLabel = 'Danh sách bài làm',
	siblings,
	onOpen,
	inModal = false,
}: {
	attempt: ExamAttemptDetail;
	/** Bỏ trống khi panel nằm trong hộp thoại (đóng bằng nút X của hộp thoại). */
	onBack?: () => void;
	onGraded: (updated: ExamAttemptDetail) => void;
	gradeAnswer?: (attemptId: string, questionId: string, score: number) => Promise<ExamAttemptDetail>;
	backLabel?: string;
	/** Các bài làm cùng danh sách, đúng thứ tự đang hiện — bật nút bài trước / sau. */
	siblings?: GradingSibling[];
	onOpen?: (attemptId: string) => void;
	/** Thanh tiến độ dính ở mép trên vùng cuộn của hộp thoại thay vì dưới thanh trên cùng của trang. */
	inModal?: boolean;
}) {
	const answers = attempt.answers;
	const essays = useMemo(() => answers.filter((a) => a.question_type === 'essay'), [answers]);
	const hasMc = essays.length < answers.length;
	const [filter, setFilter] = useState<Filter>(essays.length ? 'essay' : 'all');
	const shown = filter === 'essay' ? essays : answers;

	const savedOf = (a: ExamAttemptAnswer) => (a.score_awarded != null ? Number(a.score_awarded) : null);
	const [drafts, setDrafts] = useState<Record<string, string>>(() =>
		Object.fromEntries(essays.map((a) => [a.question_id, a.score_awarded != null ? fmt(Number(a.score_awarded)) : ''])),
	);
	const [rows, setRows] = useState<Record<string, RowState>>({});
	// Điểm đang gửi của từng câu: Enter chuyển ô ngay → blur của ô cũ không gửi lần hai
	const inflight = useRef<Record<string, number>>({});
	const inputs = useRef<Record<string, HTMLInputElement | null>>({});
	const finishRef = useRef<HTMLDivElement | null>(null);

	const gradedCount = essays.filter((a) => a.score_awarded != null).length;
	const pendingCount = essays.length - gradedCount;
	const total = answers.reduce((s, a) => s + (Number(a.score_awarded) || 0), 0);
	const maxTotal = answers.reduce((s, a) => s + Number(a.points || 0), 0);
	const anySaving = Object.values(rows).some((r) => r.saving);

	// Bài trước / sau trong danh sách; "bài chưa chấm kế tiếp" tính vòng từ bài đang mở
	const idx = siblings?.findIndex((s) => s.id === attempt.id) ?? -1;
	const prevId = siblings && idx > 0 ? siblings[idx - 1].id : null;
	const nextId = siblings && idx >= 0 && idx < siblings.length - 1 ? siblings[idx + 1].id : null;
	const showStepper = !!onOpen && (siblings?.length ?? 0) > 1;
	const nextPendingId = useMemo(() => {
		if (!siblings?.length) return null;
		const ordered = idx >= 0 ? [...siblings.slice(idx + 1), ...siblings.slice(0, idx)] : siblings;
		return ordered.find((s) => s.pending && s.id !== attempt.id)?.id ?? null;
	}, [siblings, idx, attempt.id]);

	// Máy người dùng thường bật giảm chuyển động → cuộn thẳng, không trượt
	const scrollBehavior = (): ScrollBehavior =>
		window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';

	const focusQuestion = (qid: string) => {
		const el = inputs.current[qid];
		if (!el) return;
		el.focus({ preventScroll: true });
		el.closest('li')?.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
		el.select();
	};

	/** Sang câu tự luận chưa chấm kế tiếp (vòng lại từ đầu); hết thì tới nút kết thúc ở cuối bài. */
	const advanceFrom = (qid: string) => {
		const i = essays.findIndex((a) => a.question_id === qid);
		const ordered = [...essays.slice(i + 1), ...essays.slice(0, i)];
		const next = ordered.find((a) => a.score_awarded == null && inflight.current[a.question_id] == null);
		if (next) focusQuestion(next.question_id);
		else {
			// Nút "Bài chưa chấm tiếp theo" chỉ hiện sau khi câu cuối lưu xong → chờ tới lúc đó
			wantFinish.current = true;
			focusFinish();
		}
	};

	const wantFinish = useRef(false);
	const focusFinish = () => {
		const btn = finishRef.current?.querySelector('button');
		if (!wantFinish.current || !btn) return;
		wantFinish.current = false;
		btn.focus({ preventScroll: true });
		finishRef.current?.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
	};
	useEffect(focusFinish, [pendingCount]);

	const setRow = (qid: string, st: RowState) => setRows((r) => ({ ...r, [qid]: st }));

	const save = async (a: ExamAttemptAnswer, raw: string, advance: boolean) => {
		const qid = a.question_id;
		const { value, error } = parseScore(raw, Number(a.points));
		if (error) {
			setRow(qid, { error });
			return;
		}
		const saved = savedOf(a);
		if (value == null) {
			// Không xóa được điểm đã chấm (API chỉ nhận số) — ô trống thì trả lại điểm cũ
			if (saved != null) setDrafts((d) => ({ ...d, [qid]: fmt(saved) }));
			setRow(qid, {});
			return;
		}
		if (advance) advanceFrom(qid);
		if (value === saved || inflight.current[qid] === value) return;
		inflight.current[qid] = value;
		setDrafts((d) => ({ ...d, [qid]: fmt(value) }));
		setRow(qid, { saving: true });
		try {
			const updated = await gradeAnswer(attempt.id, qid, value);
			onGraded(updated);
			setRow(qid, { saved: true });
		} catch (err) {
			setRow(qid, { error: errorMessage(err, 'Không lưu được điểm') });
		} finally {
			delete inflight.current[qid];
		}
	};

	const onKey = (a: ExamAttemptAnswer, e: KeyboardEvent<HTMLInputElement>) => {
		if (e.key === 'Enter') {
			e.preventDefault();
			void save(a, drafts[a.question_id] ?? '', true);
		} else if (e.key === 'Escape') {
			const saved = savedOf(a);
			setDrafts((d) => ({ ...d, [a.question_id]: saved != null ? fmt(saved) : '' }));
			setRow(a.question_id, {});
		}
	};

	const identity = attempt.trainee_name ?? `Bài làm ${attempt.id}`;
	const meta = [
		attempt.paper_title,
		attempt.code_no != null ? `Mã đề ${attempt.code_no}` : null,
		(attempt.attempt_no ?? 1) > 1 ? `Thi lại lần ${(attempt.attempt_no ?? 1) - 1}` : null,
		attempt.submitted_at ? `Nộp ${formatStamp(attempt.submitted_at)}` : null,
		attempt.trainee_name == null ? 'Chấm ẩn danh' : null,
	].filter(Boolean);

	return (
		<div className={`${styles.root} ${inModal ? styles.inModal : ''}`}>
			<div className={styles.head}>
				{(onBack || showStepper) && (
				<div className={styles.headTop}>
					{onBack ? (
						<Button
							variant='secondary'
							size='sm'
							icon={<ChevLSvg />}
							onClick={onBack}
						>
							{backLabel}
						</Button>
					) : (
						<span />
					)}
					{showStepper && siblings && onOpen && (
						<div
							className={styles.stepper}
							role='group'
							aria-label='Chuyển bài làm'
						>
							<button
								type='button'
								className={styles.stepBtn}
								disabled={!prevId || anySaving}
								onClick={() => prevId && onOpen(prevId)}
								aria-label='Bài làm trước'
								title='Bài làm trước'
							>
								<ChevLSvg aria-hidden='true' />
							</button>
							<span className={styles.stepCount}>{idx >= 0 ? `${idx + 1} / ${siblings.length}` : `${siblings.length} bài`}</span>
							<button
								type='button'
								className={styles.stepBtn}
								disabled={!nextId || anySaving}
								onClick={() => nextId && onOpen(nextId)}
								aria-label='Bài làm sau'
								title='Bài làm sau'
							>
								<ChevRSvg aria-hidden='true' />
							</button>
						</div>
					)}
				</div>
				)}
				<h3 className={styles.title}>{identity}</h3>
				<p className={styles.meta}>
					{meta.join(' · ')} · {ATTEMPT_STATUS_LABEL[attempt.status]}
				</p>
			</div>

			{/* Dính khi cuộn: đi tới từng câu tự luận + tiến độ + tổng điểm */}
			<div className={styles.bar}>
				{essays.length > 0 ? (
					<nav
						className={styles.jump}
						aria-label='Câu tự luận'
					>
						<span className={styles.jumpLabel}>Tự luận</span>
						<ol className={styles.jumpList}>
							{essays.map((a) => {
								const n = answers.indexOf(a) + 1;
								const st = rows[a.question_id];
								const state = st?.error ? 'error' : a.score_awarded != null ? 'done' : 'todo';
								return (
									<li key={a.id}>
										<button
											type='button'
											className={`${styles.jumpBtn} ${styles[`jump_${state}`]}`}
											onClick={() => focusQuestion(a.question_id)}
											aria-label={`Câu ${n}: ${
												state === 'done' ? `đã chấm ${fmt(Number(a.score_awarded))} điểm` : state === 'error' ? 'lỗi khi lưu' : 'chưa chấm'
											}`}
										>
											{n}
										</button>
									</li>
								);
							})}
						</ol>
					</nav>
				) : (
					<span className={styles.jumpLabel}>Bài trắc nghiệm — chấm tự động</span>
				)}
				<div className={styles.tally}>
					{essays.length > 0 && (
						<span className={pendingCount === 0 ? styles.tallyDone : undefined}>
							{pendingCount === 0 ? (
								<span className='icon-label'>
									<CheckSvg aria-hidden='true' />
									Đã chấm xong
								</span>
							) : (
								<>
									Đã chấm{' '}
									<strong className={styles.num}>
										{gradedCount}/{essays.length}
									</strong>
								</>
							)}
						</span>
					)}
					<span>
						Tổng{' '}
						<strong className={styles.num}>
							{fmt(total)}/{fmt(maxTotal)}
						</strong>{' '}
						điểm
					</span>
				</div>
			</div>

			{hasMc && essays.length > 0 && (
				<div className={styles.toolbar}>
					<div
						className={styles.segmented}
						role='group'
						aria-label='Câu hiển thị'
					>
						<button
							type='button'
							aria-pressed={filter === 'essay'}
							onClick={() => setFilter('essay')}
						>
							Tự luận <span className={styles.num}>{essays.length}</span>
						</button>
						<button
							type='button'
							aria-pressed={filter === 'all'}
							onClick={() => setFilter('all')}
						>
							Tất cả câu <span className={styles.num}>{answers.length}</span>
						</button>
					</div>
					<span className={styles.hint}>Gõ điểm rồi Enter: lưu và sang câu chưa chấm kế tiếp</span>
				</div>
			)}

			{answers.length === 0 ? (
				<p className={styles.empty}>Bài làm không có câu hỏi nào.</p>
			) : (
				<ol className={styles.questions}>
					{shown.map((a) => {
						const n = answers.indexOf(a) + 1;
						if (a.question_type !== 'essay') return <McRow key={a.id} answer={a} n={n} />;
						const qid = a.question_id;
						const st = rows[qid] ?? {};
						const draft = drafts[qid] ?? '';
						const saved = savedOf(a);
						const points = Number(a.points);
						const inputId = `grade-${attempt.id}-${qid}`;
						return (
							<li
								key={a.id}
								className={styles.q}
							>
								<div className={styles.qMain}>
									<div className={styles.qHead}>
										<span className={styles.qNo}>Câu {n}</span>
										<span className={styles.qMeta}>Tự luận · {fmt(points)} điểm</span>
										<span className={saved != null ? styles.badgeDone : styles.badgeTodo}>
											{saved != null ? 'Đã chấm' : 'Chưa chấm'}
										</span>
									</div>
									<div className={styles.qText}>
										<QuestionText text={a.question_text} />
									</div>
									<QuestionImageView url={a.image_url} />
									<div className={styles.answerLabel}>Bài làm</div>
									{a.essay_text?.trim() ? (
										<div className={styles.answer}>{a.essay_text}</div>
									) : (
										<div className={styles.answerEmpty}>Học viên không trả lời câu này.</div>
									)}
								</div>

								<div className={styles.score}>
									<label
										className={styles.scoreLabel}
										htmlFor={inputId}
									>
										Điểm câu {n}
									</label>
									<div className={styles.quick}>
										{quickScores(points).map((v) => (
											<button
												key={v}
												type='button'
												className={styles.quickBtn}
												aria-pressed={saved === v}
												disabled={st.saving}
												onClick={() => {
													setDrafts((d) => ({ ...d, [qid]: fmt(v) }));
													void save(a, String(v), true);
												}}
												aria-label={`Cho ${fmt(v)} điểm câu ${n}`}
											>
												{fmt(v)}
											</button>
										))}
									</div>
									<div className={`${styles.scoreBox} ${st.error ? styles.scoreBoxError : ''}`}>
										<input
											ref={(el) => {
												inputs.current[qid] = el;
											}}
											id={inputId}
											className={styles.scoreInput}
											type='text'
											inputMode='decimal'
											autoComplete='off'
											placeholder='—'
											value={draft}
											aria-invalid={!!st.error || undefined}
											aria-describedby={`${inputId}-st`}
											onChange={(e) => {
												setDrafts((d) => ({ ...d, [qid]: e.target.value }));
												if (st.error) setRow(qid, {});
											}}
											onKeyDown={(e) => onKey(a, e)}
											onBlur={(e) => void save(a, e.target.value, false)}
										/>
										<span className={styles.scoreMax}>/ {fmt(points)}</span>
									</div>
									<div
										id={`${inputId}-st`}
										className={st.error ? styles.stError : styles.st}
										aria-live='polite'
									>
										{st.error ? (
											st.error
										) : st.saving ? (
											'Đang lưu…'
										) : st.saved ? (
											<span className='icon-label'>
												<CheckSmSvg aria-hidden='true' />
												Đã lưu
											</span>
										) : null}
									</div>
								</div>
							</li>
						);
					})}
				</ol>
			)}

			<div
				ref={finishRef}
				className={styles.finish}
			>
				<p className={styles.finishText}>
					{essays.length === 0
						? 'Bài trắc nghiệm đã được chấm tự động.'
						: pendingCount === 0
							? `Đã chấm xong bài này: ${fmt(total)}/${fmt(maxTotal)} điểm.`
							: `Còn ${pendingCount} câu tự luận chưa chấm.`}
				</p>
				{pendingCount === 0 && nextPendingId && onOpen ? (
					<Button
						disabled={anySaving}
						onClick={() => onOpen(nextPendingId)}
					>
						<span className='icon-label'>
							Bài chưa chấm tiếp theo
							<ChevRSvg aria-hidden='true' />
						</span>
					</Button>
				) : pendingCount === 0 && onBack ? (
					<Button
						variant='secondary'
						onClick={onBack}
					>
						{backLabel}
					</Button>
				) : null}
			</div>
		</div>
	);
}

/** Câu trắc nghiệm — đã chấm tự động, chỉ để xem. */
function McRow({ answer: a, n }: { answer: ExamAttemptAnswer; n: number }) {
	const correct = a.selected_option != null && a.selected_option === a.correct_option;
	return (
		<li className={`${styles.q} ${styles.qMc}`}>
			<div className={styles.qMain}>
				<div className={styles.qHead}>
					<span className={styles.qNo}>Câu {n}</span>
					<span className={styles.qMeta}>Trắc nghiệm · {fmt(Number(a.points))} điểm</span>
				</div>
				<div className={styles.qText}>
					<QuestionText text={a.question_text} />
				</div>
				<QuestionImageView url={a.image_url} />
				<div className={styles.mcLine}>
					<span className={correct ? styles.mcRight : styles.mcWrong}>
						{correct ? <CheckSvg aria-hidden='true' /> : <XSvg aria-hidden='true' />}
						{a.selected_option ? `Chọn ${a.selected_option}` : 'Không chọn'}
					</span>
					{!correct && <span>Đáp án đúng {a.correct_option ?? '—'}</span>}
					<span className={styles.mcScore}>
						<strong className={styles.num}>{fmt(Number(a.score_awarded) || 0)}</strong>/{fmt(Number(a.points))} điểm, tự động
					</span>
				</div>
			</div>
		</li>
	);
}
