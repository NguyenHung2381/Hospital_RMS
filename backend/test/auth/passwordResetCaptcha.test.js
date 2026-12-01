// Hardening H034 (security-audit run-1): quên mật khẩu / đặt lại mật khẩu bắt buộc mã
// chống bot (utils/captcha.js — proof-of-work như cổng công khai). Không có mã thì không
// chạm DB, không gửi mail, không được đoán OTP; mỗi mã chỉ dùng 1 lần.
process.env.JWT_SECRET = 'test-secret';
// Ghim chế độ proof-of-work: đặt rỗng để dotenv không nạp khóa Turnstile/reCAPTCHA từ .env máy dev
for (const k of [
	'TURNSTILE_SITE_KEY',
	'TURNSTILE_SECRET_KEY',
	'RECAPTCHA_SITE_KEY',
	'RECAPTCHA_SECRET_KEY',
	'RECAPTCHA_PROJECT_ID',
	'RECAPTCHA_API_KEY',
])
	process.env[k] = '';
process.env.CAPTCHA_POW_BITS = '12';
process.env.CAPTCHA_MIN_FILL_SEC = '0';
const test = require('node:test');
const assert = require('node:assert/strict');
const nodeCrypto = require('crypto');
const { install } = require('./fakeDb');
install(async () => []);
const { generateCaptcha } = require('../../src/utils/captcha');
const { leadingZeroBits } = require('../../src/utils/loginShield');
const passwordResetService = require('../../src/modules/auth/passwordResetService');

const calls = [];
passwordResetService.requestOtp = async (login) => {
	calls.push(['forgot', login]);
};
passwordResetService.resetPassword = async (login, code) => {
	calls.push(['reset', login, code]);
};
const ctrl = require('../../src/modules/auth/passwordResetController');

const solved = async () => {
	const c = await generateCaptcha();
	for (let n = 0; ; n++) {
		const nonce = n.toString(36);
		const d = nodeCrypto.createHash('sha256').update(`${c.token}:${nonce}`).digest();
		if (leadingZeroBits(d) >= c.bits) return { captcha_token: c.token, captcha_answer: nonce };
	}
};

const call = (handler, body) =>
	new Promise((resolve, reject) => {
		const res = {
			status(code) {
				this.code = code;
				return this;
			},
			json: (b) => resolve({ code: res.code ?? 200, body: b }),
		};
		handler({ body, ip: '10.0.0.9', headers: {} }, res, reject);
	});

const FORGOT = { username: 'nva' };
const RESET = { username: 'nva', code: '123456', new_password: 'Moi#matkhau2027' };

test('H034: xin mã OTP thiếu / sai mã chống bot → 400, không gọi service', async () => {
	calls.length = 0;
	assert.equal((await call(ctrl.forgot, { ...FORGOT })).code, 400);
	assert.equal(
		(await call(ctrl.forgot, { ...FORGOT, captcha_token: 'rac', captcha_answer: '0' })).code,
		400,
	);
	assert.deepEqual(calls, []);
});

test('H034: đặt lại mật khẩu thiếu mã chống bot → 400, không được đoán OTP', async () => {
	calls.length = 0;
	assert.equal((await call(ctrl.reset, { ...RESET })).code, 400);
	assert.deepEqual(calls, []);
});

test('H034: có lời giải hợp lệ thì qua; dùng lại đúng lời giải đó bị từ chối', async () => {
	calls.length = 0;
	const cap = await solved();
	assert.equal((await call(ctrl.forgot, { ...FORGOT, ...cap })).code, 200);
	assert.equal((await call(ctrl.reset, { ...RESET, ...cap })).code, 400, 'mã chỉ dùng 1 lần');
	const cap2 = await solved();
	assert.equal((await call(ctrl.reset, { ...RESET, ...cap2 })).code, 200);
	assert.deepEqual(calls, [
		['forgot', 'nva'],
		['reset', 'nva', '123456'],
	]);
});

test('H034: route forgot-password / reset-password bắt buộc captcha_token', () => {
	const router = require('../../src/modules/auth/auth.routes');
	for (const p of ['/forgot-password', '/reset-password']) {
		const layer = router.stack.find((l) => l.route?.path === p && l.route.methods.post);
		assert.ok(layer, p);
		const fields = layer.route.stack.map((s) => s.handle?.builder?.fields ?? []).flat();
		assert.ok(fields.includes('captcha_token'), `${p} thiếu kiểm tra captcha_token`);
	}
});
