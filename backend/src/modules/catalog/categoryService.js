const { getPool, sql } = require('../../config/db');
const { createCrudService } = require('../../shared/crudService');
const { createWithSeqId } = require('./levelService');
const { httpError } = require('../../utils/httpError');

// Constraint CHK_cat_id: id = LDT + 2 chữ số → LDT01, LDT02, ...
// crudService sinh mã hex ngẫu nhiên (randomId) nên phải override hàm create riêng.
const EXTRA = [{ column: 'abbr', sqlType: sql.VarChar(10) }];
const base = createCrudService(
	'categories',
	5,
	'LDT',
	[{ table: 'topics', column: 'category_id', label: 'đề tài' }],
	EXTRA,
);
const createSeq = createWithSeqId(
	'categories',
	'LDT',
	'Đã đạt giới hạn 99 danh mục',
	'category',
	EXTRA,
);

// Nhập đề tài từ Excel tra phân loại theo ký hiệu: trùng thì đề tài vào nhầm phân loại.
// shortcut: 2 người lưu cùng một lúc vẫn lọt, cần chặn hẳn thì thêm chỉ mục duy nhất trên abbr.
const assertAbbrFree = async (abbr, id = '') => {
	if (!abbr) return;
	const dup = (
		await (
			await getPool()
		)
			.request()
			.input('abbr', sql.VarChar(10), abbr)
			.input('id', sql.VarChar(6), id)
			.query('SELECT name FROM categories WHERE abbr = @abbr AND id <> @id')
	).recordset[0];
	if (dup) throw httpError(409, `Ký hiệu "${abbr}" đã dùng cho phân loại "${dup.name}"`);
};

module.exports = {
	...base,
	create: async (data, actorId) => {
		await assertAbbrFree(data.abbr);
		return createSeq(data, actorId);
	},
	update: async (id, data, actorId) => {
		await assertAbbrFree(data.abbr, id);
		return base.update(id, data, actorId);
	},
};
