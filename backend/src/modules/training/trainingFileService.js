const { getPool, sql, nowSql } = require('../../config/db');
const { randomId } = require('../../utils/idGenerator');
const { removeUploadedFile } = require('../../utils/uploadPaths');
const fileCrypto = require('../../utils/fileCrypto');

// multer/busboy đọc tên file từ header multipart bằng latin1 theo mặc định,
// nên tên có dấu (UTF-8) bị lỗi (mojibake) nếu không giải mã lại — cùng lỗi
// và cùng cách sửa đã áp dụng cho NCKH (xem fileController.js,
// councilProgressController.js).
const decodeOriginalName = (name) => Buffer.from(name, 'latin1').toString('utf8');

// Ghi 1 dòng training_files từ file multer đã lưu lên đĩa — dùng chung cho
// hồ sơ học viên, tài liệu/bài kiểm tra khóa học, file chứng chỉ.
// tx: ghi trong transaction của người gọi (cùng lúc với dòng tham chiếu file, vd
// trainee_documents) — lỗi thì cả hai cùng rollback, người gọi tự dọn file trên đĩa.
const saveUploadedFile = async (entityType, entityId, file, actorId, tx = null) => {
	// Giấy tờ cá nhân (hồ sơ đăng ký, hồ sơ học viên) lưu mã hóa — utils/fileCrypto.js.
	// file_size giữ kích thước gốc (giao diện hiển thị).
	if (fileCrypto.ENCRYPTED_ENTITIES.has(entityType) && file.path)
		await fileCrypto.encryptFile(file.path);
	const runner = tx ?? (await getPool());
	const relativeUrl = `/uploads/training/${entityType}/${entityId}/${file.filename}`;
	const newId = randomId('TF', 18);
	await runner
		.request()
		.input('entity_type', sql.VarChar(30), entityType)
		.input('entity_id', sql.VarChar(20), entityId)
		.input('file_name', sql.NVarChar(255), decodeOriginalName(file.originalname))
		.input('file_url', sql.NVarChar(500), relativeUrl)
		.input('mime_type', sql.VarChar(150), file.mimetype || null)
		.input('file_size', sql.BigInt, file.size || null)
		.input('actor_id', sql.VarChar(20), actorId)
		.input('new_id', sql.VarChar(20), newId).query(`
      INSERT INTO training_files (id, entity_type, entity_id, file_name, file_url, mime_type, file_size, created_by)
      VALUES (@new_id, @entity_type, @entity_id, @file_name, @file_url, @mime_type, @file_size, @actor_id)
    `);
	const r = await runner
		.request()
		.input('id', sql.VarChar(20), newId)
		.query('SELECT * FROM training_files WHERE id = @id');
	return r.recordset[0];
};

const getById = async (fileId, tx = null) => {
	const runner = tx ?? (await getPool());
	const r = await runner
		.request()
		.input('id', sql.VarChar(20), fileId)
		.query("SELECT * FROM training_files WHERE id = @id AND is_deleted = 'false'");
	return r.recordset[0] || null;
};

// Soft-delete trong DB + xóa file vật lý (bỏ qua lỗi nếu file không tồn tại).
// Trả file_url của file vừa đánh dấu xóa (null: không có / đã xóa trước đó).
// tx: chỉ đánh dấu xóa trong transaction đó, KHÔNG xóa file vật lý — người gọi gọi
// removeUploadedFile(url) sau khi commit (rollback thì file vẫn còn nguyên).
const softDelete = async (fileId, actorId, tx = null) => {
	const runner = tx ?? (await getPool());
	const file = await getById(fileId, tx);
	if (!file) return null;
	await runner
		.request()
		.input('id', sql.VarChar(20), fileId)
		.input('actor_id', sql.VarChar(20), actorId || null)
		.query(
			`UPDATE training_files SET is_deleted = 'true', updated_at = ${nowSql}, updated_by = @actor_id WHERE id = @id`,
		);
	if (!tx) removeUploadedFile(file.file_url);
	return file.file_url;
};

module.exports = { saveUploadedFile, getById, softDelete, decodeOriginalName };
