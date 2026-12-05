// Xóa giấy tờ + ẩn danh bản khai của 1 lượt đăng ký khóa đào tạo KHÔNG được nhận học (Luật Bảo vệ
// dữ liệu cá nhân 91/2025/QH15: không giữ dữ liệu quá thời gian cần cho mục đích đã thông báo).
// Hai nơi gọi:
//   - registrationRetentionJob: hồ sơ bị từ chối / khóa đã kết thúc quá số tháng cấu hình
//     (TRAINING_REGISTRATION_RETENTION_MONTHS);
//   - Phòng Đào tạo thực hiện yêu cầu xóa / rút lại sự đồng ý / rút đơn của người đăng ký
//     (trang Yêu cầu về dữ liệu cá nhân).
//
// Làm gì (1 transaction, file trên đĩa xóa sau khi commit):
//   - lượt còn chờ (pending / waitlisted) ⇒ chuyển 'rejected' kèm ghi chú lý do;
//   - giấy tờ: file nội viện (training_files 'course_registration') xóa hết; giấy tờ ngoại viện
//     (trainee_documents) xóa khi không đơn nào khác dùng và học viên không còn lượt ghi danh nào
//     đang chờ / đã nhận — còn thì giữ vì thuộc hồ sơ học viên đang dùng;
//   - bản khai (snapshot), email, thông tin xuất hóa đơn, họ tên ký, IP / thiết bị, bản ghi xác
//     nhận đầy đủ ⇒ xóa; GIỮ mã đăng ký, khóa, ngày, consent_hash (chứng minh đã từng có bản ghi);
//   - lịch sử tự sửa: xóa nội dung, giữ mã băm chuỗi; kết quả tự kiểm tra file: xóa;
//   - yêu cầu về dữ liệu: giữ (sổ theo dõi việc phản hồi), xóa IP / thiết bị;
//   - câu trả lời các trường tùy chỉnh của form (form_custom_values 'course_registration'): xóa;
//   - hồ sơ học viên (trainees) DO CHÍNH đơn này sinh ra (anonymizeTraineeTx): xóa thông tin cá
//     nhân + giấy tờ còn lại, ẩn khỏi danh sách, gỡ person; hồ sơ có sẵn / còn dùng ở chỗ khác giữ.
// Lượt đã được nhận học (approved) KHÔNG ẩn danh ở đây: thuộc hồ sơ đào tạo phải lưu theo quy định.
const { getPool, sql, nowSql, withActorTransaction } = require('../../../config/db');
const { httpError } = require('../../../utils/httpError');
const { removeUploadedFile } = require('../../../utils/uploadPaths');
const { broadcast } = require('../../events/eventService');
const formCustomValueService = require('../../forms/formCustomValueService');
const personService = require('../../persons/personService');
const trainingFileService = require('../trainingFileService');
const traineeService = require('../trainees/traineeService');
const { DOSSIER_ENTITY } = require('./courseRegistrationService');

const FORM_KEY = 'course_registration';
// File hồ sơ mồ côi (lượt ghi danh đã bị xóa) phải cũ hơn ngần này mới dọn — tránh đụng file
// vừa lưu của đơn đang ghi dở
const ORPHAN_MIN_AGE_HOURS = 24;

const ANONYMIZED_SNAPSHOT = JSON.stringify({ anonymized: true });
const ACTIVE_STATUSES = "('pending', 'approved', 'waitlisted')";
const NOTE_MAX = 500;

/**
 * @param {any} tx
 * @param {string} enrollmentId
 */
const lockRow = async (tx, enrollmentId) => {
	const r = await tx.request().input('id', sql.VarChar(20), enrollmentId).query(`
			SELECT r.enrollment_id, r.source, r.anonymized_at, e.status, e.trainee_id
			FROM course_registrations r
			JOIN course_enrollments e ON e.id = r.enrollment_id
			WHERE r.enrollment_id = @id
			FOR UPDATE OF r, e`);
	return r.recordset[0] ?? null;
};

/** Giấy tờ ngoại viện còn dùng ở chỗ khác (đơn khác, hoặc học viên còn lượt ghi danh đang hiệu lực)? */
const documentStillUsed = async (tx, docId, enrollmentId, traineeId) => {
	const r = await tx
		.request()
		.input('doc', sql.VarChar(20), docId)
		.input('id', sql.VarChar(20), enrollmentId)
		.input('trainee', sql.VarChar(20), traineeId).query(`
			SELECT
				EXISTS (SELECT 1 FROM course_registration_files
				        WHERE trainee_document_id = @doc AND enrollment_id <> @id) AS other_registration,
				EXISTS (SELECT 1 FROM course_enrollments
				        WHERE trainee_id = @trainee AND id <> @id AND status IN ${ACTIVE_STATUSES}) AS active_trainee`);
	const row = r.recordset[0] ?? {};
	return !!row.other_registration || !!row.active_trainee;
};

/**
 * Mọi file hồ sơ của lượt trong training_files (giấy tờ nội viện, tờ trình, đơn đã ký, PDF hồ sơ
 * cũ — kể cả bản đã thay): đánh dấu xóa + xóa tên file gốc (có thể chứa họ tên / số CCCD).
 * Dùng cả khi XÓA lượt ghi danh (courseEnrollmentService.removeEnrollment): course_registrations
 * xóa theo khóa ngoại nhưng training_files thì không. Trả đường dẫn file cần xóa khỏi đĩa SAU commit.
 * @param {any} tx
 * @param {string} enrollmentId
 * @param {string | null} actorId
 * @returns {Promise<string[]>}
 */
const removeDossierFilesTx = async (tx, enrollmentId, actorId) => {
	const urls = [];
	const own = await tx
		.request()
		.input('entity', sql.VarChar(30), DOSSIER_ENTITY)
		.input('id', sql.VarChar(20), enrollmentId)
		.query(
			"SELECT id FROM training_files WHERE entity_type = @entity AND entity_id = @id AND is_deleted = 'false'",
		);
	for (const f of own.recordset) urls.push(await trainingFileService.softDelete(f.id, actorId, tx));
	await tx
		.request()
		.input('entity', sql.VarChar(30), DOSSIER_ENTITY)
		.input('id', sql.VarChar(20), enrollmentId)
		.query(
			"UPDATE training_files SET file_name = 'da-xoa' WHERE entity_type = @entity AND entity_id = @id AND file_name <> 'da-xoa'",
		);
	return urls.filter((u) => typeof u === 'string');
};

/**
 * Hồ sơ học viên do chính luồng đăng ký công khai sinh ra cho đơn này (created_by NULL — xem
 * personSources.anonymousWhenNoCreator), chưa có tài khoản, không có lượt ghi danh nào khác ⇒
 * xóa giấy tờ còn lại + thông tin cá nhân, ẩn khỏi danh sách. Hồ sơ có sẵn / đang học thì giữ.
 * full_name để RỖNG (cột NOT NULL): job gắn person (syncPending) bỏ qua dòng tên rỗng — đặt
 * "Đã ẩn danh" thì job sẽ gắn mọi hồ sơ ẩn danh vào chung 1 person.
 * @returns {Promise<{ traineeId: string, personId: string | null, urls: string[] } | null>}
 */
const anonymizeTraineeTx = async (tx, reg, actorId) => {
	if (reg.source !== 'external' || !reg.trainee_id) return null;
	const r = await tx
		.request()
		.input('trainee', sql.VarChar(20), reg.trainee_id)
		.input('id', sql.VarChar(20), reg.enrollment_id).query(`
			SELECT t.id, t.person_id, t.avatar_url
			FROM trainees t
			WHERE t.id = @trainee
			  AND t.created_by IS NULL AND t.user_id IS NULL AND t.staff_user_id IS NULL
			  AND NOT EXISTS (SELECT 1 FROM course_enrollments e WHERE e.trainee_id = t.id AND e.id <> @id)
			FOR UPDATE`);
	const t = r.recordset[0];
	if (!t) return null;
	const urls = [];
	const docs = await tx
		.request()
		.input('trainee', sql.VarChar(20), t.id)
		.query('SELECT id FROM trainee_documents WHERE trainee_id = @trainee');
	for (const d of docs.recordset) {
		const { fileUrl } = await traineeService.removeDocumentTx(tx, d.id, actorId);
		if (fileUrl) urls.push(fileUrl);
	}
	if (t.avatar_url) urls.push(t.avatar_url);
	await tx
		.request()
		.input('trainee', sql.VarChar(20), t.id)
		.input('actor', sql.VarChar(20), actorId).query(`
			UPDATE trainees
			SET full_name = '', dob = NULL, gender = NULL, ethnicity = NULL, national_id = NULL,
			    national_id_issued_date = NULL, national_id_issued_place = NULL, phone = NULL, email = NULL,
			    address = NULL, permanent_address = NULL, birth_province = NULL, avatar_url = NULL,
			    graduated_school = NULL, graduated_year = NULL, graduated_date = NULL,
			    degree_number = NULL, degree_registry_number = NULL, degree_issued_date = NULL,
			    qualification = NULL, workplace = NULL, position = NULL, notes = NULL, legacy_code = NULL,
			    person_id = NULL, is_active = 'false', hidden_at = COALESCE(hidden_at, ${nowSql}),
			    updated_at = ${nowSql}, updated_by = @actor
			WHERE id = @trainee`);
	return { traineeId: t.id, personId: t.person_id ?? null, urls };
};

/** Xóa giấy tờ của lượt ⇒ danh sách đường dẫn file cần xóa khỏi đĩa sau commit */
const removeFiles = async (tx, reg, actorId) => {
	const urls = [];
	let kept = 0;
	const files = await tx
		.request()
		.input('id', sql.VarChar(20), reg.enrollment_id)
		.query(
			'SELECT kind, file_id, trainee_document_id FROM course_registration_files WHERE enrollment_id = @id',
		);
	for (const f of files.recordset) {
		if (!f.trainee_document_id) continue; // file nội viện — xóa cả thư mục lượt ở dưới
		if (await documentStillUsed(tx, f.trainee_document_id, reg.enrollment_id, reg.trainee_id)) {
			kept++;
			continue;
		}
		const { fileUrl } = await traineeService.removeDocumentTx(tx, f.trainee_document_id, actorId);
		if (fileUrl) urls.push(fileUrl);
	}
	urls.push(...(await removeDossierFilesTx(tx, reg.enrollment_id, actorId)));
	for (const table of ['registration_file_checks', 'course_registration_files'])
		await tx
			.request()
			.input('id', sql.VarChar(20), reg.enrollment_id)
			.query(`DELETE FROM ${table} WHERE enrollment_id = @id`);
	return { urls: urls.filter((u) => typeof u === 'string'), kept };
};

/**
 * @param {string} enrollmentId
 * @param {{ actorId?: string | null, reason: string }} opts
 *   reason: ghi vào ghi chú lượt ghi danh khi chuyển lượt đang chờ sang từ chối
 * @returns {Promise<{ anonymized: boolean, already?: boolean, files_removed: number, documents_kept: number }>}
 */
const anonymize = async (enrollmentId, { actorId = null, reason }) => {
	let urls = [];
	/** @type {{ traineeId: string, personId: string | null, urls: string[] } | null} */
	let trainee = null;
	const result = await withActorTransaction(actorId, async (tx) => {
		const reg = await lockRow(tx, enrollmentId);
		if (!reg) throw httpError(404, 'Không tìm thấy bản đăng ký.');
		if (reg.anonymized_at)
			return { anonymized: false, already: true, files_removed: 0, documents_kept: 0 };
		if (reg.status === 'approved')
			throw httpError(
				409,
				'Đơn đã được nhận học — hồ sơ thuộc hồ sơ đào tạo phải lưu theo quy định, không ẩn danh được. Muốn xóa, hủy ghi danh trước.',
			);
		if (reg.status !== 'rejected')
			await tx
				.request()
				.input('id', sql.VarChar(20), enrollmentId)
				.input('actor', sql.VarChar(20), actorId)
				.input('note', sql.NVarChar(NOTE_MAX), String(reason).slice(0, NOTE_MAX)).query(`
					UPDATE course_enrollments
					SET status = 'rejected', decided_by = @actor, decided_at = ${nowSql}, note = @note,
					    updated_at = ${nowSql}, updated_by = @actor
					WHERE id = @id`);

		const files = await removeFiles(tx, reg, actorId);
		urls = files.urls;

		await tx
			.request()
			.input('id', sql.VarChar(20), enrollmentId)
			.input('snapshot', sql.NVarChar(sql.MAX), ANONYMIZED_SNAPSHOT)
			.input('actor', sql.VarChar(20), actorId).query(`
				UPDATE course_registrations
				SET snapshot = @snapshot, verified_email = NULL,
				    invoice_org_name = NULL, invoice_org_address = NULL, invoice_tax_code = NULL,
				    invoice_budget_code = NULL, invoice_email = NULL,
				    signature_name = NULL, consent_ip = NULL, consent_user_agent = NULL, consent_record = NULL,
				    staff_number = NULL, dossier_file_id = NULL,
				    anonymized_at = ${nowSql}, updated_at = ${nowSql}, updated_by = @actor
				WHERE enrollment_id = @id`);
		await tx
			.request()
			.input('id', sql.VarChar(20), enrollmentId)
			.input('record', sql.NVarChar(sql.MAX), ANONYMIZED_SNAPSHOT).query(`
				UPDATE course_registration_amendments
				SET changes = '[]', reason = '', signature_name = '', consent_ip = NULL,
				    consent_user_agent = NULL, consent_record = @record
				WHERE enrollment_id = @id`);
		await tx
			.request()
			.input('id', sql.VarChar(20), enrollmentId)
			.query(
				'UPDATE registration_data_requests SET request_ip = NULL, request_user_agent = NULL WHERE enrollment_id = @id',
			);
		await formCustomValueService.remove(FORM_KEY, enrollmentId, tx);
		trainee = await anonymizeTraineeTx(tx, reg, actorId);
		if (trainee) urls.push(...trainee.urls);
		return {
			anonymized: true,
			files_removed: urls.length,
			documents_kept: files.kept,
			trainee_anonymized: !!trainee,
		};
	});
	for (const url of urls) removeUploadedFile(url);
	// Gỡ person của hồ sơ học viên vừa ẩn danh (không còn gì trỏ tới thì xóa) — không bao giờ ném lỗi
	if (trainee) await personService.releasePerson('trainees', trainee.traineeId, trainee.personId);
	if (result.anonymized) {
		broadcast('update', { entity: 'course_enrollment' });
		broadcast('update', { entity: 'trainee_document' });
		if (trainee) broadcast('update', { entity: 'trainee' });
	}
	return result;
};

/**
 * File hồ sơ đăng ký mồ côi: lượt ghi danh đã bị xóa (trước khi removeEnrollment dọn file) ⇒
 * đánh dấu xóa + xóa file trên đĩa. Trả số file đã dọn.
 * @param {number} limit
 */
const purgeOrphanDossierFiles = async (limit) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('entity', sql.VarChar(30), DOSSIER_ENTITY)
		.input('hours', sql.Int, ORPHAN_MIN_AGE_HOURS)
		.input('limit', sql.Int, limit).query(`
			SELECT DISTINCT f.entity_id
			FROM training_files f
			WHERE f.entity_type = @entity AND f.is_deleted = 'false'
			  AND f.created_at < ${nowSql} - make_interval(hours => @hours)
			  AND NOT EXISTS (SELECT 1 FROM course_enrollments e WHERE e.id = f.entity_id)
			ORDER BY f.entity_id
			OFFSET 0 ROWS FETCH NEXT @limit ROWS ONLY`);
	let removed = 0;
	for (const { entity_id: enrollmentId } of r.recordset) {
		const urls = await withActorTransaction(null, (tx) =>
			removeDossierFilesTx(tx, enrollmentId, null),
		);
		for (const url of urls) removeUploadedFile(url);
		removed += urls.length;
	}
	return removed;
};

/**
 * Lượt hết hạn lưu:
 *   - bị từ chối trước `cutoff`;
 *   - còn chờ / danh sách chờ mà khóa đã KẾT THÚC trước `cutoffDate`. Ngày kết thúc: end_date,
 *     không có thì buổi học cuối (class_sessions), không có nữa thì ngày khai giảng. Khóa mở
 *     liên tục (is_rolling, GPHN) không có ngày kết thúc ⇒ đơn chờ / danh sách chờ vẫn đang xét,
 *     KHÔNG tự xóa (đúng câu chữ Thông báo: "khóa học đã kết thúc mà đơn chưa được duyệt");
 *   - còn chờ mà khóa đã HỦY trước `cutoff` (courses.cancelled_at — mốc hủy, không phải mốc
 *     sửa cuối).
 * Bỏ qua lượt còn yêu cầu về dữ liệu đang mở (để Phòng Đào tạo trả lời trước, vd yêu cầu bản sao).
 * failedJob: tên dòng job_execution_log đánh dấu lượt ẩn danh lỗi ⇒ lượt chưa từng lỗi lên trước,
 * lượt lỗi xếp sau theo lần lỗi cũ nhất — vài trăm lượt lỗi mãi không chặn được hàng đợi.
 * @param {Date} cutoff thời điểm thật
 * @param {string} cutoffDate YYYY-MM-DD (so với ngày kết thúc khóa)
 * @param {number} limit
 * @param {{ failedJob?: string }} [opts]
 * @returns {Promise<string[]>}
 */
const listExpired = async (cutoff, cutoffDate, limit, { failedJob } = {}) => {
	const pool = await getPool();
	const req = pool
		.request()
		.input('cutoff', sql.DateTime, cutoff)
		.input('cutoff_date', sql.Date, cutoffDate)
		.input('limit', sql.Int, limit);
	if (failedJob) req.input('failed_job', sql.VarChar(50), failedJob);
	const r = await req.query(`
			SELECT r.enrollment_id
			FROM course_registrations r
			JOIN course_enrollments e ON e.id = r.enrollment_id
			JOIN courses c ON c.id = e.course_id
			${
				failedJob
					? `LEFT JOIN job_execution_log f
			       ON f.job_name = @failed_job AND f.dedupe_key = r.enrollment_id`
					: ''
			}
			WHERE r.anonymized_at IS NULL
			  AND (
			    (e.status = 'rejected' AND COALESCE(e.decided_at, e.updated_at, e.registered_at) < @cutoff)
			    OR (e.status IN ('pending', 'waitlisted') AND c.is_rolling = 'false'
			        AND COALESCE(c.end_date,
			                     (SELECT MAX(s.session_date) FROM class_sessions s WHERE s.course_id = c.id),
			                     c.start_date) < @cutoff_date)
			    OR (e.status IN ('pending', 'waitlisted') AND c.status = 'cancelled'
			        AND COALESCE(c.cancelled_at, c.updated_at, c.created_at) < @cutoff)
			  )
			  AND NOT EXISTS (SELECT 1 FROM registration_data_requests q
			                  WHERE q.enrollment_id = r.enrollment_id AND q.status = 'open')
			ORDER BY ${failedJob ? 'f.run_at NULLS FIRST, ' : ''}r.created_at
			OFFSET 0 ROWS FETCH NEXT @limit ROWS ONLY`);
	return r.recordset.map((x) => x.enrollment_id);
};

module.exports = {
	anonymize,
	listExpired,
	purgeOrphanDossierFiles,
	removeDossierFilesTx,
	ANONYMIZED_SNAPSHOT,
};
