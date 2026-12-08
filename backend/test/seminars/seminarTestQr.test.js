// QR chung của đề kiểm tra hội nghị (seminarTestQrService) — chạy trên CSDL giả:
// nhập họ tên → khớp người tham dự (xác nhận) → mã lượt → làm / nộp bài; chưa đăng ký thì
// không làm được (phải đăng ký hội nghị trước) —
// không cần điểm danh, bài nộp ghi via = 'qr'; CME chỉ tính khi đề bật qr_counts_for_cme.
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const QUESTIONS = JSON.stringify([
	{ q: 'Câu 1', options: ['A', 'B'], answer: 1, points: 1 },
	{ q: 'Câu 2', options: ['A', 'B'], answer: 0, points: 1 },
]);
const state = {
	test: {},
	people: [],
	submission: null,
	regOpen: true,
};
const testRow = () => ({
	id: 'SMT1',
	title: 'Bài cuối buổi',
	counts_for_cme: true,
	test_questions: QUESTIONS,
	test_open: true,
	test_date: null,
	test_end_date: null,
	test_start_time: null,
	test_end_time: null,
	test_duration_minutes: null,
	test_pass_score: null,
	test_score_scale: null,
	test_shuffle_questions: false,
	test_shuffle_options: false,
	qr_enabled: true,
	qr_counts_for_cme: false,
	test_started_at: null,
	test_elapsed_sec: null,
	test_submitted_at: null,
	...state.test,
});
const SEMINAR = {
	id: 'HN1',
	title: 'Hội nghị',
	scope: 'hosted',
	start_date: null,
	end_date: null,
	grants_cme: true,
};

const log = install(async (text, inputs) => {
	if (/WHERE t.qr_token = @token/.test(text))
		return inputs.token === 'tok'
			? [
					{
						...SEMINAR,
						test_id: 'SMT1',
						seminar_id: 'HN1',
						public_token: 'pubtok',
						registration_open: state.regOpen,
					},
				]
			: [];
	if (/FROM seminar_tests t\s+LEFT JOIN seminar_test_submissions x/.test(text)) return [testRow()];
	if (/joined_via_test\s+FROM seminar_participants WHERE seminar_id = @sid/.test(text))
		return state.people;
	if (/INSERT INTO seminar_test_qr_sessions/.test(text)) return [{ code: `c-${inputs.pid}` }];
	if (/FROM seminar_test_qr_sessions q/.test(text))
		return inputs.code === 'c-P1'
			? [
					{
						...SEMINAR,
						test_id: 'SMT1',
						participant_id: 'P1',
						ticket_code: null,
						checked_in_at: null,
						full_name: 'Trần Thị An',
					},
				]
			: [];
	if (/INSERT INTO seminar_test_submissions AS x/.test(text)) {
		state.submission = inputs;
		return [{}];
	}
	return [];
});

const added = [];
require('../../src/modules/seminars/seminarParticipantService').add = async (sid, data, actor) => {
	added.push({ sid, data, actor });
	return { id: 'G1', joined_via_test: data.joined_via_test };
};
// Hồ sơ nhân sự: NV 123 = Trần Thị An (findStaff thật so họ tên bỏ dấu + mã NV)
const STAFF = {
	id: 'U1',
	full_name: 'Trần Thị An',
	staff_number: 123,
	title_prefix: 'BS',
	date_of_birth: '1990-01-01',
	gender: 'female',
	phone_number: '0900000000',
	email: 'an@member.local',
	qualification: 'Bác sĩ',
	department_name: 'Khoa Nội',
};
require('../../src/modules/seminars/seminarPublicService').findStaff = async (name, sn) => {
	if (Number(sn) !== 123 || name.toLowerCase() !== 'trần thị an') {
		const e = new Error('Không tìm thấy nhân viên khớp họ tên và mã nhân viên đã nhập.');
		e.statusCode = 404;
		throw e;
	}
	return STAFF;
};

const qr = require('../../src/modules/seminars/seminarTestQrService');
const { CME_ELIGIBLE_SQL } = require('../../src/modules/seminars/seminarCmeService');

const reset = () => {
	state.test = {};
	state.people = [];
	state.submission = null;
	state.regOpen = true;
	added.length = 0;
};

test('không trùng ai → chưa đăng ký: không thêm ai, không cấp mã lượt', async () => {
	reset();
	const r = await qr.enter('tok', { full_name: '  Lê   Văn Khách ', organization: 'BV tỉnh' });
	assert.deepEqual(r, { not_registered: true });
	assert.equal(added.length, 0);
	assert.ok(
		!log.some((x) => /INSERT INTO seminar_test_qr_sessions/.test(x.text) && x.inputs.pid === 'G1'),
	);
});

test('trang QR chung trả link đăng ký khi hội nghị còn nhận đăng ký', async () => {
	reset();
	assert.equal((await qr.getQrTest('tok')).register_token, 'pubtok');
	state.regOpen = false;
	assert.equal((await qr.getQrTest('tok')).register_token, null);
});

test('ngoại viện trùng họ tên (bỏ dấu, hoa thường) → hỏi xác nhận, không tự gắn', async () => {
	reset();
	state.people = [
		{ id: 'P1', source: 'external', full_name: 'Trần Thị An', organization: 'BV tỉnh' },
		{ id: 'P2', source: 'external', full_name: 'Trần Thị Bình', organization: null },
	];
	const r = await qr.enter('tok', { source: 'external', full_name: 'tran thi an' });
	assert.deepEqual(
		r.choices.map((c) => c.id),
		['P1'],
	);
	assert.equal(added.length, 0);

	const picked = await qr.enter('tok', { full_name: 'Trần Thị An', participant_id: 'P1' });
	assert.deepEqual(picked, { attempt_code: 'c-P1', registered: true });
	// Không chọn được người không trùng tên vừa nhập
	await assert.rejects(
		qr.enter('tok', { full_name: 'Trần Thị An', participant_id: 'P2' }),
		(e) => e.statusCode === 409,
	);
	// "Không phải tôi" → chưa đăng ký, phải đăng ký trước
	assert.deepEqual(await qr.enter('tok', { full_name: 'Trần Thị An', as_guest: true }), {
		not_registered: true,
	});
	assert.equal(added.length, 0);
});

test('ngoại viện: tên chỉ trùng người nội viện → gợi ý chọn Nội viện; không phải ⇒ chưa đăng ký', async () => {
	reset();
	state.people = [{ id: 'P1', source: 'internal', user_id: 'U1', full_name: 'Trần Thị An' }];
	assert.deepEqual(await qr.enter('tok', { source: 'external', full_name: 'Tran Thi An' }), {
		internal_match: true,
	});
	// Không chọn được dòng nội viện bằng participant_id ở nhánh ngoại viện
	await assert.rejects(
		qr.enter('tok', { full_name: 'Trần Thị An', participant_id: 'P1' }),
		(e) => e.statusCode === 409,
	);
	assert.equal(added.length, 0);
	const r = await qr.enter('tok', { full_name: 'Trần Thị An', as_guest: true });
	assert.deepEqual(r, { not_registered: true });
	assert.equal(added.length, 0);
});

test('nội viện: họ tên + mã NV khớp dòng đã đăng ký (theo tài khoản / mã NV / họ tên)', async () => {
	reset();
	const enterAn = (sn = '123') =>
		qr.enter('tok', { source: 'internal', full_name: 'Trần Thị An', staff_number: sn });
	state.people = [
		{ id: 'P9', source: 'internal', user_id: 'U9', full_name: 'Trần Thị An' },
		{ id: 'P1', source: 'internal', user_id: 'U1', full_name: 'Trần Thị An' },
	];
	assert.deepEqual(await enterAn(), { attempt_code: 'c-P1', registered: true });

	// BTC nhập Excel chưa gắn tài khoản: khớp theo mã NV
	state.people = [
		{ id: 'P2', source: 'internal', user_id: null, staff_number: 123, full_name: 'T T An' },
	];
	assert.equal((await enterAn(123)).attempt_code, 'c-P2');
	// ... không có mã NV thì theo họ tên dòng nội viện
	state.people = [
		{ id: 'P3', source: 'internal', user_id: null, staff_number: null, full_name: 'tran thi an' },
	];
	assert.equal((await enterAn()).attempt_code, 'c-P3');
	assert.equal(added.length, 0);
});

test('nội viện chưa có trong danh sách → chưa đăng ký, không thêm từ hồ sơ nhân sự', async () => {
	reset();
	state.people = [{ id: 'P5', source: 'external', full_name: 'Trần Thị An' }];
	const r = await qr.enter('tok', {
		source: 'internal',
		full_name: 'Trần Thị An',
		staff_number: '123',
	});
	assert.deepEqual(r, { not_registered: true });
	assert.equal(added.length, 0);

	// Dòng "tự thêm khi làm bài" có từ trước quy định mới vẫn vào làm tiếp được
	state.people = [
		{
			id: 'P6',
			source: 'internal',
			user_id: 'U1',
			full_name: 'Trần Thị An',
			ticket_code: 'b'.repeat(32),
			joined_via_test: true,
		},
	];
	assert.deepEqual(
		await qr.enter('tok', { source: 'internal', full_name: 'Trần Thị An', staff_number: '123' }),
		{ attempt_code: 'c-P6', registered: false },
	);
});

test('nội viện: thiếu / sai mã NV → báo lỗi, không thêm ai', async () => {
	reset();
	await assert.rejects(
		qr.enter('tok', { source: 'internal', full_name: 'Trần Thị An' }),
		(e) => e.statusCode === 400,
	);
	await assert.rejects(
		qr.enter('tok', { source: 'internal', full_name: 'Trần Thị An', staff_number: '999' }),
		(e) => e.statusCode === 404,
	);
	assert.equal(added.length, 0);
});

test('BTC tắt QR chung / đề đóng / link sai → không vào được', async () => {
	reset();
	state.test = { qr_enabled: false };
	await assert.rejects(qr.enter('tok', { full_name: 'A' }), (e) => e.statusCode === 409);
	state.test = { test_open: false };
	await assert.rejects(qr.enter('tok', { full_name: 'A' }), (e) => e.statusCode === 409);
	state.test = {};
	await assert.rejects(qr.enter('khac', { full_name: 'A' }), (e) => e.statusCode === 404);
	await assert.rejects(qr.enter('tok', { full_name: ' ' }), (e) => e.statusCode === 400);
});

test('trang nhập tên không lộ câu hỏi; lượt làm bài không cần điểm danh', async () => {
	reset();
	const info = await qr.getQrTest('tok');
	assert.equal(info.test.question_count, 2);
	assert.equal(info.test.counts_for_cme, false);
	assert.equal(JSON.stringify(info).includes('answer'), false);

	const a = await qr.getAttempt('c-P1');
	assert.equal(a.full_name, 'Trần Thị An');
	assert.equal(a.registered, true);
	assert.equal(a.checked_in, false);
	assert.equal(a.test.questions.length, 2);
	assert.equal(JSON.stringify(a.test.questions).includes('answer'), false);
});

test('nộp bài qua QR chung ghi via = qr; tắt QR thì không nộp được', async () => {
	reset();
	const r = await qr.submitAttempt('c-P1', [1, 1]);
	assert.equal(r.correct, 1);
	assert.equal(state.submission.via, 'qr');
	assert.equal(state.submission.pid, 'P1');

	state.test = { qr_enabled: false };
	await assert.rejects(qr.submitAttempt('c-P1', [1, 0]), (e) => e.statusCode === 409);
	assert.ok(log.length);
});

test('điều kiện CME: bài via = qr chỉ tính khi đề bật qr_counts_for_cme', () => {
	assert.match(CME_ELIGIBLE_SQL, /r\.via <> 'qr' OR t\.qr_counts_for_cme/);
});

// ─── Hardening H063 / H066 ──────────────────────────────────────────────────
test('H063: danh sách trùng tên chỉ có gợi ý đơn vị đã che, không có khoa', async () => {
	reset();
	state.people = [
		{
			id: 'P1',
			source: 'external',
			full_name: 'Trần Thị An',
			organization: 'Bệnh viện tỉnh Hà Tĩnh',
			department_raw: 'Khoa Hồi sức',
		},
	];
	const r = await qr.enter('tok', { source: 'external', full_name: 'tran thi an' });
	assert.equal(r.choices.length, 1);
	assert.equal(r.choices[0].organization, 'B••• v••• t••• H• T•••');
	assert.equal('department' in r.choices[0], false);
	assert.ok(!JSON.stringify(r).includes('Hồi sức'));
	assert.ok(!JSON.stringify(r).includes('Hà Tĩnh'));
	assert.equal(qr.maskHint(null), null);
	assert.equal(qr.maskHint('  '), null);
});

test('H066: mỗi lần vào cấp mã lượt MỚI (thay mã cũ); đã nộp bài thì không cấp mã nào', async () => {
	reset();
	state.people = [{ id: 'P1', source: 'internal', user_id: 'U1', full_name: 'Trần Thị An' }];
	const enterAn = () =>
		qr.enter('tok', { source: 'internal', full_name: 'Trần Thị An', staff_number: '123' });
	await enterAn();
	const q = log.filter((x) => /INSERT INTO seminar_test_qr_sessions/.test(x.text)).at(-1);
	// Ghi đè mã của (đề, người) — không SELECT lại mã cũ để trả cho người nhập trùng danh tính
	assert.match(
		q.text,
		/ON CONFLICT \(test_id, participant_id\) DO UPDATE SET code = EXCLUDED\.code/,
	);
	assert.match(q.inputs.code, /^[0-9a-f]{32}$/);
	assert.ok(!log.some((x) => /SELECT code FROM seminar_test_qr_sessions/.test(x.text)));

	// Người đó đã nộp bài ⇒ 409, không có mã lượt (không xem được bài làm / điểm của họ)
	state.test = { test_submitted_at: new Date() };
	const before = log.filter((x) => /INSERT INTO seminar_test_qr_sessions/.test(x.text)).length;
	await assert.rejects(
		enterAn(),
		(e) => e.statusCode === 409 && e.message === qr.ALREADY_SUBMITTED,
	);
	assert.equal(
		log.filter((x) => /INSERT INTO seminar_test_qr_sessions/.test(x.text)).length,
		before,
	);
});
