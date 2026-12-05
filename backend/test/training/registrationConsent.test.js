// Bản ghi xác nhận điện tử của form đăng ký khóa ĐTLT (registrationConsent.js, file thuần):
//   - so họ tên ký với họ tên khai: bỏ khoảng trắng thừa, không phân biệt hoa thường, NFC = NFD
//   - bản ghi chứa nguyên văn nội quy + 3 câu cam kết, họ tên ký, IP, thiết bị; băm SHA-256
//   - sửa 1 ký tự trong bản ghi ⇒ verifyRecord = false
const test = require('node:test');
const assert = require('node:assert/strict');
const {
	signatureMatches,
	publicConsent,
	consentInput,
	clientOf,
	buildRecord,
	verifyRecord,
} = require('../../src/modules/training/registration/registrationConsent');
const {
	RULES_VERSION,
	CLASS_RULES,
	CONSENT_VERSION,
	COMMITMENTS,
} = require('../../src/modules/training/registration/registrationConstants');
const {
	PRIVACY_NOTICE_VERSION,
} = require('../../src/modules/training/registration/registrationPrivacyNotice');

test('signatureMatches: khoảng trắng / hoa thường / dạng Unicode không quan trọng; khác dấu là khác', () => {
	assert.ok(signatureMatches('  nguyễn   VĂN an ', 'Nguyễn Văn An'));
	assert.ok(signatureMatches('Nguyễn Văn An'.normalize('NFD'), 'Nguyễn Văn An'));
	assert.ok(!signatureMatches('Nguyen Van An', 'Nguyễn Văn An'));
	assert.ok(!signatureMatches('', ''), 'bỏ trống không phải chữ ký');
	assert.ok(!signatureMatches(null, 'A'));
	assert.ok(!signatureMatches('Nguyễn Văn', 'Nguyễn Văn An'));
});

test('publicConsent: đúng câu chữ máy chủ sẽ lưu', () => {
	const c = publicConsent();
	assert.equal(c.version, CONSENT_VERSION);
	assert.deepEqual(Object.keys(c.commitments), ['rules', 'declared', 'data', 'sensitive']);
	assert.ok(c.commitments.rules.includes(RULES_VERSION));
	assert.match(c.signature_note, /Giao dịch điện tử/);
	// Thông báo xử lý dữ liệu: câu đồng ý dẫn đúng phiên bản thông báo; đủ các mục luật đòi
	assert.equal(c.privacy_notice.version, PRIVACY_NOTICE_VERSION);
	assert.ok(c.commitments.data.includes(PRIVACY_NOTICE_VERSION));
	const titles = c.privacy_notice.sections.map((s) => s.title);
	for (const t of [
		'Dữ liệu được thu thập',
		'Mục đích xử lý',
		'Bên được tiếp cận dữ liệu',
		'Thời gian xử lý và lưu trữ',
		'Hậu quả có thể xảy ra',
		'Quyền của bạn',
		'Cách thực hiện quyền',
	])
		assert.ok(titles.includes(t), t);
	assert.match(JSON.stringify(c.privacy_notice), /nhạy cảm/);
});

test('clientOf / consentInput: IP chuẩn hóa, thiết bị cắt 300 ký tự', () => {
	const req = { ip: '::ffff:10.0.0.5', get: (h) => (h === 'user-agent' ? 'U'.repeat(400) : null) };
	const c = clientOf(req);
	assert.equal(c.ip, '10.0.0.5');
	assert.equal(c.userAgent.length, 300);
	assert.deepEqual(clientOf({ ip: undefined, get: () => undefined }).userAgent, null);
	assert.deepEqual(consentInput({ signature_name: ' A ', full_name: 'A' }, c), {
		signatureName: 'A',
		fullName: 'A',
		sensitiveConsent: false,
		client: c,
	});
	assert.equal(consentInput({ sensitive_consent: 'true' }).sensitiveConsent, true);
	assert.equal(consentInput({ sensitive_consent: 'yes' }).sensitiveConsent, false);
});

test('buildRecord: nguyên văn nội quy + cam kết; băm khớp; sửa bản ghi ⇒ không còn nguyên vẹn', () => {
	const signedAt = new Date('2026-11-21T03:04:05.000Z');
	const { json, hash, record } = buildRecord({
		registrationCode: 'DK1',
		enrollmentId: 'E1',
		source: 'external',
		fullName: ' Nguyễn Văn An ',
		signatureName: 'nguyễn văn an',
		verifiedEmail: 'an@example.com',
		client: { ip: '1.2.3.4', userAgent: 'UA' },
		signedAt,
	});
	assert.equal(record.signed_at, '2026-11-21T03:04:05.000Z');
	assert.equal(record.full_name, 'Nguyễn Văn An');
	assert.equal(record.signature_name, 'nguyễn văn an');
	assert.equal(record.ip, '1.2.3.4');
	assert.equal(record.verified_email, 'an@example.com');
	assert.equal(record.rules_version, RULES_VERSION);
	assert.deepEqual(record.rules, CLASS_RULES);
	assert.deepEqual(record.commitments, [COMMITMENTS.rules, COMMITMENTS.declared, COMMITMENTS.data]);
	assert.equal(record.sensitive_consent, false);
	assert.equal(record.privacy_notice.version, PRIVACY_NOTICE_VERSION);
	assert.match(hash, /^[0-9a-f]{64}$/);
	assert.deepEqual(JSON.parse(json), record);
	assert.ok(verifyRecord(json, hash));
	assert.ok(!verifyRecord(json.replace('1.2.3.4', '1.2.3.5'), hash));
	assert.ok(!verifyRecord(null, hash));
	assert.ok(!verifyRecord(json, null));
	// Cùng dữ liệu ⇒ cùng mã băm (có thể tính lại độc lập)
	assert.equal(
		buildRecord({
			registrationCode: 'DK1',
			enrollmentId: 'E1',
			source: 'external',
			fullName: 'Nguyễn Văn An',
			signatureName: 'nguyễn văn an',
			verifiedEmail: 'an@example.com',
			client: { ip: '1.2.3.4', userAgent: 'UA' },
			signedAt,
		}).hash,
		hash,
	);
});

test('buildRecord: đồng ý dữ liệu nhạy cảm ⇒ ghi thêm câu cam kết riêng', () => {
	const { record } = buildRecord({
		registrationCode: 'DK1',
		enrollmentId: 'E1',
		source: 'external',
		fullName: 'A',
		signatureName: 'A',
		sensitiveConsent: true,
	});
	assert.equal(record.sensitive_consent, true);
	assert.deepEqual(record.commitments, [
		COMMITMENTS.rules,
		COMMITMENTS.declared,
		COMMITMENTS.data,
		COMMITMENTS.sensitive,
	]);
});
