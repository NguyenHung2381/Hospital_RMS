// Nhóm thẻ trên màn người hướng dẫn (practiceResultService.phaseOf) — hàm thuần, không cần DB.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

let rotation; // vòng đang đánh giá, cho test cuối file
const log = install(async (text) => (/AS certified/.test(text) ? [rotation] : []));
const {
	phaseOf,
	evaluateAsMentor,
} = require('../../src/modules/training/courses/practiceResultService');

const TODAY = '2026-10-24';
const rot = (start, end, result = 'pending') => ({
	start_date: new Date(`${start}T00:00:00Z`),
	end_date: new Date(`${end}T00:00:00Z`),
	result,
});

test('đã có kết quả → done, bất kể ngày', () => {
	assert.equal(phaseOf(rot('2026-11-01', '2026-12-01', 'pass'), TODAY), 'done');
	assert.equal(phaseOf(rot('2026-09-01', '2026-10-01', 'fail'), TODAY), 'done');
});

test('chưa đánh giá: đã kết thúc trước hôm nay → awaiting', () => {
	assert.equal(phaseOf(rot('2026-09-24', '2026-10-23'), TODAY), 'awaiting');
});

test('chưa đánh giá: kết thúc đúng hôm nay vẫn đang thực hành', () => {
	assert.equal(phaseOf(rot('2026-09-24', '2026-10-24'), TODAY), 'current');
	assert.equal(phaseOf(rot('2026-10-24', '2026-11-23'), TODAY), 'current');
});

test('chưa bắt đầu → upcoming', () => {
	assert.equal(phaseOf(rot('2026-10-25', '2026-11-24'), TODAY), 'upcoming');
});

test('NHD không đổi kết quả khi hồ sơ đã hoàn thành / đã cấp giấy', async () => {
	const row = {
		mentor_user_id: 'NHD',
		start_date: '2020-01-01',
		status: 'approved',
		progress_status: 'in_progress',
		result: 'pass',
		certified: false,
	};
	for (const x of [{ certified: true }, { progress_status: 'completed' }]) {
		rotation = { ...row, ...x };
		await assert.rejects(evaluateAsMentor('R1', 'NHD', { result: 'fail' }), { statusCode: 409 });
	}
	assert.equal(log.filter((l) => /UPDATE/.test(l.text)).length, 0);
});

test('xuất danh sách chuyển cổng cần trainees:read_sensitive', async () => {
	const ctrl = require('../../src/modules/training/courses/practiceRecordController');
	let code;
	const res = {
		status(c) {
			code = c;
			return res;
		},
		json: () => res,
	};
	await ctrl.exportPracticeRecords(
		{ user: { id: 'U', permissions: new Set(['courses:read']) }, body: {} },
		res,
		(e) => {
			throw e;
		},
	);
	assert.equal(code, 403);
});
