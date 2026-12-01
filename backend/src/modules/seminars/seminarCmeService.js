/**
 * seminarParticipantService.js — người tham dự / được cử đi + cấp CME.
 *
 * Số quyết định CME (SQĐ) sinh qua genCmeNo (utils/idGenerator): dãy chạy theo NĂM, 1..N liên
 * tục cho mọi hội nghị trong năm; sang năm mới reset. Cấp nhiều người một lần
 * thì cấp tuần tự trong 1 transaction để giữ dãy liền mạch.
 */
const {
	getPool,
	sql,
	withTransaction,
	withActorTransaction,
	actorRequest,
	withActor,
	boolExpr,
	nowSql,
} = require('../../config/db');
const { genCmeNo } = require('../../utils/idGenerator');
const { broadcast } = require('../events/eventService');
const { ensureSeminar, SELF_CREATED_SQL } = require('./seminarParticipantService');
const { httpError } = require('../../utils/httpError');
const { SCALED_SCORE_SQL } = require('../../utils/seminarTest');

// ─── CME ─────────────────────────────────────────────────────────────────────

// Điều kiện cấp CME (p = seminar_participants, s = seminars). Người do ban tổ
// chức thêm/nhập Excel (không vé, created_by là người khác) giữ nghiệp vụ cũ: BTC tự
// chịu trách nhiệm, không cần điểm danh. Dòng do CHÍNH người tham dự tạo — tự đăng ký
// qua QR (có vé) hoặc tự đăng ký tập huấn trên cổng (created_by = user_id, M-08 audit
// run-5) — phải điểm danh (SELF_CREATED_SQL, khớp requiredAbsentees và selfCreated /
// cmeEligible ở frontend features/seminar/components/detail/detailUtils.ts).
// Hội nghị có nhiều đề kiểm tra (seminar_tests): mọi đề đã soạn câu hỏi và được đánh dấu
// "tính điều kiện CME" (counts_for_cme) đều phải nộp bài và đạt điểm đạt của đề (nếu đặt)
// — so điểm ĐÃ quy về thang điểm của đề (xem utils/seminarTest.SCALED_SCORE_SQL); bài nộp
// trước khi có điểm theo trọng số (test_score NULL) tính mỗi câu đúng 1 điểm. Bài nộp qua
// QR chung của đề (via = 'qr', chỉ nhập họ tên) chỉ tính khi đề bật qr_counts_for_cme.
// Khách — dòng hệ thống tự thêm khi làm bài qua QR chung (joined_via_test, luôn có vé nên
// thuộc SELF_CREATED_SQL) — còn phải được ban tổ chức duyệt (guest_approved_at).
const CME_ELIGIBLE_SQL = `${boolExpr(`NOT ${SELF_CREATED_SQL} OR (p.checked_in_at IS NOT NULL
  AND (NOT p.joined_via_test OR p.guest_approved_at IS NOT NULL)
  AND NOT EXISTS (
    SELECT 1 FROM seminar_tests t
    WHERE t.seminar_id = p.seminar_id AND t.test_questions IS NOT NULL AND t.counts_for_cme
      AND NOT EXISTS (
        SELECT 1 FROM seminar_test_submissions r
        WHERE r.test_id = t.id AND r.participant_id = p.id AND r.test_submitted_at IS NOT NULL
          AND (r.via <> 'qr' OR t.qr_counts_for_cme)
          AND (t.test_pass_score IS NULL OR ${SCALED_SCORE_SQL} >= t.test_pass_score))))`)}`;

// Cấp số CME cho 1 hoặc nhiều người (tuần tự, giữ dãy liền mạch).
/**
 * @param {string} seminarId
 * @param {string[]} participantIds
 * @param {string} actorId
 * @param {{ year?: string|number }} [opts]
 */
const issueCme = async (seminarId, participantIds, actorId, { year } = {}) => {
	const pool = await getPool();
	const seminar = await ensureSeminar(pool, seminarId);
	const cmeYear = parseInt(String(year), 10) || seminar.event_year;
	if (!cmeYear) {
		throw httpError(
			400,
			'Chưa xác định được năm cấp CME. Hãy đặt "Năm sự kiện" cho hội nghị hoặc chọn năm khi cấp.',
		);
	}
	// Bỏ ID lặp (giữ lần đầu): cùng 1 người gửi 2 lần không được tiêu 2 số
	const ids = [...new Set((participantIds || []).filter(Boolean).map(String))];
	if (!ids.length) return { issued: 0, from: null, to: null, year: cmeYear, skipped: 0 };

	const result = await withTransaction(async (tx) => {
		await withActor(tx, actorId);

		// chỉ người chưa có số, giữ đúng thứ tự gửi lên. Người tự đăng ký (QR có
		// ticket_code, hoặc tự đăng ký tập huấn trên cổng) phải điểm danh + nộp bài
		// các đề kiểm tra tính điều kiện CME (nếu có) mới đủ điều kiện — còn lại bỏ qua, báo về `skipped`.
		// FOR UPDATE: lượt cấp đồng thời cho cùng người phải chờ lượt này xong; khi được đi
		// tiếp, PostgreSQL xét lại `cme_seq IS NULL` trên bản mới ⇒ người vừa có số bị loại.
		// ORDER BY id để 2 lượt khoá các dòng cùng thứ tự (không deadlock).
		const listReq = new sql.Request(tx).input('sid', sql.VarChar(20), seminarId);
		const inParams = ids
			.map((id, i) => {
				listReq.input(`p${i}`, sql.VarChar(24), id);
				return `@p${i}`;
			})
			.join(',');
		const pending = await listReq.query(`
      SELECT p.id, ${CME_ELIGIBLE_SQL} AS eligible
      FROM seminar_participants p JOIN seminars s ON s.id = p.seminar_id
      WHERE p.seminar_id = @sid AND p.cme_seq IS NULL AND p.id IN (${inParams})
      ORDER BY p.id
      FOR UPDATE OF p;
    `);
		const pendingSet = new Set(pending.recordset.filter((r) => r.eligible).map((r) => r.id));
		const skipped = pending.recordset.length - pendingSet.size;
		const ordered = ids.filter((id) => pendingSet.has(id));

		let first = null;
		let last = null;
		for (const pid of ordered) {
			const seq = await genCmeNo(tx, cmeYear, actorId);
			if (first === null) first = seq;
			last = seq;
			const upd = await new sql.Request(tx)
				.input('pid', sql.VarChar(24), pid)
				.input('year', sql.Int, cmeYear)
				.input('seq', sql.Int, seq)
				.input('credits', sql.Decimal(4, 1), seminar.cme_default_credits ?? null).query(`
          UPDATE seminar_participants
          SET cme_year = @year, cme_seq = @seq, cme_status = 'issued',
              cme_issued_date = COALESCE(cme_issued_date, CAST(${nowSql} AS DATE)),
              cme_credits = COALESCE(cme_credits, @credits)
          WHERE id = @pid AND cme_seq IS NULL;
        `);
			// Chốt chặn cuối: không bao giờ thay số đã cấp — huỷ cả lượt (số vừa lấy cũng hoàn lại)
			if (!upd.rowsAffected?.[0]) {
				throw httpError(
					409,
					'Có người vừa được cấp số CME ở thao tác khác. Hãy tải lại rồi cấp lại.',
				);
			}
		}
		return { issued: ordered.length, from: first, to: last, year: cmeYear, skipped };
	}, pool);
	broadcast('update', { entity: 'seminar' });
	return result;
};

// Thu hồi số CME — tạo lỗ hổng trong sổ, không tự dồn.
const revokeCme = async (seminarId, pid, actorId) => {
	await withActorTransaction(actorId, (tx) =>
		tx
			.request()
			.input('sid', sql.VarChar(20), seminarId)
			.input('pid', sql.VarChar(24), pid)
			.input('actor_id', sql.VarChar(20), actorId).query(`
      UPDATE seminar_participants
      SET cme_year = NULL, cme_seq = NULL, cme_status = 'none', cme_issued_date = NULL
      WHERE id = @pid AND seminar_id = @sid;
    `),
	);
	broadcast('update', { entity: 'seminar' });
};

// Đổi trạng thái issued ↔ signed hàng loạt
const setCmeStatus = async (seminarId, ids, status, actorId) => {
	if (!['issued', 'signed'].includes(status)) {
		throw httpError(400, 'Trạng thái CME không hợp lệ.');
	}
	const list = (ids || []).filter(Boolean);
	if (!list.length) return { updated: 0 };
	const req = actorRequest(actorId)
		.input('sid', sql.VarChar(20), seminarId)
		.input('status', sql.VarChar(15), status)
		.input('actor_id', sql.VarChar(20), actorId);
	const inParams = list
		.map((id, i) => {
			req.input(`p${i}`, sql.VarChar(24), id);
			return `@p${i}`;
		})
		.join(',');
	const r = await req.query(`
    UPDATE seminar_participants SET cme_status = @status
    WHERE seminar_id = @sid AND cme_seq IS NOT NULL AND id IN (${inParams})
  `);
	broadcast('update', { entity: 'seminar' });
	return { updated: r.rowsAffected[0] ?? 0 };
};

module.exports = {
	CME_ELIGIBLE_SQL,
	issueCme,
	revokeCme,
	setCmeStatus,
};
