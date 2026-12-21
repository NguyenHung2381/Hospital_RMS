// Kết quả hiển thị của 1 lượt chấm (tab Lượt chấm, sheet "Lượt chấm" của file Bảng công): lượt đã
// biết học viên (match_status 'matched') thì xem có nằm trong ca nào đã ghi (staff_attendance).
//   counted       đã tính vào ca (shift_name / shift_date / shift_course_*)
//   internal      học viên nội viện — không chấm công
//   no_shift      không vào ca nào: ngoài giờ nhận chấm của ca, ngày đó chưa học khóa có chấm công…
//   pending / no_trainee / not_training  như match_status (punchMatcher.js)
const { REPEAT_PUNCH_MIN } = require('../../utils/attendanceShift');
const { INTERNAL_TRAINEE_SQL } = require('../training/trainees/traineeInternal');

/** Chèn sau JOIN trainees `t`; p = bí danh attendance_punches. Lượt giữa giờ vào và giờ ra cũng thuộc ca */
const punchShiftJoin = (p = 'p') => `LEFT JOIN LATERAL (
        SELECT a.id, a.work_date, a.shift_name, a.course_id, a.course_name
        FROM staff_attendance a
        WHERE ${p}.match_status = 'matched' AND a.trainee_id = ${p}.trainee_id AND a.course_id IS NOT NULL
          AND ${p}.punched_at >= a.check_in_at
          AND ${p}.punched_at <= COALESCE(a.check_out_at, a.check_in_at + INTERVAL '${REPEAT_PUNCH_MIN} minutes')
        ORDER BY a.check_in_at DESC LIMIT 1) punch_shift ON TRUE`;

const punchResultSql = (p = 'p', t = 't') => `CASE
        WHEN ${p}.match_status <> 'matched' THEN ${p}.match_status
        WHEN punch_shift.id IS NOT NULL THEN 'counted'
        WHEN ${INTERNAL_TRAINEE_SQL(t)} THEN 'internal'
        ELSE 'no_shift' END`;

const PUNCH_SHIFT_COLS = `to_char(punch_shift.work_date, 'YYYY-MM-DD') AS shift_date, punch_shift.shift_name,
             punch_shift.course_id, punch_shift.course_name`;

module.exports = { punchShiftJoin, punchResultSql, PUNCH_SHIFT_COLS };
