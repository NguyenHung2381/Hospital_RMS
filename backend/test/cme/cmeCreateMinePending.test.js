// H017 / H041 — bản CME tự khai (createMine) phải được INSERT với approval_status='pending'
// ngay trong câu tạo. Trước đây INSERT dựa vào DEFAULT 'approved' rồi mới UPDATE 'pending'
// ở câu riêng: lỗi/đọc chen giữa 2 câu thì tín chỉ tự khai bị tính như đã duyệt.
process.env.JWT_SECRET = 'test-secret';
require('../../scripts/lib/static-check-env');
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const log = install(async () => []);
const svc = require('../../src/modules/cme/cmeRecordService');

test('createMine: INSERT mang approval_status = pending, không UPDATE sau', async () => {
	log.splice(0);
	await svc.createMine({ title: 'Tự học', activity_date: '2026-11-01', credits: 9999 }, 'U-self');
	const ins = log.find((x) => /INSERT INTO cme_records/.test(x.text));
	assert.ok(ins);
	assert.match(ins.text, /approval_status/);
	assert.equal(ins.inputs.approval_status, 'pending');
	assert.ok(!log.some((x) => /UPDATE cme_records SET approval_status/.test(x.text)));
});

test('create (quản trị nhập): ghi rõ approved', async () => {
	log.splice(0);
	await svc.create(
		{ user_id: 'U1', title: 'Hội nghị', activity_date: '2026-11-01', credits: 4 },
		'U-admin',
		{ fetch: false },
	);
	const ins = log.find((x) => /INSERT INTO cme_records/.test(x.text));
	assert.equal(ins.inputs.approval_status, 'approved');
	await assert.rejects(
		svc.create({ user_id: 'U1', activity_date: '2026-11-01' }, 'A', { approvalStatus: 'x' }),
	);
});
