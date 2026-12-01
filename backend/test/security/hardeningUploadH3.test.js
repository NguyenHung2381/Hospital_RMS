// Hardening đợt 2 — phiên H3 (upload và phục vụ file): H058, H061, H011, H009, H010, H119.
process.env.REDIS_PORT = '1';
process.env.UPLOAD_URL_SECRET = 'test-secret';
// Đặt rỗng (= tắt ClamAV) chứ không delete — xem test/upload/secureUpload.test.js
process.env.CLAMAV_HOST = '';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const multer = require('multer');

require('../../src/modules/audit/securityEventService').log = async () => {};
const settings = {};
require('../../src/modules/settings/systemSettingService').getValue = async (key) =>
	settings[key] ?? process.env[key];

const clamav = require('../../src/utils/clamav');
const { secureUpload } = require('../../src/middlewares/secureUpload');
const { errorHandler } = require('../../src/middlewares/errorHandler');
const { matchesExtension } = require('../../src/utils/fileSignature');
const { uniqueFilename } = require('../../src/utils/uploadPaths');
const {
	signDeep,
	signUploadPath,
	signUploadUrlsInJson,
	verifyUploadSignature,
} = require('../../src/utils/signedUpload');
const { tesseractEnv } = require('../../src/modules/training/registration/docCheck/tesseractEnv');

const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n');

// ---------------------------------------------------------------- H058

const listen = (app) =>
	new Promise((resolve) => {
		const server = app.listen(0, () => resolve(server));
	});

const uploadApp = ({ user, rejectUnscanned }) => {
	const app = express();
	if (user) app.use((req, _res, next) => ((req.user = { id: 'U1' }), next()));
	const mw = secureUpload(multer({ storage: multer.memoryStorage() }), {
		quota: false,
		rejectUnscanned,
	});
	app.post('/up', mw.single('file'), (_req, res) => res.json({ ok: true }));
	app.use(errorHandler);
	return app;
};

const postFile = async (app) => {
	const server = await listen(app);
	try {
		const form = new FormData();
		form.append('file', new Blob([PDF]), 'a.pdf');
		const res = await fetch(`http://127.0.0.1:${server.address().port}/up`, {
			method: 'POST',
			body: form,
		});
		return { status: res.status, body: await res.json() };
	} finally {
		server.close();
	}
};

test('H058: clamav.scanFile báo too_large kèm giới hạn MB (không kết nối clamd)', async () => {
	settings.CLAMAV_HOST = '127.0.0.1';
	settings.CLAMAV_PORT = '1';
	settings.CLAMAV_MAX_MB = '1';
	try {
		const r = await clamav.scanFile({ originalname: 'x.pdf', size: 2 * 1048576, path: 'x' });
		assert.deepEqual(r, { skipped: 'too_large', maxMb: 1 });
	} finally {
		for (const k of ['CLAMAV_HOST', 'CLAMAV_PORT', 'CLAMAV_MAX_MB']) delete settings[k];
	}
});

test('H058: upload công khai quá cỡ quét ClamAV bị từ chối 413; nội bộ vẫn nhận', async (t) => {
	t.mock.method(clamav, 'scanFile', async () => ({ skipped: 'too_large', maxMb: 25 }));
	// Không có tài khoản ⇒ coi là công khai, kể cả khi route quên bật rejectUnscanned
	const anon = await postFile(uploadApp({ user: false }));
	assert.equal(anon.status, 413);
	assert.match(anon.body.message, /25MB/);
	// Route công khai có bật cờ (vd cổng nhân viên dùng chung middleware) ⇒ từ chối
	assert.equal((await postFile(uploadApp({ user: true, rejectUnscanned: true }))).status, 413);
	// Upload nội bộ có tài khoản: vẫn nhận (clamav.js đã ghi log cảnh báo)
	assert.equal((await postFile(uploadApp({ user: true }))).status, 200);
});

test('H058: file đã quét sạch / ClamAV tắt thì upload công khai vẫn qua', async (t) => {
	assert.equal((await postFile(uploadApp({ user: false }))).status, 200); // ClamAV tắt
	t.mock.method(clamav, 'scanFile', async () => ({ clean: true }));
	assert.equal((await postFile(uploadApp({ user: false }))).status, 200);
});

// ---------------------------------------------------------------- H061

test('H061: %PDF- phải ở đầu file (cho phép BOM / vài byte khoảng trắng)', () => {
	assert.equal(matchesExtension('.pdf', PDF), true);
	assert.equal(matchesExtension('.pdf', Buffer.from('﻿%PDF-1.4\n')), true); // BOM UTF-8
	assert.equal(matchesExtension('.pdf', Buffer.from('\r\n  %PDF-1.4\n')), true);
	// Polyglot HTML/PDF: trước đây lọt vì '%PDF-' nằm trong 1024 byte đầu
	const polyglot = Buffer.from('<html><script>alert(1)</script>%PDF-1.4\n');
	assert.equal(matchesExtension('.pdf', polyglot), false);
	assert.equal(matchesExtension('.pdf', Buffer.from(`${' '.repeat(40)}%PDF-1.4`)), false);
	assert.equal(matchesExtension('.pdf', Buffer.from('%PDF')), false);
});

test('H061: PDF thật do pdf-lib sinh ra vẫn đạt', async () => {
	const { PDFDocument } = require('pdf-lib');
	const doc = await PDFDocument.create();
	doc.addPage();
	assert.equal(matchesExtension('.pdf', Buffer.from(await doc.save())), true);
});

// ---------------------------------------------------------------- H011

test('H011: uniqueFilename chuẩn hoá đuôi về chữ thường [a-z0-9]', () => {
	assert.match(uniqueFilename('Báo cáo 1.PDF'), /^Bo_co_1-[0-9a-f]{32}\.pdf$/);
	assert.match(uniqueFilename('x.Do"c<x>'), /-[0-9a-f]{32}\.docx$/);
	assert.match(uniqueFilename('anh.p n%g'), /-[0-9a-f]{32}\.png$/);
	assert.match(uniqueFilename('khong-duoi'), /^khong-duoi-[0-9a-f]{32}$/);
	assert.match(uniqueFilename('a.€€'), /^a-[0-9a-f]{32}$/); // đuôi không còn ký tự hợp lệ ⇒ bỏ
	assert.match(uniqueFilename(`a.${'x'.repeat(50)}`), /-[0-9a-f]{32}\.x{10}$/);
});

// ---------------------------------------------------------------- H009

const callJson = async (url, body) => {
	const app = express();
	app.set('etag', false);
	app.use(signUploadUrlsInJson);
	app.get(/.*/, (_req, res) => res.json(body));
	const server = await listen(app);
	try {
		return await (await fetch(`http://127.0.0.1:${server.address().port}${url}`)).json();
	} finally {
		server.close();
	}
};

const IMG = '<img src="/uploads/topics/T1/comments/a.png">';
const SIGNED = /src="\/uploads\/topics\/T1\/comments\/a\.png\?exp=\d+&sig=[\w-]+"/;

test('H009: comment chỉ được ký trong response nhận xét hội đồng', async () => {
	const council = await callJson('/councils/my-progress', { comment: IMG, general_comment: IMG });
	assert.match(council.comment, SIGNED);
	assert.match(council.general_comment, SIGNED);
	assert.match((await callJson('/my-tasks', { comment: IMG })).comment, SIGNED);
	// Ý kiến duyệt đề tài / dashboard cũng tên `comment` (người dùng gõ tự do): KHÔNG ký
	for (const url of ['/topics/T1/approvals', '/dashboard', '/me/trainee-documents']) {
		const out = await callJson(url, { comment: IMG, general_comment: IMG });
		assert.equal(out.comment, IMG, url);
		assert.equal(out.general_comment, IMG, url);
	}
	// Tiền tố giống nhưng khác route
	assert.equal((await callJson('/councilsX', { comment: IMG })).comment, IMG);
});

test('H009: test_questions chỉ được ký trong route hội nghị', async () => {
	const q = JSON.stringify([{ image: '/uploads/seminars/S1/test/x.png' }]);
	const seminar = await callJson('/seminars/S1/tests', { test_questions: q });
	assert.match(JSON.parse(seminar.test_questions)[0].image, /\?exp=\d+&sig=/);
	const other = await callJson('/courses/C1', { test_questions: q });
	assert.equal(other.test_questions, q);
	// Trường file do server ghi vẫn được ký ở mọi route
	const files = await callJson('/topics/T1', { file_url: '/uploads/topics/T1/a.pdf' });
	assert.match(files.file_url, /\?exp=\d+&sig=/);
});

test('H009: signDeep gọi trực tiếp mặc định không ký trường nhúng ảnh', () => {
	assert.equal(signDeep({ comment: IMG }).comment, IMG);
});

// ---------------------------------------------------------------- H010

const expOf = (url) => Number(new URL(url, 'http://x').searchParams.get('exp'));

const verify = (url) =>
	new Promise((resolve) => {
		const u = new URL(url, 'http://x');
		const req = {
			path: u.pathname.slice('/uploads'.length),
			query: Object.fromEntries(u.searchParams),
		};
		const res = {
			statusCode: 200,
			set() {},
			status(c) {
				this.statusCode = c;
				return this;
			},
			json() {
				resolve(this.statusCode);
			},
			end() {
				resolve(this.statusCode);
			},
		};
		verifyUploadSignature(req, res, () => resolve(200));
	});

test('H010: hồ sơ đăng ký / học viên / chứng từ học phí dùng TTL ngắn (≤ 2 giờ)', async () => {
	const now = Math.floor(Date.now() / 1000);
	for (const p of [
		'/uploads/training/course_registration/E1/a.pdf',
		'/uploads/training/trainee_document/HV1/a.pdf',
		'/uploads/training/tuition_payment/E1/a.pdf',
	]) {
		const url = signUploadPath(p);
		assert.ok(expOf(url) - now <= 2 * 3600, p);
		assert.equal(await verify(url), 200, p);
	}
	// Thư mục thường: vẫn TTL 4 giờ (link sống tới 8 giờ)
	const topic = signUploadPath('/uploads/topics/T1/a.pdf');
	assert.ok(expOf(topic) - now > 2 * 3600);
	assert.equal(await verify(topic), 200);
});

test('H010: link hồ sơ nhạy cảm có exp vượt 2×TTL ngắn bị từ chối (dù chữ ký thường hợp lệ)', async () => {
	// Ký đường dẫn nhạy cảm với exp kiểu TTL thường — mô phỏng link phát hành trước khi rút TTL
	const crypto = require('crypto');
	const p = '/uploads/training/trainee_document/HV1/a.pdf';
	const exp = Math.floor(Date.now() / 1000) + 6 * 3600;
	const sig = crypto.createHmac('sha256', 'test-secret').update(`${p}\n${exp}`).digest('base64url');
	assert.equal(await verify(`${p}?exp=${exp}&sig=${sig}`), 403);
});

test('H010: văn bản trình ký không bao giờ được ký / phục vụ qua /uploads', async () => {
	const p = '/uploads/sign-requests/1/d1-v1.pdf';
	assert.equal(signUploadPath(p), p);
	const crypto = require('crypto');
	const exp = Math.floor(Date.now() / 1000) + 3600;
	const sig = crypto.createHmac('sha256', 'test-secret').update(`${p}\n${exp}`).digest('base64url');
	assert.equal(await verify(`${p}?exp=${exp}&sig=${sig}`), 403);
});

// ---------------------------------------------------------------- H119

test('H119: tesseract chỉ nhận env allowlist, không nhận bí mật', () => {
	const env = tesseractEnv({
		PATH: '/usr/bin',
		TESSDATA_PREFIX: '/usr/share/tessdata',
		LANG: 'C.UTF-8',
		JWT_SECRET: 'x',
		DB_PASSWORD: 'y',
		UPLOAD_URL_SECRET: 'z',
	});
	assert.deepEqual(env, {
		PATH: '/usr/bin',
		TESSDATA_PREFIX: '/usr/share/tessdata',
		LANG: 'C.UTF-8',
		OMP_THREAD_LIMIT: '1',
	});
	// Mặc định đọc process.env thật — không mang theo khoá bí mật
	process.env.JWT_SECRET_H119 = 'secret';
	assert.equal(tesseractEnv().JWT_SECRET_H119, undefined);
	delete process.env.JWT_SECRET_H119;
});
