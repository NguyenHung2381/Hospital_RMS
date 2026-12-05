/**
 * certificatePrintService.js — in giấy chứng nhận khóa học theo mẫu Phụ lục II Thông tư
 * 32/2023/TT-BYT (Điều 4 khoản 1 điểm i): mọi học viên đã được cấp giấy (kể cả ngoài viện,
 * không có tài khoản), chỉ khóa đào tạo liên tục / chuyển giao (CLASS_TYPES — khóa thực hành
 * GPHN có giấy xác nhận riêng).
 * Số tiết = tiết LT + TH của chương trình; giờ tín chỉ = credit_hours của chương trình, chưa
 * khai thì số tiết × hệ số mục DT_KHOAHOC (1 tiết = 1 giờ, Phụ lục I mục 1.1) — cùng cách tính
 * với dòng CME tự cộng (courseCmeService.TRAINEE_SOURCE) để giấy và sổ CME khớp nhau.
 */
const fs = require('fs');
const path = require('path');
const { getPool, sql } = require('../../../config/db');
const { httpError } = require('../../../utils/httpError');
const { CLASS_TYPES } = require('./classTypes');
const { facilityInfo } = require('../../cme/cmeFacility');
const { UPLOADS_ROOT, uniqueFilename } = require('../../../utils/uploadPaths');
const trainingFileService = require('../trainingFileService');
const logger = require('../../../config/logger');

const TYPES_SQL = CLASS_TYPES.map((t) => `'${t}'`).join(', ');

const CERT_SQL = `
  SELECT cert.id, cert.cert_no, cert.issue_date, cert.status, e.course_id, sf.file_url AS signed_file_url,
         t.full_name, t.dob, t.gender,
         COALESCE(NULLIF(TRIM(t.workplace), ''), d.name) AS organization,
         c.name AS course_name, c.training_type_id, tp.name AS program_name,
         pd.name AS program_department,
         COALESCE(cp.start_date, c.start_date) AS from_date,
         COALESCE(cp.end_date, c.end_date) AS to_date,
         CASE WHEN tp.id IS NOT NULL
              THEN COALESCE(tp.theory_hours, 0) + COALESCE(tp.practice_hours, 0) END AS lessons,
         CAST(COALESCE(tp.credit_hours,
              (COALESCE(tp.theory_hours, 0) + COALESCE(tp.practice_hours, 0))
              * COALESCE((SELECT conversion_value FROM cme_credit_categories WHERE id = 'DT_KHOAHOC'), 1))
           AS DECIMAL(6, 2)) AS credits
  FROM certificates cert
  LEFT JOIN training_files sf ON sf.id = cert.file_id AND sf.is_deleted = 'false'
  JOIN course_enrollments e ON e.id = cert.enrollment_id
  JOIN courses c ON c.id = e.course_id
  JOIN trainees t ON t.id = e.trainee_id
  LEFT JOIN departments d ON d.id = t.department_id
  -- Khóa chỉ 1 chương trình ⇒ lượt ghi danh chưa chọn chương trình lấy chương trình đó
  LEFT JOIN course_programs cp ON cp.course_id = e.course_id AND cp.program_id = COALESCE(e.program_id,
    (SELECT CASE WHEN COUNT(DISTINCT program_id) = 1 THEN MIN(program_id) END
     FROM course_programs WHERE course_id = e.course_id))
    AND (cp.id = e.class_id OR (e.class_id IS NULL AND cp.class_no = 1))
  LEFT JOIN training_programs tp ON tp.id = COALESCE(e.program_id, cp.program_id)
  LEFT JOIN departments pd ON pd.id = tp.department_id`;

/** Dòng dữ liệu ⇒ dữ liệu mẫu Phụ lục II */
const toPhuLuc2 = (r, f) => ({
	cert_id: r.id,
	signed_file_url: r.signed_file_url ?? null,
	facility: f.name,
	cert_no: r.cert_no,
	gender: r.gender,
	full_name: r.full_name,
	dob: r.dob,
	organization: r.organization,
	form: `Khóa đào tạo, bồi dưỡng ngắn hạn "${r.course_name}"`,
	content: r.program_name || r.course_name,
	responsible: [f.name, r.program_department].filter(Boolean).join(' — '),
	from_date: r.from_date,
	to_date: r.to_date,
	lessons: r.lessons === null || r.lessons === undefined ? null : Number(r.lessons),
	credits: r.credits === null || r.credits === undefined ? null : Number(r.credits),
	place: f.place,
	issue_date: r.issue_date,
	signer_title: f.signerTitle,
	signer_name: f.signerName,
});

// Lý do 1 giấy không in được (null = in được)
const blockReason = (r) => {
	if (r.status === 'revoked') return 'giấy đã bị thu hồi';
	if (!CLASS_TYPES.includes(r.training_type_id))
		return 'khóa này không phải khóa đào tạo liên tục / chuyển giao kỹ thuật (giấy Phụ lục II chỉ dùng cho khóa cập nhật kiến thức y khoa liên tục)';
	if (!(Number(r.credits) > 0))
		return 'chương trình của học viên chưa khai số tiết hoặc giờ tín chỉ';
	return null;
};

/** 1 giấy theo mã — lỗi 404/409 nêu lý do. */
const certificateData = async (certId) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('id', sql.VarChar(20), certId)
		.query(`${CERT_SQL} WHERE cert.id = @id`);
	const row = r.recordset[0];
	if (!row) throw httpError(404, 'Không tìm thấy giấy chứng nhận.');
	const why = blockReason(row);
	if (why) throw httpError(409, `Không in được giấy ${row.cert_no}: ${why}.`);
	return toPhuLuc2(row, await facilityInfo());
};

/**
 * Các giấy còn hiệu lực của khóa (ids: chỉ những giấy này). Giấy không in được bị bỏ qua và
 * đếm vào `skipped` (kèm lý do) — không có giấy nào in được thì lỗi 409.
 * @param {string} courseId
 * @param {string[]} [ids]
 */
const courseCertificatesData = async (courseId, ids = []) => {
	const pool = await getPool();
	const req = pool.request().input('course_id', sql.VarChar(20), courseId);
	const list = [...new Set((ids || []).filter(Boolean).map(String))].slice(0, 2000);
	const inIds = list
		.map((id, i) => {
			req.input(`c${i}`, sql.VarChar(20), id);
			return `@c${i}`;
		})
		.join(',');
	const r = await req.query(`${CERT_SQL}
    WHERE e.course_id = @course_id AND c.training_type_id IN (${TYPES_SQL})
      ${list.length ? `AND cert.id IN (${inIds})` : ''}
    ORDER BY cert.cert_no`);
	const f = await facilityInfo();
	const certs = [];
	const skipped = [];
	for (const row of r.recordset) {
		const why = blockReason(row);
		if (why) skipped.push({ cert_no: row.cert_no, full_name: row.full_name, reason: why });
		else certs.push(toPhuLuc2(row, f));
	}
	if (!certs.length) {
		throw httpError(
			409,
			skipped.length
				? `Không có giấy nào in được: ${skipped[0].reason}${skipped.length > 1 ? ` (và ${skipped.length - 1} giấy khác)` : ''}.`
				: 'Khóa học chưa có giấy chứng nhận nào (hoặc không phải khóa đào tạo liên tục / chuyển giao kỹ thuật).',
		);
	}
	return { certs, skipped };
};

/**
 * Lưu bản giấy đã ký số vào certificates.file_id (TT 32 Điều 9 khoản 4 — lưu giấy đã cấp); bản
 * ký trước đó (nếu có) bị thay. Không chặn việc in: lỗi chỉ ghi log.
 * @param {{ cert_id: string, cert_no: string }} cert
 * @param {Buffer} pdf
 * @param {string} actorId
 */
const keepSignedCopy = async (cert, pdf, actorId) => {
	try {
		const filename = uniqueFilename(`${cert.cert_no}.pdf`);
		const dir = path.join(UPLOADS_ROOT, 'training', 'course_certificate', cert.cert_id);
		await fs.promises.mkdir(dir, { recursive: true });
		await fs.promises.writeFile(path.join(dir, filename), pdf);
		const saved = await trainingFileService.saveUploadedFile(
			'course_certificate',
			cert.cert_id,
			{
				filename,
				originalname: `${cert.cert_no}.pdf`,
				mimetype: 'application/pdf',
				size: pdf.length,
			},
			actorId,
		);
		const pool = await getPool();
		const r = await pool
			.request()
			.input('id', sql.VarChar(20), cert.cert_id)
			.query('SELECT file_id FROM certificates WHERE id = @id');
		const old = r.recordset[0]?.file_id;
		await pool
			.request()
			.input('id', sql.VarChar(20), cert.cert_id)
			.input('file_id', sql.VarChar(20), saved.id)
			.query('UPDATE certificates SET file_id = @file_id WHERE id = @id');
		if (old && old !== saved.id) await trainingFileService.softDelete(old, actorId);
	} catch (err) {
		logger.error({ err, certId: cert.cert_id }, 'Không lưu được bản giấy chứng nhận đã ký');
	}
};

module.exports = {
	certificateData,
	courseCertificatesData,
	keepSignedCopy,
	_test: { toPhuLuc2, blockReason, CERT_SQL },
};
