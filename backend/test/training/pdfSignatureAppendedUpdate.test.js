// Hồi quy C02: bản cập nhật nối sau chữ ký chỉ được coi là "chỉ thêm dữ liệu kiểm chứng dài hạn"
// (/DSS) khi kiểm theo cấu trúc — giữ /Root, catalog chỉ thêm /DSS, đối tượng đã ký không đổi, và
// bảng xref (cách trình đọc PDF tìm đối tượng) khớp với cách pdf-lib quét tuần tự.
// Fixture tự tạo CA và tự ký (pdfSignFixtures.js), không dùng file ký thật.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
	verifyPdfSignatures,
} = require('../../src/modules/training/registration/docCheck/signature/pdfSignature');
const {
	classifyAppendedUpdate,
} = require('../../src/modules/training/registration/docCheck/signature/pdfBytes');
const {
	createTrustStore,
} = require('../../src/modules/training/registration/docCheck/signature/trustStore');
const sigRules = require('../../src/modules/training/registration/docCheck/signature/signatureRules');
const fx = require('./pdfSignFixtures');

const FORGED = 'NOI DUNG SUA SAU KHI KY';

/**
 * Nối 1 bản cập nhật tăng dần ĐÚNG dạng: xref liệt kê từng đối tượng với offset thật, trailer có
 * /Prev = startxref cũ. objs = [số hiệu, dòng đầu đối tượng, thân]; xref ghi đè offset bằng
 * `xrefOverride` (số hiệu ⇒ offset) để giả lập xref trỏ sai chỗ.
 * @param {Buffer} pdf
 * @param {Array<[number, string, string]>} objs
 * @param {{ root?: string, pre?: string, xrefOverride?: Record<number, number>,
 *   extraEntries?: string[] }} [opts]
 */
function append(pdf, objs, { root, pre = '', xrefOverride = {}, extraEntries = [] } = {}) {
	const s = pdf.toString('latin1');
	const prev = Number(s.match(/startxref\s+(\d+)\s+%%EOF\s*$/)[1]);
	const rootRef = root ?? s.match(/\/Root\s+(\d+\s+\d+\s+R)/)[1];
	let out = '\n' + pre;
	/** @type {Array<[number, number, number]>} */
	const offs = [];
	for (const [num, header, body] of objs) {
		const gen = Number(header.trim().split(/\s+/)[1]);
		offs.push([num, gen, pdf.length + Buffer.byteLength(out, 'latin1')]);
		out += `${header}\n${body}\nendobj\n`;
	}
	const xrefAt = pdf.length + Buffer.byteLength(out, 'latin1');
	out += 'xref\n0 1\n0000000000 65535 f \n';
	for (const [num, gen, off] of offs.sort((a, b) => a[0] - b[0])) {
		const at = xrefOverride[num] ?? off;
		out += `${num} 1\n${String(at).padStart(10, '0')} ${String(gen).padStart(5, '0')} n \n`;
	}
	for (const e of extraEntries) out += e;
	out += `trailer\n<< /Size 200 /Root ${rootRef} /Prev ${prev} >>\nstartxref\n${xrefAt}\n%%EOF\n`;
	return Buffer.concat([pdf, Buffer.from(out, 'latin1')]);
}

const stream = (/** @type {string} */ body) =>
	`<< /Length ${Buffer.byteLength(body, 'latin1')} >>\nstream\n${body}\nendstream`;

let trust;
let subCa;
let signed;
let mupdf;
let contentNo; // số hiệu luồng nội dung của trang đã ký
let pageNo;
let fontKey;
let catalog; // { num, body } catalog của bản đã ký

test.before(async () => {
	mupdf = await import('mupdf');
	const longAgo = new Date('2015-01-01T00:00:00Z');
	const farAway = new Date('2045-01-01T00:00:00Z');
	const root = await fx.makeCert({
		cn: 'Test Root CA',
		o: 'Test PKI',
		ca: true,
		notBefore: longAgo,
		notAfter: farAway,
	});
	const sub = await fx.makeCert({
		cn: 'Test Sub CA',
		o: 'Test PKI',
		ca: true,
		issuer: root,
		notBefore: longAgo,
		notAfter: farAway,
	});
	const leaf = await fx.makeCert({ cn: 'NGUOI KY THU', o: 'Benh vien Thu', issuer: sub });
	trust = createTrustStore({ roots: [root.pem] });
	signed = await fx.signPdf(await fx.makeUnsignedPdf(), { signer: leaf, chain: [sub] });
	subCa = sub;
	const s = signed.toString('latin1');
	contentNo = Number(s.match(/\/Contents\s*\[?\s*(\d+)\s+0\s+R/)[1]);
	pageNo = Number(s.match(/(\d+) 0 obj\s*<<\s*\/Type \/Page\b(?!s)/)[1]);
	fontKey = s.match(/\/Font\s*<<\s*\/([^\s/<>[\]()]+)/)[1];
	const cat = s.match(
		/(\d+) 0 obj\s*<<((?:(?!endobj)[\s\S])*?\/Type \/Catalog(?:(?!endobj)[\s\S])*?)>>\s*endobj/,
	);
	catalog = { num: Number(cat[1]), body: cat[2] };
});

const signedEndOf = (/** @type {Buffer} */ b) => {
	const m = b.toString('latin1').match(/\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/);
	return Number(m[3]) + Number(m[4]);
};
const verify = (/** @type {Buffer} */ b) => verifyPdfSignatures(b, { trust });
/** Chữ trang 1 theo mupdf — trình đọc đi theo xref như phần mềm người duyệt dùng. */
const rendered = (/** @type {Buffer} */ b) => {
	const doc = mupdf.Document.openDocument(b, 'application/pdf');
	try {
		const page = doc.loadPage(0);
		const st = page.toStructuredText();
		const text = st.asText();
		st.destroy();
		page.destroy();
		return text;
	} finally {
		doc.destroy();
	}
};
const forgedContent = () => `BT /${fontKey} 14 Tf 20 150 Td (${FORGED}) Tj ET`;
const catalogWith = (/** @type {string} */ extra) => `<<${catalog.body}${extra}\n>>`;

/** Bản cập nhật phải bị coi là sửa nội dung: classify 'other', verdict modified. */
async function assertModified(buf, label) {
	assert.equal(await classifyAppendedUpdate(buf, signedEndOf(buf)), 'other', label);
	const r = await verify(buf);
	assert.equal(r.verdict, 'modified', `${label}: ${JSON.stringify(r.warnings)}`);
	assert.ok(r.warnings.includes('modified_after_signing'), label);
	assert.ok(!r.warnings.includes('updated_after_signing_ltv'), label);
}

test('bản gốc đã ký ⇒ valid, không có phần nối thêm', async () => {
	assert.equal(await classifyAppendedUpdate(signed, signedEndOf(signed)), 'none');
	const r = await verify(signed);
	assert.equal(r.verdict, 'valid', JSON.stringify(r.warnings));
});

test('thay /Root bằng catalog mới có /DSS + cây trang mới (tên /Type escape #) ⇒ modified', async () => {
	const buf = append(
		signed,
		[
			[100, '100 0 obj', '<< /Type /Catalog /Pages 101 0 R /DSS 102 0 R >>'],
			[101, '101 0 obj', '<< /Type /Pages /Kids [ 103 0 R ] /Count 1 >>'],
			[102, '102 0 obj', '<< /Certs [ ] >>'],
			[
				103,
				'103 0 obj',
				'<< /Type /P#61ge /Parent 101 0 R /MediaBox [ 0 0 300 200 ] /Contents 104 0 R ' +
					'/Resources << /Font << /F1 105 0 R >> >> >>',
			],
			[104, '104 0 obj', stream(`BT /F1 14 Tf 20 150 Td (${FORGED}) Tj ET`)],
			[105, '105 0 obj', '<< /Type /F#6fnt /Subtype /Type1 /BaseFont /Helvetica >>'],
		],
		{ root: '100 0 R' },
	);
	assert.match(rendered(buf), new RegExp(FORGED)); // trình đọc thấy nội dung giả
	await assertModified(buf, 'new-root');
});

test('ghi đè luồng nội dung bằng dòng đầu "0N 0 obj", /DSS chỉ nằm trong comment ⇒ modified', async () => {
	const buf = append(signed, [[contentNo, `0${contentNo} 0 obj`, stream(forgedContent())]], {
		pre: '% /DSS\n',
	});
	assert.match(rendered(buf), new RegExp(FORGED));
	await assertModified(buf, 'override-0N');
});

test('ghi đè bằng "N 00 obj" ⇒ modified', async () => {
	const buf = append(signed, [[contentNo, `${contentNo} 00 obj`, stream(forgedContent())]], {
		pre: '% /DSS\n',
	});
	await assertModified(buf, 'override-00');
});

test('/DSS chỉ nằm trong comment, catalog không đổi ⇒ không phải LTV', async () => {
	const buf = append(signed, [[150, '150 0 obj', '<< /Certs [ ] >>']], { pre: '% /DSS\n' });
	await assertModified(buf, 'comment-dss');
});

test('catalog thêm /DSS nhưng ghi đè trang đã ký bằng /Type /P#61ge ⇒ modified', async () => {
	const s = signed.toString('latin1');
	const page = s.match(new RegExp(`${pageNo} 0 obj\\s*<<([\\s\\S]*?)>>\\s*endobj`))[1];
	const forgedPage = page
		.replace('/Type /Page', '/Type /P#61ge')
		.replace(/\/Contents\s*\[[^\]]*\]/, '/Contents 151 0 R');
	const buf = append(signed, [
		[catalog.num, `${catalog.num} 0 obj`, catalogWith('/DSS 150 0 R')],
		[150, '150 0 obj', '<< /Certs [ ] >>'],
		[151, '151 0 obj', stream(forgedContent())],
		[pageNo, `${pageNo} 0 obj`, `<<${forgedPage}>>`],
	]);
	assert.match(rendered(buf), new RegExp(FORGED));
	await assertModified(buf, 'escaped-page');
});

test('xref trỏ vào thân stream của đối tượng /DSS mới ⇒ modified', async () => {
	// Đối tượng giả "N 0 obj" giấu trong thân 1 stream của DSS; pdf-lib (quét tuần tự) vẫn thấy
	// luồng nội dung cũ, còn trình đọc theo xref lấy bản giả
	const hidden = `${contentNo} 0 obj\n${stream(forgedContent())}\nendobj\n`;
	const objs = /** @type {Array<[number, string, string]>} */ ([
		[catalog.num, `${catalog.num} 0 obj`, catalogWith('/DSS 150 0 R')],
		[150, '150 0 obj', '<< /Certs [ 151 0 R ] >>'],
		[151, '151 0 obj', stream(hidden)],
	]);
	const probe = append(signed, objs);
	const at = probe.indexOf(hidden, signed.length);
	const buf = append(signed, objs, {
		extraEntries: [`${contentNo} 1\n${String(at).padStart(10, '0')} 00000 n \n`],
	});
	assert.equal(buf.indexOf(hidden, signed.length), at);
	assert.match(rendered(buf), new RegExp(FORGED));
	await assertModified(buf, 'xref-into-stream');
});

test('xref trỏ vào chuỗi trong từ điển /DSS mới ⇒ modified', async () => {
	// Giống ca trên nhưng giấu trong chuỗi ( ... ) — không có thân stream nào chứa "N G obj"
	const hidden = `${contentNo} 0 obj\n${stream(forgedContent())}\nendobj`;
	const objs = /** @type {Array<[number, string, string]>} */ ([
		[catalog.num, `${catalog.num} 0 obj`, catalogWith('/DSS 150 0 R')],
		[150, '150 0 obj', `<< /Certs [ ] /Note (${hidden}) >>`],
	]);
	const at = append(signed, objs).indexOf(hidden, signed.length);
	const buf = append(signed, objs, {
		extraEntries: [`${contentNo} 1\n${String(at).padStart(10, '0')} 00000 n \n`],
	});
	assert.match(rendered(buf), new RegExp(FORGED));
	await assertModified(buf, 'xref-into-string');
});

test('các biến thể khác: xóa đối tượng đã ký, đổi số thế hệ, /Length lệch, xref stream ⇒ modified', async () => {
	const ltvObjs = /** @type {Array<[number, string, string]>} */ ([
		[catalog.num, `${catalog.num} 0 obj`, catalogWith('/DSS 150 0 R')],
		[150, '150 0 obj', '<< /Certs [ ] >>'],
	]);
	// Mục 'f' xóa luồng nội dung đã ký (pdf-lib không theo xref nên vẫn thấy bản cũ)
	await assertModified(
		append(signed, ltvObjs, { extraEntries: [`${contentNo} 1\n0000000000 00001 f \n`] }),
		'free-entry',
	);
	// Cùng số hiệu, thế hệ 1: trang tham chiếu "N 0 R", mupdf bỏ qua số thế hệ
	await assertModified(
		append(signed, [...ltvObjs, [contentNo, `${contentNo} 1 obj`, stream(forgedContent())]]),
		'gen-bump',
	);
	// /Length khác thân stream pdf-lib đọc được (pdf-lib dò "endstream") ⇒ trình đọc theo /Length
	// lấy thiếu / thừa byte so với pdf-lib
	await assertModified(
		append(signed, [...ltvObjs, [151, '151 0 obj', '<< /Length 2 >>\nstream\nabcdef\nendstream']]),
		'length-mismatch',
	);
	// Đối tượng nén / xref stream (kể cả tên escape) ⇒ không kiểm được ⇒ không coi là LTV
	await assertModified(
		append(signed, [
			...ltvObjs,
			[151, '151 0 obj', '<< /Type /X#52ef /Length 0 >>\nstream\n\nendstream'],
		]),
		'xref-stream',
	);
});

test('bản LTV hợp lệ thật (catalog thêm /DSS, CRL + chứng thư, xref đúng) ⇒ valid + cảnh báo cho người duyệt', async () => {
	const crl = Buffer.from((await fx.makeCrl(subCa)).toSchema().toBER(false));
	const der = subCa.der;
	const buf = append(signed, [
		[
			catalog.num,
			`${catalog.num} 0 obj`,
			catalogWith('/DSS 150 0 R /Extensions << /ESIC << /BaseVersion /1.7 /ExtensionLevel 5 >> >>'),
		],
		[150, '150 0 obj', '<< /CRLs [ 151 0 R ] /Certs [ 152 0 R ] >>'],
		[151, '151 0 obj', `<< /Length ${crl.length} >>\nstream\n${crl.toString('latin1')}\nendstream`],
		[152, '152 0 obj', `<< /Length ${der.length} >>\nstream\n${der.toString('latin1')}\nendstream`],
	]);
	assert.equal(await classifyAppendedUpdate(buf, signedEndOf(buf)), 'ltv');
	assert.match(rendered(buf), /Ho so dang ky khoa dao tao/);
	const r = await verify(buf);
	assert.equal(r.verdict, 'valid', JSON.stringify(r.warnings));
	assert.ok(r.warnings.includes('updated_after_signing_ltv'));
	assert.equal(r.signatures[0].revocation, 'good');

	// Người duyệt thấy lời nhắc mở bản đã ký để đối chiếu
	const c = sigRules.combine('decision', r, [], { ran: { digital: true, seal: true, hand: true } });
	const ui = sigRules.presentSignature(c.sig_verdict, c.sig_details);
	assert.equal(ui?.level, 'warn');
	assert.ok(ui?.warnings.some((w) => w.code === 'updated_after_signing_ltv'));
	assert.equal(ui?.message, sigRules.SIG_WARNING_MESSAGES.updated_after_signing_ltv);
});
