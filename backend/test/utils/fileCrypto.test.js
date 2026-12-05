// Mã hóa file giấy tờ cá nhân trên đĩa (utils/fileCrypto.js) + phục vụ link /uploads đã mã hóa
// (utils/encryptedUploads.js). Khóa thử đặt qua FILES_ENC_KEY, file ghi vào thư mục tạm.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rms-filecrypto-'));
test.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
process.env.LOG_LEVEL = 'silent';
process.env.FILES_ENC_KEY = 'ab'.repeat(32);
process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');
const fileCrypto = require('../../src/utils/fileCrypto');
const { UPLOADS_ROOT } = require('../../src/utils/uploadPaths');
const { serveEncryptedUpload } = require('../../src/utils/encryptedUploads');
fs.mkdirSync(UPLOADS_ROOT, { recursive: true });

const PDF = Buffer.from('%PDF-1.7\nnội dung CCCD 001234567890\n%%EOF');

test('encryptFile: file trên đĩa không còn chứa nội dung gốc; readFile trả lại đúng nội dung', async () => {
	const file = path.join(UPLOADS_ROOT, 'a1b2c3.pdf');
	fs.writeFileSync(file, PDF);
	assert.equal(await fileCrypto.encryptFile(file), true);
	const onDisk = fs.readFileSync(file);
	assert.ok(fileCrypto.isEncrypted(onDisk));
	assert.equal(onDisk.includes(Buffer.from('001234567890')), false);
	assert.deepEqual(await fileCrypto.readFile(file), PDF);
	// Chạy lại không mã hóa chồng
	assert.equal(await fileCrypto.encryptFile(file), false);
	assert.deepEqual(await fileCrypto.readFile(file), PDF);
});

test('encryptFile: từ chối file ngoài thư mục uploads', async () => {
	const file = path.join(tmpDir, 'outside.pdf');
	fs.writeFileSync(file, PDF);
	await assert.rejects(fileCrypto.encryptFile(file), /ngoài thư mục uploads/);
	assert.equal(fileCrypto.isEncrypted(fs.readFileSync(file)), false);
});

test('readFile: file cũ chưa mã hóa đọc như thường', async () => {
	const file = path.join(tmpDir, 'plain.pdf');
	fs.writeFileSync(file, PDF);
	assert.deepEqual(await fileCrypto.readFile(file), PDF);
});

test('đổi chỗ / đổi tên file đã mã hóa, sửa bản mã hoặc sai khóa ⇒ không giải mã được', () => {
	const enc = fileCrypto.encryptBuffer(PDF, 'x1.pdf');
	assert.throws(() => fileCrypto.decryptBuffer(enc, 'x2.pdf'));
	const tampered = Buffer.from(enc);
	tampered[tampered.length - 1] ^= 1;
	assert.throws(() => fileCrypto.decryptBuffer(tampered, 'x1.pdf'));
	// Cùng tên ở thư mục khác (gộp học viên) vẫn đọc được
	assert.deepEqual(fileCrypto.decryptBuffer(enc, '/khac/x1.pdf'), PDF);
	process.env.FILES_ENC_KEY = 'cd'.repeat(32);
	fileCrypto.reset();
	try {
		assert.throws(() => fileCrypto.decryptBuffer(enc, 'x1.pdf'));
	} finally {
		process.env.FILES_ENC_KEY = 'ab'.repeat(32);
		fileCrypto.reset();
	}
});

test('UPLOAD_ENCRYPTION=false: không mã hóa file mới (trừ khi script ép force)', async () => {
	const file = path.join(UPLOADS_ROOT, 'off.pdf');
	fs.writeFileSync(file, PDF);
	process.env.UPLOAD_ENCRYPTION = 'false';
	try {
		assert.equal(await fileCrypto.encryptFile(file), false);
		assert.equal(fileCrypto.isEncrypted(fs.readFileSync(file)), false);
		assert.equal(await fileCrypto.encryptFile(file, { force: true }), true);
	} finally {
		delete process.env.UPLOAD_ENCRYPTION;
	}
});

test('isEncryptedPath: chỉ giấy tờ hồ sơ đăng ký và hồ sơ học viên', () => {
	assert.ok(fileCrypto.isEncryptedPath('/training/course_registration/DK1/a.pdf'));
	assert.ok(fileCrypto.isEncryptedPath('/training/trainee_document/HV1/a.jpg'));
	assert.equal(fileCrypto.isEncryptedPath('/training/course_document/K1/a.pdf'), false);
	assert.equal(fileCrypto.isEncryptedPath('/topics/T1/a.pdf'), false);
});

// ─── Phục vụ link /uploads ───────────────────────────────────────────────────
const fakeRes = () => {
	const res = { headers: {}, statusCode: 200, body: null, ended: false };
	res.type = (t) => {
		res.headers['content-type'] = t;
		return res;
	};
	res.setHeader = (k, v) => {
		res.headers[k.toLowerCase()] = v;
	};
	res.status = (c) => {
		res.statusCode = c;
		return res;
	};
	res.json = (b) => {
		res.body = b;
		res.ended = true;
		return res;
	};
	res.end = (b) => {
		res.body = b ?? null;
		res.ended = true;
		return res;
	};
	return res;
};
const call = async (urlPath, method = 'GET') => {
	const res = fakeRes();
	let nexted = false;
	const headersSet = [];
	await serveEncryptedUpload((_res, p) => headersSet.push(p))(
		{ method, path: urlPath },
		res,
		() => {
			nexted = true;
		},
	);
	return { res, nexted, headersSet };
};

test('serveEncryptedUpload: giải mã giấy tờ đã mã hóa; file khác / chưa mã hóa / thiếu ⇒ để express.static', async () => {
	const dir = path.join(UPLOADS_ROOT, 'training', 'trainee_document', '__test_enc__');
	fs.mkdirSync(dir, { recursive: true });
	const enc = path.join(dir, 'f1.pdf');
	fs.writeFileSync(enc, PDF);
	await fileCrypto.encryptFile(enc);
	fs.writeFileSync(path.join(dir, 'old.pdf'), PDF);

	const ok = await call('/training/trainee_document/__test_enc__/f1.pdf');
	assert.equal(ok.nexted, false);
	assert.deepEqual(ok.res.body, PDF);
	assert.equal(ok.res.headers['content-length'], String(PDF.length));
	assert.equal(ok.headersSet.length, 1, 'gọi setUploadHeaders như express.static');

	const head = await call('/training/trainee_document/__test_enc__/f1.pdf', 'HEAD');
	assert.equal(head.res.body, null);

	assert.equal((await call('/training/trainee_document/__test_enc__/old.pdf')).nexted, true);
	assert.equal((await call('/training/trainee_document/__test_enc__/khong-co.pdf')).nexted, true);
	assert.equal((await call('/training/course_document/K1/a.pdf')).nexted, true);
	assert.equal((await call('/training/trainee_document/../../../etc/passwd')).nexted, true);
});
