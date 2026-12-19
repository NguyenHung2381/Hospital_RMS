// Hồ sơ học viên của 1 nhân viên nội viện (trainees.staff_user_id) — tìm hoặc tạo, dùng chung
// cho ghi danh nhân viên (courseEnrollmentService.registerStaff) và form đăng ký nội viện
// (registrationProfileService.updateMine). Trước đây mỗi nơi tự viết: bản ở form đăng ký không
// lọc hồ sơ đã xóa/gộp, không khóa ⇒ ghi vào hồ sơ đã gộp hoặc tạo hồ sơ trùng.
const { getPool, sql } = require('../../../config/db');
const db = require('../../../config/db');
const { httpError } = require('../../../utils/httpError');

// Hồ sơ học viên tạo từ nhân viên này (mới nhất, chưa bị xóa), không có ⇒ undefined. Hồ sơ đã xóa
// thì ghi danh lại tạo hồ sơ mới — ghi vào hồ sơ đã xóa thì cổng cá nhân không thấy (traineeOfUser).
// conn: pool hoặc tx.
const findStaffTrainee = async (conn, userId) =>
	(
		await conn
			.request()
			.input('uid', sql.VarChar(20), userId)
			.query(
				'SELECT id FROM trainees WHERE staff_user_id = @uid AND hidden_at IS NULL ORDER BY created_at DESC OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY',
			)
	).recordset[0]?.id;

/**
 * Id hồ sơ học viên của nhân viên; chưa có thì tạo (is_employee = true, staff_user_id = nhân viên).
 * profile: họ tên / email / khoa cho hồ sơ mới — bỏ trống thì lấy từ users (tài khoản phải đang hoạt động).
 * @param {string} userId
 * @param {string} actorId
 * @param {{ full_name: string, email?: string|null, department_id?: string|null }} [profile]
 * @returns {Promise<string>}
 */
const ensureStaffTrainee = async (userId, actorId, profile) => {
	const pool = await getPool();
	const found = await findStaffTrainee(pool, userId);
	if (found) return found;

	let data = profile;
	if (!data) {
		data = (
			await pool
				.request()
				.input('uid', sql.VarChar(20), userId)
				.query(
					"SELECT full_name, email, department_id FROM users WHERE id = @uid AND is_active = 'true'",
				)
		).recordset[0];
		if (!data) throw httpError(404, 'Nhân viên không tồn tại hoặc đã bị khóa.');
	}
	// require muộn — traineeService kéo theo topicMemberService/personService, tránh vòng require.
	const traineeService = require('./traineeService');
	// Tạo hồ sơ + gắn staff_user_id trong CÙNG giao dịch (onWrite): gắn ở bước riêng thì bước gắn
	// lỗi còn hồ sơ không gắn ai, thử lại tạo thêm hồ sơ trùng.
	// Khoá theo nhân viên: 2 lượt cùng lúc (bấm 2 lần, 2 khóa) — lượt sau chờ lượt trước commit,
	// thấy hồ sơ đã gắn ⇒ bỏ hồ sơ vừa tạo (rollback), dùng hồ sơ có sẵn.
	try {
		const trainee = await traineeService.create(
			{
				full_name: data.full_name,
				email: data.email,
				department_id: data.department_id,
				is_employee: true,
			},
			actorId,
			{
				fetch: false,
				onWrite: async (tx, newId) => {
					if (!(await db.lockResource(tx, `staff_trainee:${userId}`, 15000)))
						throw httpError(503, 'Hệ thống đang bận, vui lòng thử lại.');
					const existing = await findStaffTrainee(tx, userId);
					if (existing) throw Object.assign(new Error('linked'), { linkedTraineeId: existing });
					await tx
						.request()
						.input('tid', sql.VarChar(20), newId)
						.input('uid', sql.VarChar(20), userId)
						.query('UPDATE trainees SET staff_user_id = @uid WHERE id = @tid');
				},
			},
		);
		return trainee.id;
	} catch (err) {
		if (!err?.linkedTraineeId) throw err;
		return err.linkedTraineeId;
	}
};

module.exports = { findStaffTrainee, ensureStaffTrainee };
