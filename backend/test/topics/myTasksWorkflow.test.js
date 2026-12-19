// "Việc của tôi" khi bật quy trình duyệt nhiều bước: đề tài chờ duyệt chỉ vào danh sách khi
// actor được phân công bước hiện tại — cùng luật chặn 403 / 409 ở /approve
// (workflowEngineService.assertActorMayDecide). Trước đây chỉ xét quyền topics:approve ⇒ mọi
// người có quyền duyệt đều thấy mọi đề tài "chờ bạn duyệt", bấm vào thì bị 403.
// Không bật quy trình (hoặc bảng chưa migrate) ⇒ giữ như cũ.
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const STEPS = [
	{ id: 'WFS1', step_order: 1, name: 'Khoa duyệt', approver_role_id: 'R_DEPT' },
	{ id: 'WFS2', step_order: 2, name: 'Giám đốc duyệt', approver_role_id: 'R_DIR' },
];
const db = {
	active: true,
	missingTable: false,
	/** @type {any[]} quy trình mới nhất của từng đề tài + nhiệm vụ đang chờ */
	instances: [],
};
const log = install(async (text, inputs) => {
	if (/SELECT \* FROM workflow_definitions WHERE resource/.test(text)) {
		if (db.missingTable) {
			const err = Object.assign(new Error('relation "workflow_definitions" does not exist'), {
				code: '42P01',
				severity: 'ERROR',
			});
			throw err;
		}
		return db.active ? [{ id: 'WFD1', resource: 'topics', name: 'Quy trình 2 bước' }] : [];
	}
	if (/SELECT \* FROM workflow_steps/.test(text)) return STEPS;
	// filterDecidableIds: 1 câu cho cả lô (có câu con FROM workflow_tasks t — xét trước)
	if (/FROM workflow_instances i/.test(text)) {
		const ids = Object.entries(inputs)
			.filter(([k]) => /^e\d+$/.test(k))
			.map(([, v]) => v);
		return db.instances.filter((i) => ids.includes(i.entity_id));
	}
	// assertActorMayDecide: quy trình của 1 đề tài + nhiệm vụ đang chờ của nó
	if (/SELECT \* FROM workflow_instances WHERE definition_id/.test(text)) {
		const inst = db.instances.find((i) => i.entity_id === inputs.entity_id);
		return inst ? [{ id: `WFI_${inst.entity_id}`, status: inst.status }] : [];
	}
	if (/FROM workflow_tasks t[\s\S]*t\.status = 'pending'/.test(text)) {
		const inst = db.instances.find((i) => `WFI_${i.entity_id}` === inputs.instance_id);
		return Array.from({ length: Number(inst?.pending_count ?? 0) }, (_, k) => ({
			id: `WFT${k}`,
			assignee_role_id: inst.assignee_role_id,
		}));
	}
	return [];
});
const topicService = require('../../src/modules/topics/topicService');
const councilProgressService = require('../../src/modules/councils/councilProgressService');
const signingConfig = require('../../src/modules/signing/signingConfig');
const engine = require('../../src/modules/topics/workflowEngineService');

const actor = (role, extra = []) => ({
	id: `U_${role}`,
	role_id: role,
	permissions: new Set(['topics:read', 'topics:approve', ...extra]),
	permissionScopes: new Map([
		['topics:read', 'all'],
		['topics:approve', 'all'],
	]),
});
const DEPT = actor('R_DEPT');
const DIR = actor('R_DIR');
const ADMIN = actor('R_ADMIN', ['workflows:manage']);

const IDS = ['DT_NEW', 'DT_STEP1', 'DT_STEP2', 'DT_OPEN', 'DT_TWO', 'DT_NONE', 'DT_ENDED'];
const seed = () => {
	db.active = true;
	db.missingTable = false;
	db.instances = [
		// DT_NEW: chưa ai quyết định ⇒ chưa có quy trình (sẽ bắt đầu ở bước 1)
		{
			entity_id: 'DT_STEP1',
			status: 'in_progress',
			pending_count: '1',
			assignee_role_id: 'R_DEPT',
		},
		{ entity_id: 'DT_STEP2', status: 'in_progress', pending_count: '1', assignee_role_id: 'R_DIR' },
		// bước không gán vai trò ⇒ ai có quyền duyệt cũng được
		{ entity_id: 'DT_OPEN', status: 'in_progress', pending_count: '1', assignee_role_id: null },
		// bất biến vỡ (2 nhiệm vụ chờ) / không còn nhiệm vụ chờ ⇒ /approve trả 409 cho mọi người
		{ entity_id: 'DT_TWO', status: 'in_progress', pending_count: '2', assignee_role_id: 'R_DEPT' },
		{ entity_id: 'DT_NONE', status: 'in_progress', pending_count: '0', assignee_role_id: null },
		// quy trình đã kết thúc mà đề tài còn chờ duyệt ⇒ chỉ người có workflows:manage
		{ entity_id: 'DT_ENDED', status: 'approved', pending_count: '0', assignee_role_id: null },
	];
};

test('filterDecidableIds: đúng người được phân công bước hiện tại (cùng luật với /approve)', async () => {
	seed();
	assert.deepEqual(await engine.filterDecidableIds('topics', IDS, DEPT), [
		'DT_NEW',
		'DT_STEP1',
		'DT_OPEN',
	]);
	assert.deepEqual(await engine.filterDecidableIds('topics', IDS, DIR), ['DT_STEP2', 'DT_OPEN']);
	assert.deepEqual(await engine.filterDecidableIds('topics', IDS, ADMIN), [
		'DT_NEW',
		'DT_STEP1',
		'DT_STEP2',
		'DT_OPEN',
		'DT_ENDED',
	]);
});

test('filterDecidableIds: khớp từng hồ sơ với assertActorMayDecide (403 / 409 ⇒ không vào danh sách)', async () => {
	seed();
	for (const a of [DEPT, DIR, ADMIN]) {
		const kept = new Set(await engine.filterDecidableIds('topics', IDS, a));
		for (const id of IDS) {
			let ok = true;
			try {
				await engine.assertActorMayDecide('topics', id, a);
			} catch (e) {
				if (![403, 409].includes(e.statusCode)) throw e;
				ok = false;
			}
			assert.equal(kept.has(id), ok, `${a.role_id} / ${id}`);
		}
	}
});

test('filterDecidableIds: không bật quy trình / bảng chưa migrate / danh sách rỗng ⇒ giữ nguyên', async () => {
	seed();
	db.active = false;
	assert.deepEqual(await engine.filterDecidableIds('topics', IDS, DEPT), IDS);
	db.active = true;
	db.missingTable = true;
	assert.deepEqual(await engine.filterDecidableIds('topics', IDS, DEPT), IDS);
	db.missingTable = false;
	const from = log.length;
	assert.deepEqual(await engine.filterDecidableIds('topics', [], DEPT), []);
	assert.equal(log.length, from, 'không truy vấn khi không có đề tài nào');
});

test('filterDecidableIds: 1 truy vấn cho cả lô, lấy quy trình mới nhất của định nghĩa đang bật', async () => {
	seed();
	const from = log.length;
	await engine.filterDecidableIds('topics', IDS, DEPT);
	const q = log.slice(from).filter((l) => /FROM workflow_instances i/.test(l.text));
	assert.equal(q.length, 1);
	assert.match(q[0].text, /DISTINCT ON \(i\.entity_id\)/);
	assert.match(q[0].text, /ORDER BY i\.entity_id, i\.created_at DESC/);
	assert.equal(q[0].inputs.definition_id, 'WFD1');
	assert.equal(q[0].inputs.e6, 'DT_ENDED');
});

// ─── getMyTasks ────────────────────────────────────────────────────────────────
const topicRow = (id, actions = ['approve', 'reject', 'request_supplement']) => ({
	id,
	title: `Đề tài ${id}`,
	status: 'submitted',
	allowed_actions: actions,
});
topicService.getAll = async () => ({
	data: [...IDS.map((id) => topicRow(id)), topicRow('DT_NOPERM', [])],
});
councilProgressService.getMyProgress = async () => [];
signingConfig.isFeatureOn = async () => false;
const { getMyTasks } = require('../../src/modules/portal/myTasksService');

test('Việc của tôi: quy trình bật ⇒ chỉ đề tài tới lượt mình duyệt', async () => {
	seed();
	const r = await getMyTasks(DIR);
	assert.deepEqual(
		r.approvals.map((t) => t.id),
		['DT_STEP2', 'DT_OPEN'],
	);
	assert.equal(r.total, 2);
});

test('Việc của tôi: không bật quy trình ⇒ như cũ (mọi đề tài có nút duyệt)', async () => {
	seed();
	db.active = false;
	const r = await getMyTasks(DEPT);
	assert.deepEqual(
		r.approvals.map((t) => t.id),
		IDS,
	);
	assert.ok(!r.approvals.some((t) => t.id === 'DT_NOPERM'));
});
