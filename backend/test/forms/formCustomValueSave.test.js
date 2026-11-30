// formCustomValueService.save — gộp trường tùy chỉnh ngay trong câu UPSERT (jsonb ||), không
// đọc rồi ghi lại cả khối: hai người sửa hai trường khác nhau cùng lúc không đè nhau.
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const log = install(async (text, inputs) => {
	if (/INSERT INTO form_custom_values/.test(text))
		return [{ data: JSON.stringify({ old: 1, ...JSON.parse(inputs.data) }) }];
	return [];
});
const formCustom = require('../../src/modules/forms/formCustomValueService');

test('save: 1 câu UPSERT gộp jsonb, chỉ gửi các key vừa sửa, trả bản đã gộp từ DB', async () => {
	log.length = 0;
	const out = await formCustom.save('trainee', 'HV1', { f1: 'a' }, 'U1');
	assert.equal(log.length, 1, 'không SELECT dữ liệu cũ trước khi ghi');
	const [q] = log;
	assert.match(q.text, /ON CONFLICT \(form_key, record_id\)/);
	assert.match(q.text, /tgt\.data[^\n]*\|\| EXCLUDED\.data/);
	assert.match(q.text, /RETURNING tgt\.data AS data/);
	assert.deepEqual(JSON.parse(q.inputs.data), { f1: 'a' });
	assert.equal(q.inputs.record_id, 'HV1');
	assert.deepEqual(out, { old: 1, f1: 'a' });
});

test('save: không có giá trị ⇒ không ghi; runner (transaction) được dùng thay pool', async () => {
	log.length = 0;
	assert.equal(await formCustom.save('trainee', 'HV1', null), null);
	assert.equal(await formCustom.save('trainee', 'HV1', {}), null);
	assert.equal(log.length, 0);
	const used = [];
	const tx = {
		request: () => {
			const r = {
				input: () => r,
				query: async (text) => (used.push(text), { recordset: [{ data: '{"f2":"b"}' }] }),
			};
			return r;
		},
	};
	assert.deepEqual(await formCustom.save('lecturer', 'GV1', { f2: 'b' }, 'U1', tx), { f2: 'b' });
	assert.equal(used.length, 1);
	assert.equal(log.length, 0);
});
