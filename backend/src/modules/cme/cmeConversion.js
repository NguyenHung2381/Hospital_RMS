/**
 * cmeConversion.js — quy đổi giờ tín chỉ hội nghị, hội thảo theo vai trò (hàm thuần).
 * Căn cứ: Thông tư 32/2023/TT-BYT, Phụ lục I:
 *   - Đại biểu dự hội nghị, hội thảo chuyên môn: 1,5 giờ tín chỉ / buổi
 *   - Chủ trì hội nghị, hội thảo:                2 giờ tín chỉ / buổi
 *   - Báo cáo viên:                              2 giờ tín chỉ / báo cáo (kể cả chuẩn bị)
 *   1 buổi = 4 giờ kể cả giải lao; mỗi báo cáo ít nhất 30 phút.
 * Tập huấn bệnh viện (event_type 'training') tính theo số tiết (1 tiết = 1 giờ, mục 1.1) — đã
 * nằm ở seminars.cme_default_credits (hospitalTraining.applyLessonCredits), không quy đổi theo buổi.
 */

const RATE = { attendee: 1.5, chair: 2, speaker: 2 };
const MAX_CREDITS = 999.9; // cột numeric(4,1)

const num = (v) => {
	if (v === null || v === undefined || v === '') return null;
	const n = Number(v);
	return Number.isFinite(n) ? n : null;
};
const round1 = (n) => Math.round(n * 10) / 10;

/**
 * Giờ tín chỉ theo vai trò của 1 người dự hội nghị.
 * @param {{ participationType?: string, eventType?: string, sessionCount?: unknown,
 *   cmeSessions?: unknown, reportCount?: unknown, defaultCredits?: unknown }} input
 * @returns {{ credits: number | null, basis: 'role' | 'default' | 'none', formula: string }}
 *   basis 'role' = tính theo Phụ lục I; 'default' = hội nghị chưa khai số buổi (hoặc là tập
 *   huấn) ⇒ dùng tín chỉ mặc định của hội nghị; 'none' = không xác định được.
 */
const seminarCredits = ({
	participationType,
	eventType,
	sessionCount,
	cmeSessions,
	reportCount,
	defaultCredits,
}) => {
	const fallback = num(defaultCredits);
	/** @returns {{ credits: number | null, basis: 'role' | 'default' | 'none', formula: string }} */
	const asDefault = () =>
		fallback === null
			? { credits: null, basis: 'none', formula: '' }
			: { credits: fallback, basis: 'default', formula: 'Tín chỉ mặc định của hội nghị' };

	if (eventType === 'training') return asDefault();
	const sessions = num(cmeSessions) ?? num(sessionCount);

	if (participationType === 'speaker') {
		const reports = num(reportCount);
		// Hội nghị cũ chưa khai số buổi và chưa khai số báo cáo ⇒ giữ tín chỉ mặc định như trước
		if (reports === null && sessions === null) return asDefault();
		const n = reports === null ? 1 : reports;
		if (n <= 0) return asDefault();
		return {
			credits: Math.min(MAX_CREDITS, round1(n * RATE.speaker)),
			basis: 'role',
			formula: `${n} báo cáo × ${RATE.speaker} giờ`,
		};
	}
	if (sessions === null || sessions <= 0) return asDefault();
	const rate = participationType === 'chair' ? RATE.chair : RATE.attendee;
	return {
		credits: Math.min(MAX_CREDITS, round1(sessions * rate)),
		basis: 'role',
		formula: `${sessions} buổi × ${String(rate).replace('.', ',')} giờ`,
	};
};

/** SQL tương ứng seminarCredits (p = seminar_participants, s = seminars) — dùng khi cấp hàng loạt. */
const SEMINAR_CREDITS_SQL = `CASE
  WHEN s.event_type = 'training' THEN s.cme_default_credits
  WHEN p.participation_type = 'speaker' AND p.cme_report_count IS NULL
       AND COALESCE(p.cme_sessions, s.session_count) IS NULL THEN s.cme_default_credits
  WHEN p.participation_type = 'speaker' AND COALESCE(p.cme_report_count, 1) > 0
    THEN LEAST(${MAX_CREDITS}, ROUND(COALESCE(p.cme_report_count, 1) * ${RATE.speaker}.0, 1))
  WHEN p.participation_type = 'speaker' THEN s.cme_default_credits
  WHEN COALESCE(p.cme_sessions, s.session_count) > 0
    THEN LEAST(${MAX_CREDITS}, ROUND(COALESCE(p.cme_sessions, s.session_count)
      * CASE WHEN p.participation_type = 'chair' THEN ${RATE.chair}.0 ELSE ${RATE.attendee} END, 1))
  ELSE s.cme_default_credits
END`;

/**
 * Số giờ gõ tay (nhập Excel hội nghị) có lệch mức quy đổi Phụ lục I không. Số gõ tay vẫn được
 * giữ (quyết định 19/12/2026) — hàm chỉ để cảnh báo trong bản xem trước.
 *   - báo cáo viên: phải là bội số dương của 2 giờ (n báo cáo × 2 giờ — file không có số báo cáo);
 *   - tập huấn: 1 tiết = 1 giờ ⇒ so với số tiết (tín chỉ mặc định của buổi tập huấn);
 *   - vai trò khác: so với số buổi × mức của vai trò.
 * Hội nghị chưa khai số buổi (chỉ có tín chỉ mặc định) ⇒ không có mức Phụ lục I để so ⇒ null.
 * @param {{ credits: unknown, participationType?: string, eventType?: string,
 *   sessionCount?: unknown, defaultCredits?: unknown }} input
 * @returns {{ expected: string, formula: string } | null}  null = khớp / không so được
 */
const creditsMismatch = ({
	credits,
	participationType,
	eventType,
	sessionCount,
	defaultCredits,
}) => {
	const n = num(credits);
	if (n === null) return null;
	const fmt = (v) => String(v).replace('.', ',');
	if (eventType === 'training') {
		const lessons = num(defaultCredits);
		if (lessons === null || round1(lessons) === round1(n)) return null;
		return { expected: fmt(lessons), formula: `${fmt(lessons)} tiết × 1 giờ (tập huấn)` };
	}
	if (participationType === 'speaker') {
		if (num(sessionCount) === null) return null;
		const reports = n / RATE.speaker;
		if (n > 0 && Math.abs(reports - Math.round(reports)) < 1e-9) return null;
		return { expected: `bội số của ${RATE.speaker}`, formula: `số báo cáo × ${RATE.speaker} giờ` };
	}
	const res = seminarCredits({ participationType, eventType, sessionCount });
	if (res.basis !== 'role' || res.credits === null || round1(res.credits) === round1(n))
		return null;
	return { expected: fmt(res.credits), formula: res.formula };
};

module.exports = { RATE, seminarCredits, creditsMismatch, SEMINAR_CREDITS_SQL };
