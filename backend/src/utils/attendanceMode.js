// Kiểu chấm công của khóa học (2027-01-22_kieu_cham_cong_theo_loai_hinh.sql):
//   session  theo buổi học — lượt chấm vân tay ghép vào buổi; không có ca
//   shift    theo ca — giờ vào / ra theo mẫu ca tuần; buổi học không nhận lượt chấm vân tay
//            (giảng viên vẫn điểm danh tay)
//   both     cả hai (mặc định — như trước khi có cấu hình)
//   none     không chấm công
// Kiểu của 1 khóa = courses.attendance_mode ⇒ training_types.attendance_mode ⇒ 'both'.
// Mẫu ca của 1 khóa = courses.shift_pattern_id ⇒ training_types.shift_pattern_id ⇒ mẫu mặc định.
const MODES = ['session', 'shift', 'both', 'none'];
const DEFAULT_MODE = 'both';
const SESSION_MODES = ['session', 'both'];
const SHIFT_MODES = ['shift', 'both'];
// Có lịch học cần xin phép (đơn nghỉ / đi muộn tính cả cho buổi học lẫn ca)
const ATTENDING_MODES = ['session', 'shift', 'both'];

const usesSessions = (mode) => SESSION_MODES.includes(mode ?? DEFAULT_MODE);
const usesShifts = (mode) => SHIFT_MODES.includes(mode ?? DEFAULT_MODE);

const typeCol = (c, col) =>
	`(SELECT tt.${col} FROM training_types tt WHERE tt.id = ${c}.training_type_id)`;

// Biểu thức SQL trên bí danh bảng courses
const courseModeSql = (c = 'c') =>
	`COALESCE(${c}.attendance_mode, ${typeCol(c, 'attendance_mode')}, '${DEFAULT_MODE}')`;
const coursePatternSql = (c = 'c') =>
	`COALESCE(${c}.shift_pattern_id, ${typeCol(c, 'shift_pattern_id')})`;
// Giờ của buổi học chưa đặt giờ (vd ĐTLT tạo từ kế hoạch giảng dạy) = giờ mẫu ca của khóa
// (coursePatternSql ⇒ mẫu mặc định), bất kể kiểu chấm công: từ ca sớm nhất tới ca muộn nhất
// của thứ đó trong mẫu; thứ không có ca ⇒ của cả tuần. Bỏ ca qua đêm và ca ngừng dùng.
// Dùng khi ghép lượt chấm vân tay vào buổi và trên bảng công. Chèn vào FROM (sau JOIN courses `c`)
// rồi chọn sessionStartSql / sessionEndSql thay cho cột giờ của buổi `s`.
// Khung chấm máy của buổi đó cũng theo ca (sessionWindowColsSql ⇒ utils/sessionWindow.windowSettings):
// vào sớm = checkin_before_min của ca sớm nhất, ra muộn = checkout_after_min của ca muộn nhất,
// du di = grace_min của ca sớm nhất.
const PATTERN_HOURS = 'pattern_hours';
const patternHoursJoin = (s, c) => {
	const today = `d.key = EXTRACT(ISODOW FROM ${s}.session_date)::int::text`;
	// Giá trị của ca đầu tiên theo thứ tự `order` — trong thứ của buổi, không có thì cả tuần
	const firstOf = (col, order) =>
		`COALESCE((ARRAY_AGG(ws.${col} ORDER BY ${order}) FILTER (WHERE ${today}))[1],
                    (ARRAY_AGG(ws.${col} ORDER BY ${order}))[1])`;
	return `LEFT JOIN LATERAL (
    SELECT COALESCE(MIN(ws.start_time::varchar) FILTER (WHERE ${today}),
                    MIN(ws.start_time::varchar)) AS start_time,
           COALESCE(MAX(ws.end_time::varchar) FILTER (WHERE ${today}),
                    MAX(ws.end_time::varchar)) AS end_time,
           ${firstOf('checkin_before_min', 'ws.start_time, ws.id')} AS in_before_min,
           ${firstOf('checkout_after_min', 'ws.end_time DESC, ws.id')} AS out_after_min,
           ${firstOf('grace_min', 'ws.start_time, ws.id')} AS grace_min
    FROM shift_patterns sp
    CROSS JOIN LATERAL jsonb_each(sp.days) d
    CROSS JOIN LATERAL jsonb_array_elements_text(d.value) x(shift_id)
    JOIN work_shifts ws ON ws.id = x.shift_id::int AND ws.is_active AND ws.end_time > ws.start_time
    WHERE sp.id = COALESCE(${coursePatternSql(c)},
                           (SELECT sp0.id FROM shift_patterns sp0 WHERE sp0.is_default LIMIT 1))
  ) ${PATTERN_HOURS} ON ${s}.start_time IS NULL`;
};
// Cột khung chấm theo ca cho utils/sessionWindow.windowSettings — NULL khi buổi có giờ riêng
const sessionWindowColsSql = () =>
	`${PATTERN_HOURS}.in_before_min AS win_in_before_min, ${PATTERN_HOURS}.out_after_min AS win_out_after_min,
             ${PATTERN_HOURS}.grace_min AS win_grace_min`;
// Buổi có giờ bắt đầu giữ giờ của buổi (thiếu giờ kết thúc ⇒ utils/sessionWindow tự tính)
const sessionStartSql = (s) => `COALESCE(${s}.start_time, ${PATTERN_HOURS}.start_time)`;
const sessionEndSql = (s) =>
	`CASE WHEN ${s}.start_time IS NULL THEN ${PATTERN_HOURS}.end_time ELSE ${s}.end_time END`;

const modeInSql = (c, modes) => `${courseModeSql(c)} IN (${modes.map((m) => `'${m}'`).join(', ')})`;

module.exports = {
	MODES,
	DEFAULT_MODE,
	SESSION_MODES,
	SHIFT_MODES,
	ATTENDING_MODES,
	usesSessions,
	usesShifts,
	courseModeSql,
	coursePatternSql,
	modeInSql,
	patternHoursJoin,
	sessionWindowColsSql,
	sessionStartSql,
	sessionEndSql,
};
