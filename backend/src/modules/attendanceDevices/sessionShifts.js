// Ca của khóa chấm công THEO BUỔI HỌC (utils/attendanceMode: 'session', và 'both' ở ngày không có
// ca thật) trên Bảng công: mỗi buổi học của học viên trong ngày là 1 "ca", giờ ca = giờ buổi học.
//
// Trạng thái lấy từ bảng attendance — cùng nguồn với hộp Điểm danh và tab Chấm công của khóa
// (lượt chấm được ghép vào buổi ở punchMatcher theo khung utils/sessionWindow; giảng viên điểm
// danh tay; đơn xin phép). Bảng công KHÔNG tự tính lại từ lượt chấm thô nữa: trước đây có khung
// chấm ra cứng 120 phút, không theo "bắt buộc chấm ra", không thấy điểm danh tay / đơn phép ⇒
// cùng buổi mà Bảng công báo có mặt, tab khóa học báo vắng.
//
// Hàm thuần — test riêng (test/attendanceDevices/sessionShifts.test.js).
const { sessionWindow, windowSettings, hhmmToMin } = require('../../utils/sessionWindow');

// Buổi không gắn bài học: gọi theo giờ bắt đầu (tên khóa đã có ở cột Khóa học)
const partOfDay = (min) =>
	min < 12 * 60 ? 'Buổi sáng' : min < 18 * 60 ? 'Buổi chiều' : 'Buổi tối';
const hhmm = (min) =>
	`${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/**
 * @typedef {{
 *   session_id: string, start_time: string|null, end_time: string|null, name?: string|null,
 *   status?: 'present'|'late'|'absent'|null, in_hm?: string|null, out_hm?: string|null,
 *   leave_type?: 'late'|'absent'|null, win_in_before_min?: number|null,
 *   win_out_after_min?: number|null, win_grace_min?: number|null
 * }} SessionAttendance  buổi học + dòng attendance của học viên (chưa điểm danh ⇒ status null)
 */

/**
 * @param {SessionAttendance[]} sessions buổi học của học viên trong ngày
 * @param {{ earlyMin: number, lateAfterMin: number, outEarlyMin?: number, outLateMin?: number }} settings
 *   cấu hình máy chấm công (utils/deviceSettings) — chỉ để biết khung chấm ra đã đóng chưa
 * @param {{ nowMin?: number|null }} [opts] phút hiện tại nếu ngày đang xem là hôm nay; null = ngày đã qua
 */
const sessionShifts = (sessions, settings, { nowMin = null } = {}) => {
	const list = [];
	for (const s of sessions) {
		const w = sessionWindow(s.start_time, s.end_time, windowSettings(settings, s));
		if (!w) continue;
		const status = s.status ?? null;
		const inMin = hhmmToMin(s.in_hm);
		const outMin = hhmmToMin(s.out_hm);
		// Hết khung chấm ra (như hộp Điểm danh: "thiếu lượt ra" chỉ khi đã qua giờ ra muộn nhất)
		const outClosed = nowMin === null || nowMin > w.outTo;
		list.push({
			source: 'session',
			session_id: s.session_id,
			shift_id: null,
			shift_name: s.name || partOfDay(w.start),
			shift_code: null,
			shift_start: hhmm(w.start),
			shift_end: hhmm(w.end),
			check_in: inMin !== null ? hhmm(inMin) : null,
			check_out: outMin !== null ? hhmm(outMin) : null,
			// present | late | absent — đúng trạng thái của tab khóa học; null = chưa điểm danh
			status,
			leave_type: s.leave_type ?? null,
			// Như ô buổi học ở tab Chấm công (courseTimesheetService.sessionGrid)
			late_min: status === 'late' && inMin !== null && inMin > w.start ? inMin - w.start : null,
			// Điểm danh buổi học không có luật "về sớm" ⇒ Bảng công cũng không báo
			early_min: null,
			missing_out: inMin !== null && outMin === null && outClosed,
			absent: status === 'absent',
			// Buổi đã qua mà chưa có dòng điểm danh nào (không ghép được lượt chấm / chưa ai điểm danh)
			unmarked: status === null && (nowMin === null || nowMin > w.end),
			_start: w.start,
		});
	}
	return list.sort((a, b) => a._start - b._start).map(({ _start, ...x }) => x);
};

module.exports = { sessionShifts };
