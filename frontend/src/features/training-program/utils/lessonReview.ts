import type { ProgramLessonLink } from '../types/trainingProgram.type';

/** Mô tả / mục tiêu bài học đã tách: đoạn mở đầu (nếu có) + từng ý. */
export interface ParsedObjectives {
	intro: string;
	items: { label: string; text: string }[];
}

const NUMBERED = /(^|[\s;:])(\d{1,2})[.)]\s+/g;
const BULLET_LINE = /^\s*(?:[-–•*+]|\d{1,2}[.)])\s+/;

/**
 * Tách mô tả thành danh sách ý để đọc từng dòng.
 * - "1. Hiểu được… 2. Biết được… 3. …" (dồn một đoạn hoặc mỗi ý một dòng): chỉ nhận số đi liền
 *   nhau từ 1, nên "phòng 2. …" lẻ giữa câu không bị cắt nhầm.
 * - Mỗi ý một dòng (gạch đầu dòng hoặc không): mỗi dòng một ý.
 * - Còn lại: một đoạn (items rỗng).
 */
export function parseObjectives(raw: string | null | undefined): ParsedObjectives {
	const text = (raw ?? '').trim();
	if (!text) return { intro: '', items: [] };

	const cuts: { at: number; start: number; n: number }[] = [];
	let expected = 1;
	for (const m of text.matchAll(NUMBERED)) {
		const n = Number(m[2]);
		if (n !== expected) continue;
		const at = (m.index ?? 0) + m[1].length;
		cuts.push({ at, start: (m.index ?? 0) + m[0].length, n });
		expected++;
	}
	if (cuts.length >= 2) {
		const items = cuts.map((c, i) => ({
			label: `${c.n}.`,
			text: text.slice(c.start, i + 1 < cuts.length ? cuts[i + 1].at : undefined).trim(),
		}));
		return { intro: text.slice(0, cuts[0].at).trim(), items: items.filter((i) => i.text) };
	}

	const lines = text
		.split(/\r?\n/)
		.map((l) => l.trim())
		.filter(Boolean);
	if (lines.length >= 2) {
		return { intro: '', items: lines.map((l) => ({ label: '•', text: l.replace(BULLET_LINE, '') })) };
	}
	return { intro: text, items: [] };
}

/** Số liệu có thể đã nhập sai ở một bài học — chỉ là cảnh báo, không chặn lưu. */
export type LessonIssue = 'no_hours' | 'total_mismatch' | 'no_credits' | 'no_description' | 'no_duration';

export const LESSON_ISSUE_LABEL: Record<LessonIssue, string> = {
	no_hours: 'Chưa có tiết nào',
	total_mismatch: 'Tổng tiết khác LT + TH',
	no_credits: 'Có tiết nhưng 0 tín chỉ',
	no_description: 'Chưa nhập mục tiêu',
	no_duration: 'Chưa nhập thời lượng',
};

export const lessonNumbers = (l: ProgramLessonLink) => {
	const theory = Number(l.theory_hours) || 0;
	const practice = Number(l.practice_hours) || 0;
	return { theory, practice, total: Number(l.total_hours) || 0, credits: Number(l.credits) || 0 };
};

/**
 * creditsInUse = trong chương trình đã có bài nhập tín chỉ. Khi chưa bài nào có tín chỉ (thường gặp
 * ở ĐTLT) thì không đánh dấu từng bài — màn hình báo một dòng chung — để cảnh báo khỏi phủ kín danh sách.
 */
export function getLessonIssues(l: ProgramLessonLink, { creditsInUse = true } = {}): LessonIssue[] {
	const issues: LessonIssue[] = [];
	if (l.lesson_kind === 'rotation') {
		if (l.duration_value == null || !(Number(l.duration_value) > 0)) issues.push('no_duration');
		return issues;
	}
	const n = lessonNumbers(l);
	if (n.theory + n.practice === 0) issues.push('no_hours');
	// Tổng tiết là cột tự cộng ở DB nên lẽ ra luôn khớp — vẫn so để lộ dữ liệu lỗi nếu có.
	if (n.total !== n.theory + n.practice) issues.push('total_mismatch');
	if (creditsInUse && n.credits === 0 && n.total > 0) issues.push('no_credits');
	if (!(l.description ?? '').trim()) issues.push('no_description');
	return issues;
}
