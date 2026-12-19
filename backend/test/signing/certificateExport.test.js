// Phần chung xuất giấy chứng nhận kèm ký số (signing/certificateExport) — dùng cho giấy
// Phụ lục II và giấy hội nghị. Bộ ký + nhật ký giả, không cần DB, không gọi mạng.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Writable } = require('stream');

require('../../src/config/logger').error = () => {};
const signingService = require('../../src/modules/signing/signingService');
const signed = [];
signingService.certificateSigner = async (meta) => async (pdf, ref) => {
	signed.push({ meta, ref });
	return Buffer.from(`signed:${pdf}`);
};
const signingRepo = require('../../src/modules/signing/signingRepository');
const logs = [];
signingRepo.insertLog = async (l) => {
	logs.push(l);
};
const { signerFor, streamZip } = require('../../src/modules/signing/certificateExport');

const fakeRes = () => {
	const headers = {};
	const chunks = [];
	const res = new Writable({
		write: (c, _e, cb) => {
			chunks.push(c);
			cb();
		},
	});
	Object.assign(res, { setHeader: (k, v) => (headers[k] = v), headers, chunks });
	return res;
};
const canSign = { permissions: new Set(['signing:sign']), id: 'U1' };
const items = ['a', 'b', 'c', 'd', 'e', 'f'];
const base = {
	render: async (/** @type {string} */ x) => Buffer.from(`pdf-${x}`),
	fileName: (/** @type {string} */ x, /** @type {number} */ i) => `${i}-${x}.pdf`,
	ref: (/** @type {string} */ x) => `R-${x}`,
};

test('signerFor: không yêu cầu ký ⇒ null; thiếu quyền ⇒ 403', async () => {
	assert.equal(await signerFor(canSign, '0', { docType: 't', docRef: 'X' }), null);
	await assert.rejects(
		signerFor({ permissions: new Set(), id: 'U2' }, true, { docType: 't', docRef: 'X' }),
		(err) => err.status === 403 || err.statusCode === 403,
	);
});

test('ZIP có ký: ký từng giấy theo ref, lưu bản đã ký, ghi hash mẫu khi có mẫu', async () => {
	signed.length = 0;
	logs.length = 0;
	const kept = [];
	const signer = await signerFor(canSign, '1', { docType: 'course_certificate', docRef: 'K1' });
	const res = fakeRes();
	await streamZip(res, items, 'a.zip', {
		...base,
		signer,
		keep: async (x, pdf) => {
			kept.push([x, String(pdf)]);
		},
		template: { pdf: Buffer.from('MAU'), note: 'ghi chú' },
		headers: { 'X-Extra': '1' },
	});
	assert.deepEqual(
		signed.map((s) => s.ref),
		items.map((x) => `R-${x}`),
	);
	assert.equal(signed[0].meta.actorId, 'U1');
	assert.deepEqual(kept[0], ['a', 'signed:pdf-a']);
	assert.equal(kept.length, items.length);
	assert.equal(logs.length, 1);
	assert.equal(logs[0].endpoint, 'certificate/template');
	assert.equal(logs[0].docRef, 'K1');
	assert.equal(logs[0].errorMessage, 'ghi chú');
	assert.equal(res.headers['X-Certificate-Count'], String(items.length));
	assert.equal(res.headers['X-Certificate-Signed'], '1');
	assert.equal(res.headers['X-Extra'], '1');
	const zip = Buffer.concat(res.chunks).toString('latin1');
	for (const [i, x] of items.entries()) assert.ok(zip.includes(`${i}-${x}.pdf`));
});

test('ZIP không ký: không ghi nhật ký, không header ký số', async () => {
	logs.length = 0;
	const res = fakeRes();
	await streamZip(res, items.slice(0, 2), 'a.zip', {
		...base,
		template: { pdf: Buffer.from('M') },
	});
	assert.equal(logs.length, 0);
	assert.equal(res.headers['X-Certificate-Signed'], undefined);
});

test('ZIP rỗng ⇒ 400 trước khi gửi header', async () => {
	const res = fakeRes();
	await assert.rejects(streamZip(res, [], 'a.zip', base));
	assert.deepEqual(res.headers, {});
});
