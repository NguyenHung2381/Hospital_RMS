// "Ghi danh đang hiệu lực" (training/courses/activeEnrollment) dùng chung ở mọi nơi chấm công /
// máy chấm công: học viên đã bỏ học, khóa đã hủy không còn được ghép buổi, sinh ca, đẩy
// xuống máy hay hiện ở Bảng công / tab Chấm công / tab Vân tay của khóa.
require('../../scripts/lib/static-check-env');
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const log = install(async (text) => {
	// Khóa của tab Chấm công / Vân tay
	if (/FROM courses c(\s+LEFT JOIN training_types tt[^\n]*)?\s+WHERE c\.id = @id/.test(text))
		return [{ id: 'KH1', name: 'Khóa 1', attendance_mode: 'session', attendance_methods: null }];
	// Có 1 học viên để các câu sau còn chạy
	if (/SELECT e\.id AS enrollment_id, e\.trainee_id, t\.full_name/.test(text))
		return [{ enrollment_id: 'GD1', trainee_id: 'HV00000001', full_name: 'A', internal: false }];
	return [];
});
require('../../src/modules/settings/systemSettingService').getValue = async () => undefined;

const { ACTIVE_ENROLLMENT_SQL } = require('../../src/modules/training/courses/activeEnrollment');

const RULE = ACTIVE_ENROLLMENT_SQL('e', 'c');
const queriesWith = (re) => log.filter((l) => re.test(l.text)).map((l) => l.text);
const assertActive = (texts, where) => {
	assert.ok(texts.length, `${where}: không thấy câu truy vấn`);
	for (const t of texts)
		assert.ok(t.includes(RULE), `${where}: thiếu điều kiện ghi danh đang hiệu lực`);
};

test('ACTIVE_ENROLLMENT_SQL: đã duyệt, chưa bỏ học, khóa không hủy, (tùy chọn) hồ sơ chưa ẩn', () => {
	assert.equal(
		RULE,
		"e.status = 'approved' AND COALESCE(e.progress_status, 'in_progress') <> 'dropped' AND c.status <> 'cancelled'",
	);
	// 'draft' = khóa bình thường (courses.status chỉ còn lưu cờ hủy) ⇒ không được loại
	assert.doesNotMatch(RULE, /draft/);
	assert.match(
		ACTIVE_ENROLLMENT_SQL('x', 'y', { t: 'z' }),
		/x\.status = 'approved'.*y\.status <> 'cancelled'.*z\.hidden_at IS NULL$/,
	);
});

test('ca (traineePeriods — điểm danh học viên, ghi staff_attendance từ máy): loại người bỏ học', async () => {
	log.length = 0;
	await require('../../src/modules/attendance/shiftService').traineePeriods({
		from: '2026-12-01',
		to: '2026-12-31',
	});
	assertActive(queriesWith(/FROM course_enrollments e\s+JOIN courses c/), 'traineePeriods');
	assert.match(log[0].text, /t\.hidden_at IS NULL/);
});

test('máy chấm công: học viên cần có trên máy dùng cùng định nghĩa', async () => {
	log.length = 0;
	await require('../../src/modules/attendanceDevices/desiredTrainees').desiredTrainees(
		await require('../../src/config/db').getPool(),
		30,
	);
	assertActive(queriesWith(/FROM trainees t/), 'desiredTrainees');
});

test('Bảng công: gắn khóa / chương trình theo ghi danh đang hiệu lực', async () => {
	log.length = 0;
	const rows = [{ trainee_id: 'HV00000001', work_date: '2026-12-18' }];
	await require('../../src/modules/attendanceDevices/timesheetService').attachEnrollments(
		await require('../../src/config/db').getPool(),
		rows,
	);
	assertActive(queriesWith(/FROM course_enrollments e/), 'attachEnrollments');
});

test('tab Chấm công và tab Vân tay của khóa: chỉ học viên đang học', async () => {
	log.length = 0;
	await require('../../src/modules/attendance/courseTimesheetService').getCourseTimesheet('KH1', {
		from: '2026-12-01',
		to: '2026-12-05',
	});
	const tsQueries = queriesWith(/WHERE e\.course_id = @id AND/);
	assert.ok(tsQueries.length >= 2, 'danh sách học viên + ô buổi học');
	for (const t of tsQueries) {
		assert.ok(t.includes(ACTIVE_ENROLLMENT_SQL('e', 'c', { t: 't' })));
		assert.match(t, /JOIN courses c/);
	}
	log.length = 0;
	await require('../../src/modules/attendanceDevices/courseFingerprintService').listForCourse(
		'KH1',
	);
	assertActive(queriesWith(/FROM course_enrollments e\s+JOIN courses c/), 'courseFingerprint');
});

test('không còn câu nào tự viết "e.status = \'approved\'" trong mảng chấm công', () => {
	const fs = require('node:fs');
	const path = require('node:path');
	const root = path.join(__dirname, '../../src/modules');
	const files = [
		'attendance/shiftService.js',
		'attendance/courseTimesheetService.js',
		'attendanceDevices/desiredTrainees.js',
		'attendanceDevices/punchMatcher.js',
		'attendanceDevices/timesheetService.js',
		'attendanceDevices/courseFingerprintService.js',
	];
	for (const f of files) {
		const src = fs.readFileSync(path.join(root, f), 'utf8');
		const own = src
			.split('\n')
			.filter((l) => /e\.status = 'approved'/.test(l) && !/COUNT\(\*\)/.test(l));
		assert.deepEqual(own, [], f);
		assert.match(src, /ACTIVE_ENROLLMENT_SQL/, f);
	}
});
