/**
 * cmeUserService.js — CME tích lũy của 1 tài khoản (users.id). Dùng chung cho
 * cổng "của tôi" (portalService.getMyCme) và hồ sơ học viên (GET /trainees/:id/cme).
 * Caller tự kiểm tra quyền.
 */
const { getPool, sql, boolExpr, queryAll, datePart } = require('../../config/db');
const { httpError } = require('../../utils/httpError');
const { RESULT_FILES_SQL, withResultFiles } = require('./cmeRecordService');
const formCustomValueService = require('../forms/formCustomValueService');
const { earnedByUserSql, requiredCreditsSql } = require('./cmeCreditSource');

// CME trong 1 năm: danh sách hội thảo + ghi nhận độc lập để hiển thị; số giờ đã tính và ngưỡng
// đọc từ nguồn chung cmeCreditSource.js (cùng số với trang ngưỡng và báo cáo Excel).
// year = null → toàn bộ các năm (không có ngưỡng yêu cầu).
// withTicket: kèm mã vé QR (ticket_code) — CHỈ cho chính chủ (cổng "của tôi"):
// vé = điểm danh + làm bài test lấy CME đứng tên người đó, không lộ qua hồ sơ học viên.
const getUserCme = async (userId, year, { withTicket = false } = {}) => {
	const pool = await getPool();
	const sets = await queryAll(
		pool.request().input('uid', sql.VarChar(20), userId).input('year', sql.Int, year),
		[
			`
    SELECT p.id, p.seminar_id, s.title AS seminar_title, s.event_type, s.scope, s.location,
           s.start_date, s.end_date, s.date_text, p.participation_type,
           p.cme_year, p.cme_certificate_no, p.cme_credits, p.cme_status, p.cme_issued_date,
           p.ticket_code, p.checked_in_at
    FROM seminar_participants p
    JOIN seminars s ON s.id = p.seminar_id
    WHERE p.user_id = @uid
      AND (@year IS NULL OR p.cme_year = @year OR (p.cme_year IS NULL AND COALESCE(s.event_year, ${datePart('YEAR', 's.start_date')}) = @year))
    ORDER BY s.start_date DESC
		`,
			`
    SELECT r.id, r.title, r.activity_date, r.end_date, r.year, r.role, r.quantity, r.credits, r.note,
           r.category_id, c.name AS category_name, r.approval_status, r.reject_reason, r.source_type,
           f.file_name AS evidence_file_name, f.file_url AS evidence_file_url,
           ${boolExpr(`r.evidence_file_id IS NOT NULL`)} AS has_evidence,
           ${RESULT_FILES_SQL}
    FROM cme_records r
    LEFT JOIN cme_credit_categories c ON c.id = r.category_id
    LEFT JOIN training_files f ON f.id = r.evidence_file_id AND f.is_deleted = 'false'
    WHERE r.user_id = @uid AND (@year IS NULL OR r.year = @year)
    ORDER BY r.year DESC, r.activity_date DESC, r.created_at DESC
		`,
			`
    SELECT ${requiredCreditsSql('u.department_id', '@year')} AS required_credits,
           COALESCE(e.earned, 0) AS earned_credits
    FROM users u
    LEFT JOIN ${earnedByUserSql('x.user_id = @uid AND (@year IS NULL OR x.year = @year)')} e ON e.user_id = u.id
    WHERE u.id = @uid
		`,
		],
	);
	const [rawSeminars, records, [totals]] = sets;
	const seminars = withTicket ? rawSeminars : rawSeminars.map(({ ticket_code: _t, ...p }) => p);
	return {
		year,
		required_credits: totals?.required_credits ?? null,
		earned_credits: Math.round(Number(totals?.earned_credits ?? 0) * 100) / 100,
		seminars,
		records: await formCustomValueService.attach('cme_record', records.map(withResultFiles)),
	};
};

// Tài khoản gắn với học viên: không có học viên → 404; chưa có tài khoản → null.
/** @returns {Promise<string|null>} */
const getTraineeUserId = async (traineeId) => {
	const pool = await getPool();
	const t = (
		await pool
			.request()
			.input('id', sql.VarChar(20), traineeId)
			.query('SELECT user_id FROM trainees WHERE id = @id')
	).recordset[0];
	if (!t) throw httpError(404, 'Không tìm thấy học viên.');
	return t.user_id ?? null;
};

// CME toàn bộ các năm của học viên (theo tài khoản gắn với học viên).
// Học viên chưa có tài khoản → null.
const getTraineeCme = async (traineeId) => {
	const userId = await getTraineeUserId(traineeId);
	return userId ? getUserCme(userId, null) : null;
};

module.exports = { getUserCme, getTraineeCme, getTraineeUserId };
