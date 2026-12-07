// Mật khẩu mặc định "CDT@2026" của tài khoản học viên (2026-12-07):
//   - hạn dùng (TEMP_PASSWORD_TTL_DAYS) tính từ ngày khai giảng nếu ngày đó còn ở phía trước —
//     cấp lúc duyệt, vài tuần sau mới học thì không hết hạn trước khi kịp dùng;
//   - gửi thư trúng tuyển có in mật khẩu ⇒ lùi hạn tới ngày khai giảng (chỉ lùi, không rút ngắn);
//   - đặt lại mật khẩu học viên ⇒ về "CDT@2026", không về mật khẩu = tên đăng nhập (số CCCD).
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const DAY = 24 * 60 * 60 * 1000;
const world = { nextStart: null, extendRows: 1 };
const log = install(async (text) => {
	if (/FROM course_enrollments e/.test(text)) return [{ start_date: world.nextStart }];
	if (/FROM trainees t/.test(text))
		return [
			{
				id: 'HV1',
				full_name: '[TEST] Nguyễn Văn A',
				national_id: '040201010437',
				is_active: true,
				account_granted: false,
				// accountOf (đặt lại mật khẩu)
				user_id: 'HV000001',
				trainee_active: true,
				role_code: 'trainee',
			},
		];
	if (/FROM roles/.test(text)) return [{ id: 'VT09', code: 'trainee' }];
	if (/UPDATE trainees/.test(text)) return [{ x: 1 }];
	return [];
});
require('../../src/modules/events/eventService').broadcast = () => {};
const personService = require('../../src/modules/persons/personService');
personService.syncPersonInTx = async () => null;
personService.syncPerson = async () => null;
const userService = require('../../src/modules/users/userService');
const svc = require('../../src/modules/training/trainees/traineeAccountService');

const insertUser = () => log.find((q) => /INSERT INTO users/.test(q.text));

test('passwordWindowStart: ngày khai giảng còn phía trước ⇒ lấy ngày đó; đã qua / không có ⇒ bây giờ', () => {
	const now = new Date('2026-12-07T03:00:00Z');
	assert.equal(
		svc.passwordWindowStart(new Date('2027-01-05T00:00:00Z'), now).toISOString(),
		'2027-01-05T00:00:00.000Z',
	);
	assert.equal(
		svc.passwordWindowStart('2027-01-05', now).toISOString(),
		'2027-01-05T00:00:00.000Z',
	);
	assert.equal(svc.passwordWindowStart(new Date('2026-12-01T00:00:00Z'), now), now);
	assert.equal(svc.passwordWindowStart(null, now), now);
	assert.equal(svc.passwordWindowStart('không phải ngày', now), now);
});

test('cấp tài khoản: khai giảng sau 30 ngày ⇒ mốc tính hạn = ngày khai giảng', async () => {
	log.length = 0;
	const start = new Date(Date.now() + 30 * DAY);
	start.setUTCHours(0, 0, 0, 0);
	world.nextStart = start;
	const r = await svc.grantAccounts(['HV1'], 'ADMIN');
	assert.equal(r.credentials.length, 1);
	assert.equal(r.credentials[0].password_plain, 'CDT@2026');
	const ins = insertUser();
	assert.match(ins.text, /@issued_at/);
	assert.equal(ins.inputs.issued_at.toISOString(), start.toISOString());
});

test('cấp tài khoản: chưa có ngày khai giảng phía trước ⇒ mốc tính hạn = bây giờ', async () => {
	log.length = 0;
	world.nextStart = null;
	const before = Date.now();
	await svc.grantAccounts(['HV1'], 'ADMIN');
	const at = insertUser().inputs.issued_at.getTime();
	assert.ok(at >= before && at <= Date.now());
});

test('lùi hạn khi gửi thư: chỉ tài khoản còn phải đổi mật khẩu, chỉ lùi về sau', async () => {
	log.length = 0;
	const start = new Date(Date.now() + 20 * DAY);
	await svc.extendDefaultPasswordWindow('HV000001', start);
	const upd = log.find((q) => /UPDATE users SET temp_password_issued_at/.test(q.text));
	assert.ok(upd);
	assert.equal(upd.inputs.uid, 'HV000001');
	assert.equal(upd.inputs.at.getTime(), start.getTime());
	assert.match(upd.text, /must_change_password = @yes/);
	assert.match(upd.text, /temp_password_issued_at < @at/);
	log.length = 0;
	await svc.extendDefaultPasswordWindow(null, start);
	assert.equal(log.length, 0, 'không có tài khoản ⇒ không chạy câu lệnh nào');
});

test('đặt lại mật khẩu học viên ⇒ CDT@2026, không để userService tự sinh (= số CCCD)', async () => {
	const calls = [];
	const orig = userService.resetPassword;
	userService.resetPassword = async (...args) => {
		calls.push(args);
		return null;
	};
	try {
		const r = await svc.resetAccountPassword('HV1', 'ADMIN', '127.0.0.1');
		assert.deepEqual(r, { temporary_password: 'CDT@2026' });
		assert.deepEqual(calls, [['HV000001', 'CDT@2026', 'ADMIN', '127.0.0.1']]);
	} finally {
		userService.resetPassword = orig;
	}
});
