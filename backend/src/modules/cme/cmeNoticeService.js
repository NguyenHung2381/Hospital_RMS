/**
 * cmeNoticeService.js — thông báo cơ sở cập nhật kiến thức y khoa liên tục theo mẫu Phụ lục IV
 * (Thông tư 32/2023/TT-BYT khoản 5 Điều 9): gửi trước khi tổ chức khóa đào tạo, bồi dưỡng ngắn
 * hạn — cơ sở thuộc Bộ gửi Bộ Y tế (Cục KHCN&ĐT), cơ sở thuộc Sở quản lý gửi cả Bộ Y tế và Sở
 * Y tế. Lưu: nội dung thông báo, các chương trình được thông báo, bản đã ký, ngày gửi và bằng
 * chứng gửi / tiếp nhận. Mở lớp từ chương trình chưa có thông báo đã gửi ⇒ cảnh báo
 * (programs/programCompliance).
 */
const { getPool, sql, withTransaction, nowSql } = require('../../config/db');
const { httpError } = require('../../utils/httpError');
const { broadcast } = require('../events/eventService');
const trainingFileService = require('../../shared/trainingFileService');
const { facilityInfo } = require('./cmeFacility');
const { renderPhuLuc4 } = require('./phuLuc4Pdf');

const RECIPIENTS = {
	moh: 'Bộ Y tế (Cục Khoa học công nghệ và Đào tạo)',
	moh_doh: 'Bộ Y tế và Sở Y tế',
};
const FILE_KINDS = { signed: 'signed_file_id', evidence: 'evidence_file_id' };
const FIELDS = {
	notice_no: sql.NVarChar(100),
	notice_date: sql.Date,
	recipients: sql.VarChar(10),
	facility_name: sql.NVarChar(255),
	facility_address: sql.NVarChar(500),
	facility_phone: sql.NVarChar(50),
	head_name: sql.NVarChar(150),
	lecturers_summary: sql.NVarChar(sql.MAX),
	capability: sql.NVarChar(sql.MAX),
	management: sql.NVarChar(sql.MAX),
	sent_at: sql.Date,
	note: sql.NVarChar(500),
};

const LIST_SQL = `
  SELECT n.*, sf.file_name AS signed_file_name, sf.file_url AS signed_file_url,
         ef.file_name AS evidence_file_name, ef.file_url AS evidence_file_url,
         COALESCE((SELECT STRING_AGG(np.program_id, ',') FROM cme_notice_programs np WHERE np.notice_id = n.id), '') AS program_ids_csv,
         COALESCE((SELECT STRING_AGG(tp.name, '; ' ORDER BY tp.name) FROM cme_notice_programs np
                   JOIN training_programs tp ON tp.id = np.program_id WHERE np.notice_id = n.id), '') AS program_names
  FROM cme_facility_notices n
  LEFT JOIN training_files sf ON sf.id = n.signed_file_id AND sf.is_deleted = 'false'
  LEFT JOIN training_files ef ON ef.id = n.evidence_file_id AND ef.is_deleted = 'false'`;

const shape = (r) => {
	const { program_ids_csv, ...rest } = r;
	return {
		...rest,
		recipients_label: RECIPIENTS[r.recipients] ?? r.recipients,
		program_ids: program_ids_csv ? String(program_ids_csv).split(',') : [],
	};
};

const list = async () => {
	const pool = await getPool();
	const r = await pool.request().query(`${LIST_SQL} ORDER BY n.notice_date DESC, n.id DESC`);
	return r.recordset.map(shape);
};

const getById = async (id) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('id', sql.BigInt, Number(id) || 0)
		.query(`${LIST_SQL} WHERE n.id = @id`);
	if (!r.recordset[0]) throw httpError(404, 'Không tìm thấy thông báo.');
	return shape(r.recordset[0]);
};

const bindFields = (req, data, { forCreate }) => {
	const cols = [];
	for (const [k, type] of Object.entries(FIELDS)) {
		if (data[k] === undefined && !forCreate) continue;
		let v = data[k];
		if (typeof v === 'string') v = v.trim() || null;
		if (v === undefined) v = null;
		if (k === 'recipients' && !RECIPIENTS[v]) throw httpError(400, 'Nơi nhận không hợp lệ.');
		if (k === 'notice_date' && !v) throw httpError(400, 'Vui lòng nhập ngày thông báo.');
		req.input(k, type, v);
		cols.push(k);
	}
	return cols;
};

const setPrograms = async (tx, noticeId, programIds) => {
	if (!Array.isArray(programIds)) return;
	await tx
		.request()
		.input('id', sql.BigInt, noticeId)
		.query('DELETE FROM cme_notice_programs WHERE notice_id = @id');
	for (const pid of [...new Set(programIds.filter(Boolean).map(String))].slice(0, 200)) {
		await tx
			.request()
			.input('id', sql.BigInt, noticeId)
			.input('pid', sql.VarChar(20), pid)
			.query(
				'INSERT INTO cme_notice_programs (notice_id, program_id) SELECT @id, id FROM training_programs WHERE id = @pid',
			);
	}
};

/** Tạo thông báo — ô thông tin đơn vị để trống lấy từ cài đặt cơ sở (cmeFacility). */
const create = async (data, actorId) => {
	const f = await facilityInfo();
	const filled = {
		recipients: 'moh',
		...data,
		facility_name: data.facility_name || f.name,
		facility_address: data.facility_address || f.address,
		facility_phone: data.facility_phone || f.phone,
		head_name: data.head_name || f.head,
	};
	const id = await withTransaction(async (tx) => {
		const req = tx.request().input('actor_id', sql.VarChar(20), actorId);
		const cols = bindFields(req, filled, { forCreate: true });
		const r = await req.query(`
      INSERT INTO cme_facility_notices (${cols.join(', ')}, created_by)
      VALUES (${cols.map((c) => `@${c}`).join(', ')}, @actor_id) RETURNING id`);
		const newId = Number(r.recordset[0].id);
		await setPrograms(tx, newId, data.program_ids);
		return newId;
	});
	broadcast('update', { entity: 'cme_notice' });
	return getById(id);
};

const update = async (id, data, actorId) => {
	const cur = await getById(id);
	// Thông báo đã gửi là hồ sơ lưu trữ (Điều 9 khoản 5): không bỏ ngày gửi (bỏ được thì xóa được),
	// không đổi danh sách chương trình đã thông báo — sửa ngày gửi cho đúng thì vẫn được.
	if (cur.sent_at) {
		if (
			data.sent_at !== undefined &&
			!(typeof data.sent_at === 'string' ? data.sent_at.trim() : data.sent_at)
		)
			throw httpError(409, 'Thông báo đã gửi — không bỏ ngày gửi được.');
		if (Array.isArray(data.program_ids)) {
			const next = [...new Set(data.program_ids.filter(Boolean).map(String))].sort().join(',');
			if (next !== [...cur.program_ids].sort().join(','))
				throw httpError(
					409,
					'Thông báo đã gửi — không đổi danh sách chương trình được. Lập thông báo mới cho chương trình khác.',
				);
		}
	}
	await withTransaction(async (tx) => {
		const req = tx
			.request()
			.input('id', sql.BigInt, Number(id))
			.input('actor_id', sql.VarChar(20), actorId);
		const cols = bindFields(req, data, { forCreate: false });
		if (cols.length)
			await req.query(`UPDATE cme_facility_notices SET ${cols.map((c) => `${c} = @${c}`).join(', ')},
        updated_at = ${nowSql}, updated_by = @actor_id WHERE id = @id`);
		await setPrograms(tx, Number(id), data.program_ids);
	});
	broadcast('update', { entity: 'cme_notice' });
	return getById(id);
};

const remove = async (id, actorId) => {
	const n = await getById(id);
	if (n.sent_at)
		throw httpError(409, 'Thông báo đã gửi là hồ sơ lưu trữ (Điều 9 khoản 4) — không xóa được.');
	const pool = await getPool();
	await pool
		.request()
		.input('id', sql.BigInt, Number(id))
		.query('DELETE FROM cme_facility_notices WHERE id = @id');
	for (const col of Object.values(FILE_KINDS))
		if (n[col]) await trainingFileService.softDelete(n[col], actorId);
	broadcast('update', { entity: 'cme_notice' });
};

const saveFile = async (id, kind, file, actorId) => {
	const col = FILE_KINDS[kind];
	if (!col) throw httpError(400, 'Loại tệp không hợp lệ.');
	if (!file) throw httpError(400, 'Chưa chọn tệp.');
	const n = await getById(id);
	const saved = await trainingFileService.saveUploadedFile('cme_notice', String(id), file, actorId);
	const pool = await getPool();
	await pool
		.request()
		.input('id', sql.BigInt, Number(id))
		.input('file_id', sql.VarChar(20), saved.id)
		.input('actor_id', sql.VarChar(20), actorId)
		.query(
			`UPDATE cme_facility_notices SET ${col} = @file_id, updated_at = ${nowSql}, updated_by = @actor_id WHERE id = @id`,
		);
	if (n[col]) await trainingFileService.softDelete(n[col], actorId);
	broadcast('update', { entity: 'cme_notice' });
	return getById(id);
};

/** Gợi ý mục "Giảng viên": số giảng viên đang hoạt động theo học vị. */
const lecturerSuggestion = async () => {
	const pool = await getPool();
	const r = await pool.request().query(`
    SELECT COALESCE(NULLIF(TRIM(academic_degree), ''), 'Chưa ghi học vị') AS degree, COUNT(*) AS n,
           SUM(CASE WHEN is_external = 'true' THEN 1 ELSE 0 END) AS external_n
    FROM lecturers WHERE is_active = 'true'
    GROUP BY 1 ORDER BY 2 DESC`);
	const total = r.recordset.reduce((s, x) => s + Number(x.n), 0);
	const ext = r.recordset.reduce((s, x) => s + Number(x.external_n || 0), 0);
	if (!total) return '';
	return `${total} giảng viên (${total - ext} cơ hữu, ${ext} thỉnh giảng); theo trình độ: ${r.recordset
		.map((x) => `${x.degree} ${x.n}`)
		.join(', ')}. Danh sách chi tiết kèm theo.`;
};

/** PDF thông báo theo mẫu Phụ lục IV từ dữ liệu đã lưu. */
const renderPdf = async (id) => {
	const n = await getById(id);
	const f = await facilityInfo();
	const pool = await getPool();
	const progs = n.program_ids.length
		? (
				await pool.request().input('ids', sql.NVarChar(sql.MAX), JSON.stringify(n.program_ids))
					.query(`
        SELECT tp.id, tp.name, tp.version, tp.issue_decision_no, tp.issue_decision_date,
               CASE WHEN tp.source_type = 'external' THEN tp.source_org END AS source_org,
               COALESCE((SELECT STRING_AGG(d.title, '; ' ORDER BY d.title) FROM program_documents d
                         WHERE d.program_id = tp.id), '') AS docs
        FROM training_programs tp
        WHERE tp.id IN (SELECT value FROM json_array_elements_text(CAST(@ids AS json)))
        ORDER BY tp.name`)
			).recordset
		: [];
	return renderPhuLuc4({
		facility_name: n.facility_name || f.name,
		facility_address: n.facility_address,
		facility_phone: n.facility_phone,
		head_name: n.head_name,
		notice_no: n.notice_no,
		notice_date: n.notice_date,
		place: f.place,
		programs: progs.map((p) => ({
			...p,
			documents: p.docs ? String(p.docs).split('; ').filter(Boolean) : [],
		})),
		lecturers_summary: n.lecturers_summary,
		capability: n.capability,
		management: n.management,
		signer_title: f.signerTitle,
	});
};

module.exports = {
	list,
	getById,
	create,
	update,
	remove,
	saveFile,
	renderPdf,
	lecturerSuggestion,
	RECIPIENTS,
};
