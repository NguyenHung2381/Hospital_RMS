import type { GradebookRow } from '../types/course.type';

type GradeScores = Pick<GradebookRow, 'theory_score' | 'practice_score' | 'theory_flag' | 'practice_flag' | 'computed'>;

/**
 * Đã nhập gì vào bảng điểm chưa (điểm LT / TH, cờ vắng / miễn thi, hoặc server đã tính được tổng).
 * Cùng tiêu chí với TraineeResultsTab nhưng không tính buổi điểm danh — đi học chưa phải là có điểm.
 */
export const hasAnyScore = (g: GradeScores | null | undefined): boolean =>
	!!g &&
	(g.theory_score != null ||
		g.practice_score != null ||
		g.theory_flag != null ||
		g.practice_flag != null ||
		g.computed.total != null);

/**
 * Nhãn khi chưa có kết quả: chưa nhập gì ⇒ "Chưa có điểm" (không phải "Chưa đủ điểm" —
 * dễ đọc nhầm là đã trượt một phần); đã nhập một phần ⇒ "Chưa đủ điểm".
 */
export const pendingResultLabel = (g: GradeScores | null | undefined) =>
	hasAnyScore(g) ? 'Chưa đủ điểm' : 'Chưa có điểm';
