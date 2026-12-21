const { sql } = require('../../config/db');
const { createCrudService } = require('../../shared/crudService');
const { createWithSeqId } = require('./levelService');

// Constraint CHK_cat_id: id = LDT + 2 chữ số → LDT01, LDT02, ...
// crudService sinh mã hex ngẫu nhiên (randomId) nên phải override hàm create riêng.
module.exports = {
	...createCrudService('categories', 5, 'LDT', [
		{ table: 'topics', column: 'category_id', label: 'đề tài' },
	]),
	create: createWithSeqId('categories', 'LDT', 'Đã đạt giới hạn 99 danh mục', 'category', [
		{ column: 'abbr', sqlType: sql.VarChar(10) },
	]),
};
