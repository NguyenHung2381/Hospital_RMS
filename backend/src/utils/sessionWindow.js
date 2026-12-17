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

module.exports = { sessionWindow, hhmmToMin, DEFAULT_SESSION_MIN };
