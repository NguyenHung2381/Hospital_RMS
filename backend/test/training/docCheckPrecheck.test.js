// Kiểm trước file vừa chọn trên form đăng ký (docCheck/docCheckPrecheck.js): chỗ chạy giới hạn toàn
// hệ thống (khóa advisory trên CSDL giả), phân tích thật trên PDF có lớp chữ (không cần Tesseract),
// và dạng trả cho người nộp — chỉ lỗi rõ, không lộ tín hiệu nội bộ.
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { install } = require('../auth/fakeDb');

let slotFree = true;
let busyLocks = 0; // số lần giữ chỗ kế tiếp bị từ chối, sau đó theo slotFree
const log = install(async (text) => {
	if (/pg_try_advisory_xact_lock/.test(text)) return [{ ok: busyLocks-- > 0 ? false : slotFree }];
	return [];
});

const runner = require('../../src/modules/training/registration/docCheck/docCheckRunner');
const pre = require('../../src/modules/training/registration/docCheck/docCheckPrecheck');

test.after(() => runner.stop());

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'doc-precheck-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const makePdf = async (file, lines) => {
	const { PDFDocument } = require('pdf-lib');
	const fontkit = require('@pdf-lib/fontkit');
	const doc = await PDFDocument.create();
	doc.registerFontkit(fontkit);
	const font = await doc.embedFont(
		fs.readFileSync(path.join(__dirname, '../../src/assets/fonts/Inter-Regular.ttf')),
	);
	const page = doc.addPage([595, 842]);
	lines.forEach((l, i) => page.drawText(l, { x: 50, y: 780 - i * 26, size: 12, font }));
	const out = path.join(tmp, file);
	fs.writeFileSync(out, await doc.save());
	return out;
};

const DECISION_LINES = [
	'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM',
	'QUYẾT ĐỊNH',
	'Về việc cử viên chức đi học',
	'Căn cứ Luật Viên chức;',
	'Theo đề nghị của Trưởng phòng Tổ chức cán bộ,',
	'Điều 1. Cử bà Nguyễn Văn An tham gia khóa học đào tạo liên tục.',
	'Điều 2. Thủ trưởng các đơn vị chịu trách nhiệm thi hành quyết định này.',
	'Nơi nhận: như Điều 2.',
];

test('precheck thật: quyết định đúng ô ⇒ ok; nộp vào ô CCCD ⇒ báo có vẻ là Quyết định', async () => {
	slotFree = true;
	const pdf = await makePdf('qd.pdf', DECISION_LINES);
	const ok = await pre.precheck({ filePath: pdf, mime: 'application/pdf', kind: 'decision' });
	assert.equal(ok.status, 'done');
	assert.equal(ok.level, 'ok');
	assert.match(ok.message ?? '', /Đúng loại giấy tờ: Quyết định cử đi học/);

	const wrong = await pre.precheck({ filePath: pdf, mime: 'application/pdf', kind: 'national_id' });
	assert.equal(wrong.status, 'done');
	assert.equal(wrong.level, 'warn');
	assert.equal(wrong.detected_label, 'Quyết định cử đi học');
	assert.match(
		wrong.message ?? '',
		/có vẻ là “Quyết định cử đi học”, không phải “Căn cước công dân”/,
	);
	// Chỉ có kết luận — không trả điểm số / tín hiệu / chữ đọc được
	assert.deepEqual(Object.keys(wrong).sort(), [
		'detected_label',
		'level',
		'message',
		'status',
		'verdict',
		'warnings',
	]);
	// Giữ chỗ bằng khóa advisory và luôn trả chỗ (rollback)
	assert.ok(log.some((l) => /pg_try_advisory_xact_lock/.test(l.text)));
	assert.equal(log.at(-1)?.text, 'ROLLBACK');
});

test('precheck: hết chỗ chạy, không chờ ⇒ busy, không phân tích', async () => {
	slotFree = false;
	log.length = 0;
	const r = await pre.precheck({ filePath: '/khong-co-file.pdf', kind: 'decision', waitMs: 0 });
	assert.deepEqual(r, { status: 'busy' });
	assert.equal(log.filter((l) => /pg_try_advisory_xact_lock/.test(l.text)).length, pre.SLOTS);
	assert.equal(log.at(-1)?.text, 'ROLLBACK');
	slotFree = true;
});

test('precheck: hết chỗ rồi có chỗ trong lúc chờ ⇒ vẫn kiểm (chọn liền nhiều file)', async () => {
	const pdf = await makePdf('cho.pdf', DECISION_LINES);
	slotFree = true;
	busyLocks = pre.SLOTS; // lượt đầu hết chỗ, lượt sau có — không đo giờ (máy CI chậm là trượt)
	log.length = 0;
	const r = await pre.precheck({ filePath: pdf, kind: 'decision', waitMs: 5_000 });
	assert.equal(r.status, 'done');
	const locks = log.filter((l) => /pg_try_advisory_xact_lock/.test(l.text)).length;
	assert.equal(locks, pre.SLOTS + 1, 'đã phải thử lại');
	// Mỗi lượt thử đều trả kết nối (rollback) — không giữ transaction trong lúc chờ
	assert.equal(log.filter((l) => l.text === 'ROLLBACK').length, 2);
});

test('precheck: loại không có luật nhận diện ⇒ skipped; file hỏng ⇒ error, không ném', async () => {
	assert.deepEqual(await pre.precheck({ filePath: 'x', kind: 'dossier' }), { status: 'skipped' });
	const r = await pre.precheck({ filePath: path.join(tmp, 'khong-ton-tai.pdf'), kind: 'decision' });
	assert.deepEqual(r, { status: 'error' });
});

test('router thật: loại lạ ⇒ 400; file giả đuôi ⇒ 400; PDF thật ⇒ kết luận, file tạm bị xóa', async () => {
	slotFree = true;
	const express = require('express');
	const { errorHandler } = require('../../src/middlewares/errorHandler');
	const { UPLOADS_ROOT } = require('../../src/utils/uploadPaths');
	const app = express();
	app.use(express.json());
	app.use('/api/v1/public', require('../../src/modules/public/public.routes'));
	app.use(errorHandler);
	const srv = app.listen(0, '127.0.0.1');
	await new Promise((r) => srv.once('listening', r));
	const tmpDir = path.join(UPLOADS_ROOT, '_tmp', 'public');
	const leftovers = () =>
		fs.existsSync(tmpDir) ? fs.readdirSync(tmpDir).filter((f) => f.includes('precheck-route')) : [];
	try {
		const base = `http://127.0.0.1:${srv.address().port}/api/v1/public/course-registration/precheck`;
		const send = (kind, name, bytes, data) => {
			const form = new FormData();
			form.append('file', new Blob([bytes]), name);
			if (data) form.append('data', JSON.stringify(data));
			return fetch(`${base}/${kind}`, { method: 'POST', body: form });
		};
		const pdf = fs.readFileSync(await makePdf('route.pdf', DECISION_LINES));

		let res = await send('dossier', 'precheck-route.pdf', pdf);
		assert.equal(res.status, 400);
		assert.match(await res.text(), /Loại hồ sơ không hợp lệ/);

		res = await send('decision', 'precheck-route.pdf', Buffer.from('MZ\x90\x00 day la file exe'));
		assert.equal(res.status, 400, 'nội dung không khớp đuôi .pdf');

		res = await send('decision', 'precheck-route.pdf', pdf, { national_id: '001099012345' });
		assert.equal(res.status, 200);
		const body = await res.json();
		assert.equal(body.data.status, 'done');
		assert.equal(body.data.level, 'ok');
		// Không lưu gì: file tạm bị xóa khi trả response
		await new Promise((r) => setTimeout(r, 100));
		assert.deepEqual(leftovers(), []);
	} finally {
		await new Promise((r) => srv.close(r));
	}
});

test('presentForApplicant: chỉ cảnh báo người nộp tự sửa được, lời nhắn ngôi thứ hai', () => {
	const r = pre.presentForApplicant('national_id', {
		status: 'done',
		sha256: 'x',
		verdict: 'ok',
		detected_kind: 'national_id',
		warnings: ['cccd_missing_back', 'name_not_found', 'id_mismatch'],
	});
	assert.equal(r.level, 'warn');
	assert.deepEqual(
		r.warnings?.map((w) => w.code),
		['cccd_missing_back', 'id_mismatch'],
		'name_not_found (OCR dễ sai) chỉ người duyệt thấy',
	);
	assert.match(r.warnings?.[1]?.message ?? '', /bạn đã khai/);

	const unclear = pre.presentForApplicant('degree', {
		status: 'done',
		sha256: 'x',
		verdict: 'unclear',
		warnings: [],
	});
	assert.equal(unclear.level, 'info');
	const blank = pre.presentForApplicant('degree', {
		status: 'done',
		sha256: 'x',
		verdict: 'unclear',
		warnings: ['blank'],
	});
	assert.equal(blank.level, 'warn');
	assert.deepEqual(pre.presentForApplicant('degree', { status: 'skipped', sha256: 'x' }), {
		status: 'skipped',
	});
});
