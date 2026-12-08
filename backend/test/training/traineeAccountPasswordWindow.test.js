// Mật khẩu mặc định "CDT@2026" của tài khoản học viên:
//   - hạn dùng TEMP_PASSWORD_TTL_DAYS tính từ lúc cấp, nhưng còn kéo tới ngày kết thúc lớp (chưa
//     có thì ngày khai giảng) muộn nhất + TTL — tính lúc đăng nhập (2026-12-08). Trước đó tài khoản
//     cấp lúc duyệt, vài tuần sau mới học thì đã hết hạn, học viên phải nhờ đặt lại mật khẩu;
//   - đặt lại mật khẩu học viên ⇒ về "CDT@2026", không về mật khẩu = tên đăng nhập (số CCCD).
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const DAY = 24 * 60 * 60 * 1000;
const world = { anchor: null };
const log = install(async (text) => {
	if (/AS anchor/.test(text)) return [{ anchor: world.anchor }];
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
require('../../src/modules/settings/systemSettingService').getValue = async () => undefined; // TTL 7
const personService = require('../../src/modules/persons/personService');
personService.syncPersonInTx = async () => null;
personService.syncPerson = async () => null;
const userService = require('../../src/modules/users/userService');
const svc = require('../../src/modules/training/trainees/traineeAccountService');
const policy = require('../../src/permissions/tempPasswordPolicy');

const anchorQueries = () => log.filter((q) => /AS anchor/.test(q.text));
const dateOnly = (ms) => {
	const d = new Date(ms);
	d.setUTCHours(0, 0, 0, 0);
	return d;
};

test('cấp tài khoản: mốc tính hạn = lúc cấp, mật khẩu CDT@2026', async () => {
	log.length = 0;
	const before = Date.now();
	const r = await svc.grantAccounts(['HV1'], 'ADMIN');
	assert.equal(r.credentials[0].password_plain, 'CDT@2026');
	const at = log.find((q) => /INSERT INTO users/.test(q.text)).inputs.issued_at.getTime();
	assert.ok(at >= before && at <= Date.now());
});

test('defaultPasswordAnchor: chỉ tài khoản vai trò học viên, lượt ghi danh còn hiệu lực, ngày kết thúc trước', async () => {
	log.length = 0;
	world.anchor = dateOnly(Date.now() + 40 * DAY);
	assert.equal(await svc.defaultPasswordAnchor('HV000001'), world.anchor);
	const [q] = anchorQueries();
	assert.equal(q.inputs.uid, 'HV000001');
	assert.equal(q.inputs.role, 'trainee');
	assert.match(q.text, /MAX\(COALESCE\(COALESCE\(e\.end_date, cp\.end_date/);
	assert.match(q.text, /e\.status IN \('pending', 'approved', 'waitlisted'\)/);
	assert.match(q.text, /c\.status <> 'cancelled'/);
	assert.match(q.text, /t\.hidden_at IS NULL/);
});

test('mật khẩu cấp quá 7 ngày nhưng lớp chưa kết thúc (hoặc mới kết thúc < 7 ngày) ⇒ vẫn đăng nhập được', async () => {
	const issuedAt = new Date(Date.now() - 30 * DAY);
	for (const offset of [40 * DAY, 0, -5 * DAY]) {
		world.anchor = dateOnly(Date.now() + offset);
		assert.equal(
			await policy.isExpired({ mustChangePassword: true, issuedAt, userId: 'HV000001' }),
			false,
			`ngày kết thúc lệch ${offset / DAY} ngày`,
		);
	}
});

test('lớp đã kết thúc quá 7 ngày / không có lượt ghi danh / không biết tài khoản ⇒ hết hạn', async () => {
	const issuedAt = new Date(Date.now() - 30 * DAY);
	world.anchor = dateOnly(Date.now() - 9 * DAY);
	assert.equal(
		await policy.isExpired({ mustChangePassword: true, issuedAt, userId: 'HV000001' }),
		true,
	);
	world.anchor = null;
	assert.equal(
		await policy.isExpired({ mustChangePassword: true, issuedAt, userId: 'HV000001' }),
		true,
	);
	log.length = 0;
	assert.equal(await policy.isExpired({ mustChangePassword: true, issuedAt }), true);
	assert.equal(anchorQueries().length, 0);
});

test('còn hạn theo mốc lưu / đã tự đổi mật khẩu ⇒ không tra lượt ghi danh', async () => {
	log.length = 0;
	const fresh = new Date(Date.now() - 2 * DAY);
	assert.equal(
		await policy.isExpired({ mustChangePassword: true, issuedAt: fresh, userId: 'U1' }),
		false,
	);
	assert.equal(
		await policy.isExpired({ mustChangePassword: false, issuedAt: new Date(0), userId: 'U1' }),
		false,
	);
	assert.equal(anchorQueries().length, 0);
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
