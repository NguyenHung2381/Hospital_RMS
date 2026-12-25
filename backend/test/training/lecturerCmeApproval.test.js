// Duyệt CME giảng viên khi xếp lịch (lecturerCmeApprovalService) trên CSDL giả: số dự kiến + trạng
// thái duyệt; chặn số cũ / tự duyệt / 0 tín chỉ; khóa điểm rồi thì áp ngay; duyệt ở màn Ghi nhận
// độc lập cũng ghi bản duyệt để "Ghi lại CME" không làm mất số đã chốt.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

require('../../src/modules/settings/systemSettingService').getValue = async (_key, def) => def;
require('../../src/modules/events/eventService').broadcast = () => {};

let locked = 0;
let cancelled = false;
const fact = (o) => ({
	lesson_id: 'L1',
	role: 'main',
	assigned_hours: null,
	lesson_sessions: 2,
	...o,
});
const log = install(async (text) => {
	if (/AS applies FROM courses/.test(text)) return [{ applies: 1 }];
	if (/status = 'cancelled'/.test(text)) return cancelled ? [{ x: 1 }] : [];
	if (/WITH taught AS/.test(text))
		return [
			// U1: LT 4 tiết dạy cả 2 buổi, TH 16 tiết dạy 1/2 buổi ⇒ 12 (tính gộp cả bài sẽ ra số khác)
			fact({ user_id: 'U1', lesson_hours: 4, sessions: 2 }),
			fact({ user_id: 'U1', lesson_hours: 16, sessions: 1 }),
			fact({ user_id: 'U2', lesson_hours: 16, sessions: 1 }),
		];
	if (/FROM users u\s+LEFT JOIN course_lecturer_cme_approvals/.test(text))
		return [
			{ user_id: 'U1', full_name: 'Giảng viên 1', approved_hours: '10.00', approved_credits: '9' },
			{ user_id: 'U2', full_name: 'Giảng viên 2', approved_hours: '8.00', approved_credits: '7.5' },
			{ user_id: 'U3', full_name: 'Giảng viên 3', approved_hours: '5.00', approved_credits: '5' },
		];
	if (/AS total,[^]*AS locked/.test(text)) return [{ total: 1, locked }];
	if (/INSERT INTO cme_records/.test(text))
		return [
			{ user_id: 'U1', approval_status: 'approved' },
			{ user_id: 'U2', approval_status: 'approved' },
		];
	if (/UPDATE cme_records[^]*FROM course_lecturer_cme_approvals/.test(text))
		return [{ user_id: 'U1', approval_status: 'pending' }];
	if (/^\s*UPDATE cme_records SET approval_status = @status/.test(text)) return [{}];
	return [];
});
const svc = require('../../src/modules/training/courses/lecturerCmeApprovalService');
const cme = require('../../src/modules/training/courses/courseCmeService');
const { review } = require('../../src/modules/cme/cmeRecordService');

const run = async (fn) => {
	const n = log.length;
	const out = await fn();
	return { out, texts: log.slice(n) };
};
const saved = (entries) =>
	entries.find((e) => /INSERT INTO course_lecturer_cme_approvals/.test(e.text));

test('số dự kiến tính cả buổi chưa dạy; trạng thái: khớp số tiết = đã duyệt, khác = cần duyệt lại', async () => {
	const { out, texts } = await run(() => svc.getPlan('KH1'));
	assert.deepEqual(
		out.rows.map((r) => [r.user_id, r.hours, r.credits, r.status]),
		[
			['U1', 12, 12, 'changed'],
			['U2', 8, 8, 'approved'],
			['U3', 0, 0, 'changed'],
		],
	);
	assert.doesNotMatch(texts.find((e) => /WITH taught AS/.test(e.text)).text, /AT TIME ZONE/);
});

test('duyệt: lưu số tiết đang thấy + tín chỉ đã sửa, cộng CME ngay chỉ cho người được duyệt', async () => {
	const { texts } = await run(() =>
		svc.approve('KH1', [{ user_id: 'U1', hours: 12, credits: 11.5 }], 'QL'),
	);
	assert.deepEqual(JSON.parse(saved(texts).inputs.items), [
		{ user_id: 'U1', hours: 12, credits: 11.5 },
	]);
	const up = texts.find((e) => /INSERT INTO cme_records/.test(e.text));
	assert.deepEqual(
		JSON.parse(up.inputs.rows).map((x) => [x.user_id, x.hours]),
		[['U1', 12]],
	);
	assert.match(up.text, /'approved', @actor_id/);
	// số tín chỉ người duyệt đã sửa được áp sau khi ghi
	assert.ok(
		texts.findIndex((e) =>
			/UPDATE cme_records[^]*FROM course_lecturer_cme_approvals/.test(e.text),
		) > texts.indexOf(up),
	);
});

test('duyệt khi đã khóa điểm: ghi CME rồi áp số đã duyệt ngay', async () => {
	locked = 1;
	const { texts } = await run(() =>
		svc.approve('KH1', [{ user_id: 'U1', hours: 12, credits: 12 }], 'QL'),
	);
	locked = 0;
	const at = (re) => texts.findIndex((e) => re.test(e.text));
	assert.ok(at(/INSERT INTO cme_records/) >= 0);
	assert.ok(
		at(/UPDATE cme_records[^]*FROM course_lecturer_cme_approvals/) > at(/INSERT INTO cme_records/),
	);
});

test('người không còn trong lịch: duyệt là bỏ CME đã cộng, không ghi dòng mới', async () => {
	const { texts } = await run(() =>
		svc.approve('KH1', [{ user_id: 'U3', hours: 0, credits: 0 }], 'QL'),
	);
	const del = texts.find((e) => /DELETE FROM cme_records/.test(e.text));
	assert.equal(del.inputs.ids, '["U3"]');
	assert.match(del.text, /source_type = 'course_lecturer' AND source_id = @course_id/);
	assert.equal(saved(texts), undefined);
	assert.ok(!texts.some((e) => /INSERT INTO cme_records/.test(e.text)));
});

test('khóa đã hủy: không còn gì để duyệt', async () => {
	cancelled = true;
	const { out } = await run(() => svc.getPlan('KH1'));
	cancelled = false;
	assert.deepEqual(out, { applies: false, rows: [], no_account: [] });
});

test('chặn số tiết cũ, người ngoài lịch, tự duyệt, 0 tín chỉ — không lưu gì', async () => {
	const n = log.length;
	const ok = { user_id: 'U1', hours: 12, credits: 12 };
	const cases = [
		[{ ...ok, hours: 10 }, 'QL', 409],
		[{ ...ok, user_id: 'LA' }, 'QL', 409],
		[null, 'QL', 409],
		[ok, 'U1', 403],
		[{ ...ok, credits: 0 }, 'QL', 400],
		[{ ...ok, credits: 'abc' }, 'QL', 400],
	];
	for (const [item, actor, statusCode] of cases)
		await assert.rejects(svc.approve('KH1', [item], actor), { statusCode });
	assert.equal(saved(log.slice(n)), undefined);
});

test('khóa điểm: số tiết dạy khác lúc duyệt ⇒ đếm là còn chờ duyệt', async () => {
	const { out } = await run(() => cme.writeLecturers('KH1', 'QL', { canApprove: true }));
	assert.deepEqual(out, { n: 2, pending: 1 });
});

test('màn Ghi nhận độc lập: duyệt thì ghi bản duyệt, từ chối thì xóa', async () => {
	let r = await run(() => review('CM1', true, null, 'QL', 5));
	assert.match(saved(r.texts).text, /source_type = 'course_lecturer'/);
	r = await run(() => review('CM1', false, 'Thiếu minh chứng', 'QL'));
	assert.ok(r.texts.some((e) => /DELETE FROM course_lecturer_cme_approvals/.test(e.text)));
});

test('khóa điểm bởi người không quản lý CME: bước hạ người không dạy buổi nào chạy sau bước áp số đã duyệt', async () => {
	const { texts } = await run(() => cme.writeLecturers('KH1', 'NV1', { canApprove: false }));
	const apply = texts.findIndex((e) =>
		/UPDATE cme_records[^]*FROM course_lecturer_cme_approvals/.test(e.text),
	);
	const demote = texts.findIndex((e) =>
		/UPDATE cme_records SET approval_status = 'pending'[^]*NOT EXISTS/.test(e.text),
	);
	assert.ok(apply >= 0 && demote > apply);
});

test('hủy khóa: từ chối CME mới duyệt theo lịch + bỏ bản duyệt, trừ khi đã khóa điểm; sửa việc khác thì không', async () => {
	const {
		withdrawForCancelled,
	} = require('../../src/modules/training/courses/lecturerCmeApprovalStore');
	const db = require('../../src/config/db');
	const pool = await db.getPool();
	const { texts } = await run(() => withdrawForCancelled(() => pool.request()));
	assert.equal(texts.length, 2);
	assert.match(texts[0].text, /approval_status = 'rejected', reject_reason = 'Khóa học đã hủy'/);
	assert.match(texts[1].text, /DELETE FROM course_lecturer_cme_approvals/);
	for (const e of texts) assert.match(e.text, /NOT EXISTS \(SELECT 1 FROM grades/);
	const src = require('node:fs').readFileSync(
		require.resolve('../../src/modules/training/courses/courseService'),
		'utf8',
	);
	assert.match(src, /if \(data\.status === 'cancelled'\)\s+await withdrawForCancelled/);
});
