// Ca của khóa chấm công THEO BUỔI HỌC (utils/attendanceMode: 'session' — vd. Đào tạo liên tục)
// trên Bảng công: mỗi buổi học của học viên trong ngày là 1 "ca", giờ ca = giờ buổi học.
// Tính ngay khi xem từ lượt chấm của dòng người/ngày — không ghi vào staff_attendance.
//   Lượt chấm thuộc buổi nào: trong [bắt đầu − EARLY, kết thúc + CHECKOUT_AFTER_MIN]; chưa có
//   giờ vào thì chỉ nhận tới hết buổi; nhiều buổi cùng khớp ⇒ buổi có giờ bắt đầu hoặc kết thúc
//   gần lượt chấm nhất (như ca — utils/attendanceShift.assignPunches).
//   Giờ vào = lượt đầu, giờ ra = lượt cuối (chấm lặp trong REPEAT_PUNCH_MIN phút không tính ra).
//   Đi muộn: vào sau bắt đầu quá LATE_AFTER phút (như ghép buổi — punchMatcher). Về sớm: ra
//   trước kết thúc quá cùng số phút đó.
//   Buổi không có lượt chấm nào ⇒ absent (học viên có chấm buổi khác trong ngày).

// Buổi không ghi giờ kết thúc: coi như dài 4 tiếng (như punchMatcher)
const DEFAULT_SESSION_MIN = 240;
// Chấm ra muộn nhất sau giờ kết thúc buổi
const CHECKOUT_AFTER_MIN = 120;
// Như utils/attendanceShift.REPEAT_PUNCH_MIN
const REPEAT_PUNCH_MIN = 5;

const toMin = (s) => {
	const m = /^(\d{1,2}):(\d{2})/.exec(String(s || ''));
	return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
// Buổi không gắn bài học: gọi theo giờ bắt đầu (tên khóa đã có ở cột Khóa học)
const partOfDay = (min) => (min < 12 * 60 ? 'Buổi sáng' : min < 18 * 60 ? 'Buổi chiều' : 'Buổi tối');
const hhmm = (min) =>
	`${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/**
 * @param {{ session_id: string, start_time: string|null, end_time: string|null, name?: string|null }[]} sessions
 *   buổi học của học viên trong ngày; name = tên bài học (không có ⇒ Buổi sáng / chiều / tối)
 * @param {string[]} times giờ chấm 'HH:MM' trong ngày (giờ VN)
 * @param {{ earlyMin: number, lateAfterMin: number, nowMin?: number|null }} opts
 *   nowMin: phút hiện tại nếu ngày đang xem là hôm nay; null = ngày đã qua; ngày tương lai không gọi
 */
const sessionShifts = (sessions, times, { earlyMin, lateAfterMin, nowMin = null }) => {
	const list = [];
	for (const s of sessions) {
		const start = toMin(s.start_time);
		if (start === null) continue;
		const endRaw = toMin(s.end_time);
		const end = endRaw !== null && endRaw > start ? endRaw : start + DEFAULT_SESSION_MIN;
		list.push({ s, start, end, punches: [] });
	}
	list.sort((a, b) => a.start - b.start);
	const punches = times
		.map(toMin)
		.filter((m) => m !== null)
		.sort((a, b) => a - b);
	for (const t of punches) {
		let best = null;
		for (const x of list) {
			if (t < x.start - earlyMin || t > x.end + CHECKOUT_AFTER_MIN) continue;
			if (!x.punches.length && t > x.end) continue;
			const dist = Math.min(Math.abs(t - x.start), Math.abs(t - x.end));
			if (!best || dist < best.dist) best = { x, dist };
		}
		if (best) best.x.punches.push(t);
	}
	return list.map(({ s, start, end, punches: ps }) => {
		const first = ps.length ? ps[0] : null;
		const last = ps.length ? ps[ps.length - 1] : null;
		const out = first !== null && last - first >= REPEAT_PUNCH_MIN ? last : null;
		const over = nowMin === null || nowMin > end + CHECKOUT_AFTER_MIN;
		const late = first !== null ? first - start : 0;
		const early = out !== null ? end - out : 0;
		return {
			source: 'session',
			session_id: s.session_id,
			shift_id: null,
			shift_name: s.name || partOfDay(start),
			shift_code: null,
			shift_start: hhmm(start),
			shift_end: hhmm(end),
			check_in: first !== null ? hhmm(first) : null,
			check_out: out !== null ? hhmm(out) : null,
			late_min: late > lateAfterMin ? late : null,
			early_min: early > lateAfterMin ? early : null,
			missing_out: first !== null && out === null && over,
			// Chưa tới giờ / đang trong buổi thì chưa tính vắng
			absent: first === null && (nowMin === null || nowMin > end),
		};
	});
};

module.exports = { sessionShifts, CHECKOUT_AFTER_MIN };
