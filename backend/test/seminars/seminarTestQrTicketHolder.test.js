// QR chung của đề không được chiếm lượt làm bài của người đã đăng ký có vé QR riêng
// (findings C03 — seminars/test-qr-submission-preempts-ticket-holder-slot):
// - enter(): người có vé (ticket_code, không phải dòng "tự thêm khi làm bài") không hiện trong
//   danh sách "là tôi", không chọn được bằng participant_id; nội viện có vé ⇒ 409;
// - mã lượt cũ của người có vé không bắt đầu tính giờ / nộp bài được;
// - trên vé, bài nộp qua QR chung (via = 'qr') coi như chưa làm và được ghi đè.
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const QUESTIONS = JSON.stringify([
	{ q: 'Câu 1', options: ['A', 'B'], answer: 1, points: 1 },
	{ q: 'Câu 2', options: ['A', 'B'], answer: 0, points: 1 },
]);
const TICKET = 'a'.repeat(32);
const SEMINAR = {
	id: 'HN1',
	title: 'Hội nghị',
	scope: 'hosted',
	start_date: null,
	end_date: null,
	grants_cme: true,
};
const state = { test: {}, sub: {}, people: [], attemptHolder: {}, writes: [] };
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
	test_correct: null,
	test_total: null,
	test_score: null,
	test_max_score: null,
	via: null,
	...state.test,
	...state.sub,
});

install(async (text, inputs) => {
	if (/WHERE t.qr_token = @token/.test(text))
		return inputs.token === 'tok' ? [{ ...SEMINAR, test_id: 'SMT1', seminar_id: 'HN1' }] : [];
	if (/FROM seminar_tests t\s+LEFT JOIN seminar_test_submissions x/.test(text)) return [testRow()];
	if (/joined_via_test\s+FROM seminar_participants WHERE seminar_id = @sid/.test(text))
		return state.people;
	if (/SELECT code FROM seminar_test_qr_sessions/.test(text)) return [{ code: `c-${inputs.pid}` }];
	if (/FROM seminar_test_qr_sessions q/.test(text))
		return inputs.code === 'c-P1'
			? [
					{
						...SEMINAR,
						test_id: 'SMT1',
						participant_id: 'P1',
						ticket_code: null,
						joined_via_test: false,
						checked_in_at: null,
						full_name: 'Trần Thị An',
						...state.attemptHolder,
					},
				]
			: [];
	// Vé cá nhân (seminarPublicService.loadTicket)
	if (/WHERE p.ticket_code = @code/.test(text))
		return inputs.code === TICKET
			? [
					{
						...SEMINAR,
						participant_id: 'P1',
						ticket_code: TICKET,
						full_name: 'Trần Thị An',
						checked_in_at: new Date('2026-12-01T01:00:00Z'),
					},
				]
			: [];
	if (/INSERT INTO seminar_test_submissions/.test(text)) {
		state.writes.push({ text, inputs });
		return [{}];
	}
	return [];
});

const added = [];
require('../../src/modules/seminars/seminarParticipantService').add = async (sid, data) => {
	added.push(data);
	return { id: 'G1', joined_via_test: data.joined_via_test };
};
const pub = require('../../src/modules/seminars/seminarPublicService');
pub.findStaff = async (name, sn) => {
	if (Number(sn) !== 123) {
		const e = new Error('Không tìm thấy nhân viên');
		e.statusCode = 404;
		throw e;
	}
	return { id: 'U1', full_name: 'Trần Thị An', staff_number: 123, email: null };
};
const qr = require('../../src/modules/seminars/seminarTestQrService');

const reset = () => {
	state.test = {};
	state.sub = {};
	state.people = [];
	state.attemptHolder = {};
	state.writes = [];
	added.length = 0;
};
const holder = {
	id: 'P1',
	source: 'external',
	full_name: 'Trần Thị An',
	organization: 'BV tỉnh',
	ticket_code: TICKET,
	joined_via_test: false,
};

test('ngoại viện: người có vé riêng không hiện để chọn "là tôi", không chọn được bằng id', async () => {
	reset();
	// Khách tự thêm qua QR chung trước đó cũng có mã vé nhưng vẫn là người của kênh QR
	const guest = { ...holder, id: 'P2', ticket_code: 'b'.repeat(32), joined_via_test: true };
	state.people = [holder, guest];
	const r = await qr.enter('tok', { source: 'external', full_name: 'tran thi an' });
	assert.deepEqual(
		r.choices.map((c) => c.id),
		['P2'],
	);
	await assert.rejects(
		qr.enter('tok', { source: 'external', full_name: 'Trần Thị An', participant_id: 'P1' }),
		(e) => e.statusCode === 409,
	);
	assert.equal(added.length, 0);
});

test('ngoại viện: họ tên chỉ trùng người có vé → nhắc dùng vé; người khác trùng tên làm khách', async () => {
	reset();
	state.people = [holder];
	assert.deepEqual(await qr.enter('tok', { source: 'external', full_name: 'Trần Thị An' }), {
		ticket_holder: true,
	});
	assert.equal(added.length, 0);
	const g = await qr.enter('tok', { source: 'external', full_name: 'Trần Thị An', as_guest: true });
	assert.deepEqual(g, { attempt_code: 'c-G1', registered: false });
	assert.equal(added[0].source, 'external');
});

test('nội viện: nhân viên đã tự đăng ký (có vé) → 409, không cấp mã lượt', async () => {
	reset();
	state.people = [{ ...holder, source: 'internal', user_id: 'U1' }];
	await assert.rejects(
		qr.enter('tok', { source: 'internal', full_name: 'Trần Thị An', staff_number: '123' }),
		(e) => e.statusCode === 409 && /mã QR riêng/.test(e.message),
	);
	// Dòng BTC thêm (không vé) vẫn vào được như cũ
	state.people = [{ id: 'P3', source: 'internal', user_id: 'U1', full_name: 'Trần Thị An' }];
	assert.equal(
		(await qr.enter('tok', { source: 'internal', full_name: 'Trần Thị An', staff_number: '123' }))
			.attempt_code,
		'c-P3',
	);
});

test('mã lượt cũ của người có vé: không bắt đầu tính giờ, không nộp được', async () => {
	reset();
	state.test = { test_duration_minutes: 15 };
	state.attemptHolder = { ticket_code: TICKET, joined_via_test: false };
	await assert.rejects(qr.startAttempt('c-P1'), (e) => e.statusCode === 409);
	state.test = {};
	await assert.rejects(qr.submitAttempt('c-P1', [1, 0]), (e) => e.statusCode === 409);
	assert.equal(state.writes.length, 0);
});

test('vé: bài đã nộp qua QR chung coi như chưa làm, nộp trên vé được ghi đè dòng via = qr', async () => {
	reset();
	state.sub = {
		test_submitted_at: new Date('2026-12-01T02:00:00Z'),
		test_correct: 0,
		test_total: 2,
		test_score: 0,
		test_max_score: 2,
		via: 'qr',
	};
	const ticket = await pub.getTicket(TICKET);
	const t = ticket.tests[0];
	assert.equal(t.submitted_at, null);
	assert.equal(t.questions.length, 2);
	await pub.submitTest(TICKET, 'SMT1', [1, 1]);
	const w = state.writes.at(-1);
	assert.equal(w.inputs.via, 'ticket');
	assert.match(
		w.text,
		/WHERE x\.test_submitted_at IS NULL OR \(x\.via = 'qr' AND EXCLUDED\.via = 'ticket'\)/,
	);

	// Bài nộp trên vé thì vẫn chặn nộp lần 2
	state.sub = { ...state.sub, via: 'ticket' };
	await assert.rejects(pub.submitTest(TICKET, 'SMT1', [1, 1]), (e) => e.statusCode === 409);
});

test('vé: bắt đầu bài có giới hạn giờ ghi đè giờ bắt đầu do QR chung ghi', async () => {
	reset();
	state.test = { test_duration_minutes: 15 };
	state.sub = {
		test_started_at: new Date('2026-12-01T00:00:00Z'),
		test_elapsed_sec: 5000,
		via: 'qr',
	};
	await pub.startTest(TICKET, 'SMT1');
	const w = state.writes[0];
	assert.equal(w.inputs.via, 'ticket');
	assert.match(w.text, /DO UPDATE/);
	assert.match(w.text, /WHERE x\.via = 'qr' AND EXCLUDED\.via = 'ticket'/);
});
