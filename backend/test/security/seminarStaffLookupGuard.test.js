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
	// IP theo X-Forwarded-For để thử ngân sách theo (đối tượng + IP)
	app.set('trust proxy', true);
	app.use(express.json());
	app.use('/api/v1/public', require('../../src/modules/public/public.routes'));
	app.use(errorHandler);
	srv = app.listen(0, '127.0.0.1');
	await new Promise((r) => srv.once('listening', r));
	base = `http://127.0.0.1:${srv.address().port}/api/v1/public/seminars/${TOKEN}/staff-lookup`;
});
test.after(() => new Promise((r) => srv.close(r)));

const lookup = async (body, ip = '10.0.0.1') => {
	const res = await fetch(base, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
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

// H067/H053: chỉ lượt tra SAI bị trừ — chính chủ tra đúng bao nhiêu lần cũng được; kẻ lạ gõ bừa
// mã NV của người khác từ 1 IP chỉ khóa (mã NV + IP đó), chính chủ ở IP khác vẫn tra được.
test('đúng cặp không bị trừ lượt; lượt sai theo mã NV khóa riêng từng IP', async () => {
	for (let i = 0; i < 15; i++) {
		const ok = await lookup({ staff_number: 778, captcha_token: 'ok' }, '10.1.0.1');
		assert.equal(ok.status, 200, `lượt ${i + 1}`);
		assert.equal(ok.body.data.full_name, 'Nguyễn Văn An');
	}
	// Kẻ lạ ở 10.1.0.2: gõ sai họ tên cho mã 778 — 10 lượt sai thì (778 + IP này) bị chặn
	for (let i = 0; i < 10; i++)
		assert.equal(
			(
				await lookup(
					{ staff_number: 778, captcha_token: 'ok', full_name: `ten sai ${i}` },
					'10.1.0.2',
				)
			).status,
			404,
		);
	const blocked = await lookup({ staff_number: 778, captcha_token: 'ok' }, '10.1.0.2');
	assert.equal(blocked.status, 429);
	assert.match(blocked.body.message, /Mã nhân viên này/);
	// Chính chủ ở IP khác không bị ảnh hưởng
	assert.equal((await lookup({ staff_number: 778, captcha_token: 'ok' }, '10.1.0.3')).status, 200);
});

test('bộ đếm tổng theo mã NV: dò phân tán qua nhiều IP vẫn bị chặn (5 × 10 lượt sai)', async () => {
	for (let ip = 1; ip <= 5; ip++)
		for (let i = 0; i < 10; i++) {
			const r = await lookup(
				{ staff_number: 777, captcha_token: 'ok', full_name: `sai ${ip}-${i}` },
				`10.2.${ip}.${i}`,
			);
			assert.equal(r.status, 404);
		}
	const r = await lookup({ staff_number: 777, captcha_token: 'ok' }, '10.2.9.9');
	assert.equal(r.status, 429);
	assert.match(r.body.message, /Mã nhân viên này/);
});

// H054: quét nhiều mã NV cho 1 họ tên đã biết — mỗi mã NV có ngân sách riêng nên phải chặn theo họ tên
test('H054: quét mã NV cho 1 họ tên qua nhiều IP — chặn theo họ tên (tổng 100 lượt sai)', async () => {
	const name = 'Trần Văn Quét';
	let sn = 2000;
	for (let ip = 1; ip <= 6; ip++)
		for (let i = 0; i < 17; i++) {
			const r = await lookup(
				{ staff_number: sn++, captcha_token: 'ok', full_name: name },
				`10.3.${ip}.1`,
			);
			if (r.status === 429) {
				assert.match(r.body.message, /Họ tên này/);
				assert.ok(sn - 2000 > 100, String(sn));
				return;
			}
			assert.equal(r.status, 404);
		}
	assert.fail('không bị chặn theo họ tên');
});

test('dò mã NV từ 1 IP: chặn sau 20 lượt tra sai (giới hạn theo IP của route)', async () => {
	const counts = {};
	let limited = null;
	for (let sn = 1; sn <= 40; sn++) {
		const r = await lookup({ staff_number: sn, captcha_token: 'ok', full_name: `x${sn}` });
		counts[r.status] = (counts[r.status] || 0) + 1;
		if (r.status === 429 && !limited) limited = r.body.message;
	}
	assert.match(limited ?? '', /Tra cứu sai quá nhiều lần/);
	// Các lượt sai ở test trước (400, 409) từ cùng IP cũng đã tính vào 20 lượt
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
	assert.equal(await enter({ source: 'internal', staff_number: '779' }), 400);
	assert.equal(await enter({ source: 'internal', staff_number: '779', captcha_token: 'bad' }), 400);
	assert.equal(await enter({ source: 'internal', staff_number: '779', captcha_token: 'ok' }), 404);
	assert.equal(await enter({ source: 'external' }), 404);
});
