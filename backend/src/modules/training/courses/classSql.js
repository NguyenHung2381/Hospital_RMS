// SQL xác định lớp của hồ sơ / khóa theo lớp (quy tắc: đầu programClassService.js). File riêng để thư
// trúng tuyển, tài khoản học viên và programClassService cùng dùng mà không require vòng nhau.
const { vnTodaySql } = require('../../../config/db');
const { utcColVnWallSql } = require('../../../utils/dbTime');
const { CLASS_TYPES } = require('./classTypes');
const VN_TODAY = vnTodaySql;

const appliesTo = (c) => !!c && CLASS_TYPES.includes(c.training_type_id) && !c.is_rolling;
const APPLIES_SQL = (c) =>
	`(${c}.training_type_id IN (${CLASS_TYPES.map((t) => `'${t}'`).join(', ')}) AND ${c}.is_rolling = 'false')`;
// Lớp đã khai giảng chưa: theo ngày của lớp, lớp chưa đặt ngày thì theo ngày khóa — trừ lớp
// mở thêm (class_no > 1): chưa đặt ngày là chưa khai giảng, dù khóa đã bắt đầu.
const NOT_STARTED_SQL = (cp, c) => {
	const start = `COALESCE(${cp}.start_date, CASE WHEN ${cp}.class_no = 1 THEN ${c}.start_date END)`;
	return `(${start} IS NULL OR ${start} > ${VN_TODAY})`;
};
// Hồ sơ `e` thuộc lớp `cp` (1 dòng course_programs): class_id trỏ đúng lớp, hoặc chưa gắn
// lớp (NULL) = lớp 1 của chương trình.
// Viết bằng CASE để không ra NULL (dùng được với NOT).
const IN_CLASS_SQL = (e, cp) =>
	`(CASE WHEN ${e}.class_id IS NULL THEN ${cp}.class_no = 1 ELSE ${e}.class_id = ${cp}.id END)`;
// Lớp `cp` của hồ sơ `e` (JOIN course_programs): đúng 1 dòng cho mỗi hồ sơ có chương trình.
const CLASS_JOIN_SQL = (cp, e) =>
	`${cp}.course_id = ${e}.course_id AND ${cp}.program_id = ${e}.program_id AND ${IN_CLASS_SQL(e, cp)}`;

// Ngày hồ sơ `e` học hết chương trình: ngày riêng của hồ sơ, rồi của lớp. Lớp ĐTLT đã mở mà chưa
// đặt ngày kết thúc: ngày bắt đầu + thời lượng chương trình (tp), không muộn hơn ngày kết thúc khóa —
// ngày khóa là của lớp muộn nhất (syncCourseDates) nên một mình nó giữ người đã học xong quá lâu.
// Lớp chưa đặt cả ngày bắt đầu: tính từ ngày mở lớp nếu mở sau ngày bắt đầu khóa. LEAST bỏ qua NULL.
const PROGRAM_END_SQL = (e, cp, c, tp) => {
	const start = `COALESCE(${e}.start_date, ${cp}.start_date, CASE WHEN ${cp}.class_no = 1
      THEN GREATEST(${c}.start_date, CAST(${utcColVnWallSql(`${cp}.opened_at`)} AS date)) END)`;
	const v = `NULLIF(${tp}.duration_value, 0)`;
	return `COALESCE(${e}.end_date, ${cp}.end_date, LEAST(${c}.end_date,
    CASE WHEN ${c}.training_type_id = 'TRNTP-DTLT' AND ${cp}.opened_at IS NOT NULL THEN
      CAST(${start} + CASE ${tp}.duration_unit
        WHEN 'month' THEN make_interval(months => CAST(FLOOR(${v}) AS int), days => CAST(ROUND((${v} - FLOOR(${v})) * 30) AS int))
        WHEN 'week' THEN make_interval(days => CAST(CEIL(${v} * 7) AS int))
        WHEN 'day' THEN make_interval(days => CAST(CEIL(${v}) AS int))
      END - INTERVAL '1 day' AS date) END))`;
};

module.exports = {
	CLASS_TYPES,
	appliesTo,
	APPLIES_SQL,
	NOT_STARTED_SQL,
	IN_CLASS_SQL,
	CLASS_JOIN_SQL,
	PROGRAM_END_SQL,
};
