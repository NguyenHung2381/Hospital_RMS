// "Người chờ từ đợt trước" (waitlistTransferService): gộp theo chương trình, chỉ lấy đợt
// trước, 1 hồ sơ / học viên, lỗi báo tin sau giao dịch không làm hỏng kết quả chuyển.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

let classes = [];
let candidates = [];
let afterUpdate = null; // classesOf trả gì sau khi đã ghi (để notifyIfReady thấy lớp vừa đủ)
const log = [];
install(async (text, inputs) => {
	log.push({ text, inputs });
	if (text.includes('UPDATE course_enrollments') && afterUpdate) classes = afterUpdate;
	if (text.includes('AS program_code, tp.name AS program_name, c.name AS course_name'))
		return classes;
	if (text.includes('AS waitlist_position')) {
		if (!inputs.ids) return candidates;
		const ids = JSON.parse(inputs.ids);
		return candidates.filter((c) => ids.includes(c.id));
	}
	return [];
});
require('../../src/modules/events/eventService').broadcast = () => {};
require('../../src/modules/notifications/mailQueue').enqueue = () => {};
// transfer() kiểm khóa đích chưa kết thúc / chưa chốt sổ trước khi chuyển (QA 2026-12-08)
const courseService = require('../../src/modules/training/courses/courseService');
let course = { id: 'KH2', display_status: 'in_progress', closed_at: null };
courseService.getById = async () => course;
const notificationService = require('../../src/modules/notifications/notificationService');
const svc = require('../../src/modules/training/courses/waitlistTransferService');

const cls = (no, approved, extra = {}) => ({
	program_id: 'CT1',
	program_code: 'ĐD01',
	program_name: 'Điều dưỡng',
	course_name: 'Đợt 2',
	created_by: 'U1',
	started: 0,
	class_id: `CP${no}`,
	class_no: no,
	class_count: 2,
	class_min: 1,
	class_max: 2,
	class_opened_at: null,
	class_approved: approved,
	class_rule: 1,
	...extra,
});
const cand = (id, trainee, from) => ({
	id,
	trainee_id: trainee,
	program_id: 'CT1',
	trainee_name: trainee,
	from_course_id: from,
	from_course_name: from,
	waitlist_position: 1,
});

test('chương trình 2 lớp ⇒ 1 nhóm, chỗ trống cộng dồn, mỗi học viên 1 lần', async () => {
	classes = [cls(1, 1), cls(2, 0)];
	candidates = [cand('E1', 'T1', 'KH_A'), cand('E2', 'T2', 'KH_A'), cand('E3', 'T1', 'KH_B')];
	const r = await svc.listCandidates('KH2');
	assert.equal(r.length, 1);
	assert.equal(r[0].class_count, 2);
	assert.equal(r[0].room, 3);
	assert.deepEqual(
		r[0].candidates.map((c) => c.id),
		['E1', 'E2'],
	);
});

test('chỉ lấy người chờ ở khóa tạo trước khóa đích', async () => {
	classes = [cls(1, 0)];
	candidates = [];
	log.length = 0;
	await svc.listCandidates('KH2');
	const q = log.find((x) => x.text.includes('AS waitlist_position'));
	assert.match(q.text, /\(c\.created_at, c\.id\) < \(tc\.created_at, tc\.id\)/);
});

test('2 hồ sơ chờ của cùng học viên ⇒ chỉ chuyển 1; lỗi báo tin không làm thao tác thất bại', async () => {
	classes = [cls(1, 0, { class_count: 1, class_max: 5 })];
	candidates = [cand('E1', 'T1', 'KH_A'), cand('E3', 'T1', 'KH_B'), cand('E2', 'T2', 'KH_A')];
	// Sau khi ghi, lớp vừa đủ sĩ số tối thiểu ⇒ notifyIfReady gọi push — và push lỗi
	afterUpdate = [cls(1, 2, { class_count: 1, class_max: 5, class_min: 2 })];
	let pushed = 0;
	notificationService.push = async () => {
		pushed += 1;
		throw new Error('notify down');
	};
	log.length = 0;
	const out = await svc.transfer('KH2', ['E1', 'E3', 'E2'], 'U1');
	assert.equal(pushed, 1);
	assert.deepEqual(out, { moved: 2, skipped: 1, full: 0 });
	const upd = log.find((x) => x.text.includes('UPDATE course_enrollments'));
	assert.deepEqual(JSON.parse(upd.inputs.ids), ['E1', 'E2']);
});

test('khóa đích đã kết thúc / đã chốt sổ ⇒ 409, không ghi gì', async () => {
	classes = [cls(1, 0, { class_count: 1, class_max: 5 })];
	candidates = [cand('E1', 'T1', 'KH_A')];
	for (const c of [
		{ id: 'KH2', display_status: 'completed', closed_at: null },
		{ id: 'KH2', display_status: 'in_progress', closed_at: '2026-12-01T00:00:00.000Z' },
	]) {
		course = c;
		log.length = 0;
		await assert.rejects(svc.transfer('KH2', ['E1'], 'U1'), { statusCode: 409 });
		assert.ok(!log.some((x) => x.text.includes('UPDATE course_enrollments')));
	}
	course = { id: 'KH2', display_status: 'in_progress', closed_at: null };
});
