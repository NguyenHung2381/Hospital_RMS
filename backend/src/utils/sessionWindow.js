// Khung giờ chấm vân tay của 1 buổi học (hàm thuần) — dùng chung cho ghép lượt chấm
// (modules/attendanceDevices/punchMatcher) và hộp điểm danh giải thích cho giảng viên
// (training/courses/courseAttendanceService.sessionMethods). Cấu hình: utils/deviceSettings.

// Buổi không ghi giờ kết thúc: coi như dài 4 tiếng
const DEFAULT_SESSION_MIN = 240;

const hhmmToMin = (s) => {
	const m = /^(\d{1,2}):(\d{2})/.exec(String(s || ''));
	return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/**
 * Khung giờ chấm của 1 buổi, tính bằng phút trong ngày. null = buổi chưa có giờ bắt đầu.
 *   vào: [inFrom, outFrom)   ra: [outFrom, outTo]   đến hết lateTo vẫn là "có mặt"
 */
const sessionWindow = (
	startTime,
	endTime,
	{ earlyMin, lateAfterMin, outEarlyMin = 15, outLateMin = 60 },
) => {
	const start = hhmmToMin(startTime);
	if (start === null) return null;
	const endRaw = hhmmToMin(endTime);
	const end = endRaw !== null && endRaw > start ? endRaw : start + DEFAULT_SESSION_MIN;
	// Buổi ngắn hơn khung ra sớm: vẫn chừa khung vào tới giờ bắt đầu
	const outFrom = Math.max(start, end - outEarlyMin);
	return {
		start,
		end,
		inFrom: start - earlyMin,
		lateTo: start + lateAfterMin,
		outFrom,
		outTo: end + outLateMin,
	};
};

/**
 * Cấu hình khung chấm của 1 buổi. Buổi chưa đặt giờ lấy giờ theo mẫu ca của khóa
 * (utils/attendanceMode.patternHoursJoin) ⇒ khung chấm cũng theo ca đó, thay cho cấu hình máy chấm
 * công chung (vd. ca 08:00–15:00, vào sớm 180, ra muộn 180, du di 0: vào 05:00–, quá 08:00 là muộn,
 * ra 15:00–18:00 — khớp với chấm công theo ca của cùng học viên).
 * @param {{ earlyMin: number, lateAfterMin: number, outEarlyMin?: number, outLateMin?: number }} settings
 * @param {{ win_in_before_min?: number|null, win_out_after_min?: number|null, win_grace_min?: number|null }} [row]
 *   cột attendanceMode.sessionWindowColsSql của buổi — NULL khi buổi có giờ riêng
 */
const windowSettings = (settings, row) => {
	if (row?.win_in_before_min === null || row?.win_in_before_min === undefined) return settings;
	const grace = Number(row.win_grace_min ?? 0);
	return {
		...settings,
		earlyMin: Number(row.win_in_before_min),
		lateAfterMin: grace,
		outEarlyMin: grace,
		outLateMin: Number(row.win_out_after_min ?? settings.outLateMin),
	};
};

module.exports = { sessionWindow, windowSettings, hhmmToMin, DEFAULT_SESSION_MIN };
