/**
 * Hồ sơ học viên "của tôi" theo tài khoản đang đăng nhập — 2 đường gắn:
 *   - trainees.user_id: tài khoản học viên cấp riêng (mục Học viên → Cấp tài khoản);
 *   - trainees.staff_user_id: nhân viên nội viện tự đăng ký / được ghi danh bằng tài
 *     khoản nhân viên (courseEnrollmentService.registerStaff).
 * Dùng cho cổng cá nhân: khóa học của tôi, lịch học, điểm danh (xem + quét QR), thi online,
 * học phí / phiếu thu, hồ sơ tự nộp.
 * Hồ sơ đã xóa (hidden_at) KHÔNG còn là "của tôi": xóa hồ sơ chỉ khóa tài khoản học viên riêng,
 * nhân viên gắn qua staff_user_id vẫn đăng nhập bằng tài khoản nhân viên — trước đây vẫn thấy
 * khóa học, điểm, lịch, học phí và vẫn tự điểm danh / thi online được trên hồ sơ đã xóa.
 */
const TRAINEE_OF_USER_SQL = (t, param = '@uid') =>
	`((${t}.user_id = ${param} OR ${t}.staff_user_id = ${param}) AND ${t}.hidden_at IS NULL)`;

module.exports = { TRAINEE_OF_USER_SQL };
