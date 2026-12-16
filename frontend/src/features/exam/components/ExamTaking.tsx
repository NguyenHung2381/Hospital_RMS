import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { CheckSvg, ClockSvg } from '@/assets/icons';
import { alertDialog, QuestionImageView, QuestionText } from '@/shared/components';
import { stampToMs } from '@/shared/utils/formatDate';
import { examApi } from '../api/examApi';
import type { AnswerPayload } from '../api/examApi';
import type { AttemptQuestion, StartAttemptResult } from '../types/exam.type';
import styles from './ExamTaking.module.css';


function fmtClock(ms: number) {
	const total = Math.max(0, Math.floor(ms / 1000));
	const m = String(Math.floor(total / 60)).padStart(2, '0');
	const s = String(total % 60).padStart(2, '0');
	return `${m}:${s}`;
}

// Bài làm dở lưu trong máy theo lượt thi — tải lại trang / "Tạm thoát" rồi làm tiếp không mất
// đáp án (server chỉ nhận đáp án lúc nộp). Chỉ khôi phục câu còn trong đề và phương án còn hợp lệ.
const draftKey = (attemptId: string) => `exam-attempt:${attemptId}`;
const loadDraft = (key: string, questions: AttemptQuestion[]): Record<string, AnswerPayload> => {
	try {
		const saved = JSON.parse(localStorage.getItem(key) || '{}') as Record<string, AnswerPayload>;
		const out: Record<string, AnswerPayload> = {};
		for (const q of questions) {
			const a = saved?.[q.id];
			if (!a) continue;
			if (q.question_type === 'essay') {
				if (typeof a.essay_text === 'string') out[q.id] = { question_id: q.id, essay_text: a.essay_text };
			} else if (typeof a.selected_option === 'string' && q.options.includes(a.selected_option)) {
				out[q.id] = { question_id: q.id, selected_option: a.selected_option };
			}
		}
		return out;
	} catch {
		return {};
	}
};
const clearDraft = (key: string) => {
	try {
		localStorage.removeItem(key);
	} catch {
		/* bỏ qua */
	}
};

/** Màn làm bài: đếm ngược, tự nộp khi hết giờ. Dùng trong chi tiết khóa học ở cổng người dùng. */
export default function ExamTaking({
	paperId,
	data,
	onDone,
	onCancel,
}: {
	paperId: string;
	data: StartAttemptResult;
	onDone: () => void;
	onCancel: () => void;
}) {
	// Ưu tiên số giây còn lại do server tính theo giờ DB. started_at là giờ VN gắn nhãn Z
	// (đọc thẳng sẽ dư 7 giờ, không bao giờ tự nộp) — dự phòng: trừ 7 giờ cho đúng mốc thật.
	const [deadline] = useState(() =>
		typeof data.remaining_seconds === 'number'
			? Date.now() + data.remaining_seconds * 1000
			: stampToMs(data.attempt.started_at) + data.duration_minutes * 60_000,
	);
	const [remainingMs, setRemainingMs] = useState(() => Math.max(0, deadline - Date.now()));
	const key = draftKey(data.attempt.id);
	const [answers, setAnswers] = useState<Record<string, AnswerPayload>>(() => loadDraft(key, data.questions));
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState('');
	const submittedRef = useRef(false);
	// Bộ đếm chỉ tạo một lần nên không thấy state mới — đọc đáp án qua ref để tự nộp
	// lúc hết giờ gửi đúng những gì đang hiển thị, không phải bản rỗng lúc mới mở
	const answersRef = useRef(answers);
	const uid = useId();

	const doSubmit = async () => {
		if (submittedRef.current) return;
		submittedRef.current = true;
		setSubmitting(true);
		try {
			const result = await examApi.submitAttempt(paperId, Object.values(answersRef.current));
			clearDraft(key);
			// Server tính giờ theo đồng hồ của mình — nộp quá hạn (kể cả thời gian ân
			// hạn) thì đóng bài nhưng không ghi nhận đáp án
			if (result.late)
				await alertDialog({
					title: 'Bài nộp quá hạn',
					message: 'Bài nộp quá thời gian làm bài nên đáp án không được ghi nhận.',
				});
			onDone();
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Nộp bài thất bại');
			submittedRef.current = false;
		} finally {
			setSubmitting(false);
		}
	};

	// doSubmit mới nhất (paperId/onDone có thể đổi) — bộ đếm gọi qua ref
	const doSubmitRef = useRef(doSubmit);
	// Layout effect chạy trước mọi useEffect — lần tick đầu của bộ đếm đã thấy bản mới
	useLayoutEffect(() => {
		answersRef.current = answers;
		doSubmitRef.current = doSubmit;
	});

	useEffect(() => {
		if (submittedRef.current) return;
		try {
			localStorage.setItem(key, JSON.stringify(answers));
		} catch {
			/* chế độ ẩn danh / bị chặn lưu trữ — vẫn làm bài bình thường */
		}
	}, [answers, key]);

	useEffect(() => {
		// Khai báo trước tick: mở màn khi đã quá hạn thì lần tick đầu dừng bộ đếm
		// ngay mà không chạm biến chưa khởi tạo
		let interval: ReturnType<typeof setInterval> | undefined;
		const tick = () => {
			const left = deadline - Date.now();
			setRemainingMs(left);
			if (left <= 0) {
				if (interval !== undefined) clearInterval(interval);
				interval = undefined;
				void doSubmitRef.current();
				return true;
			}
			return false;
		};
		if (!tick()) interval = setInterval(tick, 1000);
		return () => {
			if (interval !== undefined) clearInterval(interval);
		};
	}, [deadline]);

	const setSingle = (q: AttemptQuestion, option: string) =>
		setAnswers((prev) => ({ ...prev, [q.id]: { question_id: q.id, selected_option: option } }));
	const setEssay = (q: AttemptQuestion, text: string) =>
		setAnswers((prev) => ({ ...prev, [q.id]: { question_id: q.id, essay_text: text } }));

	return (
		<div className={styles.examWrap}>
			<div className={styles.examHeader}>
				<div
					className={styles.timer}
					style={{ color: remainingMs < 60_000 ? 'var(--tone-red-fg)' : undefined }}
				>
					<ClockSvg /> {fmtClock(remainingMs)}
				</div>
			</div>

			{error && <div className={styles.errorBanner}>{error}</div>}

			{data.questions.map((q, qi) => (
				<div
					key={q.id}
					className={styles.questionBlock}
					role='group'
					aria-labelledby={`${uid}-q-${q.id}`}
				>
					<div id={`${uid}-q-${q.id}`} className={styles.questionLabel}>
						{qi + 1}. <QuestionText text={q.question_text} /> ({q.points} điểm)
					</div>
					{q.image_url && (
						<div className={styles.questionImage}>
							<QuestionImageView url={q.image_url} />
						</div>
					)}
					{q.question_type === 'essay' ? (
						<textarea
							aria-labelledby={`${uid}-q-${q.id}`}
							className={styles.formTextarea}
							rows={4}
							value={answers[q.id]?.essay_text ?? ''}
							onChange={(e) => setEssay(q, e.target.value)}
							placeholder='Nhập câu trả lời...'
						/>
					) : (
						q.options.map((opt) => (
							<label
								key={opt}
								className={styles.optionChoice}
							>
								<input
									type='radio'
									name={q.id}
									checked={answers[q.id]?.selected_option === opt}
									onChange={() => setSingle(q, opt)}
								/>
								{opt}
							</label>
						))
					)}
				</div>
			))}

			<div style={{ display: 'flex', gap: 8, marginTop: 20 }}>
				<button type='button'
					className={styles.btnCancel}
					onClick={onCancel}
					disabled={submitting}
				>
					Tạm thoát (làm tiếp sau)
				</button>
				<button type='button'
					className={styles.btnConfirm}
					onClick={() => void doSubmit()}
					disabled={submitting}
				>
					{submitting ? <span className={styles.spinner} /> : <CheckSvg />}
					Nộp bài
				</button>
			</div>
		</div>
	);
}
