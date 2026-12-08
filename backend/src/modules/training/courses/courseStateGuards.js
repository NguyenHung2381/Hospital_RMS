// Chặn ghi danh / duyệt theo trạng thái khóa học (đã hủy, đã kết thúc, đã chốt sổ).
// Tách riêng để courseEnrollmentService và waitlistTransferService dùng chung mà không
// require vòng qua nhau. `course` = bản ghi từ courseService.getById (có display_status, closed_at).
const { httpError } = require('../../../utils/httpError');

// courses.status chỉ còn ý nghĩa với 'cancelled' (trạng thái hiển thị suy từ ngày —
// courseService.computeDisplayStatus). Khóa đã hủy: không ghi danh / duyệt thêm.
const assertNotCancelled = (course) => {
	if (course.status === 'cancelled')
		throw httpError(409, 'Khóa học đã hủy — không ghi danh hay duyệt thêm học viên.');
};

// Khóa đã kết thúc (qua ngày kết thúc theo giờ VN — display_status 'completed') hoặc đã chốt
// sổ (courses.closed_at): không duyệt thêm ai — học viên sẽ nhận thư trúng tuyển với ngày khai
// giảng đã qua (QA 2026-12-08). Chặn mọi tài khoản, mọi đường duyệt (từng hồ sơ, hàng loạt,
// trang chờ duyệt, nhập Excel, chuyển từ danh sách chờ). Từ chối / hủy duyệt vẫn làm được.
// Ghi danh (kể cả ghi danh hộ bỏ qua cửa sổ đăng ký) cũng chặn: hồ sơ chờ duyệt ở khóa đã
// kết thúc không bao giờ duyệt được nữa.
const assertCourseApprovable = (course, what = 'duyệt thêm học viên') => {
	if (course.closed_at) throw httpError(409, `Khóa học đã chốt sổ — không ${what} được.`);
	if (course.display_status === 'completed')
		throw httpError(409, `Khóa học đã kết thúc — không ${what} được.`);
};

module.exports = { assertNotCancelled, assertCourseApprovable };
