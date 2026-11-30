const { getPool, sql, queryBatch } = require('../../../config/db');
const { randomId } = require('../../../utils/idGenerator');
const { broadcast } = require('../../events/eventService');
const trainingFileService = require('../trainingFileService');
const { assertHttpUrl } = require('../../../utils/safeUrl');
const { httpError } = require('../../../utils/httpError');
const logger = require('../../../config/logger');

// ─── Tài liệu của chương trình đào tạo (program_documents) ──────────────────
// Tài liệu học tập gán 1 lần ở chương trình; mọi khóa học áp dụng chương trình
// (course_programs) dùng lại, không tải lại cho từng khóa — xem
// 2027-01-28_tai_lieu_theo_chuong_trinh. source_type 'file' (upload, kể cả video)
// hoặc 'link' (URL ngoài). Tài liệu bài học cũ được chuyển sang đây theo chương
// trình nên 1 file có thể có nhiều dòng (mỗi chương trình 1 dòng) — xóa file chỉ khi
// không còn dòng nào trỏ tới.

const DOC_COLUMNS = `d.id, d.program_id, d.title, d.is_public, d.download_count, d.created_at,
           d.source_type, d.external_url,
           f.file_name, f.file_url, f.mime_type, f.file_size`;

const listProgramDocuments = async (programId) => {
	const pool = await getPool();
	const r = await pool.request().input('program_id', sql.VarChar(20), programId).query(`
    SELECT ${DOC_COLUMNS}
    FROM program_documents d
    LEFT JOIN training_files f ON f.id = d.file_id AND f.is_deleted = 'false'
    WHERE d.program_id = @program_id
    ORDER BY d.created_at DESC
  `);
	return r.recordset;
};

/**
 * Tài liệu của mọi chương trình mà khóa học áp dụng (kèm program_name) — tab "Tài liệu"
 * của khóa. programId: chỉ lấy của 1 chương trình (đang chọn chương trình ở khóa).
 */
const listCourseProgramDocuments = async (courseId, programId = null) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('course_id', sql.VarChar(20), courseId)
		.input('program_id', sql.VarChar(20), programId || null).query(`
    SELECT ${DOC_COLUMNS}, tp.name AS program_name
    FROM course_programs cp
    JOIN training_programs tp ON tp.id = cp.program_id
    JOIN program_documents d ON d.program_id = cp.program_id
    LEFT JOIN training_files f ON f.id = d.file_id AND f.is_deleted = 'false'
    WHERE cp.course_id = @course_id AND cp.class_no = 1
      AND (CAST(@program_id AS VARCHAR(20)) IS NULL OR cp.program_id = @program_id)
    ORDER BY tp.name, d.created_at DESC
  `);
	return r.recordset;
};

const addProgramDocument = async (programId, data, file, actorId) => {
	const pool = await getPool();
	const exists = await pool
		.request()
		.input('id', sql.VarChar(20), programId)
		.query('SELECT 1 AS ok FROM training_programs WHERE id = @id');
	if (!exists.recordset[0]) throw httpError(404, 'Không tìm thấy chương trình đào tạo.');
	const sourceType = data.source_type === 'link' ? 'link' : 'file';
	const externalUrl = sourceType === 'link' ? assertHttpUrl(data.external_url, 'Liên kết') : null;
	let fileId = null;
	if (sourceType === 'file') {
		const savedFile = await trainingFileService.saveUploadedFile(
			'program_document',
			programId,
			file,
			actorId,
		);
		fileId = savedFile.id;
	}
	const newId = randomId('PD', 18);
	// Tệp lưu trước, dòng tài liệu ghi sau: dòng tài liệu lỗi thì gỡ luôn tệp vừa lưu — không để
	// bản ghi tệp mồ côi mà người dùng (chưa thấy tài liệu) tải lên lần nữa thành 2 bản
	try {
		await pool
			.request()
			.input('new_id', sql.VarChar(20), newId)
			.input('program_id', sql.VarChar(20), programId)
			.input(
				'title',
				sql.NVarChar(255),
				(data.title || '').trim() ||
					(file ? trainingFileService.decodeOriginalName(file.originalname) : 'Liên kết'),
			)
			.input('source_type', sql.VarChar(10), sourceType)
			.input('file_id', sql.VarChar(20), fileId)
			.input('external_url', sql.NVarChar(500), externalUrl)
			.input('is_public', sql.Bit, data.is_public === 'false' || data.is_public === false ? 0 : 1)
			.input('actor_id', sql.VarChar(20), actorId).query(`
	      INSERT INTO program_documents (id, program_id, title, source_type, file_id, external_url, is_public, created_by)
	      VALUES (@new_id, @program_id, @title, @source_type, @file_id, @external_url, @is_public, @actor_id)
		`);
	} catch (err) {
		if (fileId)
			await trainingFileService
				.softDelete(fileId, actorId)
				.catch((e) =>
					logger.warn(
						`[program_document] không gỡ được tệp ${fileId} sau lỗi ghi tài liệu — ${e?.message ?? e}`,
					),
				);
		throw err;
	}
	broadcast('update', { entity: 'program_document' });
	return { id: newId };
};

// Xóa file của các dòng vừa xóa khi không còn tài liệu chương trình nào khác trỏ tới.
const releaseFiles = async (fileIds, actorId) => {
	const ids = [...new Set(fileIds.filter(Boolean))];
	if (!ids.length) return;
	const pool = await getPool();
	for (const fileId of ids) {
		const still = await pool
			.request()
			.input('file_id', sql.VarChar(20), fileId)
			.query('SELECT 1 AS ok FROM program_documents WHERE file_id = @file_id');
		if (!still.recordset[0]) await trainingFileService.softDelete(fileId, actorId);
	}
};

const removeProgramDocument = async (docId, actorId) => {
	const pool = await getPool();
	const doc = await pool
		.request()
		.input('id', sql.VarChar(20), docId)
		.query('SELECT file_id FROM program_documents WHERE id = @id');
	if (!doc.recordset[0]) return;
	await pool
		.request()
		.input('id', sql.VarChar(20), docId)
		.query('DELETE FROM program_documents WHERE id = @id');
	await releaseFiles([doc.recordset[0].file_id], actorId);
	broadcast('update', { entity: 'program_document' });
};

// File của chương trình sắp xóa (dòng tài liệu tự xóa theo FK ON DELETE CASCADE) —
// trainingProgramService.remove lấy trước rồi gọi releaseFiles sau khi xóa xong.
const listProgramFileIds = async (programId) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('program_id', sql.VarChar(20), programId)
		.query(
			'SELECT file_id FROM program_documents WHERE program_id = @program_id AND file_id IS NOT NULL',
		);
	return r.recordset.map((x) => x.file_id);
};

const incrementProgramDocumentDownload = async (docId) => {
	const pool = await getPool();
	const result = await queryBatch(pool.request().input('id', sql.VarChar(20), docId), [
		'UPDATE program_documents SET download_count = download_count + 1 WHERE id = @id',
		'SELECT download_count FROM program_documents WHERE id = @id',
	]);
	if (!result.recordset[0]) throw httpError(404, 'Không tìm thấy tài liệu.');
	return { download_count: result.recordset[0].download_count };
};

module.exports = {
	listProgramDocuments,
	listCourseProgramDocuments,
	addProgramDocument,
	removeProgramDocument,
	listProgramFileIds,
	releaseFiles,
	incrementProgramDocumentDownload,
};
