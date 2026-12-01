// Hardening H050 (security-audit run-1): email_token (OTP đăng ký khóa đào tạo) chỉ
// chứng minh email cho ĐÚNG 1 lần đăng ký / bổ sung hồ sơ — trước đây jti có trong
// token nhưng không nơi nào tiêu thụ, 1 token dùng được cho bao nhiêu bản đăng ký
// cũng được trong 30 phút.
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { install } = require('../auth/fakeDb');
install(async () => []);
const { signToken } = require('../../src/utils/keys');
const emailOtp = require('../../src/modules/training/registration/registrationEmailOtpService');

const eh = emailOtp.hashEmail('hv@example.test');
const tokenWith = (claims) => signToken('registration-email', { eh, ...claims }, '30m');

test('H050: readToken trả jti của token', () => {
	const jti = crypto.randomBytes(8).toString('hex');
	const proof = emailOtp.readToken(tokenWith({ jti }));
	assert.equal(proof?.jti, jti);
	assert.ok(emailOtp.tokenMatchesEmail(proof, 'HV@example.test '));
});

test('H050: consumeToken — lần đầu được, lần sau (cùng token) bị từ chối', async () => {
	const proof = emailOtp.readToken(tokenWith({ jti: crypto.randomBytes(8).toString('hex') }));
	assert.equal(await emailOtp.consumeToken(proof), true);
	assert.equal(await emailOtp.consumeToken(proof), false);
	// Đọc lại cùng chuỗi token cũng không dùng lại được
	assert.equal(await emailOtp.consumeToken({ ...proof }), false);
});

test('H050: token thiếu jti hoặc không có proof thì không tiêu thụ được', async () => {
	assert.equal(await emailOtp.consumeToken(emailOtp.readToken(tokenWith({}))), false);
	assert.equal(await emailOtp.consumeToken(null), false);
});
