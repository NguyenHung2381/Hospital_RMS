const { getPool, sql, nowSql, withActorTransaction } = require('../../../config/db');
const { broadcast } = require('../../events/eventService');
const trainingFileService = require('../trainingFileService');
const { assertHttpUrl } = require('../../../utils/safeUrl');
const { httpError } = require('../../../utils/httpError');
const { removeUploadedFile } = require('../../../utils/uploadPaths');

// ─── Nhóm lớp Zalo theo LỚP của chương trình trong khóa (course_programs) ────────────────
// Khóa ĐTLT / CTCV: mỗi chương trình của khóa là 1 lớp (mở thêm lớp thì mỗi lớp 1 dòng) và mỗi
// lớp có nhóm Zalo riêng — cán bộ dán link (zalo_group_url) và tải ảnh QR (zalo_qr_file_id →
// training_files, thư mục training/class_zalo_qr/<mã khóa>) ở thanh lớp của tab Học viên. Xem
// 2027-02-13_nhom_zalo_chuong_trinh. Học viên đã được duyệt thấy nhóm của lớp mình ở trang khóa
// học (portalService.getMyCourse).

const FILE_ENTITY = 'class_zalo_qr';
const URL_MAX = 500;

const isTrue = (v) => v === true || v === 'true' || v === '1';

// '' / null ⇒ bỏ link; undefined ⇒ giữ nguyên; còn lại phải là http(s).
const normalizeUrl = (value) => {
	if (value === undefined) return undefined;
	const raw = String(value ?? '').trim();
	if (!raw) return null;
	const href = assertHttpUrl(raw, 'Link nhóm Zalo');
	if (href.length > URL_MAX) throw httpError(400, `Link nhóm Zalo tối đa ${URL_MAX} ký tự`);
	return href;
};

/** Nhóm Zalo hiện tại của 1 lớp; null nếu lớp không thuộc khóa. */
const getZaloGroup = async (courseId, classId) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('course_id', sql.VarChar(20), courseId)
		.input('class_id', sql.VarChar(20), classId).query(`
    SELECT cp.zalo_group_url, f.file_url, f.file_name
    FROM course_programs cp
    LEFT JOIN training_files f ON f.id = cp.zalo_qr_file_id AND f.is_deleted = 'false'
    WHERE cp.id = @class_id AND cp.course_id = @course_id
  `);
	const row = r.recordset[0];
	if (!row) return null;
	return {
		zalo_group_url: row.zalo_group_url ?? null,
		zalo_qr: row.file_url ? { file_url: row.file_url, file_name: row.file_name } : null,
	};
};

/**
 * Link nhóm Zalo hiện cho người VỪA gửi đăng ký trên form công khai (2026-12-15): nhóm của lớp 1
 * của chương trình đã chọn — đơn mới chưa được xếp lớp, lớp 1 là lớp nhận đăng ký (form tạo khóa
 * cũng chỉ nhập link cho lớp 1). Được duyệt vào lớp khác thì thư trúng tuyển gửi nhóm đúng lớp.
 * @param {string} courseId
 * @param {string | null | undefined} programId
 * @returns {Promise<string | null>}
 */
const getRegistrationZaloUrl = async (courseId, programId) => {
	if (!courseId || !programId) return null;
	const pool = await getPool();
	const r = await pool
		.request()
		.input('course_id', sql.VarChar(20), courseId)
		.input('program_id', sql.VarChar(20), programId).query(`
    SELECT zalo_group_url FROM course_programs
    WHERE course_id = @course_id AND program_id = @program_id AND class_no = 1
  `);
	return r.recordset[0]?.zalo_group_url || null;
};

/**
 * Lưu nhóm Zalo của 1 lớp: data.zalo_group_url ('' = bỏ link, không gửi = giữ), file = ảnh QR
 * mới (thay ảnh cũ), data.remove_qr = bỏ ảnh QR. Ảnh mới + câu UPDATE chung 1 transaction; ảnh
 * cũ chỉ xóa khỏi đĩa sau khi commit, lỗi thì xóa ảnh mới vừa tải lên.
 * @param {string} courseId
 * @param {string} classId course_programs.id
 * @param {{ zalo_group_url?: string | null, remove_qr?: string | boolean }} data
 * @param {any} file multer file (đã lưu đĩa) hoặc null
 * @param {string} actorId
 */
const setZaloGroup = async (courseId, classId, data, file, actorId) => {
	const uploadedUrl = file ? `/uploads/training/${FILE_ENTITY}/${courseId}/${file.filename}` : null;
	let oldFileUrl;
	try {
		const url = normalizeUrl(data?.zalo_group_url);
		const removeQr = !file && isTrue(data?.remove_qr);
		oldFileUrl = await withActorTransaction(actorId, async (tx) => {
			const cur = (
				await tx
					.request()
					.input('course_id', sql.VarChar(20), courseId)
					.input('class_id', sql.VarChar(20), classId)
					.query(
						'SELECT zalo_qr_file_id FROM course_programs WHERE id = @class_id AND course_id = @course_id FOR UPDATE',
					)
			).recordset[0];
			if (!cur) throw httpError(404, 'Không tìm thấy lớp của khóa học.');

			let qrId = cur.zalo_qr_file_id ?? null;
			if (file)
				qrId = (
					await trainingFileService.saveUploadedFile(FILE_ENTITY, courseId, file, actorId, tx)
				).id;
			else if (removeQr) qrId = null;

			const sets = [`updated_at = ${nowSql}`, 'updated_by = @actor_id', 'zalo_qr_file_id = @qr_id'];
			const req = tx
				.request()
				.input('class_id', sql.VarChar(20), classId)
				.input('actor_id', sql.VarChar(20), actorId)
				.input('qr_id', sql.VarChar(20), qrId);
			if (url !== undefined) {
				sets.push('zalo_group_url = @url');
				req.input('url', sql.NVarChar(URL_MAX), url);
			}
			await req.query(`UPDATE course_programs SET ${sets.join(', ')} WHERE id = @class_id`);

			// Ảnh cũ bị thay / bỏ: đánh dấu xóa trong transaction, xóa file trên đĩa sau commit
			if (cur.zalo_qr_file_id && cur.zalo_qr_file_id !== qrId)
				return trainingFileService.softDelete(cur.zalo_qr_file_id, actorId, tx);
			return null;
		});
	} catch (err) {
		if (uploadedUrl) removeUploadedFile(uploadedUrl);
		throw err;
	}
	if (oldFileUrl) removeUploadedFile(oldFileUrl);
	broadcast('update', { entity: 'course' });
	return getZaloGroup(courseId, classId);
};

/**
 * Lớp sắp bị xóa (xóa lớp mở thêm, gỡ chương trình khỏi khóa): đánh dấu xóa ảnh QR của các lớp
 * đó trong transaction `tx` của người gọi, TRƯỚC câu DELETE course_programs. Trả đường dẫn file
 * để người gọi xóa khỏi đĩa sau khi commit (removeUploadedFile).
 * @param {any} tx
 * @param {string[]} classIds
 * @param {string} actorId
 * @returns {Promise<string[]>}
 */
const releaseClassQrFiles = async (tx, classIds, actorId) => {
	if (!classIds.length) return [];
	const urls = [];
	for (const classId of classIds) {
		const row = (
			await tx
				.request()
				.input('class_id', sql.VarChar(20), classId)
				.query('SELECT zalo_qr_file_id FROM course_programs WHERE id = @class_id')
		).recordset[0];
		if (!row?.zalo_qr_file_id) continue;
		const url = await trainingFileService.softDelete(row.zalo_qr_file_id, actorId, tx);
		if (url) urls.push(url);
	}
	return urls;
};

module.exports = {
	FILE_ENTITY,
	getZaloGroup,
	getRegistrationZaloUrl,
	setZaloGroup,
	normalizeUrl,
	releaseClassQrFiles,
};
