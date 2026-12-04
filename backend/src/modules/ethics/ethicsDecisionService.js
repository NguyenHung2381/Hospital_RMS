// Danh mục Quyết định Hội đồng Đạo đức (bảng ethics_decisions — 2027-02-18_hoi_dong_dao_duc.sql):
// số QĐ, tên QĐ, ngày cấp, file QĐ (training_files, entity_type ethics_decision).
const { sql } = require('../../config/db');
const { assertUniqueNo } = require('./ethicsShared');
const { createEthicsCatalog } = require('./ethicsCatalog');

const UNIQUE = {
	table: 'ethics_decisions',
	noCol: 'decision_no',
	yearExpr: 'EXTRACT(YEAR FROM issue_date)::int',
	label: 'Số quyết định',
};

module.exports = createEthicsCatalog({
	table: 'ethics_decisions',
	alias: 'd',
	idPrefix: 'QD',
	idLength: 18,
	notFoundMsg: 'Không tìm thấy quyết định',
	fileType: 'ethics_decision',
	fields: [
		['decision_no', 'text', sql.NVarChar(100), 'Số quyết định', 100, true],
		['title', 'text', sql.NVarChar(500), 'Tên quyết định', 500, true],
		['issue_date', 'date', sql.Date, 'Ngày cấp'],
		['note', 'text', sql.NVarChar(1000), 'Ghi chú', 1000],
	],
	searchCols: ['decision_no', 'title', 'note'],
	yearCol: 'issue_date',
	orderBy: 'd.issue_date DESC NULLS LAST',
	uniqueOn: ['decision_no', 'issue_date'],
	assertUnique: (v, excludeId) => assertUniqueNo(UNIQUE, v.decision_no, v.issue_date, excludeId),
});
