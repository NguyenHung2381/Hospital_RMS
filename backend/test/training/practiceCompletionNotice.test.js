// Báo hoàn thành thực hành GPHN (practiceCompletionService) với CSDL giả:
//   - job practice_complete: hồ sơ vừa chuyển "Hoàn thành" ⇒ báo học viên có tài khoản +
//     1 thông báo tổng hợp cho phòng Đào tạo; chạy lại không báo trùng;
//   - cán bộ đổi tay tiến độ sang "Hoàn thành" ⇒ báo học viên, không tổng hợp; hồ sơ vốn đã
//     "Hoàn thành" thì không báo.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

require('../../src/modules/events/eventService').broadcast = () => {};

const state = {
	updated: [], // id hồ sơ câu UPDATE của job trả về
	rows: [], // hồ sơ "Hoàn thành" thuộc khóa thực hành
	current: 'in_progress', // tiến độ hiện tại của hồ sơ DK1 (updateEnrollment)
	markOnce: new Set(),
};

install(async (text, inputs) => {
	if (/^UPDATE course_enrollments\s+SET progress_status = 'completed'/.test(text.trim()))
		return state.updated.map((id) => ({ id }));
	if (/WHERE e.id IN \(SELECT j.id FROM/.test(text)) {
		const ids = JSON.parse(inputs.ids).map((x) => x.id);
		return state.rows.filter((r) => ids.includes(r.id));
	}
	if (/SELECT id, course_id, program_id, progress_status FROM course_enrollments/.test(text))
		return [{ id: 'DK1', course_id: 'KH1', program_id: 'CT1', progress_status: state.current }];
	if (/INSERT INTO job_execution_log/.test(text)) {
		if (state.markOnce.has(`${inputs.job_name}:${inputs.dedupe_key}`)) {
			const err = new Error('trùng');
			// @ts-ignore — lỗi trùng khoá của driver pg (code + severity)
			Object.assign(err, { code: '23505', severity: 'ERROR' });
			throw err;
		}
		state.markOnce.add(`${inputs.job_name}:${inputs.dedupe_key}`);
		return [];
	}
	return [];
});

const notificationService = require('../../src/modules/notifications/notificationService');
const sent = [];
notificationService.pushWithEmail = async (type, title, userIds, opts) => {
	sent.push({ type, title, userIds, ...opts });
};
const permissionService = require('../../src/modules/access/permissionService');
permissionService.findActiveUserIdsWhere = async () => ['PDT1'];

const auto = require('../../src/modules/training/courses/practiceAutoService');
const programService = require('../../src/modules/training/courses/enrollmentProgramService');

const ROW = (id, extra = {}) => ({
	id,
	practice_code: null,
	progress_date: new Date('2026-11-30T00:00:00Z'),
	end_date: new Date('2026-11-30T00:00:00Z'),
	trainee_name: `Học viên ${id}`,
	trainee_user_id: null,
	program_name: 'Bác sĩ đa khoa',
	...extra,
});

test.beforeEach(() => {
	sent.length = 0;
	state.markOnce.clear();
});

test('job hoàn thành: báo học viên có tài khoản + tổng hợp phòng Đào tạo; chạy lại không báo trùng', async () => {
	state.updated = ['E1', 'E2'];
	state.rows = [ROW('E1', { practice_code: '424.BS', trainee_user_id: 'HV_A' }), ROW('E2')];
	assert.equal(await auto.completeFinished(), 2);

	const mine = sent.filter((s) => s.title === 'Bạn đã hoàn thành thực hành GPHN');
	assert.equal(mine.length, 1, 'học viên chưa có tài khoản thì không có thông báo lẻ');
	assert.deepEqual(mine[0].userIds, ['HV_A']);
	assert.equal(mine[0].type, 'practice_completed');
	assert.equal(mine[0].refType, 'practice_record');
	assert.equal(mine[0].refId, 'E1');
	assert.equal(mine[0].mailEvent, 'PRACTICE_ROTATION');
	assert.match(mine[0].message, /424\.BS — Bác sĩ đa khoa hoàn thành ngày 30\/11\/2026/);

	const summary = sent.find((s) => /^Thực hành GPHN: 2 học viên đã hoàn thành/.test(s.title));
	assert.deepEqual(summary.userIds, ['PDT1']);
	assert.equal(summary.refType, 'practice_completed');
	assert.match(summary.message, /Học viên E1 \(424\.BS\)/);
	assert.match(summary.message, /Học viên E2: Bác sĩ đa khoa \(chưa có tài khoản học viên\)/);

	// Job chạy lại (restart / nhiều worker) với cùng hồ sơ: không báo lặp
	sent.length = 0;
	assert.equal(await auto.completeFinished(), 2);
	assert.equal(sent.length, 0);
});

test('job không chuyển hồ sơ nào ⇒ không gửi gì', async () => {
	state.updated = [];
	assert.equal(await auto.completeFinished(), 0);
	assert.equal(sent.length, 0);
});

test('cán bộ đổi tay sang "Hoàn thành" ⇒ chỉ báo học viên; đã hoàn thành sẵn thì không báo', async () => {
	state.rows = [ROW('DK1', { trainee_user_id: 'HV_B' })];
	state.current = 'in_progress';
	await programService.updateEnrollment('DK1', { progress_status: 'completed' }, 'U1');
	assert.equal(sent.length, 1);
	assert.deepEqual(sent[0].userIds, ['HV_B']);
	assert.equal(sent[0].title, 'Bạn đã hoàn thành thực hành GPHN');

	sent.length = 0;
	state.markOnce.clear();
	state.current = 'completed';
	await programService.updateEnrollment('DK1', { progress_status: 'completed' }, 'U1');
	assert.equal(sent.length, 0);
});

test('hồ sơ không thuộc khóa thực hành (truy vấn lọc bỏ) ⇒ không báo', async () => {
	state.rows = [];
	state.current = 'in_progress';
	await programService.updateEnrollment('DK1', { progress_status: 'completed' }, 'U1');
	assert.equal(sent.length, 0);
});
