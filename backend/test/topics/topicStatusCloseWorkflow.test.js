// PUT /topics/:id (topicService.update) đổi status sang trạng thái cuối — người có
// workflows:manage sửa dữ liệu khi quy trình duyệt nhiều bước đang chạy, hoặc khi không có
// quy trình active — phải đóng luôn quy trình đang chạy của đề tài, trong CÙNG transaction
// với câu đổi trạng thái. Trước đây instance vẫn 'in_progress' với nhiệm vụ "chờ duyệt" mồ côi.
// 'supplement' / gửi lại đúng status cũ / sửa trường khác thì không đóng.
process.env.PERSON_DUAL_WRITE = 'false';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../support/txFakeDb');

const state = { status: 'submitted', workflowActive: true };
const fake = install((text) => {
	if (/SELECT 1 AS x WHERE EXISTS \(SELECT 1 FROM workflow_definitions/.test(text))
		return state.workflowActive ? [{ x: 1 }] : [];
	if (/FROM topics t\s+LEFT JOIN research_rounds/.test(text))
		return [{ id: 'DT1', status: state.status, round_id: 'R1', department_id: 'K1' }];
	return undefined;
});
require('../../src/modules/events/eventService').broadcast = () => {};
const topicService = require('../../src/modules/topics/topicService');

const actor = (extra = []) => ({
	id: 'U_MGR',
	role_id: 'VT01',
	department_id: 'K1',
	permissions: new Set(['topics:read', 'topics:update', 'topics:approve', ...extra]),
	permissionScopes: new Map([
		['topics:read', 'all'],
		['topics:update', 'all'],
		['topics:approve', 'all'],
	]),
});
const MANAGER = actor(['workflows:manage']);

const closes = () => fake.written(/UPDATE workflow_(tasks|instances) SET status = @wf_status/);
const scopeOf = (re) => fake.log.find((l) => re.test(l.text))?.scope;

for (const [status, instStatus] of [
	['cancelled', 'rejected'],
	['rejected', 'rejected'],
	['approved', 'approved'],
]) {
	test(`PUT status "${status}" (workflows:manage, quy trình active) ⇒ đóng quy trình đang chạy, cùng transaction`, async () => {
		fake.reset();
		state.status = 'submitted';
		state.workflowActive = true;
		await topicService.update('DT1', { status }, MANAGER.id, MANAGER);
		const c = closes();
		assert.equal(c.length, 2);
		for (const w of c) {
			assert.equal(w.inputs.wf_status, instStatus);
			assert.equal(w.inputs.wf_entity_id, 'DT1');
			assert.equal(w.inputs.wf_resource, 'topics');
			assert.equal(w.inputs.actor_id, 'U_MGR');
		}
		assert.match(c[0].text, /WHERE status = 'pending' AND instance_id IN/);
		assert.match(c[1].text, /i\.status = 'in_progress'/);
		const topicScope = scopeOf(/UPDATE topics SET[\s\S]*status = @status/);
		assert.ok(topicScope && topicScope !== 'pool');
		assert.equal(scopeOf(/UPDATE workflow_instances SET status = @wf_status/), topicScope);
		assert.equal(scopeOf(/UPDATE workflow_tasks SET status = @wf_status/), topicScope);
	});
}

test('đóng quy trình lỗi ⇒ hoàn tác cả câu đổi trạng thái đề tài', async () => {
	fake.reset();
	state.status = 'submitted';
	fake.failOnce(/UPDATE workflow_instances SET status = @wf_status/);
	await assert.rejects(topicService.update('DT1', { status: 'cancelled' }, MANAGER.id, MANAGER));
	assert.equal(fake.written(/UPDATE topics SET/).length, 0);
	assert.equal(closes().length, 0);
});

test('không có quy trình active: admin PUT "rejected" vẫn đóng quy trình cũ còn mở', async () => {
	fake.reset();
	state.status = 'submitted';
	state.workflowActive = false;
	await topicService.update('DT1', { status: 'rejected' }, 'U_ADM', actor());
	assert.equal(closes().length, 2);
});

test("'supplement', gửi lại đúng status cũ, sửa trường khác ⇒ không đóng quy trình", async () => {
	state.workflowActive = true;
	fake.reset();
	state.status = 'submitted';
	await topicService.update('DT1', { status: 'supplement' }, MANAGER.id, MANAGER);
	assert.equal(closes().length, 0);

	fake.reset();
	state.status = 'approved';
	await topicService.update('DT1', { status: 'approved', title: 'Tên mới' }, MANAGER.id, MANAGER);
	assert.equal(closes().length, 0);
	assert.equal(fake.written(/UPDATE topics SET/).length, 1);

	fake.reset();
	state.status = 'submitted';
	await topicService.update('DT1', { title: 'Tên mới' }, MANAGER.id, MANAGER);
	assert.equal(closes().length, 0);
});

test('quy trình active, không có workflows:manage ⇒ PUT status vẫn bị chặn 409, không đóng gì', async () => {
	fake.reset();
	state.status = 'submitted';
	state.workflowActive = true;
	await assert.rejects(
		topicService.update('DT1', { status: 'cancelled' }, 'U_ADM', actor()),
		(e) => e.statusCode === 409,
	);
	assert.equal(closes().length, 0);
	assert.equal(fake.written(/UPDATE topics SET/).length, 0);
});
