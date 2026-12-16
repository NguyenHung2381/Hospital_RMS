// Văn bản liên quan của hội thảo / hội nghị / tập huấn (bảng seminar_documents —
// 2027-03-18_van_ban_hoi_thao_tich_lam_bai.sql): số văn bản, trích yếu, ngày ban hành và
// 1 file đính kèm (training_files, entity_type seminar_document, thư mục theo mã sự kiện).
// Thêm / sửa gửi multipart: thông tin + file (tuỳ chọn) trong 1 lần; sửa gửi remove_file=1
// để bỏ file cũ mà không thay.
const {
	getPool,
	sql,
	actorRequest,
	updateReturning,
	deleteReturning,
	nowSql,
} = require('../../config/db');
const trainingFileService = require('../training/trainingFileService');
const { broadcast } = require('../events/eventService');
const { randomId } = require('../../utils/idGenerator');
const { badRequest, notFound } = require('../../utils/httpError');
const { toDate, toText } = require('../ethics/ethicsShared');

const FILE_TYPE = 'seminar_document';
// Chỉ loại mở xem được ngay trên trang (FileViewerModal: PDF, Word .docx, ảnh)
const DOCUMENT_FILE_EXTENSIONS = ['.pdf', '.docx', '.png', '.jpg', '.jpeg', '.webp'];

const SELECT = `
  SELECT d.id, d.seminar_id, d.doc_no, d.title, d.issue_date, d.created_at, d.updated_at,
         f.id AS file_id, f.file_name, f.file_url
  FROM seminar_documents d
  LEFT JOIN training_files f ON f.id = d.file_id AND f.is_deleted = 'false'`;
const ORDER = 'ORDER BY d.issue_date DESC NULLS LAST, d.created_at DESC, d.id';

// Tên khóa file_url: signUploadUrlsInJson chỉ ký link ở các khóa trong FILE_KEYS (utils/signedUpload.js)
const shape = ({ file_id, file_name, file_url, ...rest }) => ({
	...rest,
	file: file_id && file_url ? { id: file_id, file_name, file_url } : null,
});

/** Văn bản của 1 sự kiện (mới ban hành trước). q: pool hoặc tx. */
const list = async (seminarId, q = null) => {
	const runner = q ?? (await getPool());
	const r = await runner
		.request()
		.input('sid', sql.VarChar(20), seminarId)
		.query(`${SELECT} WHERE d.seminar_id = @sid ${ORDER}`);
	return r.recordset.map(shape);
};

const getOne = async (seminarId, docId) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('sid', sql.VarChar(20), seminarId)
		.input('id', sql.VarChar(20), docId)
		.query(`${SELECT} WHERE d.seminar_id = @sid AND d.id = @id`);
	return r.recordset[0] ? shape(r.recordset[0]) : null;
};

const seminarExists = async (seminarId) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('id', sql.VarChar(20), seminarId)
		.query('SELECT 1 AS ok FROM seminars WHERE id = @id');
	return r.recordset.length > 0;
};

const clean = (data) => {
	const v = {
		doc_no: toText(data.doc_no, 'Số văn bản', 100),
		title: toText(data.title, 'Trích yếu', 500),
		issue_date: toDate(data.issue_date, 'Ngày ban hành'),
	};
	if (!v.doc_no) throw badRequest('Vui lòng nhập số văn bản');
	return v;
};

const saveFile = (seminarId, file, actorId) =>
	file ? trainingFileService.saveUploadedFile(FILE_TYPE, seminarId, file, actorId) : null;

const notify = () => broadcast('update', { entity: 'seminar' });

const create = async (seminarId, data, file, actorId) => {
	const v = clean(data);
	if (!(await seminarExists(seminarId))) throw notFound('Sự kiện không tồn tại.');
	const saved = await saveFile(seminarId, file, actorId);
	const id = randomId('SD', 18);
	try {
		await actorRequest(actorId)
			.input('id', sql.VarChar(20), id)
			.input('sid', sql.VarChar(20), seminarId)
			.input('doc_no', sql.NVarChar(100), v.doc_no)
			.input('title', sql.NVarChar(500), v.title)
			.input('issue_date', sql.Date, v.issue_date)
			.input('file_id', sql.VarChar(20), saved?.id ?? null)
			.input('actor_id', sql.VarChar(20), actorId)
			.query(`INSERT INTO seminar_documents (id, seminar_id, doc_no, title, issue_date, file_id, created_by)
			        VALUES (@id, @sid, @doc_no, @title, @issue_date, @file_id, @actor_id)`);
	} catch (err) {
		if (saved) await trainingFileService.softDelete(saved.id, actorId).catch(() => {});
		throw err;
	}
	notify();
	return getOne(seminarId, id);
};

/** removeFile: bỏ file hiện có (khi không gửi file mới). File mới luôn thay file cũ. */
const update = async (seminarId, docId, data, file, actorId, { removeFile = false } = {}) => {
	const v = clean(data);
	const saved = await saveFile(seminarId, file, actorId);
	const changeFile = !!saved || removeFile;
	let r;
	try {
		r = await actorRequest(actorId)
			.input('id', sql.VarChar(20), docId)
			.input('sid', sql.VarChar(20), seminarId)
			.input('doc_no', sql.NVarChar(100), v.doc_no)
			.input('title', sql.NVarChar(500), v.title)
			.input('issue_date', sql.Date, v.issue_date)
			.input('file_id', sql.VarChar(20), saved?.id ?? null)
			.input('actor_id', sql.VarChar(20), actorId)
			.query(
				updateReturning(
					`UPDATE seminar_documents SET doc_no = @doc_no, title = @title, issue_date = @issue_date,
					 ${changeFile ? 'file_id = @file_id,' : ''} updated_at = ${nowSql}, updated_by = @actor_id`,
					'id = @id AND seminar_id = @sid',
					'old.file_id AS old_file_id',
				),
			);
	} catch (err) {
		if (saved) await trainingFileService.softDelete(saved.id, actorId).catch(() => {});
		throw err;
	}
	if (!r.recordset.length) {
		if (saved) await trainingFileService.softDelete(saved.id, actorId);
		throw notFound('Không tìm thấy văn bản.');
	}
	const oldId = r.recordset[0].old_file_id;
	if (changeFile && oldId && oldId !== saved?.id)
		await trainingFileService.softDelete(oldId, actorId);
	notify();
	return getOne(seminarId, docId);
};

const remove = async (seminarId, docId, actorId) => {
	const r = await actorRequest(actorId)
		.input('id', sql.VarChar(20), docId)
		.input('sid', sql.VarChar(20), seminarId)
		.query(
			deleteReturning('DELETE FROM seminar_documents', 'id = @id AND seminar_id = @sid', 'file_id'),
		);
	if (!r.recordset.length) throw notFound('Không tìm thấy văn bản.');
	if (r.recordset[0].file_id) await trainingFileService.softDelete(r.recordset[0].file_id, actorId);
	notify();
};

/** File của các văn bản thuộc sự kiện — seminarService.remove gỡ sau khi xoá sự kiện. */
const fileIdsOf = async (tx, seminarId) =>
	(
		await tx
			.request()
			.input('sid', sql.VarChar(20), seminarId)
			.query(
				'SELECT file_id FROM seminar_documents WHERE seminar_id = @sid AND file_id IS NOT NULL',
			)
	).recordset.map((x) => x.file_id);

module.exports = {
	FILE_TYPE,
	DOCUMENT_FILE_EXTENSIONS,
	list,
	seminarExists,
	create,
	update,
	remove,
	fileIdsOf,
};
