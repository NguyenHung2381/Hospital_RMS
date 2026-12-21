const { getPool, sql, withTransaction, nowSql, vnTodaySql } = require('../../../config/db');
const { genCertificateId, genCertificateNo } = require('../../../utils/idGenerator');
const { constraintName } = require('../../../utils/dbErrors');

// Truy cập dữ liệu chứng chỉ khóa học — CHỈ SQL, không ném lỗi HTTP, không phát sự kiện
// (việc của certificateService.js). Ngoại lệ có chủ ý: điều kiện "đã hoàn thành khóa" nằm
// trong chính câu INSERT (ELIGIBLE_SQL) để không cấp giấy theo kết quả đã đổi giữa lúc đọc
// và lúc ghi. Mẫu repository cho các module khác: mỗi hàm 1 câu lệnh/1 việc, trả dữ liệu
// thuần (mảng, object, số, null). Hàm nhận `tx` (không bắt buộc) chạy trong giao dịch đó.

const requestOf = async (tx) => (tx ?? (await getPool())).request();

// Khóa thực hành GPHN / khóa rolling: không có bảng điểm LT/TH, hoàn thành theo tiến độ
// thực hành (khớp certificateService.assertCompleted). COALESCE: training_type_id NULL
// không được làm cả biểu thức thành NULL (NOT NULL vẫn NULL ⇒ khóa có bảng điểm bị chặn oan).
const PRACTICE_COURSE_SQL = `(COALESCE(c.training_type_id, '') = 'TRNTP-GPHN' OR c.is_rolling = 'true')`;

// Còn vòng trượt chưa học lại. Vòng chia nhiều khoa: phải học lại đúng khoa đã trượt; vòng 1 khoa:
// học lại ở khoa nào cũng được (như enrollmentRotationService.generate). Vòng nhập từ sổ giấy
// (chưa gắn vòng của chương trình) nhận ra nhau theo khoa.
const unresolvedFailSql = (enrollmentId) => `EXISTS (
            SELECT 1 FROM enrollment_rotations f
            LEFT JOIN program_lessons fl ON fl.id = f.lesson_id
            WHERE f.enrollment_id = ${enrollmentId} AND f.result = 'fail'
              AND NOT EXISTS (SELECT 1 FROM enrollment_rotations x
                              WHERE x.enrollment_id = f.enrollment_id AND x.attempt_no > f.attempt_no
                                AND x.lesson_id IS NOT DISTINCT FROM f.lesson_id
                                AND (x.department_id IS NOT DISTINCT FROM f.department_id
                                     OR (fl.id IS NOT NULL AND NOT fl.allow_split))))`;

// Thực hành đã hoàn thành: tiến độ "Hoàn thành" (job practice_complete hoặc cán bộ đánh dấu),
// hoặc — job chưa chạy tới — đủ đúng điều kiện của practiceAutoService.completeFinished:
// đang học, đã qua ngày kết thúc, có vòng luân khoa, không vòng nào chờ đánh giá, không vòng
// trượt nào chưa học lại. Nghỉ học (dropped) không bao giờ đạt.
const PRACTICE_DONE_SQL = `(
        COALESCE(e.progress_status, 'in_progress') = 'completed'
        OR (COALESCE(e.progress_status, 'in_progress') = 'in_progress'
          AND e.end_date < ${vnTodaySql}
          AND EXISTS (SELECT 1 FROM enrollment_rotations r WHERE r.enrollment_id = e.id)
          AND NOT EXISTS (SELECT 1 FROM enrollment_rotations p
                          WHERE p.enrollment_id = e.id AND p.result = 'pending')
          AND NOT ${unresolvedFailSql('e.id')}))`;

// Khóa có bảng điểm: dòng điểm tổng ĐÃ KHÓA và kết quả đã lưu lúc khóa là Đạt (L-11).
// FOR SHARE giữ dòng điểm tới khi giao dịch cấp giấy xong: mở khóa / thi lại (UPDATE grades)
// phải chờ; nếu chúng đã đổi dòng trước đó thì PG xét lại điều kiện trên bản mới.
const GRADE_PASSED_SQL = `EXISTS (
          SELECT 1 FROM grades g
          WHERE g.enrollment_id = e.id AND g.subject_id IS NULL
            AND g.locked_at IS NOT NULL AND g.result = 'pass'
          FOR SHARE)`;

// Lượt ghi danh @enrollment_id đủ điều kiện cấp giấy (TT 32/2023 Điều 4.1.i: chỉ cấp khi đã
// HOÀN THÀNH khóa). Khóa dòng ghi danh (FOR SHARE OF e) để trạng thái / tiến độ không đổi
// giữa lúc kiểm và lúc giấy được ghi.
const ELIGIBLE_SQL = `EXISTS (
      SELECT 1 FROM course_enrollments e JOIN courses c ON c.id = e.course_id
      WHERE e.id = @enrollment_id AND e.status = 'approved'
        AND ((${PRACTICE_COURSE_SQL} AND ${PRACTICE_DONE_SQL})
          OR (NOT ${PRACTICE_COURSE_SQL} AND ${GRADE_PASSED_SQL}))
      FOR SHARE OF e)`;

const listByCourse = async (courseId) => {
	const pool = await getPool();
	const r = await pool.request().input('course_id', sql.VarChar(20), courseId).query(`
    SELECT c.*, t.full_name AS trainee_name, f.file_name, f.file_url
    FROM certificates c
    JOIN course_enrollments e ON e.id = c.enrollment_id
    JOIN trainees t ON t.id = e.trainee_id
    LEFT JOIN training_files f ON f.id = c.file_id AND f.is_deleted = 'false'
    WHERE e.course_id = @course_id
    ORDER BY c.issue_date DESC
  `);
	return r.recordset;
};

// Trạng thái đăng ký khóa học; null nếu không có đăng ký này.
const findEnrollmentStatus = async (enrollmentId) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('id', sql.VarChar(20), enrollmentId)
		.query('SELECT status FROM course_enrollments WHERE id = @id');
	return r.recordset[0]?.status ?? null;
};

// Khóa của lượt ghi danh (course_id + loại khóa) để biết khóa có bảng điểm LT/TH hay không;
// null nếu không có đăng ký.
const findEnrollmentCourse = async (enrollmentId) => {
	const pool = await getPool();
	const r = await pool.request().input('id', sql.VarChar(20), enrollmentId).query(`
    SELECT e.course_id, c.training_type_id, c.is_rolling
    FROM course_enrollments e JOIN courses c ON c.id = e.course_id
    WHERE e.id = @id`);
	return r.recordset[0] ?? null;
};

// Giấy kèm lý do thu hồi, KHÓA DÒNG tới hết giao dịch `tx` (thu hồi / xóa song song phải chờ).
// { status, revoke_reason }; null nếu không có giấy này.
const lockById = async (certId, tx) => {
	const r = await tx
		.request()
		.input('id', sql.VarChar(20), certId)
		.query('SELECT status, revoke_reason FROM certificates WHERE id = @id FOR UPDATE');
	return r.recordset[0] ?? null;
};

// Vì sao câu INSERT không thêm dòng: đã có giấy, hay chưa đủ điều kiện (kèm tên học viên và
// loại khóa để báo đúng người, đúng lý do).
const whyNotInserted = async (tx, enrollmentId) => {
	const r = await tx.request().input('enrollment_id', sql.VarChar(20), enrollmentId).query(`
      SELECT t.full_name AS trainee_name,
             CASE WHEN EXISTS (SELECT 1 FROM certificates x WHERE x.enrollment_id = e.id) THEN 1 ELSE 0 END AS has_cert,
             CASE WHEN ${PRACTICE_COURSE_SQL} THEN 1 ELSE 0 END AS practice
      FROM course_enrollments e
      JOIN courses c ON c.id = e.course_id
      JOIN trainees t ON t.id = e.trainee_id
      WHERE e.id = @enrollment_id`);
	const row = r.recordset[0];
	return {
		blocked: !row || Number(row.has_cert) === 1 ? 'exists' : 'not_completed',
		trainee_name: row?.trainee_name ?? null,
		practice: Number(row?.practice) === 1,
	};
};

// Cấp chứng chỉ: số CC<năm><4 số> (genCertificateNo) + mã (genCertificateId).
// Trả { id, cert_no, course_id } khi cấp được; không thì { blocked, trainee_name, practice }:
//   blocked 'exists'        — lượt ghi danh này đã có giấy;
//   blocked 'not_completed' — lúc ghi, lượt ghi danh không (còn) đủ điều kiện (ELIGIBLE_SQL).
// Cả 2 điều kiện nằm trong chính câu INSERT (… WHERE NOT EXISTS … AND EXISTS …): kết quả đạt
// được xét ngay lúc ghi, không theo lần đọc trước đó; 2 request cùng lúc thì UNIQUE
// uq_cert_enrollment chặn.
const insert = async ({ enrollmentId, actorId, year, expiryDate }) => {
	try {
		return await withTransaction(async (tx) => {
			const certNo = await genCertificateNo(tx, year ? Number(year) : undefined);
			const newId = await genCertificateId(tx);
			const ins = await tx
				.request()
				.input('cert_no', sql.VarChar(30), certNo)
				.input('new_id', sql.VarChar(20), newId)
				.input('actor_id', sql.VarChar(20), actorId)
				.input('enrollment_id', sql.VarChar(20), enrollmentId)
				.input('expiry_date', sql.Date, expiryDate || null).query(`
      INSERT INTO certificates (id, enrollment_id, cert_no, expiry_date, created_by)
      -- CAST: tham số dùng cả ở đây lẫn WHERE — PG cần cùng 1 kiểu (không CAST thì text ≠ varchar)
      SELECT @new_id, CAST(@enrollment_id AS VARCHAR(20)), @cert_no, @expiry_date, @actor_id
      WHERE NOT EXISTS (SELECT 1 FROM certificates WHERE enrollment_id = @enrollment_id)
        AND ${ELIGIBLE_SQL}`);
			if (!ins.rowsAffected[0]) return whyNotInserted(tx, enrollmentId);
			const course = await tx
				.request()
				.input('enrollment_id', sql.VarChar(20), enrollmentId)
				.query('SELECT course_id FROM course_enrollments WHERE id = @enrollment_id');
			return { id: newId, cert_no: certNo, course_id: course.recordset[0]?.course_id ?? null };
		});
	} catch (err) {
		if (constraintName(err) === 'uq_cert_enrollment')
			return { blocked: 'exists', trainee_name: null, practice: false };
		throw err;
	}
};

// Xóa cứng; trả số dòng xóa.
const deleteById = async (certId, tx) => {
	// Bản giấy đã ký số lưu kèm (certificates.file_id) đi theo giấy
	await (await requestOf(tx)).input('id', sql.VarChar(20), certId).query(
		`UPDATE training_files SET is_deleted = 'true', updated_at = ${nowSql}
       WHERE id = (SELECT file_id FROM certificates WHERE id = @id)`,
	);
	const r = await (
		await requestOf(tx)
	)
		.input('id', sql.VarChar(20), certId)
		.query('DELETE FROM certificates WHERE id = @id');
	return r.rowsAffected[0] ?? 0;
};

// Thu hồi mềm; trả số dòng đổi (0 = không có hoặc đã thu hồi trước đó).
const revoke = async ({ certId, reason, actorId }, tx) => {
	const r = await (
		await requestOf(tx)
	)
		.input('id', sql.VarChar(20), certId)
		.input('reason', sql.NVarChar(255), reason || null)
		.input('actor_id', sql.VarChar(20), actorId).query(`
      UPDATE certificates
      SET status = 'revoked', revoked_at = ${nowSql}, revoked_by = @actor_id, revoke_reason = @reason,
          updated_at = ${nowSql}, updated_by = @actor_id
      WHERE id = @id AND status <> 'revoked'
    `);
	return r.rowsAffected[0] ?? 0;
};

module.exports = {
	unresolvedFailSql,
	listByCourse,
	findEnrollmentStatus,
	findEnrollmentCourse,
	lockById,
	insert,
	deleteById,
	revoke,
};
