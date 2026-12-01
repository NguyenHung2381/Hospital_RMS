// Hardening H6 — cổng công khai:
//   H059: form công khai kèm file kiểm captcha (header) / yếu tố thứ hai (header) TRƯỚC multer —
//         sai thì không file nào được ghi xuống đĩa;
//   H067: tra cứu theo CCCD (/public/lookup) và theo mã đề tài (/topics/:id/status) chỉ trừ lượt
//         SAI, theo (đối tượng + IP) và tổng — kẻ lạ không khóa được chính chủ;
//   H068: formConfigGuard fail-closed trên form công khai (đọc cấu hình lỗi ⇒ 503);
//   H070: nhãn trường tùy chỉnh của variant công khai chỉ gồm trường thuộc variant đó;
//   H018: updateMine không nói "CCCD thuộc hồ sơ khác", giới hạn số lần đổi CCCD / ngày.
process.env.JWT_SECRET = 'test-secret';
process.env.REDIS_HOST = '127.0.0.1';
process.env.REDIS_PORT = '1';
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.UPLOADS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'h6-uploads-'));
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { install } = require('../auth/fakeDb');

const db = { trainee: null, dupNid: false };
const log = install(async (text) => {
	if (/SELECT id, code FROM roles/.test(text)) return [{ id: 'VT03', code: 'dept_head' }];
	if (/FROM users u/.test(text) && /WHERE u.id = @uid/.test(text))
		return [{ id: 'U-H018', full_name: 'Lê Văn Bình', staff_number: 123, department_id: 'K1' }];
	if (/FROM trainees WHERE staff_user_id = @uid/.test(text)) return db.trainee ? [db.trainee] : [];
	if (/FROM trainees WHERE national_id = @nid AND id <> @tid/.test(text))
		return db.dupNid ? [{ x: 1 }] : [];
	return [];
});

const captchaCalls = [];
require('../../src/utils/captcha').verifyCaptcha = async (token, answer) => {
	captchaCalls.push([token, answer]);
	return token === 'ok';
};
const portalService = require('../../src/modules/public/publicPortalService');
const courseService = require('../../src/modules/public/publicCourseRegistrationService');

const { errorHandler } = require('../../src/middlewares/errorHandler');
let srv;
let base;
test.before(async () => {
	const app = express();
	app.set('trust proxy', true);
	app.use(express.json());
	app.use('/api/v1/public', require('../../src/modules/public/public.routes'));
	app.use(errorHandler);
	srv = app.listen(0, '127.0.0.1');
	await new Promise((r) => srv.once('listening', r));
	base = `http://127.0.0.1:${srv.address().port}/api/v1/public`;
});
test.after(() => new Promise((r) => srv.close(r)));

const filesOnDisk = () => {
	const out = [];
	const walk = (d) => {
		if (!fs.existsSync(d)) return;
		for (const e of fs.readdirSync(d, { withFileTypes: true }))
			e.isDirectory() ? walk(path.join(d, e.name)) : out.push(e.name);
	};
	walk(process.env.UPLOADS_DIR);
	return out;
};

const pdf = () =>
	new Blob([Buffer.from('%PDF-1.4\n' + 'x'.repeat(2000))], { type: 'application/pdf' });

// ─── H059 ───────────────────────────────────────────────────────────────────
test('H059: đề tài công khai kèm file — thiếu / sai captcha ở header ⇒ 400, không ghi file', async () => {
	const send = async (headers) => {
		const form = new FormData();
		form.append('data', JSON.stringify({ title: 'X', captcha_token: 'ok' }));
		form.append('files', pdf(), 'a.pdf');
		const res = await fetch(`${base}/topic-registration`, { method: 'POST', body: form, headers });
		return { status: res.status, body: await res.json() };
	};
	captchaCalls.length = 0;
	let r = await send({});
	assert.equal(r.status, 400);
	assert.match(r.body.message, /mã xác nhận/i);
	// Token trong field data không được dùng thay header
	assert.equal(captchaCalls.length, 0);
	r = await send({ 'X-Captcha-Token': 'bad', 'X-Captcha-Answer': '1' });
	assert.equal(r.status, 400);
	assert.deepEqual(captchaCalls, [['bad', '1']]);
	assert.deepEqual(filesOnDisk(), []);
});

test('H059: đăng ký khóa học kèm file — sai captcha ở header ⇒ 400 trước multer', async () => {
	const form = new FormData();
	form.append('data', JSON.stringify({ source: 'external', captcha_token: 'ok' }));
	form.append('files[national_id]', pdf(), 'cccd.pdf');
	const res = await fetch(`${base}/course-registration`, {
		method: 'POST',
		body: form,
		headers: { 'X-Captcha-Token': 'bad' },
	});
	assert.equal(res.status, 400);
	assert.deepEqual(filesOnDisk(), []);
});

test('H059: nộp file theo mã — yếu tố thứ hai ở header, kiểm trước multer', async () => {
	const calls = [];
	courseService.resolveAccess = async (code, factor, opts) => {
		calls.push({ code, factor, opts });
		if (factor.national_id === '040301001234') return { registration_code: code };
		const e = new Error(courseService.NOT_FOUND);
		e.statusCode = 404;
		throw e;
	};
	const send = async (proof) => {
		const form = new FormData();
		form.append('data', JSON.stringify({ national_id: '040301001234' }));
		form.append('file', pdf(), 'a.pdf');
		const headers = proof
			? { 'X-Registration-Proof': encodeURIComponent(JSON.stringify(proof)) }
			: {};
		const res = await fetch(`${base}/course-registration/DKABCDEFGH23/files/national_id`, {
			method: 'POST',
			body: form,
			headers,
		});
		return res.status;
	};
	// Không có header (yếu tố thứ hai chỉ nằm trong multipart) ⇒ 400, không gọi tra đơn
	assert.equal(await send(null), 400);
	assert.equal(calls.length, 0);
	// Email không được nhận ở bước này
	assert.equal(await send({ email: 'a@b.vn' }), 400);
	// Sai CCCD ⇒ 404 từ trước multer
	assert.equal(await send({ national_id: '999999999999' }), 404);
	assert.deepEqual(calls[0].opts, { allowEmail: false });
	assert.deepEqual(filesOnDisk(), []);
});

// ─── H067 ───────────────────────────────────────────────────────────────────
const post = (p, body, ip) =>
	fetch(base + p, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
		body: JSON.stringify(body),
	});

test('H067: /lookup — tra đúng không trừ lượt; kẻ lạ tra sai CCCD người khác không khóa chính chủ', async () => {
	portalService.lookupResults = async (nid, dob, name) =>
		nid === '040301001234' && dob === '2001-03-04' && name === 'Lê Văn Bình'
			? [{ full_name: 'Lê Văn Bình', course_name: 'K' }]
			: [];
	const right = { national_id: '040301001234', dob: '2001-03-04', full_name: 'Lê Văn Bình' };
	// lookupLimiter theo IP: 8 lượt / 15 phút ⇒ mỗi nhóm lượt dùng IP riêng
	for (let i = 0; i < 6; i++)
		assert.equal((await post('/lookup', right, `10.10.${i}.1`)).status, 200, `đúng ${i + 1}`);
	// Kẻ lạ ở 1 IP: 5 lượt sai ⇒ (CCCD + IP đó) bị chặn
	for (let i = 0; i < 5; i++)
		assert.equal(
			(await post('/lookup', { ...right, dob: `1990-01-0${i + 1}` }, '10.20.0.1')).status,
			200,
		);
	const blocked = await post('/lookup', right, '10.20.0.1');
	assert.equal(blocked.status, 429);
	// Chính chủ ở IP khác vẫn tra được
	const ok = await post('/lookup', right, '10.10.9.1');
	assert.equal(ok.status, 200);
	assert.equal((await ok.json()).data.length, 1);
});

test('H067: /lookup — dò phân tán nhiều IP vẫn bị chặn ở bộ đếm tổng (25 lượt sai)', async () => {
	const right = { national_id: '040301005555', dob: '2001-03-04', full_name: 'X' };
	for (let i = 0; i < 25; i++)
		assert.equal((await post('/lookup', right, `10.30.${i}.1`)).status, 200, `sai ${i + 1}`);
	assert.equal((await post('/lookup', right, '10.30.99.1')).status, 429);
});

test('H067: /topics/:id/status — chỉ lượt sai bị trừ, theo mã + IP', async () => {
	portalService.getTopicStatus = async (id, contact) =>
		contact === 'chu.nhiem@bv.vn' ? { id, title: 'T', status: 'submitted' } : null;
	const get = (contact, ip) =>
		fetch(`${base}/topics/NCKH_2026_001/status?contact=${encodeURIComponent(contact)}`, {
			headers: { 'X-Forwarded-For': ip },
		});
	for (let i = 0; i < 12; i++)
		assert.equal((await get('chu.nhiem@bv.vn', `10.40.${i}.1`)).status, 200);
	for (let i = 0; i < 10; i++)
		assert.equal((await get(`sai${i}.nhiem@bv.vn`, '10.41.0.1')).status, 404);
	assert.equal((await get('chu.nhiem@bv.vn', '10.41.0.1')).status, 429);
	assert.equal((await get('chu.nhiem@bv.vn', '10.42.0.1')).status, 200);
});

// ─── H068 ───────────────────────────────────────────────────────────────────
test('H068: formConfigGuard — đọc cấu hình lỗi: form công khai 503, form nội bộ cho qua', async () => {
	const formConfigService = require('../../src/modules/forms/formConfigService');
	const { formConfigGuard } = require('../../src/modules/forms/formConfigGuard');
	const orig = formConfigService.getResolved;
	formConfigService.getResolved = async () => {
		throw new Error('relation "form_configs" does not exist');
	};
	const run = (variant) =>
		new Promise((resolve) => {
			const res = {
				status(c) {
					this.code = c;
					return this;
				},
				json(b) {
					resolve({ status: this.code, body: b });
				},
			};
			formConfigGuard('topic', { variant, mode: 'create' })({ body: { custom: {} } }, res, (err) =>
				resolve({ next: true, err }),
			);
		});
	try {
		const pub = await run('public');
		assert.equal(pub.status, 503);
		const admin = await run('admin');
		assert.deepEqual(admin, { next: true, err: undefined });
	} finally {
		formConfigService.getResolved = orig;
	}
});

// ─── H070 ───────────────────────────────────────────────────────────────────
test('H070: labels của variant công khai chỉ gồm trường tùy chỉnh thuộc variant đó', () => {
	const rules = require('../../src/modules/forms/fieldRules');
	const form = { key: 'topic', fields: [], variants: [{ key: 'admin' }, { key: 'public' }] };
	const override = {
		custom: [
			{ key: 'c_all', label: 'Cho mọi form', type: 'text' },
			{ key: 'c_pub', label: 'Công khai', type: 'text', variants: ['public'] },
			{ key: 'c_admin', label: 'Ghi chú nội bộ của admin', type: 'text', variants: ['admin'] },
		],
	};
	const pub = rules.resolve(form, override, 'public');
	assert.deepEqual(
		pub.labels.map((l) => l.key),
		['c_all', 'c_pub'],
	);
	assert.ok(!JSON.stringify(pub).includes('nội bộ của admin'));
	// Màn nội bộ vẫn cần nhãn của mọi trường để hiện đủ giá trị đã lưu
	assert.deepEqual(
		rules.resolve(form, override, 'admin').labels.map((l) => l.key),
		['c_all', 'c_pub', 'c_admin'],
	);
});

// ─── H018 ───────────────────────────────────────────────────────────────────
test('H018: updateMine — CCCD trùng hồ sơ khác: câu chung; quá 5 lần đổi / ngày thì giữ lại mọi số mới', async () => {
	const profile = require('../../src/modules/public/registrationProfileService');
	const traineeService = require('../../src/modules/training/trainees/traineeService');
	const updates = [];
	traineeService.update = async (id, data) => updates.push({ id, data });
	db.trainee = { id: 'HV1', national_id: '040301000001' };
	const user = { id: 'U-H018' };

	db.dupNid = true;
	const r1 = await profile.updateMine(user, { national_id: '040301000777' });
	assert.equal(r1.skipped.length, 1);
	assert.equal(r1.skipped[0].key, 'national_id');
	assert.doesNotMatch(r1.skipped[0].reason, /hồ sơ học viên khác|đang gắn với/);
	const dupReason = r1.skipped[0].reason;

	// Số CCCD không trùng thì vẫn lưu
	db.dupNid = false;
	const r2 = await profile.updateMine(user, { national_id: '040301000778' });
	assert.deepEqual(r2.skipped, []);
	assert.ok(r2.updated.includes('national_id'));

	// Đã thử 2 số mới; 3 số nữa vẫn kiểm bình thường, từ số thứ 6 thì bị giữ lại dù không trùng —
	// cùng câu với khi trùng ⇒ không dò được
	for (let i = 0; i < 3; i++) await profile.updateMine(user, { national_id: `04030100090${i}` });
	const before = log.filter((q) => /national_id = @nid AND id <> @tid/.test(q.text)).length;
	const r6 = await profile.updateMine(user, { national_id: '040301000999' });
	assert.deepEqual(r6.skipped, [{ key: 'national_id', reason: dupReason }]);
	assert.ok(!r6.updated.includes('national_id'));
	assert.equal(
		log.filter((q) => /national_id = @nid AND id <> @tid/.test(q.text)).length,
		before,
		'hết lượt thì không tra CSDL nữa',
	);
	// Gửi lại đúng số đang có: không tính lượt, không báo gì
	const same = await profile.updateMine(user, { national_id: '040301000001' });
	assert.deepEqual(same.skipped, []);
});

test('H059: captcha đúng ở header ⇒ qua multer, validator không đòi captcha_token trong data', async () => {
	const form = new FormData();
	form.append('data', JSON.stringify({ full_name: 'A' }));
	form.append('files', pdf(), 'a.pdf');
	const res = await fetch(`${base}/topic-registration`, {
		method: 'POST',
		body: form,
		headers: { 'X-Captcha-Token': 'ok', 'X-Captcha-Answer': '1' },
	});
	const body = await res.json();
	assert.equal(res.status, 400);
	const paths = (body.errors ?? []).map((e) => e.path);
	assert.ok(paths.includes('title'), JSON.stringify(body));
	assert.ok(!paths.includes('captcha_token'), JSON.stringify(body));
	// File tạm bị dọn khi trả lỗi
	await new Promise((r) => setTimeout(r, 50));
	assert.deepEqual(
		filesOnDisk().filter((n) => !n.startsWith('.')),
		[],
	);
});
