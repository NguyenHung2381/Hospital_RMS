/**
 * Học viên NỘI VIỆN (cán bộ đang làm việc tại bệnh viện) — 1 định nghĩa dùng chung cho tab Học
 * viên của khóa, file xuất danh sách học viên, sổ thực hành GPHN.
 *
 * Nội viện khi: hồ sơ gắn tài khoản nhân viên (staff_user_id — đăng ký bằng mã NV, ghi danh từ
 * nhân sự) HOẶC hồ sơ được đánh dấu "Là nhân viên bệnh viện" (is_employee — form học viên, nhập
 * Excel cột "Chọn đối tượng phù hợp" / "Nội viện / Ngoại viện").
 *
 * Trước 2026-12-04 các màn trên chỉ xét staff_user_id, trong khi ô chọn học viên xét is_employee:
 * học viên nội viện nhập từ Excel / thêm tay (chưa khớp được tài khoản nhân viên) hiện "Ngoại
 * viện" ở danh sách lớp và file xuất (lỗi lớp ĐTLT cấp cứu ngưng tuần hoàn).
 * @param {string} t bí danh bảng trainees trong câu SQL
 */
const INTERNAL_TRAINEE_SQL = (t) => `(${t}.staff_user_id IS NOT NULL OR ${t}.is_employee = 'true')`;

module.exports = { INTERNAL_TRAINEE_SQL };
