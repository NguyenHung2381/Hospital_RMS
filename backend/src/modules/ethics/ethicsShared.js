// Phần dùng chung của 2 danh mục Hội đồng Đạo đức (ethicsDecisionService,
// ethicsCertificateService): làm sạch dữ liệu nhập, chặn trùng số văn bản trong năm,
// gắn / gỡ file đính kèm (training_files — xem 2027-02-18_hoi_dong_dao_duc.sql).
const { getPool, sql, actorRequest, updateReturning, nowSql } = require('../../config/db');
const trainingFileService = require('../training/trainingFileService');
const { broadcast } = require('../events/eventService');
const { badRequest, notFound, conflict } = require('../../utils/httpError');

const ENTITY = 'ethics_council';
const notify = () => broadcast('update', { entity: ENTITY });

// Đuôi file nhận cho văn bản HĐĐĐ: chỉ loại xem được ngay trong trình xem tài liệu
// (FileViewerModal: PDF, Word .docx, ảnh) — .doc cũ không xem trước được.
const ETHICS_FILE_EXTENSIONS = ['.pdf', '.docx', '.png', '.jpg', '.jpeg', '.webp'];

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 'YYYY-MM-DD' (có thể kèm phần giờ ISO) → 'YYYY-MM-DD'; rỗng → null; sai → 400. */
const toDate = (value, label) => {
	if (value === undefined || value === null || value === '') return null;
	const s = String(value).slice(0, 10);
	const m = DATE_RE.exec(s);
	const d = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
	if (!d || d.getUTCMonth() !== +m[2] - 1 || +m[1] < 1900 || +m[1] > 2200)
		throw badRequest(`${label} không hợp lệ`);
	return s;
};

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)(:\d{2})?$/;

/** 'HH:MM' (bỏ phần giây nếu có); rỗng → null; sai → 400. */
const toTime = (value, label) => {
	if (value === undefined || value === null || value === '') return null;
	const s = String(value).trim();
	if (!TIME_RE.test(s)) throw badRequest(`${label} không hợp lệ (dạng giờ:phút, vd 08:30)`);
	return s.slice(0, 5);
};

/** Chuỗi đã trim; rỗng → null; quá dài → 400. */
const toText = (value, label, max) => {
	if (value === undefined || value === null) return null;
	const s = String(value).trim();
	if (!s) return null;
	if (max && s.length > max) throw badRequest(`${label} tối đa ${max} ký tự`);
	return s;
};

/**
 * Làm sạch dữ liệu theo danh sách trường: [field, kind ('text'|'date'|'time'), sqlType, label,
 * max?, required?]. partial = true (sửa): chỉ trả trường có gửi; trường bắt buộc gửi rỗng ⇒ 400.
 * @param {Record<string, any>} data
 * @param {Array<[string, 'text'|'date'|'time', any, string, number?, boolean?]>} fields
 */
const cleanFields = (data, fields, { partial = false } = {}) => {
	/** @type {Record<string, any>} */
	const out = {};
	for (const [field, kind, , label, max, required] of fields) {
		if (partial && data[field] === undefined) continue;
		const v =
			kind === 'date'
				? toDate(data[field], label)
				: kind === 'time'
					? toTime(data[field], label)
					: toText(data[field], label, max);
		if (required && v === null) throw badRequest(`Vui lòng nhập ${label.toLowerCase()}`);
		out[field] = v;
	}
	return out;
};

/**
 * Số văn bản (QĐ / giấy chứng nhận) đánh lại từ đầu mỗi năm ⇒ chỉ coi là trùng khi
 * cùng số (không phân biệt hoa thường, khoảng trắng 2 đầu) VÀ cùng năm của ngày văn bản.
 * Văn bản chưa có ngày so với văn bản chưa có ngày.
 * @param {{ table: string, noCol: string, yearExpr: string, label: string }} spec
 */
const assertUniqueNo = async (spec, no, date, excludeId = null) => {
	if (!no) return;
	const pool = await getPool();
	const year = date ? Number(String(date).slice(0, 4)) : null;
	const r = await pool
		.request()
		.input('no', sql.NVarChar(100), no)
		.input('year', sql.Int, year)
		.input('exclude_id', sql.VarChar(20), excludeId).query(`SELECT id FROM ${spec.table}
			WHERE lower(btrim(${spec.noCol})) = lower(btrim(@no))
			  AND (@exclude_id IS NULL OR id <> @exclude_id)
			  AND ${spec.yearExpr} IS NOT DISTINCT FROM @year
			LIMIT 1`);
	if (r.recordset.length)
		throw conflict(
			`${spec.label} "${no}" đã có${year ? ` trong năm ${year}` : ''} — kiểm tra lại số hoặc sửa bản đã nhập`,
		);
};

/**
 * Gắn file vừa tải lên vào cột file của bản ghi; file cũ (nếu có) bị gỡ. Bản ghi đã bị
 * xoá giữa chừng ⇒ gỡ luôn file mới, 404.
 * @param {{ table: string, column: string, fileType: string, notFoundMsg: string }} spec
 */
const attachFile = async (spec, id, file, actorId) => {
	const saved = await trainingFileService.saveUploadedFile(spec.fileType, id, file, actorId);
	const r = await actorRequest(actorId)
		.input('id', sql.VarChar(20), id)
		.input('file_id', sql.VarChar(20), saved.id)
		.input('actor_id', sql.VarChar(20), actorId)
		.query(
			updateReturning(
				`UPDATE ${spec.table} SET ${spec.column} = @file_id, updated_at = ${nowSql}, updated_by = @actor_id`,
				'id = @id',
				`old.${spec.column} AS old_id`,
			),
		);
	if (!r.recordset.length) {
		await trainingFileService.softDelete(saved.id, actorId);
		throw notFound(spec.notFoundMsg);
	}
	const oldId = r.recordset[0].old_id;
	if (oldId && oldId !== saved.id) await trainingFileService.softDelete(oldId, actorId);
	notify();
};

/** Bỏ file đính kèm khỏi bản ghi (không xoá bản ghi). */
const detachFile = async (spec, id, actorId) => {
	const r = await actorRequest(actorId)
		.input('id', sql.VarChar(20), id)
		.input('actor_id', sql.VarChar(20), actorId)
		.query(
			updateReturning(
				`UPDATE ${spec.table} SET ${spec.column} = NULL, updated_at = ${nowSql}, updated_by = @actor_id`,
				'id = @id',
				`old.${spec.column} AS old_id`,
			),
		);
	if (!r.recordset.length) throw notFound(spec.notFoundMsg);
	const oldId = r.recordset[0].old_id;
	if (oldId) await trainingFileService.softDelete(oldId, actorId);
	notify();
};

/** Gỡ các file của bản ghi vừa xoá (bỏ qua giá trị rỗng). */
const removeFiles = async (fileIds, actorId) => {
	for (const fid of fileIds) if (fid) await trainingFileService.softDelete(fid, actorId);
};

/** File gắn kèm → { id, file_name, file_url } hoặc null. Tên khóa PHẢI là file_url: signUploadUrlsInJson chỉ ký link ở các khóa trong FILE_KEYS (utils/signedUpload.js). */
const fileInfo = (row, prefix) =>
	row[`${prefix}_id`] && row[`${prefix}_url`]
		? { id: row[`${prefix}_id`], file_name: row[`${prefix}_name`], file_url: row[`${prefix}_url`] }
		: null;

// Cột DATE đọc từ pg là Date (nửa đêm giờ máy) — lấy lại 'YYYY-MM-DD' theo giờ máy.
/** @param {any} d */
const dateOnly = (d) => {
	if (d === null || d === undefined || d === '') return null;
	if (!(d instanceof Date)) return String(d).slice(0, 10);
	const p = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/** Chuỗi tìm kiếm → mẫu LIKE (null nếu rỗng). So khớp không dấu bằng unaccent. */
const searchPattern = (search) => {
	const s = String(search ?? '').trim();
	return s ? `%${s.slice(0, 200)}%` : null;
};
const unaccentLike = (expr) => `unaccent(lower(COALESCE(${expr}, ''))) LIKE unaccent(lower(@q))`;

module.exports = {
	ENTITY,
	ETHICS_FILE_EXTENSIONS,
	notify,
	toDate,
	toTime,
	toText,
	cleanFields,
	assertUniqueNo,
	attachFile,
	detachFile,
	removeFiles,
	fileInfo,
	searchPattern,
	unaccentLike,
	dateOnly,
};
