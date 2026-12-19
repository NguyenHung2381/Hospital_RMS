// Mốc thời gian thực hành GPHN (practiceTimeline): ngày báo trước theo ngày làm việc,
// trạng thái vòng / toàn khóa so với hôm nay, kiểm cấu hình số ngày báo trước.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
	noticeDate,
	rotationPhase,
	coursePhase,
	validateSetting,
} = require('../../src/modules/training/courses/practiceTimeline');

test('noticeDate: lùi N ngày làm việc (bỏ T7, CN) — khớp cột "Ngày cảnh báo" của sổ', () => {
	// 15/09/2025 (thứ Hai) − 3 ngày làm việc = 10/09/2025 (thứ Tư) — như sổ
	assert.equal(noticeDate('2025-09-15', 3), '2025-09-10');
	// 16/06/2026 (thứ Ba) − 3 = 11/06/2026 (thứ Năm)
	assert.equal(noticeDate(new Date('2026-06-16T00:00:00Z'), 3), '2026-06-11');
	// 19/06/2026 (thứ Sáu) − 3 = 16/06/2026 (thứ Ba)
	assert.equal(noticeDate('2026-06-19', 3), '2026-06-16');
	assert.equal(noticeDate('2026-06-19', 0), '2026-06-19');
	assert.equal(noticeDate(null, 3), null);
});

test('rotationPhase: chưa đến / đang / sắp chuyển khoa / chờ đánh giá / đạt / không đạt / chưa có ngày', () => {
	const r = { result: 'pending', start_date: '2026-06-01', end_date: '2026-06-19' };
	assert.equal(rotationPhase(r, '2026-05-31', 3), 'upcoming');
	assert.equal(rotationPhase(r, '2026-06-01', 3), 'active');
	assert.equal(rotationPhase(r, '2026-06-15', 3), 'active');
	assert.equal(rotationPhase(r, '2026-06-16', 3), 'ending');
	assert.equal(rotationPhase(r, '2026-06-19', 3), 'ending');
	assert.equal(rotationPhase(r, '2026-06-20', 3), 'awaiting');
	assert.equal(rotationPhase({ ...r, result: 'pass' }, '2026-06-16', 3), 'passed');
	assert.equal(rotationPhase({ ...r, result: 'fail' }, '2026-06-16', 3), 'failed');
	assert.equal(rotationPhase({ result: 'pending' }, '2026-06-16', 3), 'unscheduled');
});

test('coursePhase: theo ngày kết thúc toàn khóa; tiến độ hoàn thành / nghỉ học ưu tiên', () => {
	const e = { progress_status: 'in_progress', start_date: '2025-06-16', end_date: '2026-06-16' };
	assert.equal(coursePhase(e, '2025-06-01', 3), 'not_started');
	assert.equal(coursePhase(e, '2026-01-01', 3), 'active');
	assert.equal(coursePhase(e, '2026-06-11', 3), 'ending');
	assert.equal(coursePhase(e, '2026-06-17', 3), 'overdue');
	assert.equal(coursePhase({ ...e, progress_status: 'completed' }, '2026-01-01', 3), 'completed');
	assert.equal(coursePhase({ ...e, progress_status: 'dropped' }, '2026-01-01', 3), 'dropped');
	assert.equal(coursePhase({ progress_status: null }, '2026-01-01', 3), 'unscheduled');
});

test('validateSetting: PRACTICE_ROTATION_NOTICE_DAYS là số nguyên 0–30; khóa khác bỏ qua', () => {
	assert.equal(validateSetting('PRACTICE_ROTATION_NOTICE_DAYS', '3'), null);
	assert.equal(validateSetting('PRACTICE_ROTATION_NOTICE_DAYS', ''), null);
	assert.match(validateSetting('PRACTICE_ROTATION_NOTICE_DAYS', '31'), /0 đến 30/);
	assert.match(validateSetting('PRACTICE_ROTATION_NOTICE_DAYS', '2.5'), /0 đến 30/);
	assert.equal(validateSetting('KHAC', 'x'), null);
});

test('noticeDate / rotationPhase: ngày nghỉ lễ (lịch Cấu hình hệ thống) không tính là ngày làm việc', () => {
	const { holidayCalendar } = require('../../src/utils/classDates');
	// 02/09/2026 (thứ Tư) Quốc khánh, 01/09 (thứ Ba) nghỉ kèm — nhập tay, không tự tính
	const cal = holidayCalendar({ text: '01/09/2026, 02/09/2026', auto: false });
	// 04/09/2026 (thứ Sáu) − 3 ngày làm việc: 03/09, (bỏ 02, 01), 31/08, 28/08 (bỏ T7, CN)
	assert.equal(noticeDate('2026-09-04', 3, cal), '2026-08-28');
	assert.equal(noticeDate('2026-09-04', 3), '2026-09-01', 'không truyền lịch ⇒ như cũ');
	const r = { result: 'pending', start_date: '2026-08-01', end_date: '2026-09-04' };
	assert.equal(rotationPhase(r, '2026-08-28', 3, cal), 'ending');
	assert.equal(rotationPhase(r, '2026-08-28', 3), 'active');
	const e = { progress_status: 'in_progress', start_date: '2026-01-01', end_date: '2026-09-04' };
	assert.equal(coursePhase(e, '2026-08-28', 3, cal), 'ending');
});
