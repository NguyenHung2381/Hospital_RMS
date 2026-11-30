// Mẫu giấy chứng nhận CME: lưu mẫu không dở dang (cấu hình + PDF luôn cùng phiên bản),
// lưu với phiên bản cũ bị 409, số giấy trùng trong Excel bị chặn.
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fsSync = require('fs');

process.env.UPLOADS_DIR = fsSync.mkdtempSync(path.join(os.tmpdir(), 'cert-tpl-'));
const { install } = require('../auth/fakeDb');
install(async () => []);

// Bộ xử lý PDF thật nặng — thay bằng bản giả: "PDF" là chuỗi để biết bản nào được dùng
const tpl = require('../../src/modules/seminars/certificate/certificateTemplate');
tpl.prepareTemplate = async (buf) => ({
	pdf: Buffer.from(buf),
	preview: Buffer.from('jpg'),
	page: { width: 595, height: 842 },
	slots: { full_name: { x0: 10, x1: 100, baseline: 50, size: 12 } },
	unknown: [],
	texts: [],
	vector: false,
});
const removeTextsImpl = async (base) => ({
	pdf: Buffer.from(`${base}+edited`),
	preview: Buffer.from('jpg'),
});
tpl.removeTexts = (...a) => removeTextsImpl(...a);
require('../../src/modules/seminars/certificate/certificateFonts').fontCharsets = async () => ({});
const layout = require('../../src/modules/seminars/certificate/certificateLayout');
layout.applyEdits = (meta, edits) => ({ ...meta.slots, ...edits });
layout.applyTextEdits = (_meta, edits) => edits;
require('../../src/modules/seminars/certificate/certificateRender').createRenderer =
	async (pdf, meta) => () =>
		Buffer.from(`${pdf}|${JSON.stringify(meta.slots.full_name)}`);
require('../../src/modules/seminars/seminarParticipantService').ensureSeminar = async () => ({
	id: 'HN1',
});

const svc = require('../../src/modules/seminars/seminarCertificateService');
test.after(() => fsSync.rmSync(process.env.UPLOADS_DIR, { recursive: true, force: true }));
const dir = path.join(process.env.UPLOADS_DIR, 'seminars', 'HN1', 'certificate');
const upload = (content) =>
	svc.saveTemplate('HN1', { buffer: Buffer.from(content), originalname: 'mau.pdf' }, 'U1');

test('thay mẫu: PDF mới ghi dưới tên mới, tệp cũ được dọn, bộ xuất dùng PDF mới', async () => {
	await upload('PDF-A');
	await upload('PDF-B');
	const out = String(await svc.previewPdf('HN1'));
	assert.ok(out.startsWith('PDF-B|'), out);
	const pdfs = fsSync.readdirSync(dir).filter((f) => f.endsWith('.pdf'));
	assert.equal(pdfs.length, 2, `còn đúng bản in + bản gốc: ${pdfs}`);
});

test('lưu lỗi giữa chừng ⇒ bộ xuất vẫn dùng cặp cấu hình + PDF cũ', async () => {
	await upload('PDF-C');
	const before = String(await svc.previewPdf('HN1'));
	// Dựng lại PDF xong nhưng bước sau lỗi (trước đây PDF mới đã đè lên tệp cũ)
	const fs = require('fs/promises');
	const realRename = fs.rename;
	fs.rename = async (from, to) => {
		if (String(to).endsWith('template.json')) throw new Error('đĩa đầy');
		return realRename(from, to);
	};
	try {
		await assert.rejects(
			svc.saveLayout('HN1', {
				slots: { full_name: { x0: 99, x1: 200, baseline: 80, size: 14 } },
				texts: { t1: { text: 'Hội nghị mới' } },
			}),
			/đĩa đầy/,
		);
	} finally {
		fs.rename = realRename;
	}
	assert.equal(String(await svc.previewPdf('HN1')), before);
});

test('lưu với phiên bản cũ (người khác vừa lưu) ⇒ 409, không ghi đè', async () => {
	await upload('PDF-D');
	const a = await svc.getLayout('HN1');
	const b = await svc.getLayout('HN1');
	assert.equal(a.rev, b.rev);
	const saved = await svc.saveLayout('HN1', {
		slots: { full_name: { x0: 1, x1: 2, baseline: 3, size: 4 } },
		rev: a.rev,
	});
	assert.equal(saved.rev, a.rev + 1);
	await assert.rejects(
		svc.saveLayout('HN1', {
			slots: { full_name: { x0: 9, x1: 9, baseline: 9, size: 9 } },
			rev: b.rev,
		}),
		{ statusCode: 409 },
	);
	assert.match(String(await svc.previewPdf('HN1')), /"x0":1,/);
});

test('Excel: 2 người cùng số giấy (261 và 0261) ⇒ 400, nêu rõ dòng', () => {
	const { assertUniqueSo } = svc._test;
	const people = [
		{ so: '0261', full_name: 'Nguyễn A' },
		{ so: '0262', full_name: 'Trần B' },
		{ so: '00261', full_name: 'Lê C' },
		{ so: '', full_name: 'Không số' },
		{ so: '', full_name: 'Không số 2' },
	];
	assert.throws(
		() => assertUniqueSo(people, [{ row: 5 }, { row: 6 }, { row: 9 }, { row: 10 }, { row: 11 }]),
		(err) => err.statusCode === 400 && /dòng 5 \(Nguyễn A\), dòng 9 \(Lê C\)/.test(err.message),
	);
	assert.doesNotThrow(() => assertUniqueSo(people.slice(0, 2), []));
});
