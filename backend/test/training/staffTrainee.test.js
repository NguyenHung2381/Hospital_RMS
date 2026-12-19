// Hồ sơ học viên của nhân viên (training/trainees/staffTrainee): tìm bỏ hồ sơ đã xóa / gộp,
// tạo mới thì khóa theo nhân viên + gắn staff_user_id trong cùng giao dịch, lượt đến sau dùng
// hồ sơ lượt trước vừa tạo. Form đăng ký nội viện (registrationProfileService.updateMine) đi
// cùng đường đó — trước đây tự tạo hồ sơ rồi UPDATE riêng, không khóa, đọc cả hồ sơ đã gộp.
process.env.REDIS_HOST = '127.0.0.1';
process.env.REDIS_PORT = '1';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const S = { visible: [], inTx: [] };
let inTx = false;
const log = install(async (text) => {
	if (/SELECT id, code FROM roles/.test(text)) return [{ id: 'VT03', code: 'dept_head' }];
	if (/FROM users u/.test(text) && /WHERE u.id = @uid/.test(text))
		return [{ id: 'U1', full_name: 'Lê Văn Bình', staff_number: 7, department_id: 'K1' }];
	if (/FROM users WHERE id = @uid/.test(text))
		return [{ full_name: 'Lê Văn Bình', email: 'binh@bv.vn', department_id: 'K1' }];
	if (/FROM trainees WHERE staff_user_id = @uid/.test(text)) return inTx ? S.inTx : S.visible;
	return [];
});
const db = require('../../src/config/db');
const locks = [];
db.lockResource = async (_tx, key) => (locks.push(key), true);

const traineeService = require('../../src/modules/training/trainees/traineeService');
const created = [];
traineeService.create = async (data, actorId, { onWrite } = {}) => {
	created.push({ data, actorId });
	inTx = true;
	try {
		await onWrite?.(new db.sql.Transaction(), 'HVNEW');
	} finally {
		inTx = false;
	}
	return { id: 'HVNEW' };
};
traineeService.update = async () => {};
const { ensureStaffTrainee } = require('../../src/modules/training/trainees/staffTrainee');

const reset = (over = {}) => {
	Object.assign(S, { visible: [], inTx: [] }, over);
	log.length = 0;
	locks.length = 0;
	created.length = 0;
};

test('đã có hồ sơ (chưa xóa / gộp) ⇒ dùng lại, không tạo', async () => {
	reset({ visible: [{ id: 'HV1' }] });
	assert.equal(await ensureStaffTrainee('U1', 'U1'), 'HV1');
	assert.equal(created.length, 0);
	assert.match(log[0].text, /staff_user_id = @uid AND hidden_at IS NULL/);
});

test('chưa có ⇒ tạo từ users, khóa staff_trainee:<uid>, gắn staff_user_id trong giao dịch', async () => {
	reset();
	assert.equal(await ensureStaffTrainee('U1', 'AD1'), 'HVNEW');
	assert.deepEqual(locks, ['staff_trainee:U1']);
	assert.equal(created[0].actorId, 'AD1');
	assert.equal(created[0].data.email, 'binh@bv.vn');
	assert.equal(created[0].data.is_employee, true);
	assert.ok(log.some((q) => /UPDATE trainees SET staff_user_id = @uid/.test(q.text)));
});

test('lượt song song đã tạo hồ sơ trước ⇒ bỏ hồ sơ vừa tạo, dùng hồ sơ có sẵn', async () => {
	reset({ inTx: [{ id: 'HV9' }] });
	assert.equal(await ensureStaffTrainee('U1', 'U1'), 'HV9');
	assert.ok(!log.some((q) => /UPDATE trainees SET staff_user_id/.test(q.text)));
});

test('form đăng ký nội viện (updateMine) chưa có hồ sơ ⇒ tạo qua đường có khóa, không UPDATE riêng', async () => {
	const profile = require('../../src/modules/public/registrationProfileService');
	reset();
	await profile.updateMine({ id: 'U1' }, {});
	assert.deepEqual(locks, ['staff_trainee:U1']);
	assert.equal(created.length, 1);
	assert.equal(created[0].data.full_name, 'Lê Văn Bình');
	const reads = log.filter((q) => /FROM trainees WHERE staff_user_id = @uid/.test(q.text));
	assert.ok(
		reads.every((q) => /hidden_at IS NULL/.test(q.text)),
		'không đọc hồ sơ đã xóa / gộp',
	);
});
