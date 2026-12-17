// QA 2026-12-08: khóa chưa gán loại (training_type_id NULL) không hiện ở danh sách nào. Chi tiết
// khóa coi NULL là ĐTLT ⇒ danh sách ĐTLT (training_type_id=TRNTP-DTLT) gồm cả khóa chưa gán loại;
// loại khác thì không. Đếm theo loại (type_counts) gộp khóa chưa gán loại vào ĐTLT.
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');
const db = require('../../src/config/db');

const log = install(async (text) => {
	if (/GROUP BY c.training_type_id/.test(text))
		return [
			{ training_type_id: 'TRNTP-DTLT', total: 3 },
			{ training_type_id: null, total: 2 },
			{ training_type_id: 'TRNTP-CTCV', total: 1 },
		];
	if (/COUNT\(\*\) AS total FROM courses/.test(text)) return [{ total: 0 }];
	return [];
});
db.queryAll = async (req, statements) => {
	const out = [];
	for (const s of statements) out.push((await req.query(s)).recordset);
	return out;
};

const svc = require('../../src/modules/training/courses/courseService');
const listSql = () => log.find((l) => /ORDER BY c.created_at DESC/.test(l.text)).text;

test('danh sách ĐTLT gồm khóa chưa gán loại; type_counts gộp vào ĐTLT', async () => {
	log.length = 0;
	const r = await svc.getAll({ training_type_id: 'TRNTP-DTLT' });
	assert.match(listSql(), /c\.training_type_id = @training_type_id OR c\.training_type_id IS NULL/);
	assert.deepEqual(r.type_counts, { '': 6, 'TRNTP-DTLT': 5, 'TRNTP-CTCV': 1 });
});

test('loại khác (CTCV) không kéo khóa chưa gán loại vào', async () => {
	log.length = 0;
	await svc.getAll({ training_type_id: 'TRNTP-CTCV' });
	assert.doesNotMatch(listSql(), /IS NULL/);
	assert.match(listSql(), /c\.training_type_id = @training_type_id/);
});
