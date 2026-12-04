// Quy trình Hội đồng Đạo đức (bảng ethics_procedures — 2027-03-05_hoi_dong_dao_duc_bo_sung.sql):
// mã số, tên, số phiên bản, ngày ban hành, file quy trình (training_files, entity_type
// ethics_procedure). Một quy trình ban hành lại nhiều phiên bản ⇒ chỉ chặn trùng khi cùng
// mã VÀ cùng phiên bản (không phân biệt hoa thường, khoảng trắng 2 đầu).
const { getPool, sql } = require('../../config/db');
const { conflict } = require('../../utils/httpError');
const { createEthicsCatalog } = require('./ethicsCatalog');

/** @param {Record<string, any>} v @param {string | null} excludeId */
const assertUnique = async (v, excludeId) => {
	if (!v.code) return;
	const pool = await getPool();
	const r = await pool
		.request()
		.input('code', sql.NVarChar(100), v.code)
		.input('version', sql.NVarChar(50), v.version ?? null)
		.input('exclude_id', sql.VarChar(20), excludeId).query(`SELECT id FROM ethics_procedures
			WHERE lower(btrim(code)) = lower(btrim(@code))
			  AND lower(btrim(version)) IS NOT DISTINCT FROM lower(btrim(@version))
			  AND (@exclude_id IS NULL OR id <> @exclude_id)
			LIMIT 1`);
	if (r.recordset.length)
		throw conflict(
			`Quy trình "${v.code}"${v.version ? ` phiên bản ${v.version}` : ' (chưa ghi phiên bản)'} đã có — kiểm tra lại hoặc sửa bản đã nhập`,
		);
};

module.exports = createEthicsCatalog({
	table: 'ethics_procedures',
	alias: 'p',
	idPrefix: 'QT',
	idLength: 18,
	notFoundMsg: 'Không tìm thấy quy trình',
	fileType: 'ethics_procedure',
	fields: [
		['code', 'text', sql.NVarChar(100), 'Mã số quy trình', 100, true],
		['title', 'text', sql.NVarChar(500), 'Tên quy trình', 500, true],
		['version', 'text', sql.NVarChar(50), 'Số phiên bản', 50],
		['issue_date', 'date', sql.Date, 'Ngày ban hành'],
		['note', 'text', sql.NVarChar(1000), 'Ghi chú', 1000],
	],
	searchCols: ['code', 'title', 'version', 'note'],
	yearCol: 'issue_date',
	orderBy: 'lower(p.code), p.issue_date DESC NULLS LAST',
	uniqueOn: ['code', 'version'],
	assertUnique,
});
