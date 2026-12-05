/**
 * cmeRecordCertificateService.js — giấy chứng nhận Phụ lục II cho dòng CME ghi nhận độc lập
 * (vd khóa học / hội thảo ở nước ngoài — Thông tư 32/2023/TT-BYT Điều 8 khoản 2: thủ trưởng
 * cơ sở nơi người hành nghề làm việc xem xét, quyết định công nhận và cấp giấy).
 *  - Chỉ dòng nhập tay (source_type NULL — dòng tự cộng từ khóa học / hội nghị đã có giấy của
 *    nơi tổ chức) và đã duyệt.
 *  - Số GCN<năm><4 số>, dãy riêng theo năm cấp (cme_cert_register, idGenerator.genCmeCertNo).
 *    In lại trả đúng số cũ; thu hồi chép giấy cũ sang cme_record_cert_revocations (giữ số, người,
 *    lý do — số không cấp lại); sau đó cấp lại được giấy mới với số mới.
 *  - Trigger trg_cme_records_cert_guard chặn sửa nội dung in trên giấy / xóa / đổi trạng thái
 *    duyệt khi giấy còn hiệu lực.
 */
const { sql, withTransaction, withActor, nowSql, vnTodaySql } = require('../../config/db');
const { genCmeCertNo } = require('../../utils/idGenerator');
const { httpError } = require('../../utils/httpError');
const { broadcast } = require('../events/eventService');
const { todayVN } = require('../../utils/vnDate');
const { facilityInfo } = require('./cmeFacility');

const SELECT_SQL = `
  SELECT r.id, r.user_id, r.title, r.activity_date, r.end_date, r.credits, r.quantity, r.role,
         r.approval_status, r.source_type, r.organizer, r.cert_no, r.cert_issued_date,
         r.cert_revoked_at, r.cert_revoke_reason,
         u.full_name, u.date_of_birth AS dob, u.gender, d.name AS department_name,
         c.name AS category_name, c.unit_label
  FROM cme_records r
  JOIN users u ON u.id = r.user_id
  LEFT JOIN departments d ON d.id = u.department_id
  LEFT JOIN cme_credit_categories c ON c.id = r.category_id`;

/** Số tiết chỉ có nghĩa khi danh mục tính theo tiết (Phụ lục II mục 5 — khóa ngắn hạn). */
const lessonsOf = (r) =>
	/tiết/i.test(String(r.unit_label || '')) && Number(r.quantity) > 0 ? Number(r.quantity) : null;

const toPhuLuc2 = (r, f) => ({
	facility: f.name,
	cert_no: r.cert_no,
	gender: r.gender,
	full_name: r.full_name,
	dob: r.dob,
	organization: [r.department_name, f.name].filter(Boolean).join(' - '),
	form: r.category_name || 'Hoạt động cập nhật kiến thức y khoa liên tục',
	content: r.title,
	responsible: r.organizer || '',
	from_date: r.activity_date,
	to_date: r.end_date || r.activity_date,
	lessons: lessonsOf(r),
	credits: Number(r.credits),
	place: f.place,
	issue_date: r.cert_issued_date,
	signer_title: f.signerTitle,
	signer_name: f.signerName,
});

const assertPrintable = (r) => {
	if (!r) throw httpError(404, 'Không tìm thấy ghi nhận CME.');
	if (r.source_type)
		throw httpError(
			409,
			'Dòng CME tự cộng từ khóa học / hội nghị đã có giấy chứng nhận của nơi tổ chức — không cấp thêm giấy ở đây.',
		);
	if (r.approval_status !== 'approved')
		throw httpError(409, 'Chỉ cấp giấy chứng nhận cho ghi nhận đã được duyệt.');
	if (!(Number(r.credits) > 0)) throw httpError(409, 'Ghi nhận chưa có số giờ tín chỉ.');
};

/**
 * Cấp số (lần đầu, hoặc số mới sau khi giấy cũ bị thu hồi) và trả dữ liệu in. Gọi lại = in lại
 * đúng số đang hiệu lực.
 * @param {string} id
 * @param {string} actorId
 * @returns {Promise<{ cert: import('./phuLuc2Pdf').PhuLuc2Data, issued: boolean }>}
 */
const issueCertificate = async (id, actorId) => {
	const out = await withTransaction(async (tx) => {
		await withActor(tx, actorId);
		const r = await tx
			.request()
			.input('id', sql.VarChar(20), id)
			.query(`${SELECT_SQL} WHERE r.id = @id FOR UPDATE OF r`);
		const row = r.recordset[0];
		assertPrintable(row);
		if (row.cert_no && !row.cert_revoked_at) return { row, issued: false };
		const year = todayVN().getUTCFullYear();
		const certNo = await genCmeCertNo(tx, year, actorId);
		const upd = await tx
			.request()
			.input('id', sql.VarChar(20), id)
			.input('cert_no', sql.VarChar(30), certNo)
			.input('actor_id', sql.VarChar(20), actorId).query(`
        UPDATE cme_records
        SET cert_no = @cert_no, cert_issued_date = ${vnTodaySql}, cert_issued_by = @actor_id,
            cert_revoked_at = NULL, cert_revoked_by = NULL, cert_revoke_reason = NULL,
            updated_at = ${nowSql}, updated_by = @actor_id
        WHERE id = @id AND (cert_no IS NULL OR cert_revoked_at IS NOT NULL)
        RETURNING cert_issued_date`);
		return {
			row: { ...row, cert_no: certNo, cert_issued_date: upd.recordset[0]?.cert_issued_date },
			issued: true,
		};
	});
	if (out.issued) broadcast('update', { entity: 'cme_record' });
	return { cert: toPhuLuc2(out.row, await facilityInfo()), issued: out.issued };
};

/**
 * Thu hồi giấy: chép giấy sang cme_record_cert_revocations (giữ số, người, lý do); sau đó dòng
 * CME sửa / xóa / cấp giấy mới được như thường.
 * @param {string} id
 * @param {string} reason
 * @param {string} actorId
 */
const revokeCertificate = async (id, reason, actorId) => {
	const why = String(reason ?? '').trim();
	if (!why) throw httpError(400, 'Vui lòng nhập lý do thu hồi giấy chứng nhận.');
	await withTransaction(async (tx) => {
		const r = await tx
			.request()
			.input('id', sql.VarChar(20), id)
			.input('why', sql.NVarChar(500), why.slice(0, 500))
			.input('actor_id', sql.VarChar(20), actorId).query(`
        UPDATE cme_records
        SET cert_revoked_at = ${nowSql}, cert_revoked_by = @actor_id, cert_revoke_reason = @why,
            updated_at = ${nowSql}, updated_by = @actor_id
        WHERE id = @id AND cert_no IS NOT NULL AND cert_revoked_at IS NULL
        RETURNING user_id, cert_no, cert_issued_date, title, credits`);
		const row = r.recordset[0];
		if (!row) throw httpError(409, 'Ghi nhận này chưa có giấy chứng nhận hoặc giấy đã bị thu hồi.');
		await tx
			.request()
			.input('id', sql.VarChar(20), id)
			.input('user_id', sql.VarChar(20), row.user_id)
			.input('cert_no', sql.VarChar(30), row.cert_no)
			.input('issued', sql.Date, row.cert_issued_date)
			.input('title', sql.NVarChar(500), String(row.title ?? '').slice(0, 500))
			.input('credits', sql.Decimal(6, 2), row.credits)
			.input('why', sql.NVarChar(500), why.slice(0, 500))
			.input('actor_id', sql.VarChar(20), actorId).query(`
        INSERT INTO cme_record_cert_revocations
          (record_id, user_id, cert_no, cert_issued_date, title, credits, reason, revoked_by)
        VALUES (@id, @user_id, @cert_no, @issued, @title, @credits, @why, @actor_id)`);
	});
	broadcast('update', { entity: 'cme_record' });
	return { revoked: true };
};

module.exports = {
	issueCertificate,
	revokeCertificate,
	_test: { toPhuLuc2, assertPrintable, lessonsOf },
};
