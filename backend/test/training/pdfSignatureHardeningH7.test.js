// Hardening H7 — xác thực chữ ký số PDF (docCheck/signature/):
//   H099 phân loại bản cập nhật sau MỖI chữ ký, kể cả khi chữ ký sau phủ tới cuối file;
//   H005 chứng thư TSA phải có EKU id-kp-timeStamping;
//   H101 keyUsage / extKeyUsage của chứng thư lá dùng ký văn bản;
//   H102 câu chữ cho dấu / chữ ký tay chỉ là gợi ý.
// Fixture tự tạo CA và tự ký (pdfSignFixtures.js), không dùng file ký thật.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
	verifyPdfSignatures,
} = require('../../src/modules/training/registration/docCheck/signature/pdfSignature');
const {
	createTrustStore,
} = require('../../src/modules/training/registration/docCheck/signature/trustStore');
const { usableFor } = require('../../src/modules/training/registration/docCheck/signature/chain');
const rules = require('../../src/modules/training/registration/docCheck/signature/signatureRules');
const { X509Certificate } = require('crypto');
const fx = require('./pdfSignFixtures');

const TSA_EKU = ['1.3.6.1.5.5.7.3.8'];
const SERVER_AUTH = '1.3.6.1.5.5.7.3.1';
const CLIENT_AUTH = '1.3.6.1.5.5.7.3.2';
const EMAIL = '1.3.6.1.5.5.7.3.4';
let pki;

test.before(async () => {
	const longAgo = new Date('2015-01-01T00:00:00Z');
	const farAway = new Date('2045-01-01T00:00:00Z');
	const root = await fx.makeCert({
		cn: 'H7 Root CA',
		ca: true,
		notBefore: longAgo,
		notAfter: farAway,
	});
	const mk = (o) => fx.makeCert({ issuer: root, ...o });
	pki = {
		root,
		trust: createTrustStore({ roots: [root.pem] }),
		hospital: await mk({ cn: 'BỆNH VIỆN THỬ', o: 'Bệnh viện Thử' }),
		applicant: await mk({ cn: 'NGƯỜI NỘP HỒ SƠ', o: 'Cá nhân' }),
		vnToken: await mk({
			cn: 'NGUYỄN VĂN AN',
			eku: [CLIENT_AUTH, EMAIL],
			keyUsage: ['digitalSignature', 'nonRepudiation'],
		}),
		sslOnly: await mk({ cn: 'www.thu.vn', eku: [SERVER_AUTH] }),
		tsaOnlyLeaf: await mk({ cn: 'TSA dùng ký văn bản', eku: TSA_EKU }),
		caKeyUsage: await mk({ cn: 'Chỉ ký CRL', keyUsage: ['keyCertSign', 'cRLSign'] }),
		// Chứng thư cá nhân (không có EKU timeStamping) giả làm TSA
		fakeTsa: await mk({ cn: 'Giả TSA', notBefore: longAgo, notAfter: farAway }),
		realTsa: await mk({ cn: 'TSA thật', eku: TSA_EKU, notBefore: longAgo, notAfter: farAway }),
		expired: await mk({
			cn: 'TRẦN THỊ BÌNH',
			notBefore: new Date('2019-01-01T00:00:00Z'),
			notAfter: new Date('2020-01-01T00:00:00Z'),
		}),
		unsigned: await fx.makeUnsignedPdf(),
	};
});

const verify = (buf) => verifyPdfSignatures(buf, { trust: pki.trust });
const sign = (signer, opts = {}) => fx.signPdf(pki.unsigned, { signer, ...opts });

// ─── H101 ──────────────────────────────────────────────────────────────────────
test('H101: chứng thư lá chỉ có EKU serverAuth (chứng thư SSL) ⇒ invalid, cert_not_for_signing', async () => {
	const r = await verify(await sign(pki.sslOnly));
	assert.equal(r.verdict, 'invalid', JSON.stringify(r));
	assert.equal(r.signatures[0].integrity, true);
	assert.equal(r.signatures[0].chain, 'trusted');
	assert.equal(r.signatures[0].key_usage_ok, false);
	assert.ok(r.warnings.includes('cert_not_for_signing'));
});

test('H101: chứng thư lá chỉ có EKU timeStamping (chứng thư TSA) ⇒ invalid', async () => {
	const r = await verify(await sign(pki.tsaOnlyLeaf));
	assert.equal(r.verdict, 'invalid');
	assert.ok(r.warnings.includes('cert_not_for_signing'));
});

test('H101: keyUsage không có digitalSignature / nonRepudiation ⇒ invalid', async () => {
	const r = await verify(await sign(pki.caKeyUsage));
	assert.equal(r.verdict, 'invalid');
	assert.ok(r.warnings.includes('cert_not_for_signing'));
});

test('H101: chứng thư token kiểu CA Việt Nam (clientAuth + emailProtection, keyUsage ký) ⇒ valid', async () => {
	const r = await verify(await sign(pki.vnToken));
	assert.equal(r.verdict, 'valid', JSON.stringify(r));
	assert.equal(r.signatures[0].key_usage_ok, true);
	// không có EKU / keyUsage = không giới hạn
	assert.equal(usableFor(new X509Certificate(pki.hospital.der), 'document'), true);
});

test('H101: hiển thị — chứng thư không dành cho ký văn bản có lời nhắn riêng', async () => {
	const r = await verify(await sign(pki.sslOnly));
	const { sig_details } = rules.combine('decision', r, []);
	assert.ok(sig_details.warnings.includes('cert_not_for_signing'));
	assert.ok(rules.SIG_WARNING_MESSAGES.cert_not_for_signing);
});

// ─── H005 ──────────────────────────────────────────────────────────────────────
test('H005: chứng thư không có EKU timeStamping không làm TSA — thời điểm ký quay về "claimed"', async () => {
	// Chứng thư nay đã hết hạn; "TSA" giả đóng dấu thời gian lúc còn hạn
	const genTime = new Date('2019-06-01T00:00:00Z');
	const buf = await sign(pki.expired, {
		signingTime: new Date(),
		tsa: { ...pki.fakeTsa, genTime },
	});
	const r = await verify(buf);
	const s = r.signatures[0];
	assert.notEqual(s.time_source, 'tsa');
	assert.equal(s.time_source, 'claimed');
	assert.ok(r.warnings.includes('timestamp_signer_not_tsa'));
	// thời điểm người ký tự khai (hôm nay) ⇒ chứng thư đã hết hạn ⇒ invalid
	assert.equal(r.verdict, 'invalid');
});

test('H005: TSA thật (EKU timeStamping) vẫn được tin như trước', async () => {
	const genTime = new Date('2019-06-01T00:00:00Z');
	const r = await verify(await sign(pki.expired, { tsa: { ...pki.realTsa, genTime } }));
	assert.equal(r.signatures[0].time_source, 'tsa');
	assert.equal(r.verdict, 'valid', JSON.stringify(r));
});

test('H005: dấu thời gian tài liệu (DocTimeStamp) ký bằng chứng thư không phải TSA ⇒ invalid', async () => {
	const unsigned = await fx.makeUnsignedPdf({ docTimeStamp: true });
	const bad = await verify(await fx.timestampPdf(unsigned, pki.fakeTsa));
	assert.equal(bad.verdict, 'invalid', JSON.stringify(bad));
	assert.ok(bad.warnings.includes('timestamp_signer_not_tsa'));
	const good = await verify(await fx.timestampPdf(unsigned, pki.realTsa));
	assert.equal(good.verdict, 'valid', JSON.stringify(good));
});

// ─── H099 ──────────────────────────────────────────────────────────────────────
/** Bệnh viện ký; sau đó người nộp sửa nội dung trang + thêm ô chữ ký và ký bằng chứng thư mình. */
async function forgedCountersigned({ tamper = true } = {}) {
	const first = await sign(pki.hospital);
	let body = '';
	if (tamper) {
		const objNo = first
			.toString('latin1')
			.match(/(\d+) 0 obj\s*<<[^>]*\/Length \d+[^>]*>>\s*stream/)[1];
		const text = 'BT /F1 12 Tf 20 150 Td (Da duyet) Tj ET';
		body = `${objNo} 0 obj\n<< /Length ${text.length} >>\nstream\n${text}\nendstream\nendobj\n`;
	}
	return fx.signPdf(fx.appendSignatureField(first, body), { signer: pki.applicant });
}

test('H099: chữ ký sau phủ hết file KHÔNG che nội dung sửa sau chữ ký trước', async () => {
	const r = await verify(await forgedCountersigned());
	assert.equal(r.signatures.length, 2);
	const [hospital, applicant] = r.signatures;
	assert.equal(hospital.signer.cn, 'BỆNH VIỆN THỬ');
	assert.equal(applicant.covers_whole_file, true);
	// từng chữ ký: phủ phiên bản nào
	assert.equal(hospital.revision, 1);
	assert.equal(applicant.revision, 2);
	assert.equal(hospital.revisions, 2);
	assert.equal(hospital.updated_after, 'other');
	assert.equal(applicant.updated_after, 'none');
	assert.ok(hospital.warnings.includes('updated_after_signing'));
	assert.ok(r.warnings.includes('updated_after_earlier_signature'));
	assert.ok(!r.warnings.includes('modified_after_signing'));
});

test('H099: hiển thị — mọi chữ ký hợp lệ vẫn thành cảnh báo, liệt kê từng chữ ký và phiên bản', async () => {
	const r = await verify(await forgedCountersigned());
	const { sig_verdict, sig_details } = rules.combine('decision', r, []);
	assert.equal(sig_verdict, 'warn');
	assert.ok(sig_details.warnings.includes('updated_after_earlier_signature'));
	assert.equal(sig_details.digital.signers.length, 2);
	const ui = rules.presentSignature(sig_verdict, sig_details);
	assert.equal(ui?.level, 'warn');
	assert.ok(ui?.warnings.some((w) => w.code === 'updated_after_earlier_signature'));
	assert.deepEqual(
		ui?.signers?.map((s) => [s.cn, s.revision, s.revisions, s.updated_after]),
		[
			['BỆNH VIỆN THỬ', 1, 2, 'other'],
			['NGƯỜI NỘP HỒ SƠ', 2, 2, 'none'],
		],
	);
});

test('H099: ký nối tiếp không sửa gì vẫn được báo (bộ phân loại không tách được thêm chữ ký với sửa nội dung)', async () => {
	const r = await verify(await forgedCountersigned({ tamper: false }));
	assert.equal(r.signatures[0].updated_after, 'other');
	assert.ok(r.warnings.includes('updated_after_earlier_signature'));
});

test('H099: một chữ ký phủ hết file ⇒ phiên bản 1/1, không cảnh báo', async () => {
	const r = await verify(await sign(pki.hospital));
	assert.equal(r.verdict, 'valid');
	assert.equal(r.signatures[0].revision, 1);
	assert.equal(r.signatures[0].revisions, 1);
	assert.equal(r.signatures[0].updated_after, 'none');
	assert.ok(!r.warnings.includes('updated_after_earlier_signature'));
	const { sig_verdict } = rules.combine('decision', r, []);
	assert.equal(sig_verdict, 'ok');
});

// ─── H102 ──────────────────────────────────────────────────────────────────────
test('H102: dấu / chữ ký tay dò bằng ảnh chỉ được trình bày là gợi ý', () => {
	const page = {
		page: 1,
		result: {
			verdict: 'ok',
			color_available: true,
			seal: { found: true, count: 1 },
			hand_signature: { found: true, method: 'ocr' },
		},
	};
	const { sig_verdict, sig_details } = rules.combine('decision', null, [page]);
	const staff = rules.presentSignature(sig_verdict, sig_details);
	assert.match(staff?.message ?? '', /hình giống/);
	assert.match(staff?.message ?? '', /gợi ý/);
	assert.doesNotMatch(staff?.message ?? '', /^Có dấu/);
	const t = rules.combine('trainee_document', null, [page]);
	const trainee = rules.presentSignature(t.sig_verdict, t.sig_details, { trainee: true });
	assert.match(trainee?.message ?? '', /gợi ý/);
});
