// Thư mời họp Hội đồng Đạo đức (bảng ethics_invitations — 2027-03-05_hoi_dong_dao_duc_bo_sung.sql):
// ngày + giờ họp, số thư mời, nội dung họp, địa điểm, file thư mời (tùy chọn,
// training_files entity_type ethics_invitation). Số thư mời đánh lại mỗi năm ⇒ chặn trùng
// trong năm của ngày họp.
const { sql } = require('../../config/db');
const { assertUniqueNo } = require('./ethicsShared');
const { createEthicsCatalog } = require('./ethicsCatalog');

const UNIQUE = {
	table: 'ethics_invitations',
	noCol: 'invitation_no',
	yearExpr: 'EXTRACT(YEAR FROM meeting_date)::int',
	label: 'Số thư mời',
};

module.exports = createEthicsCatalog({
	table: 'ethics_invitations',
	alias: 'i',
	idPrefix: 'TM',
	idLength: 18,
	notFoundMsg: 'Không tìm thấy thư mời họp',
	fileType: 'ethics_invitation',
	fields: [
		['meeting_date', 'date', sql.Date, 'Ngày họp', undefined, true],
		['meeting_time', 'time', sql.VarChar(5), 'Giờ họp'],
		['invitation_no', 'text', sql.NVarChar(100), 'Số thư mời', 100],
		['content', 'text', sql.NVarChar(sql.MAX), 'Nội dung họp', 4000, true],
		['location', 'text', sql.NVarChar(500), 'Địa điểm họp', 500],
		['note', 'text', sql.NVarChar(1000), 'Ghi chú', 1000],
	],
	searchCols: ['invitation_no', 'content', 'location', 'note'],
	yearCol: 'meeting_date',
	orderBy: 'i.meeting_date DESC, i.meeting_time DESC NULLS LAST',
	uniqueOn: ['invitation_no', 'meeting_date'],
	assertUnique: (v, excludeId) =>
		assertUniqueNo(UNIQUE, v.invitation_no, v.meeting_date, excludeId),
});
