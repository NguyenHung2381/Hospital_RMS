// Đăng ký thực hành GPHN: chép phần thực hành của bản khai (thời gian đăng ký, ngày muốn bắt
// đầu, biển số xe, đơn vị cử đi) sang hồ sơ ghi danh ngay khi đăng ký — Sổ thực hành, Đơn đề
// nghị và xếp lịch (practiceAutoService bắt đầu từ start_date, giữ total_duration đã có) đọc
// từ hồ sơ ghi danh. Chỉ điền ô còn trống: phòng Đào tạo đã sửa thì không đè. Người đăng ký sửa
// bản khai (before = bản khai trước khi sửa): ô vẫn đúng giá trị cũ của bản khai thì theo giá trị mới.
const { getPool, sql } = require('../../../config/db');
const { PRACTICE_ENROLLMENT_FIELDS } = require('./practiceRegistrationConstants');

const TYPES = {
	total_duration: sql.NVarChar(50),
	start_date: sql.Date,
	vehicle_plate: sql.VarChar(20),
	sending_unit: sql.NVarChar(200),
};

const has = (o, k) => o?.[k] !== undefined && o[k] !== null && o[k] !== '';

/**
 * @param {string} enrollmentId
 * @param {Record<string, unknown>} snapshot bản khai đã chuẩn hóa (publicRegistrationSnapshot)
 * @param {{ tx?: any, before?: Record<string, unknown> | null }} [opts]
 */
const applyPracticeFields = async (enrollmentId, snapshot, { tx = null, before = null } = {}) => {
	const pairs = Object.entries(PRACTICE_ENROLLMENT_FIELDS).filter(([from]) => has(snapshot, from));
	if (!pairs.length) return;
	const req = (tx ?? (await getPool())).request().input('id', sql.VarChar(20), enrollmentId);
	const sets = pairs.map(([from, col]) => {
		req.input(col, TYPES[col], snapshot[from]);
		if (!has(before, from)) return `${col} = COALESCE(${col}, @${col})`;
		req.input(`old_${col}`, TYPES[col], before[from]);
		return `${col} = CASE WHEN ${col} IS NULL OR ${col} = @old_${col} THEN @${col} ELSE ${col} END`;
	});
	await req.query(`UPDATE course_enrollments SET ${sets.join(', ')} WHERE id = @id`);
};

module.exports = { applyPracticeFields };
