// Kiểu chấm công của khóa học:
//   shift    theo ca (mặc định) — giờ vào / ra theo mẫu ca tuần, kèm ca trực; chỉ học viên ngoại viện
//   none     không chấm công (e-learning, trực tuyến)
// Kiểu chấm theo buổi học (session / both) đã bỏ — 2027-03-24_cham_cong_chi_theo_ca.sql: lượt chấm
// vân tay không ghép vào buổi học, điểm danh buổi học do giảng viên nhập.
// Kiểu của 1 khóa = courses.attendance_mode ⇒ training_types.attendance_mode ⇒ 'shift'.
// Mẫu ca của 1 khóa = courses.shift_pattern_id ⇒ training_types.shift_pattern_id ⇒ mẫu mặc định.
const MODES = ['shift', 'none'];
const DEFAULT_MODE = 'shift';

const usesShifts = (mode) => (mode ?? DEFAULT_MODE) !== 'none';

const typeCol = (c, col) =>
	`(SELECT tt.${col} FROM training_types tt WHERE tt.id = ${c}.training_type_id)`;

// Biểu thức SQL trên bí danh bảng courses
const courseModeSql = (c = 'c') =>
	`COALESCE(${c}.attendance_mode, ${typeCol(c, 'attendance_mode')}, '${DEFAULT_MODE}')`;
const coursePatternSql = (c = 'c') =>
	`COALESCE(${c}.shift_pattern_id, ${typeCol(c, 'shift_pattern_id')})`;
const usesShiftsSql = (c = 'c') => `${courseModeSql(c)} <> 'none'`;

module.exports = {
	MODES,
	DEFAULT_MODE,
	usesShifts,
	courseModeSql,
	coursePatternSql,
	usesShiftsSql,
};
