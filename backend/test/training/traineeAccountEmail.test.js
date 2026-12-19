// Email tài khoản học viên (chồng chéo đợt 5, cùng cách H040 của thành viên đề tài): users.email
// là kênh nhận mã OTP đặt lại mật khẩu ⇒ email học viên TỰ KHAI trên hồ sơ không được gắn thẳng.
// Chỉ gắn khi trùng email đã xác minh bằng OTP trên đơn đăng ký của chính hồ sơ; còn lại
// `<mã>@trainee.local`. Mật khẩu mặc định băm qua credentialService (passwordGate).
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const world = { trainees: [], verified: [], taken: [] };
const log = install(async (text, inputs) => {
	if (/FROM trainees t/.test(text)) return world.trainees;
	if (/FROM roles/.test(text)) return [{ id: 'VT09', code: 'trainee' }];
	if (/FROM course_registrations cr/.test(text))
		return world.verified.some(
			(v) => v.tid === inputs.tid && v.email.toLowerCase() === inputs.email.toLowerCase(),
		)
			? [{ x: 1 }]
			: [];
	if (/FROM users WHERE email = @email/.test(text))
		return world.taken.includes(inputs.email) ? [{ x: 1 }] : [];
	if (/UPDATE trainees/.test(text)) return [{ x: 1 }];
	return [];
});
require('../../src/modules/events/eventService').broadcast = () => {};
const personService = require('../../src/modules/persons/personService');
personService.syncPersonInTx = async () => null;
personService.syncPerson = async () => null;
const { passwordGate } = require('../../src/utils/cpuGate');
const gateRun = passwordGate.run;
let gated = 0;
passwordGate.run = (fn) => {
	gated += 1;
	return gateRun(fn);
};
const svc = require('../../src/modules/training/trainees/traineeAccountService');

const T = (o) => ({
	id: 'HV20270001',
	full_name: '[TEST] Nguyễn Văn A',
	email: 'tu.khai@example.test',
	phone: null,
	national_id: '040201010437',
	is_active: true,
	hidden_at: null,
	account_granted: false,
	...o,
});
const insertUser = () => log.find((q) => /INSERT INTO users/.test(q.text));
const grant = async (trainee, { verified = [], taken = [] } = {}) => {
	log.length = 0;
	world.trainees = [trainee];
	world.verified = verified;
	world.taken = taken;
	const r = await svc.grantAccounts([trainee.id], 'ADMIN');
	assert.equal(r.credentials.length, 1, JSON.stringify(r.skipped));
	return insertUser().inputs;
};

test('email tự khai chưa xác minh ⇒ tài khoản mang email giả @trainee.local', async () => {
	const ins = await grant(T({}));
	assert.match(ins.email, /^[a-z0-9]+@trainee\.local$/);
	assert.equal(ins.email, `${ins.uid.toLowerCase()}@trainee.local`);
});

test('email trùng email đã xác minh OTP trên đơn của chính hồ sơ ⇒ gắn email thật', async () => {
	const ins = await grant(T({ email: ' Tu.Khai@example.test ' }), {
		verified: [{ tid: 'HV20270001', email: 'tu.khai@example.test' }],
	});
	assert.equal(ins.email, 'Tu.Khai@example.test');
});

test('email đã xác minh trên đơn của hồ sơ KHÁC ⇒ vẫn email giả', async () => {
	const ins = await grant(T({}), {
		verified: [{ tid: 'HV_KHAC', email: 'tu.khai@example.test' }],
	});
	assert.match(ins.email, /@trainee\.local$/);
});

test('email đã xác minh nhưng đã thuộc tài khoản khác ⇒ email giả (như trước)', async () => {
	const ins = await grant(T({}), {
		verified: [{ tid: 'HV20270001', email: 'tu.khai@example.test' }],
		taken: ['tu.khai@example.test'],
	});
	assert.match(ins.email, /@trainee\.local$/);
});

test('không có email ⇒ email giả, không tra đơn đăng ký', async () => {
	const ins = await grant(T({ email: null }));
	assert.match(ins.email, /@trainee\.local$/);
	assert.ok(!log.some((q) => /course_registrations/.test(q.text)));
});

test('mật khẩu mặc định băm qua passwordGate (credentialService.hashPassword)', async () => {
	gated = 0;
	const ins = await grant(T({}));
	assert.equal(gated, 1);
	assert.match(ins.password, /^\$2[aby]\$12\$/);
});

test('realEmail coi mọi email giả *.local là không có email', () => {
	const { realEmail, maskEmail } = require('../../src/utils/maskEmail');
	assert.equal(realEmail('hv000001@trainee.local'), null);
	assert.equal(realEmail('nv01@member.local'), null);
	assert.equal(realEmail('a@b.vn'), 'a@b.vn');
	assert.equal(maskEmail(realEmail('hv000001@trainee.local')), null);
});
