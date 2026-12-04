// Cấp tài khoản học viên (traineeAccountService.grantAccounts): tài khoản mới gắn vào CÙNG
// person với hồ sơ học viên ngay trong transaction cấp (trước đây users.person_id bỏ trống,
// chờ job đêm khớp lại — có thể khớp sang person khác).
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

let personUpdateRows = [{ x: 1 }];
const log = install(async (text) => {
	if (/FROM trainees t/.test(text))
		return [
			{
				id: 'HV20270001',
				full_name: 'Nguyễn Văn A',
				national_id: '040201010437',
				email: null,
				phone: null,
				is_active: true,
				hidden_at: null,
				account_granted: false,
			},
		];
	if (/FROM roles/.test(text)) return [{ id: 'VT09', code: 'trainee' }];
	if (/UPDATE trainees/.test(text)) return [{ x: 1 }];
	if (/UPDATE users SET person_id/.test(text)) return personUpdateRows;
	return [];
});
require('../../src/modules/events/eventService').broadcast = () => {};
const personService = require('../../src/modules/persons/personService');
const inTx = [];
const after = [];
let inTxResult = 'PS0000000001';
personService.syncPersonInTx = async (_tx, source, id) => (inTx.push([source, id]), inTxResult);
personService.syncPerson = async (source, id) => (after.push([source, id]), null);
const svc = require('../../src/modules/training/trainees/traineeAccountService');

const reset = () => {
	log.length = 0;
	inTx.length = 0;
	after.length = 0;
};
const personWrite = () => log.find((q) => /UPDATE users SET person_id/.test(q.text));

test('cấp tài khoản: gắn person của học viên cho tài khoản mới, trước khi commit', async () => {
	reset();
	inTxResult = 'PS0000000001';
	personUpdateRows = [{ x: 1 }];
	const r = await svc.grantAccounts(['HV20270001'], 'ADMIN');
	assert.equal(r.credentials.length, 1);
	assert.deepEqual(inTx, [['trainees', 'HV20270001']]);
	const w = personWrite();
	assert.equal(w.inputs.pid, 'PS0000000001');
	assert.equal(w.inputs.uid, r.credentials[0].user_id);
	// 1 người 1 tài khoản: không lấy person đã thuộc tài khoản khác
	assert.match(w.text, /NOT EXISTS \(SELECT 1 FROM users u2 WHERE u2\.person_id = @pid/);
	assert.ok(log.indexOf(w) < log.findIndex((q) => q.text === 'COMMIT'));
	assert.deepEqual(after, [], 'đã gắn thì không sync lại sau commit');
});

test('person của học viên đã thuộc tài khoản khác ⇒ để syncPerson(users) tự khớp sau commit', async () => {
	reset();
	inTxResult = 'PS0000000001';
	personUpdateRows = [];
	const r = await svc.grantAccounts(['HV20270001'], 'ADMIN');
	assert.equal(r.credentials.length, 1);
	assert.deepEqual(after, [['users', r.credentials[0].user_id]]);
});

test('không gắn được person học viên (tắt cờ / hết chờ khoá) ⇒ vẫn cấp, sync sau commit', async () => {
	reset();
	inTxResult = null;
	const r = await svc.grantAccounts(['HV20270001'], 'ADMIN');
	assert.equal(r.credentials.length, 1);
	assert.equal(personWrite(), undefined);
	assert.deepEqual(after, [['users', r.credentials[0].user_id]]);
});
