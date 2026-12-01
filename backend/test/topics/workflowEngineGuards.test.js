// Hardening H5 — quy trình duyệt nhiều bước (workflowEngineService):
//   H086: nhiệm vụ đang chờ sắp theo thứ tự bước; có hơn 1 nhiệm vụ chờ thì dừng (409), không
//         chọn tùy ý theo id ngẫu nhiên.
//   H087: sửa các bước của định nghĩa đã có hồ sơ chạy theo ⇒ 409 rõ ràng (không xóa bước mà
//         nhiệm vụ đang tham chiếu); đổi tên / bật tắt (bước giữ nguyên) vẫn được. Xóa định
//         nghĩa đã dùng ⇒ 409.
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const STEPS = [
	{ id: 'WFS1', step_order: 1, name: 'Khoa duyệt', approver_role_id: 'R_DEPT', sla_days: 3 },
	{ id: 'WFS2', step_order: 2, name: 'Giám đốc duyệt', approver_role_id: 'R_DIR', sla_days: null },
];
const state = { pending: [], instances: 0 };
const log = install(async (text) => {
	if (/SELECT \* FROM workflow_definitions WHERE resource/.test(text))
		return [{ id: 'WFD1', resource: 'topics' }];
	if (/SELECT \* FROM workflow_definitions WHERE id = @id/.test(text))
		return [{ id: 'WFD1', resource: 'topics', name: 'Quy trình' }];
	if (/SELECT \* FROM workflow_steps/.test(text)) return STEPS;
	if (/SELECT \* FROM workflow_instances WHERE definition_id/.test(text))
		return [{ id: 'WFI1', status: 'in_progress', current_step: 1 }];
	if (/FROM workflow_tasks t[\s\S]*t\.status = 'pending'/.test(text)) return state.pending;
	if (/COUNT\(\*\) AS n FROM workflow_instances/.test(text)) return [{ n: state.instances }];
	return [];
});
require('../../src/modules/events/eventService').broadcast = () => {};
const svc = require('../../src/modules/topics/workflowEngineService');

const DIRECTOR = {
	id: 'U_DIR',
	role_id: 'R_DIR',
	permissions: new Set(['topics:approve']),
	permissionScopes: new Map([['topics:approve', 'all']]),
};
const DEPT = { ...DIRECTOR, id: 'U_DEPT', role_id: 'R_DEPT' };

test('H086: hai nhiệm vụ cùng chờ ⇒ 409, không để người của bước sau duyệt thay', async () => {
	// bất biến bị vỡ: bước 1 và bước 2 cùng 'pending' — id ngẫu nhiên, bước 2 có id "lớn" hơn
	state.pending = [
		{ id: 'WFT_a', step_id: 'WFS1', step_order: 1, assignee_role_id: 'R_DEPT' },
		{ id: 'WFT_z', step_id: 'WFS2', step_order: 2, assignee_role_id: 'R_DIR' },
	];
	await assert.rejects(svc.assertActorMayDecide('topics', 'TK1', DIRECTOR), {
		statusCode: 409,
		code: 'WORKFLOW_MULTIPLE_PENDING',
	});
	await assert.rejects(svc.assertActorMayDecide('topics', 'TK1', DEPT), { statusCode: 409 });
});

test('H086: truy vấn nhiệm vụ chờ sắp theo thứ tự bước rồi thời điểm tạo (không theo id ngẫu nhiên)', async () => {
	state.pending = [{ id: 'WFT_a', step_id: 'WFS1', step_order: 1, assignee_role_id: 'R_DEPT' }];
	const from = log.length;
	await svc.assertActorMayDecide('topics', 'TK1', DEPT);
	const q = log.slice(from).find((e) => /FROM workflow_tasks t/.test(e.text));
	assert.match(q.text, /JOIN workflow_steps s ON s\.id = t\.step_id/);
	assert.match(q.text, /ORDER BY s\.step_order ASC, t\.created_at ASC/);
	assert.doesNotMatch(q.text, /ORDER BY id DESC/);
});

test('H086 (đối chứng): một nhiệm vụ chờ ⇒ xét đúng vai trò được phân công', async () => {
	state.pending = [{ id: 'WFT_a', step_id: 'WFS1', step_order: 1, assignee_role_id: 'R_DEPT' }];
	await svc.assertActorMayDecide('topics', 'TK1', DEPT);
	await assert.rejects(svc.assertActorMayDecide('topics', 'TK1', DIRECTOR), { statusCode: 403 });
});

const stepsPayload = (over = {}) => [
	{ name: 'Khoa duyệt', approver_role_id: 'R_DEPT', sla_days: 3, ...over },
	{ name: 'Giám đốc duyệt', approver_role_id: 'R_DIR', sla_days: null },
];
const wrote = (from, re) => log.slice(from).filter((e) => re.test(e.text));

test('H087: đổi bước của định nghĩa đã có hồ sơ chạy theo ⇒ 409 rõ ràng, không xóa / ghi bước', async () => {
	state.instances = 2;
	const from = log.length;
	await assert.rejects(
		svc.updateDefinition('WFD1', { steps: stepsPayload({ approver_role_id: 'R_OTHER' }) }, 'ADMIN'),
		(e) => e.statusCode === 409 && /đã được dùng cho 2 hồ sơ/.test(e.message),
	);
	assert.equal(wrote(from, /DELETE FROM workflow_steps/).length, 0);
	assert.equal(wrote(from, /INSERT INTO workflow_steps/).length, 0);
	assert.ok(wrote(from, /^ROLLBACK$/).length, 'cả lần sửa (tên / bật) bị hoàn tác');
});

test('H087: định nghĩa đã dùng — chỉ đổi tên / bật tắt (form gửi kèm bước không đổi) vẫn được', async () => {
	state.instances = 2;
	const from = log.length;
	await svc.updateDefinition(
		'WFD1',
		{ name: 'Tên mới', is_active: true, steps: stepsPayload() },
		'ADMIN',
	);
	assert.equal(wrote(from, /DELETE FROM workflow_steps/).length, 0);
	assert.equal(wrote(from, /UPDATE workflow_definitions SET/).length >= 1, true);
	assert.ok(wrote(from, /^COMMIT$/).length);
});

test('H087 (đối chứng): định nghĩa chưa dùng ⇒ sửa bước như cũ', async () => {
	state.instances = 0;
	const from = log.length;
	await svc.updateDefinition('WFD1', { steps: stepsPayload({ sla_days: 5 }) }, 'ADMIN');
	assert.equal(wrote(from, /DELETE FROM workflow_steps/).length, 1);
	assert.equal(wrote(from, /INSERT INTO workflow_steps/).length, 2);
	// khóa dòng định nghĩa trước khi đếm hồ sơ
	assert.equal(wrote(from, /FROM workflow_definitions WHERE id = @id FOR UPDATE/).length, 1);
});

test('H087: xóa định nghĩa đã dùng ⇒ 409, không chạy DELETE', async () => {
	state.instances = 1;
	const from = log.length;
	await assert.rejects(svc.removeDefinition('WFD1'), { statusCode: 409 });
	assert.equal(wrote(from, /DELETE FROM workflow_definitions/).length, 0);
	state.instances = 0;
	await svc.removeDefinition('WFD1');
	assert.equal(wrote(from, /DELETE FROM workflow_definitions/).length, 1);
});
