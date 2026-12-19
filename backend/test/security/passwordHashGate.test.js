// Mọi lần băm mật khẩu đi qua credentialService.hashPassword (passwordGate — utils/cpuGate.js:
// giới hạn số bcrypt chạy cùng lúc). Gọi thẳng bcrypt.hash ở nơi khác (cấp tài khoản hàng loạt,
// đặt lại mật khẩu…) chạy bcrypt ngoài cổng, cùng lúc với đợt đăng nhập dồn dập là chiếm hết
// threadpool của libuv.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC = path.join(__dirname, '../../src');
const ALLOWED = path.join(SRC, 'modules/auth/credentialService.js');

const walk = (dir) =>
	fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
		const p = path.join(dir, d.name);
		if (d.isDirectory()) return walk(p);
		return d.name.endsWith('.js') ? [p] : [];
	});

test('chỉ credentialService gọi bcrypt.hash / hashSync', () => {
	const offenders = walk(SRC)
		.filter((f) => f !== ALLOWED)
		.filter((f) => /\bbcrypt\.hash(Sync)?\s*\(/.test(fs.readFileSync(f, 'utf8')))
		.map((f) => path.relative(SRC, f));
	assert.deepEqual(offenders, []);
});
