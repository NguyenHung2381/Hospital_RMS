// "Ghi danh đang hiệu lực" — một định nghĩa dùng chung cho chấm công / điểm danh / máy chấm công:
//   - ghi danh đã duyệt ('approved') và học viên chưa bỏ học (progress_status <> 'dropped');
//   - khóa không bị hủy và không còn nháp;
//   - (khi truyền bí danh hồ sơ học viên) hồ sơ chưa bị ẩn / gộp.
// Trước đây 6 chỗ tự viết điều kiện này mỗi chỗ một kiểu (người bỏ học vẫn được ghép buổi, vẫn
// sinh dòng "vắng ca"...). Khoảng ngày (vd. sắp bắt đầu / dọn sau khóa của máy chấm công) là
// điều kiện riêng của từng nơi, không thuộc định nghĩa này.

/**
 * @param {string} [e] bí danh course_enrollments
 * @param {string} [c] bí danh courses (phải JOIN sẵn)
 * @param {{ t?: string }} [opts] t: bí danh trainees nếu muốn loại hồ sơ đã ẩn
 * @returns {string} điều kiện SQL (nối bằng AND, không có AND ở đầu)
 */
const ACTIVE_ENROLLMENT_SQL = (e = 'e', c = 'c', { t } = {}) =>
	[
		`${e}.status = 'approved'`,
		`COALESCE(${e}.progress_status, 'in_progress') <> 'dropped'`,
		`${c}.status NOT IN ('draft', 'cancelled')`,
		...(t ? [`${t}.hidden_at IS NULL`] : []),
	].join(' AND ');

module.exports = { ACTIVE_ENROLLMENT_SQL };
