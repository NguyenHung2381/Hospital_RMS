// Loại khóa theo cách đăng ký: 'gphn' = đợt thực hành cấp giấy phép hành nghề (loại hình
// TRNTP-GPHN hoặc khóa mở liên tục), 'cme' = còn lại (đào tạo liên tục / chuyển giao…).
// Cùng điều kiện với practiceRecordService.scopeWhere.
//
// File THUẦN (không require CSDL) để registrationFileKinds.js / registrationApprovalGate.js
// dùng được mà không vòng require.
const GPHN_TYPE = 'TRNTP-GPHN';

/** @typedef {'cme' | 'gphn'} CourseKind */

/**
 * Loại khóa của 1 dòng courses (cần is_rolling, training_type_id).
 * @param {{ is_rolling?: unknown, training_type_id?: string | null } | null | undefined} course
 * @returns {CourseKind}
 */
const courseKindOf = (course) =>
	course && (course.is_rolling === true || course.training_type_id === GPHN_TYPE) ? 'gphn' : 'cme';

/**
 * Biểu thức SQL trả 'gphn' | 'cme' cho bảng courses có alias `alias`.
 * @param {string} alias
 */
const courseKindSql = (alias) =>
	`(CASE WHEN ${alias}.is_rolling = 'true' OR ${alias}.training_type_id = '${GPHN_TYPE}' THEN 'gphn' ELSE 'cme' END)`;

module.exports = { GPHN_TYPE, courseKindOf, courseKindSql };
