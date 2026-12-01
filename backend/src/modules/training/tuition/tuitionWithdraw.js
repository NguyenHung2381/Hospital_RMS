/**
 * tuitionWithdraw.js — học viên rút lại / gỡ khoản nộp chưa được xác nhận (tuitionService.cancelMine).
 *
 *   - Khoản còn CHỜ DUYỆT: rút lại ⇒ xóa dòng + xóa mềm chứng từ (như trước).
 *   - Khoản ĐÃ BỊ TỪ CHỐI: là lịch sử duyệt (lý do từ chối, chứng từ, người duyệt) — học viên chỉ
 *     gỡ khỏi danh sách của mình (hidden_at), không xóa dòng / chứng từ (H095). Phòng Đào tạo vẫn thấy.
 */
const { getPool, sql, withActorTransaction, nowSql } = require('../../../config/db');
const { notFound, conflict } = require('../../../utils/httpError');
const trainingFileService = require('../trainingFileService');
const { TRAINEE_OF_USER_SQL } = require('../trainees/traineeOfUser');

const withdrawMine = async (userId, paymentId) => {
	const pool = await getPool();
	const p = (
		await pool
			.request()
			.input('id', sql.VarChar(20), paymentId)
			.input('uid', sql.VarChar(20), userId).query(`
        SELECT p.id, p.proof_file_id, p.status FROM tuition_payments p
        JOIN course_enrollments e ON e.id = p.enrollment_id
        JOIN trainees t ON t.id = e.trainee_id
        WHERE p.id = @id AND p.status <> 'confirmed' AND p.hidden_at IS NULL
          AND ${TRAINEE_OF_USER_SQL('t')}`)
	).recordset[0];
	if (!p) throw notFound('Không tìm thấy khoản nộp chưa xác nhận của bạn.');
	if (p.status === 'rejected') {
		const hid = await withActorTransaction(userId, (tx) =>
			tx
				.request()
				.input('id', sql.VarChar(20), paymentId)
				.input('actor', sql.VarChar(20), userId)
				.query(
					`UPDATE tuition_payments SET hidden_at = ${nowSql}, updated_at = ${nowSql}, updated_by = @actor
           WHERE id = @id AND status = 'rejected' AND hidden_at IS NULL`,
				),
		);
		if (!hid.rowsAffected?.[0]) throw conflict('Khoản nộp này vừa thay đổi, vui lòng tải lại.');
		return;
	}
	// Điều kiện trạng thái nằm ngay trong câu DELETE: phòng Đào tạo xác nhận (cấp biên lai) hoặc
	// từ chối xen giữa SELECT ở trên và câu này thì 0 dòng ⇒ 409 — khoản đã xác nhận / đã có kết
	// quả duyệt không bị xóa cứng.
	const del = await withActorTransaction(userId, (tx) =>
		tx
			.request()
			.input('id', sql.VarChar(20), paymentId)
			.query("DELETE FROM tuition_payments WHERE id = @id AND status = 'pending'"),
	);
	if (!del.rowsAffected?.[0])
		throw conflict('Khoản nộp này vừa được phòng Đào tạo xử lý, vui lòng tải lại.');
	if (p.proof_file_id) await trainingFileService.softDelete(p.proof_file_id, userId);
};

module.exports = { withdrawMine };
