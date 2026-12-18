// Loại file hồ sơ bắt buộc khi đăng ký khóa đào tạo liên tục (registrationFileKinds.js):
// quy tắc "đủ hồ sơ" theo đối tượng, nhãn, danh sách loại nộp được, mô tả gửi FE.
// File thuần — không cần CSDL.
const test = require('node:test');
const assert = require('node:assert/strict');
const kinds = require('../../src/modules/training/registration/registrationFileKinds');

test('missingKinds: nội viện đủ khi có file gộp cũ (dossier) hoặc đơn đã ký + tờ trình đã duyệt', () => {
	assert.deepEqual(kinds.missingKinds('internal', ['dossier']), []);
	assert.deepEqual(kinds.missingKinds('internal', ['application_signed', 'proposal_approved']), []);
	assert.deepEqual(kinds.missingKinds('internal', ['proposal_approved']), ['application_signed']);
});

test('missingKinds: đơn đã ký + tờ trình nội viện bắt buộc ngay lúc gửi lẫn trong trạng thái hồ sơ', () => {
	const both = ['application_signed', 'proposal_approved'];
	assert.deepEqual(kinds.missingKinds('internal', []), both);
	assert.deepEqual(kinds.missingKinds('internal', ['application_signed']), ['proposal_approved']);
	assert.deepEqual(kinds.missingKinds('internal', [], { atSubmit: true }), both);
	// Loại của ngoại viện không giúp đơn nội viện đủ hồ sơ
	assert.deepEqual(kinds.missingKinds('internal', ['national_id', 'degree']), both);
	// Ngoại viện: lúc gửi bắt buộc CCCD + bằng + CCHN; quyết định cử đi học không bắt buộc
	assert.deepEqual(kinds.missingKinds('external', ['degree'], { atSubmit: true }), [
		'national_id',
		'license',
	]);
});

test('missingKinds: ngoại viện đủ khi có CCCD + bằng + CCHN; file gộp cũ (dossier) không thay được', () => {
	const all = ['national_id', 'degree', 'license', 'decision'];
	assert.deepEqual(kinds.missingKinds('external', all), []);
	assert.deepEqual(kinds.missingKinds('external', new Set(all)), [], 'nhận cả Set');
	assert.deepEqual(
		kinds.missingKinds('external', ['national_id', 'degree', 'license']),
		[],
		'không cần quyết định cử đi học',
	);
	assert.deepEqual(kinds.missingKinds('external', ['national_id', 'degree']), ['license']);
	assert.deepEqual(kinds.missingKinds('external', ['dossier']), [
		'national_id',
		'degree',
		'license',
	]);
	assert.deepEqual(kinds.missingKinds('external', ['national_id', 'license', 'decision']), [
		'degree',
	]);
	assert.deepEqual(kinds.missingKinds('lạ', []), [], 'đối tượng lạ ⇒ không đòi gì');
});

test('labelOf: nhãn từng loại, kể cả file gộp cũ; khóa lạ trả lại chính nó', () => {
	assert.equal(kinds.labelOf('dossier'), 'Hồ sơ nộp bổ sung (đơn + tờ trình, 1 file)');
	assert.equal(kinds.labelOf('application_signed'), 'Đơn đăng ký học đã ký');
	assert.equal(kinds.labelOf('proposal_approved'), 'Tờ trình đã duyệt');
	assert.equal(kinds.labelOf('national_id'), 'Căn cước công dân');
	assert.equal(kinds.labelOf('degree'), 'Bằng tốt nghiệp');
	assert.equal(kinds.labelOf('license'), 'Chứng chỉ hành nghề');
	assert.equal(kinds.labelOf('decision'), 'Quyết định cử đi học');
	assert.equal(kinds.labelOf('khong-co'), 'khong-co');
});

test('UPLOADABLE_KINDS: 6 loại nộp mới (có đơn đã ký), không có dossier; FORM_FIELD đúng tên phần multipart', () => {
	assert.deepEqual(kinds.UPLOADABLE_KINDS, [
		'application_signed',
		'proposal_approved',
		'national_id',
		'degree',
		'license',
		'decision',
	]);
	assert.ok(!kinds.UPLOADABLE_KINDS.includes('dossier'));
	assert.equal(kinds.FORM_FIELD('national_id'), 'files[national_id]');
});

test('kindDef / kindsFor: tra theo đối tượng; loại của đối tượng kia hoặc dossier ⇒ null', () => {
	assert.equal(kinds.kindDef('internal', 'proposal_approved').label, 'Tờ trình đã duyệt');
	assert.equal(kinds.kindDef('internal', 'application_signed').required, true);
	assert.equal(kinds.kindDef('external', 'decision').doc_type, 'decision');
	assert.equal(kinds.kindDef('internal', 'national_id'), null);
	assert.equal(kinds.kindDef('external', 'application_signed'), null);
	assert.equal(kinds.kindDef('external', 'proposal_approved'), null);
	assert.equal(kinds.kindDef('internal', 'dossier'), null);
	assert.deepEqual(kinds.kindsFor('lạ'), []);
});

test('retiredKindsIn: hiện không còn loại nào thôi yêu cầu', () => {
	assert.deepEqual(kinds.retiredKindsIn(['application_signed', 'proposal_approved']), []);
});

test('publicKinds: gửi FE đủ key / label / hint / required, bỏ doc_type; đuôi file cố định', () => {
	const pub = kinds.publicKinds();
	assert.deepEqual(Object.keys(pub).sort(), ['external', 'internal']);
	assert.deepEqual(
		pub.internal.map((k) => k.key),
		['application_signed', 'proposal_approved'],
	);
	assert.deepEqual(
		pub.external.map((k) => k.key),
		['national_id', 'degree', 'license', 'decision'],
	);
	assert.deepEqual(Object.keys(pub.internal[0]).sort(), ['hint', 'key', 'label', 'required']);
	for (const k of pub.internal) assert.equal(k.required, true);
	for (const k of pub.external) {
		assert.deepEqual(Object.keys(k).sort(), ['hint', 'key', 'label', 'required']);
		assert.equal(
			k.required,
			['national_id', 'degree', 'license'].includes(k.key),
			'chỉ quyết định cử đi học không bắt buộc',
		);
	}
	assert.match(
		kinds.kindDef('external', 'license').hint,
		/Chưa có chứng chỉ hành nghề: vui lòng liên hệ lại với Trung tâm Đào tạo – Chỉ đạo tuyến.$/,
	);
	for (const k of [...pub.internal, ...pub.external]) assert.ok(k.hint.length > 0);
	assert.deepEqual(kinds.REGISTRATION_FILE_EXTENSIONS, ['.pdf', '.jpg', '.jpeg', '.png']);
	assert.equal(kinds.ACCEPT_MESSAGE, 'Hồ sơ chỉ nhận file PDF, JPG hoặc PNG.');
});

// ─── Đợt thực hành GPHN: người đi thực hành chưa có CCHN ⇒ không đòi CCHN ───
test('kindsFor / missingKinds gphn: ngoại viện không có CCHN; nội viện như ĐTLT; mặc định là ĐTLT', () => {
	assert.deepEqual(
		kinds.kindsFor('external', 'gphn').map((k) => k.key),
		['national_id', 'degree', 'decision'],
	);
	assert.deepEqual(kinds.kindsFor('internal', 'gphn'), kinds.kindsFor('internal'));
	assert.deepEqual(kinds.kindsFor('external', 'cme'), kinds.kindsFor('external'));
	assert.deepEqual(
		kinds.missingKinds('external', ['national_id', 'degree'], { courseKind: 'gphn' }),
		[],
	);
	assert.deepEqual(
		kinds.missingKinds('external', ['national_id'], { atSubmit: true, courseKind: 'gphn' }),
		['degree'],
	);
	// Không truyền loại khóa ⇒ vẫn đòi CCHN như cũ
	assert.deepEqual(kinds.missingKinds('external', ['national_id', 'degree']), ['license']);
	assert.equal(kinds.kindDef('external', 'license', 'gphn'), null);
	assert.equal(kinds.kindDef('external', 'license').key, 'license');
});

test('retiredKindsIn: CCHN đã nộp cho đợt GPHN vẫn hiện; file của đối tượng kia không hiện', () => {
	assert.deepEqual(
		kinds.retiredKindsIn(['national_id', 'license'], 'external', 'gphn').map((k) => k.key),
		['license'],
	);
	assert.deepEqual(kinds.retiredKindsIn(['license'], 'external', 'cme'), []);
	assert.deepEqual(kinds.retiredKindsIn(['national_id'], 'internal', 'gphn'), []);
});

test('publicKindsByCourse: bộ GPHN gửi FE cùng hình dạng, bỏ doc_type', () => {
	const g = kinds.publicKindsByCourse().gphn;
	assert.deepEqual(Object.keys(g).sort(), ['external', 'internal']);
	assert.deepEqual(
		g.external.map((k) => k.key),
		['national_id', 'degree', 'decision'],
	);
	for (const k of [...g.internal, ...g.external]) assert.equal('doc_type' in k, false);
});
