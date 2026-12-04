import type { TrainingProgram } from '../types/trainingProgram.type';

/**
 * none = chưa có bài học · short = có bài nhưng thiếu tiết · over = tổng tiết các bài vượt số khai
 * · ok = khớp. Một chương trình có thể vừa thiếu phần này vừa vượt phần kia (vd thiếu LT, vượt TH):
 * state lấy "short", còn missing* / over* giữ đủ cả hai chiều để nhãn, bộ lọc và Excel báo hết.
 */
export type LessonState = 'none' | 'short' | 'over' | 'ok';
export type LessonStateFilter = 'all' | LessonState;

export const LESSON_STATE_LABELS: Record<LessonState, string> = {
	none: 'Chưa có bài học',
	short: 'Thiếu tiết',
	over: 'Vượt tiết',
	ok: 'Đủ bài học',
};

export interface LessonStateInfo {
	state: LessonState;
	/** Số tiết lý thuyết còn thiếu (0 = không thiếu). */
	missingTheory: number;
	/** Số tiết thực hành còn thiếu (0 = không thiếu, hoặc phần thực hành tính theo vòng). */
	missingPractice: number;
	/** Số tiết lý thuyết các bài vượt số khai ở chương trình (0 = không vượt / chương trình chưa khai). */
	overTheory: number;
	/** Số tiết thực hành vượt số khai (0 = không vượt, chưa khai, hoặc thực hành tính theo vòng). */
	overPractice: number;
	/** Chương trình thực hành theo vòng luân khoa: bỏ qua việc so tiết thực hành. */
	byRotation: boolean;
}

type LessonStateInput = Pick<
	TrainingProgram,
	'lesson_count' | 'theory_hours' | 'practice_hours' | 'lesson_theory_hours' | 'lesson_practice_hours' | 'rotation_count'
>;

// Số khai > 0 mới so (chưa khai = không biết đủ hay vượt) — khớp ô tổng ở tab Bài học của chương trình.
const diff = (declared: number | null | undefined, actual: number | null | undefined) => {
	const d = Number(declared) || 0;
	const a = Number(actual) || 0;
	if (d <= 0) return { missing: 0, over: 0 };
	return { missing: Math.max(0, d - a), over: Math.max(0, a - d) };
};

/**
 * Tình trạng bài học của chương trình (hàm thuần, dùng cho lọc, nhãn và Excel).
 * - Chưa có bài học: lesson_count = 0.
 * - Thiếu tiết: tổng tiết lý thuyết của các bài < theory_hours khai ở chương trình,
 *   hoặc tổng tiết thực hành của các bài < practice_hours (chỉ so khi phần đó khai > 0).
 * - Vượt tiết: tổng tiết các bài > số khai (cùng điều kiện) — trước đây coi là "đủ" nên không ai thấy.
 * - Chương trình có vòng thực hành (GPHN, bài kiểu 'rotation' tính theo thời lượng chứ không theo tiết):
 *   phần thực hành coi là đủ nhờ các vòng nên KHÔNG so tiết thực hành; phần lý thuyết vẫn so như thường.
 */
export function getLessonState(p: LessonStateInput): LessonStateInfo {
	const byRotation = (p.rotation_count ?? 0) > 0;
	const empty = { missingTheory: 0, missingPractice: 0, overTheory: 0, overPractice: 0, byRotation };
	if ((p.lesson_count ?? 0) === 0) return { state: 'none', ...empty };
	const theory = diff(p.theory_hours, p.lesson_theory_hours);
	const practice = byRotation ? { missing: 0, over: 0 } : diff(p.practice_hours, p.lesson_practice_hours);
	const info = {
		missingTheory: theory.missing,
		missingPractice: practice.missing,
		overTheory: theory.over,
		overPractice: practice.over,
		byRotation,
	};
	const short = info.missingTheory > 0 || info.missingPractice > 0;
	const over = info.overTheory > 0 || info.overPractice > 0;
	return { state: short ? 'short' : over ? 'over' : 'ok', ...info };
}

const missingOf = (i: LessonStateInfo) => i.missingTheory + i.missingPractice;
const overOf = (i: LessonStateInfo) => i.overTheory + i.overPractice;

/** Bộ lọc: "Thiếu tiết" / "Vượt tiết" khớp cả chương trình vừa thiếu phần này vừa vượt phần kia. */
export const matchesLessonFilter = (i: LessonStateInfo, f: LessonStateFilter): boolean =>
	f === 'all' ||
	(f === 'short' ? missingOf(i) > 0 : f === 'over' ? overOf(i) > 0 : f === 'ok' ? i.state === 'ok' : i.state === f);

/** Cột Excel "Tình trạng bài học": "Đủ" / "Chưa có bài học" / "Thiếu tiết, Vượt tiết"… */
export const lessonStateText = (i: LessonStateInfo): string => {
	if (i.state === 'none') return LESSON_STATE_LABELS.none;
	const parts = [missingOf(i) > 0 && LESSON_STATE_LABELS.short, overOf(i) > 0 && LESSON_STATE_LABELS.over].filter(
		Boolean,
	);
	return parts.length ? parts.join(', ') : 'Đủ';
};

export interface LessonStateBadge {
	kind: 'none' | 'short' | 'over';
	text: string;
}

/** Nhãn ngắn trong bảng: "Chưa có bài học" / "Thiếu 6 tiết" / "Vượt 4 tiết" (có thể cả hai); [] khi khớp. */
export const lessonStateBadges = (i: LessonStateInfo): LessonStateBadge[] => {
	if (i.state === 'none') return [{ kind: 'none', text: LESSON_STATE_LABELS.none }];
	const out: LessonStateBadge[] = [];
	if (missingOf(i) > 0) out.push({ kind: 'short', text: `Thiếu ${missingOf(i)} tiết` });
	if (overOf(i) > 0) out.push({ kind: 'over', text: `Vượt ${overOf(i)} tiết` });
	return out;
};

/** "thiếu 2" / "vượt 4" / "" — phần chênh của một loại tiết. */
const gapText = (missing: number, over: number) =>
	missing > 0 ? ` (thiếu ${missing})` : over > 0 ? ` (vượt ${over})` : '';

/** Tooltip: lý thuyết x/y tiết, thực hành a/b tiết (bài đã gắn / chương trình khai) + phần thiếu / vượt. */
export const lessonStateTitle = (
	p: Pick<TrainingProgram, 'theory_hours' | 'practice_hours' | 'lesson_theory_hours' | 'lesson_practice_hours'>,
	i: LessonStateInfo,
): string => {
	const theory = `Lý thuyết: ${p.lesson_theory_hours ?? 0}/${p.theory_hours ?? 0} tiết${gapText(i.missingTheory, i.overTheory)}`;
	const practice = i.byRotation
		? 'Thực hành: tính theo vòng thực hành'
		: `Thực hành: ${p.lesson_practice_hours ?? 0}/${p.practice_hours ?? 0} tiết${gapText(i.missingPractice, i.overPractice)}`;
	return i.state === 'none' ? `${LESSON_STATE_LABELS.none}\n${theory}\n${practice}` : `${theory}\n${practice}`;
};
