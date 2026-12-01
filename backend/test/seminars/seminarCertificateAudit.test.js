// H045 / H071 — xuất giấy chứng nhận: số giấy từ Excel không có trong sổ CME của hội nghị
// được ghi log + báo qua header; mỗi lượt xuất có ký số ghi 1 dòng signing_logs với hash
// tệp PDF mẫu đang dùng (đối chiếu nội dung được ký bằng chứng thư bệnh viện).
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const fsSync = require('fs');
const { Writable } = require('stream');

process.env.UPLOADS_DIR = fsSync.mkdtempSync(path.join(os.tmpdir(), 'cert-audit-'));
const { install } = require('../auth/fakeDb');
install(async (text) => {
	if (/SELECT cme_certificate_no FROM seminar_participants/.test(text))
		return [{ cme_certificate_no: '0261' }, { cme_certificate_no: '0262' }];
	return [];
});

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
require('../../src/modules/seminars/certificate/certificateFonts').fontCharsets = async () => ({});
require('../../src/modules/seminars/certificate/certificateRender').createRenderer =
	async (pdf) => () =>
		Buffer.from(`${pdf}`);
require('../../src/modules/seminars/seminarParticipantService').ensureSeminar = async () => ({
	id: 'HN1',
	cme_default_credits: 4,
});
require('../../src/modules/seminars/seminarImportService').parseWorkbook = async () => ({
	rows: [
		{ row: 2, sqd_raw: '261', full_name: 'Người A' },
		{ row: 3, sqd_raw: '999', full_name: 'Người Ngoài Sổ' },
	],
});
const signingService = require('../../src/modules/signing/signingService');
signingService.certificateSigner = async () => async (pdf) => Buffer.from(`signed:${pdf}`);
const signingRepo = require('../../src/modules/signing/signingRepository');
const logs = [];
signingRepo.insertLog = async (l) => {
	logs.push(l);
};

const svc = require('../../src/modules/seminars/seminarCertificateService');
test.after(() => fsSync.rmSync(process.env.UPLOADS_DIR, { recursive: true, force: true }));

const fakeRes = () => {
	const headers = {};
	const res = new Writable({ write: (_c, _e, cb) => cb() });
	Object.assign(res, { setHeader: (k, v) => (headers[k] = v), headers });
	return res;
};
const signer = { permissions: new Set(['signing:sign']), id: 'U-sign' };

test('Excel: số không có trong sổ CME bị liệt kê', async () => {
	const people = await svc.peopleFromExcel('HN1', Buffer.from('x'));
	assert.deepEqual(people.unregistered, ['0999']);
});

test('xuất có ký: ghi hash mẫu vào signing_logs + header số giấy ngoài sổ', async () => {
	await svc.saveTemplate('HN1', { buffer: Buffer.from('PDF-MAU'), originalname: 'mau.pdf' }, 'U1');
	logs.length = 0;
	const people = await svc.peopleFromExcel('HN1', Buffer.from('x'));
	const sign = await svc.signerFor('HN1', signer, '1');
	const res = fakeRes();
	await svc.streamZip(res, 'HN1', people, 'a.zip', { signer: sign });
	const tplLog = logs.find((l) => l.endpoint === 'certificate/template');
	assert.ok(tplLog, 'có dòng nhật ký mẫu');
	assert.equal(tplLog.inputSha256, crypto.createHash('sha256').update('PDF-MAU').digest('hex'));
	assert.equal(tplLog.actorId, 'U-sign');
	assert.equal(tplLog.docRef, 'HN1');
	assert.match(tplLog.errorMessage, /0999/);
	assert.equal(res.headers['X-Certificate-Unregistered'], '1');
	assert.equal(res.headers['X-Certificate-Signed'], '1');
});

test('xuất không ký: không ghi signing_logs', async () => {
	logs.length = 0;
	const people = await svc.peopleFromParticipants('HN1');
	assert.equal(people.length, 0);
	const res = fakeRes();
	await svc.streamZip(res, 'HN1', [{ so: '0261', full_name: 'A' }], 'a.zip', { signer: null });
	assert.equal(logs.length, 0);
});
