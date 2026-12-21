// Lịch sử 1 lượt ghi danh (bảng course_enrollment_events — migration 2027-03-07_lich_su_ghi_danh).
//
// record() chạy SAU khi thao tác chính đã commit, bằng kết nối riêng, và không bao giờ ném
// lỗi: ghi lịch sử hỏng (vd DB chưa chạy migration) không được làm thao tác trông như thất
// bại. Không gọi record() bên trong giao dịch đang mở — lỗi 1 câu lệnh trong giao dịch
// PostgreSQL làm hỏng cả giao dịch.
const { getPool, sql, jsonValues } = require('../../../config/db');
const logger = require('../../../config/logger');

const KINDS = ['decide', 'progress', 'program', 'class', 'transfer', 'notify', 'remind'];

const clip = (v, max) => {
	if (v == null || v === '') return null;
	const s = String(v);
	return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

/**
 * Ghi 1 sự kiện cho nhiều lượt ghi danh (cùng nội dung).
 * @param {string|string[]} enrollmentIds
 * @param {string} kind
 * @param {{ from?: any, to?: any, note?: any, actorId?: string|null }} [data]
 */
const record = async (
	enrollmentIds,
	kind,
	{ from = null, to = null, note = null, actorId = null } = {},
) => {
	const ids = (Array.isArray(enrollmentIds) ? enrollmentIds : [enrollmentIds]).filter(Boolean);
	if (!ids.length) return;
	if (!KINDS.includes(kind)) {
		logger.error(`[enrollment-event] loại sự kiện không hợp lệ: ${kind}`);
		return;
	}
	try {
		const pool = await getPool();
		await pool
			.request()
			.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids))
			.input('kind', sql.VarChar(20), kind)
			.input('from_value', sql.NVarChar(100), clip(from, 100))
			.input('to_value', sql.NVarChar(100), clip(to, 100))
			.input('note', sql.NVarChar(1000), clip(note, 1000))
			.input('actor_id', sql.VarChar(20), actorId || null).query(`
        INSERT INTO course_enrollment_events (enrollment_id, kind, from_value, to_value, note, actor_id)
        SELECT e.id, @kind, @from_value, @to_value, @note, @actor_id
        FROM course_enrollments e
        WHERE e.id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })}`);
	} catch (err) {
		logger.warn(`[enrollment-event] không ghi được lịch sử (${kind}): ${err.message}`);
	}
};

/**
 * Lịch sử của 1 lượt ghi danh, cũ trước mới sau. Dòng đầu là lượt đăng ký (suy từ
 * registered_at / created_by — không lưu trong bảng sự kiện).
 * @param {string} enrollmentId
 */
const list = async (enrollmentId) => {
	const pool = await getPool();
	const req = () => pool.request().input('id', sql.VarChar(20), enrollmentId);
	const [headRes, eventsRes] = await Promise.all([
		req().query(`
      SELECT e.registered_at, e.created_by, u.full_name AS actor_name,
             (cr.enrollment_id IS NOT NULL) AS via_form
      FROM course_enrollments e
      LEFT JOIN users u ON u.id = e.created_by
      LEFT JOIN course_registrations cr ON cr.enrollment_id = e.id
      WHERE e.id = @id`),
		req().query(`
      SELECT ev.id, ev.kind, ev.from_value, ev.to_value, ev.note, ev.created_at,
             u.full_name AS actor_name
      FROM course_enrollment_events ev
      LEFT JOIN users u ON u.id = ev.actor_id
      WHERE ev.enrollment_id = @id
      ORDER BY ev.id`),
	]);
	const head = headRes.recordset[0];
	if (!head) return [];
	const rows = eventsRes.recordset;
	return [
		{
			id: 'registered',
			kind: 'registered',
			from_value: null,
			to_value: head.via_form ? 'form' : 'staff',
			note: null,
			created_at: head.registered_at,
			actor_name: head.actor_name ?? null,
		},
		...rows.map((r) => ({ ...r, id: String(r.id) })),
	];
};

module.exports = { record, list, KINDS };
