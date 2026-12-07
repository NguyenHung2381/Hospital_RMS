/**
 * Hồ sơ học viên "của tôi" theo tài khoản đang đăng nhập — 2 đường gắn:
 *   - trainees.user_id: tài khoản học viên cấp riêng (mục Học viên → Cấp tài khoản);
 *   - trainees.staff_user_id: nhân viên nội viện tự đăng ký / được ghi danh bằng tài
 *     khoản nhân viên (courseEnrollmentService.registerStaff).
 * Dùng cho cổng cá nhân: khóa học của tôi, lịch học, điểm danh (xem + quét QR), thi online.
 *
 * Hồ sơ đã ẩn (hidden_at — xóa mềm, hoặc hồ sơ bị gộp vào hồ sơ khác) không còn là "của tôi"
 * (H019): cổng /me không hiện lại khóa học / điểm / học phí của hồ sơ cán bộ đã ẩn, và
 * myTraineeId / myProfile không chọn nhầm hồ sơ cũ thay cho hồ sơ đang dùng.
 */
const TRAINEE_OF_USER_SQL = (t, param = '@uid') =>
	`((${t}.user_id = ${param} OR ${t}.staff_user_id = ${param}) AND ${t}.hidden_at IS NULL)`;

// Tài khoản chấm công của 1 hồ sơ (phân ca, điểm danh ca, máy chấm công — staff_attendance.user_id):
// tài khoản học viên cấp riêng, chưa có thì tài khoản nhân viên đã gắn. NULL = chưa có tài khoản.
const TRAINEE_ACCOUNT_SQL = (t) => `COALESCE(${t}.user_id, ${t}.staff_user_id)`;

module.exports = { TRAINEE_OF_USER_SQL, TRAINEE_ACCOUNT_SQL };
