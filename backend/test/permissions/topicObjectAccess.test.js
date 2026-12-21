// Chống IDOR cho đề tài (modules/topics/topicService.js): quyền topics:xxx ở route
// chưa đủ — đề tài cụ thể phải nằm trong phạm vi của người gọi.
//   own        → là thành viên đề tài
//   department → đề tài cùng khoa
//   all        → mọi đề tài
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const TOPICS = {
	DT1: { id: 'DT1', department_id: 'K1', status: 'submitted', members: ['U-MEM'] },
	DT2: { id: 'DT2', department_id: 'K2', status: 'submitted', members: [] },
	// Người tạo chưa thêm mình vào danh sách thành viên
	DT3: { id: 'DT3', department_id: 'K2', status: 'submitted', members: [], created_by: 'U-CRE' },
};
const isMember = (t, uid) => t.members.includes(uid) || t.created_by === uid;
const writes = [];
install(async (text, inputs) => {
	const t = TOPICS[inputs.id] ?? TOPICS[inputs.topic_id];
	if (/AS is_member/.test(text) && inputs.ids) {
		// idsInScope: 1 câu cho cả lô
		return JSON.parse(inputs.ids)
			.filter((id) => TOPICS[id])
			.map((id) => ({
				id,
				department_id: TOPICS[id].department_id,
				is_member: isMember(TOPICS[id], inputs.uid) ? 1 : 0,
			}));
	}
	if (/AS is_member/.test(text)) {
		return t
			? [{ department_id: t.department_id, is_member: isMember(t, inputs.uid) ? 1 : 0 }]
			: [];
	}
	// Chỉ bảng topic_members (người tạo không có trong đó)
	if (/SELECT 1 AS ok FROM topic_members/.test(text))
		return t?.members.includes(inputs.user_id) ? [{ ok: 1 }] : [];
	if (/WHERE t\.id = @id/.test(text)) return t ? [{ ...t }] : [];
	if (/UPDATE topics/.test(text)) writes.push(inputs.id);
	if (/DELETE FROM topic_related_departments/.test(text)) writes.push(inputs.topic_id);
	return [];
});
require('../../src/modules/events/eventService').broadcast = () => {};
const topicPolicy = require('../../src/modules/topics/topicPolicy');
const topicService = require('../../src/modules/topics/topicService');
const { errorHandler } = require('../../src/middlewares/errorHandler');

const actor = (id, dept, grants) => ({
	id,
	department_id: dept,
	permissions: new Set(Object.keys(grants)),
	permissionScopes: new Map(Object.entries(grants)),
});
const OWN_MEMBER = actor('U-MEM', 'K9', { 'topics:read': 'own', 'topics:update': 'own' });
const OWN_OTHER = actor('U-X', 'K1', { 'topics:read': 'own', 'topics:update': 'own' });
const DEPT_K1 = actor('U-K1', 'K1', { 'topics:read': 'department', 'topics:update': 'department' });
const ALL = actor('U-ALL', 'K5', { 'topics:read': 'all', 'topics:update': 'all' });
const OWN_CREATOR = actor('U-CRE', 'K9', { 'topics:read': 'own', 'topics:update': 'own' });

const denied = (p, code = 403) => assert.rejects(p, (e) => (e.statusCode ?? e.status) === code);

test('phạm vi own: chỉ đề tài mình là thành viên', async () => {
	await topicPolicy.assertTopicInScope('DT1', OWN_MEMBER);
	await denied(topicPolicy.assertTopicInScope('DT1', OWN_OTHER)); // cùng khoa nhưng không là thành viên
	await denied(topicPolicy.assertTopicInScope('DT2', OWN_MEMBER));
	await topicPolicy.assertTopicInScope('DT3', OWN_CREATOR); // người tạo
});

test('xem chi tiết phạm vi own: thành viên và người tạo đề tài xem được, người khác bị chặn', async () => {
	assert.equal((await topicService.getById('DT1', OWN_MEMBER)).id, 'DT1');
	// Người tạo chưa có trong topic_members — khớp assertTopicInScope / danh sách đề tài
	assert.equal((await topicService.getById('DT3', OWN_CREATOR)).id, 'DT3');
	await denied(topicService.getById('DT3', OWN_MEMBER));
	await denied(topicService.getById('DT1', OWN_CREATOR));
});

test('phạm vi department: chỉ đề tài cùng khoa', async () => {
	await topicPolicy.assertTopicInScope('DT1', DEPT_K1);
	await denied(topicPolicy.assertTopicInScope('DT2', DEPT_K1));
});

test('phạm vi all: mọi đề tài; đề tài không tồn tại → 404', async () => {
	await topicPolicy.assertTopicInScope('DT2', ALL);
	await denied(topicPolicy.assertTopicInScope('DT404', DEPT_K1), 404);
});

test('sửa đề tài ngoài phạm vi (kể cả chỉ sửa trường "phụ" như tạp chí) bị chặn, không ghi DB', async () => {
	await denied(topicService.update('DT2', { journal_name: 'X' }, 'U-K1', DEPT_K1));
	await denied(topicService.update('DT1', { journal_name: 'X' }, 'U-X', OWN_OTHER));
	assert.deepEqual(writes, []);
});

test('phạm vi own: trường của phòng quản lý (tiêu biểu, quyết định, kinh phí, nghiệm thu, trạng thái) bị bỏ qua', async () => {
	await topicService.update(
		'DT1',
		{
			is_featured: 1,
			approval_decision_no: 'QD-1',
			budget_actual: 1e9,
			round_id: 'R2',
			acceptance_score: 100,
			status: 'approved',
			related_department_ids: ['K2'],
		},
		'U-MEM',
		OWN_MEMBER,
	);
	assert.deepEqual(writes, []);
});

test('phạm vi khoa không chuyển được đề tài sang khoa khác', async () => {
	await denied(topicService.update('DT1', { department_id: 'K2' }, 'U-K1', DEPT_K1));
	assert.deepEqual(writes, []);
});

test('xuất dữ liệu theo danh sách mã: tự bỏ đề tài ngoài phạm vi', async () => {
	assert.deepEqual(await topicPolicy.idsInScope(['DT1', 'DT2', 'DT404'], DEPT_K1), ['DT1']);
	assert.deepEqual(await topicPolicy.idsInScope(['DT1', 'DT2'], ALL), ['DT1', 'DT2']);
	assert.deepEqual(await topicPolicy.idsInScope(['DT2', 'DT3', 'DT1', 'DT1'], OWN_MEMBER), ['DT1']);
	assert.deepEqual(await topicPolicy.idsInScope(['DT3', 'DT404', 'DT1'], OWN_CREATOR), ['DT3']);
	assert.deepEqual(await topicPolicy.idsInScope('not-an-array', DEPT_K1), []);
});

test('lỗi nghiệp vụ chỉ có `status` (không có statusCode) trả đúng mã, không thành 500', () => {
	let sent;
	const res = {
		status(c) {
			sent = c;
			return this;
		},
		json() {},
	};
	errorHandler(
		Object.assign(new Error('Không có quyền xem đề tài này'), { status: 403 }),
		{ method: 'GET', path: '/x' },
		res,
	);
	assert.equal(sent, 403);
});
