// Hardening H037 (security-audit run-1): refresh JWT phải mang iss/aud đúng
// (sessionTokenService.refreshAccessToken). Token ký bằng cùng JWT_REFRESH_SECRET
// nhưng cho mục đích khác (aud / iss khác) bị từ chối — kể cả khi dòng hash có
// trong DB. Token cũ thiếu CẢ HAI claim còn được nhận trong giai đoạn chuyển tiếp.
process.env.JWT_SECRET = 'test-secret';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { setup } = require('./fakeAuthDb');

const { user: USER, rows } = setup();
const authService = require('../../src/modules/auth/authService');
const sessionTokenService = require('../../src/modules/auth/sessionTokenService');
const { ISSUER } = require('../../src/utils/keys');

const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');

// Đăng nhập thật để có 1 dòng refresh_tokens hợp lệ, rồi gắn dòng đó cho `token`
// (giả lập token có trong DB) — chỉ còn khác nhau ở claim của JWT.
const plant = async (token) => {
	const { refresh_token: real } = await authService.login(
		'nva',
		'Dung#matkhau2026',
		'10.0.0.1',
		'test',
	);
	rows.find((r) => r.token === hash(real)).token = hash(token);
	return token;
};
const sign = (claims, opts = {}) =>
	jwt.sign({ id: USER.id, jti: crypto.randomUUID(), ...claims }, process.env.JWT_REFRESH_SECRET, {
		algorithm: 'HS256',
		expiresIn: '7d',
		...opts,
	});
const rejected = (p) => assert.rejects(p, (e) => e.statusCode === 401);

test('token đúng iss/aud (do signSession ký) làm mới bình thường', async () => {
	const { refresh_token } = await authService.login('nva', 'Dung#matkhau2026', '10.0.0.1', 'test');
	const r = await sessionTokenService.refreshAccessToken(refresh_token);
	assert.ok(r.access_token);
	const decoded = /** @type {any} */ (jwt.decode(r.refresh_token));
	assert.equal(decoded.iss, ISSUER);
	assert.equal(decoded.aud, 'refresh');
});

test('aud khác "refresh" bị từ chối dù dòng hash có trong DB', async () => {
	const t = await plant(sign({}, { issuer: ISSUER, audience: 'access' }));
	await rejected(sessionTokenService.refreshAccessToken(t));
});

test('iss khác bị từ chối dù dòng hash có trong DB', async () => {
	const t = await plant(sign({}, { issuer: 'other-service', audience: 'refresh' }));
	await rejected(sessionTokenService.refreshAccessToken(t));
});

test('chỉ có 1 trong 2 claim (không phải token cũ) bị từ chối', async () => {
	const t = await plant(sign({}, { audience: 'refresh' }));
	await rejected(sessionTokenService.refreshAccessToken(t));
});

test('chuyển tiếp: token cũ thiếu cả iss lẫn aud còn được nhận trước mốc, quá mốc thì không', async () => {
	const legacy = await plant(sign({}));
	const r = await sessionTokenService.refreshAccessToken(legacy);
	assert.ok(r.access_token);

	// Hạn dài: bị từ chối vì quá mốc chuyển tiếp, không phải vì JWT hết hạn
	const after = await plant(sign({}, { expiresIn: '365d' }));
	const realNow = Date.now;
	Date.now = () => Date.UTC(2027, 2, 1);
	try {
		await rejected(sessionTokenService.refreshAccessToken(after));
	} finally {
		Date.now = realNow;
	}
});
