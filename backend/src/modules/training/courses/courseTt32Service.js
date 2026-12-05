/**
 * courseTt32Service.js — các mục Thông tư 32/2023/TT-BYT của khóa đào tạo liên tục:
 *   - hình thức tổ chức (Điều 4 khoản 1 điểm c): trực tiếp / trực tiếp kết hợp trực tuyến —
 *     không có lựa chọn thuần trực tuyến;
 *   - công khai kế hoạch lớp trước khi tổ chức (điểm b, h) — hiện trên trang công khai;
 *   - cảnh báo tuân thủ (programs/programCompliance).
 */
const { getPool, sql, nowSql } = require('../../../config/db');
const { httpError } = require('../../../utils/httpError');
const { broadcast } = require('../../events/eventService');
const { courseWarnings } = require('../programs/programCompliance');

const DELIVERY_MODES = ['in_person', 'blended'];

const getInfo = async (courseId) => {
	const pool = await getPool();
	const r = await pool.request().input('id', sql.VarChar(20), courseId).query(`
    SELECT id, delivery_mode, plan_published_at, plan_published_by, start_date FROM courses WHERE id = @id`);
	if (!r.recordset[0]) throw httpError(404, 'Không tìm thấy khóa học.');
	return { ...r.recordset[0], warnings: await courseWarnings(courseId) };
};

const setDeliveryMode = async (courseId, mode, actorId) => {
	if (mode !== null && !DELIVERY_MODES.includes(mode))
		throw httpError(
			400,
			'Hình thức không hợp lệ — khóa cập nhật kiến thức y khoa liên tục chỉ tổ chức trực tiếp hoặc trực tiếp kết hợp trực tuyến.',
		);
	const pool = await getPool();
	const r = await pool
		.request()
		.input('id', sql.VarChar(20), courseId)
		.input('mode', sql.VarChar(10), mode)
		.input('actor_id', sql.VarChar(20), actorId)
		.query(
			`UPDATE courses SET delivery_mode = @mode, updated_at = ${nowSql}, updated_by = @actor_id WHERE id = @id`,
		);
	if (!r.rowsAffected[0]) throw httpError(404, 'Không tìm thấy khóa học.');
	broadcast('update', { entity: 'course' });
	return getInfo(courseId);
};

/** Công khai / gỡ công khai kế hoạch lớp. Cảnh báo (không chặn) nếu công khai muộn. */
const setPlanPublished = async (courseId, published, actorId) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('id', sql.VarChar(20), courseId)
		.input('actor_id', sql.VarChar(20), actorId)
		.query(
			published
				? `UPDATE courses SET plan_published_at = COALESCE(plan_published_at, ${nowSql}),
             plan_published_by = COALESCE(plan_published_by, @actor_id) WHERE id = @id`
				: 'UPDATE courses SET plan_published_at = NULL, plan_published_by = NULL WHERE id = @id',
		);
	if (!r.rowsAffected[0]) throw httpError(404, 'Không tìm thấy khóa học.');
	broadcast('update', { entity: 'course' });
	return getInfo(courseId);
};

module.exports = { getInfo, setDeliveryMode, setPlanPublished, DELIVERY_MODES };
