// POST /public/seminars/:token/staff-lookup (họ tên + mã NV ⇒ thông tin nhân viên) chặn dò mã NV
// như tra vé — findings NV15: bắt captcha, chỉ nhận khi hội nghị còn mở đăng ký, giới hạn lượt
// tra SAI theo IP (lượt đúng không bị tính) và giới hạn theo từng mã NV.
process.env.JWT_SECRET = 'test-secret';
process.env.REDIS_HOST = '127.0.0.1';
process.env.REDIS_PORT = '1';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { install } = require('../auth/fakeDb');

const TOKEN = 'a'.repeat(32);
const seminar = { id: 'HN1', title: 'Hội nghị', scope: 'hosted', registration_open: true };
install(async (text, inputs) => {
	if (/WHERE s.public_token = @token/.test(text)) return inputs.token === TOKEN ? [seminar] : [];
	if (/FROM users u/.test(text))
		return [777, 778].includes(inputs.sn)
			? [{ id: `U${inputs.sn}`, full_name: 'Nguyễn Văn An', staff_number: inputs.sn }]
			: [];
	return [];
});
let captchaCalls = 0;
require('../../src/utils/captcha').verifyCaptcha = async (token) => {
	captchaCalls += 1;
	return token === 'ok';
};

const { errorHandler } = require('../../src/middlewares/errorHandler');
let srv;
let base;
test.before(async () => {
	const app = express();
	app.use(express.json());
	app.use('/api/v1/public', require('../../src/modules/public/public.routes'));
	app.use(errorHandler);
	srv = app.listen(0, '127.0.0.1');
	await new Promise((r) => srv.once('listening', r));
	base = `http://127.0.0.1:${srv.address().port}/api/v1/public/seminars/${TOKEN}/staff-lookup`;
});
test.after(() => new Promise((r) => srv.close(r)));

const lookup = async (body) => {
	const res = await fetch(base, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ full_name: 'nguyen van an', ...body }),
	});
	return { status: res.status, body: await res.json() };
};

test('thiếu / sai mã xác nhận → 400, không tra nhân viên', async () => {
	assert.equal((await lookup({ staff_number: 777 })).status, 400);
	const r = await lookup({ staff_number: 777, captcha_token: 'bad' });
	assert.equal(r.status, 400);
	assert.match(r.body.message, /xác nhận/);
	assert.equal(captchaCalls, 1);
});

test('hội nghị đã hết hạn đăng ký → 409', async () => {
	seminar.registration_open = false;
	try {
		assert.equal((await lookup({ staff_number: 777, captcha_token: 'ok' })).status, 409);
	} finally {
		seminar.registration_open = true;
	}
});

test('đúng captcha + đúng cặp → thông tin nhân viên; 1 mã NV chỉ tra được 10 lần / giờ', async () => {
	const ok = await lookup({ staff_number: 778, captcha_token: 'ok' });
	assert.equal(ok.status, 200);
	assert.equal(ok.body.data.full_name, 'Nguyễn Văn An');
	for (let i = 0; i < 9; i++)
		assert.equal((await lookup({ staff_number: 778, captcha_token: 'ok' })).status, 200);
	const blocked = await lookup({ staff_number: 778, captcha_token: 'ok' });
	assert.equal(blocked.status, 429);
	assert.match(blocked.body.message, /Mã nhân viên này/);
});

test('dò mã NV từ 1 IP: chặn sau 20 lượt tra sai', async () => {
	const counts = {};
	let limited = null;
	for (let sn = 1; sn <= 40; sn++) {
		const r = await lookup({ staff_number: sn, captcha_token: 'ok' });
		counts[r.status] = (counts[r.status] || 0) + 1;
		if (r.status === 429 && !limited) limited = r.body.message;
	}
	assert.match(limited ?? '', /Tra cứu sai quá nhiều lần/);
	// Các lượt sai ở test trước (400, 409, 429) cũng đã tính vào 20 lượt
	assert.ok((counts[404] ?? 0) <= 20, JSON.stringify(counts));
	// Bị chặn thì kể cả cặp đúng cũng không tra được nữa
	assert.equal((await lookup({ staff_number: 777, captcha_token: 'ok' })).status, 429);
});

// QR chung của đề: nhánh nội viện (họ tên + mã NV) cũng là chỗ dò mã NV ⇒ bắt captcha;
// ngoại viện (chỉ họ tên) thì không. Đề giả không tồn tại ⇒ qua được chốt chặn thì service 404.
test('QR chung: nội viện phải có captcha, ngoại viện không cần', async () => {
	const enter = async (body) => {
		const res = await fetch(base.replace(/seminars\/.*$/, `seminar-test-qr/${TOKEN}/enter`), {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ full_name: 'nguyen van an', ...body }),
		});
		return res.status;
	};
	assert.equal(await enter({ source: 'internal', staff_number: '777' }), 400);
	assert.equal(await enter({ source: 'internal', staff_number: '777', captcha_token: 'bad' }), 400);
	assert.equal(await enter({ source: 'internal', staff_number: '777', captcha_token: 'ok' }), 404);
	assert.equal(await enter({ source: 'external' }), 404);
});
