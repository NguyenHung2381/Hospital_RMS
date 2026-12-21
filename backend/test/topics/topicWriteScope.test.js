// Hardening H5 — H079/H080: route ghi có mã đề tài kiểm phạm vi theo ĐÚNG quyền của route
// (update / delete / approve), không theo HTTP verb. Trước đây router.param chọn action theo
// verb (POST ⇒ 'read'): vai trò xem 'all' nhưng sửa 'own' / duyệt 'department' (cấp được qua
// API setRolePermissions) vẫn thêm thành viên, nộp, duyệt, cấp tài khoản ở đề tài ngoài phạm
// vi; xóa file đề tài cũng chỉ xét phạm vi xem. Cùng cách sửa C07 bên khóa học (courseScoped).
// Chạy qua router /topics THẬT, CSDL giả; chỉ bỏ qua authenticate và tầng service.
process.env.JWT_SECRET = 'test-secret';
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { install } = require('../auth/fakeDb');

// TK1: khoa K1, U_MIX là thành viên. TK2: khoa K2, U_MIX không phải thành viên.
const TOPICS = { TK1: { department_id: 'K1', members: ['U_MIX'] }, TK2: { department_id: 'K2' } };
install(async (text, inputs) => {
	if (/SELECT t\.department_id,\s+CASE WHEN EXISTS/.test(text)) {
		const t = TOPICS[inputs.id];
		if (!t) return [];
		return [{ department_id: t.department_id, is_member: t.members?.includes(inputs.uid) ? 1 : 0 }];
	}
	return [];
});
require('../../src/modules/events/eventService').broadcast = () => {};

// Tầng service: chỉ ghi lại lời gọi
const calls = [];
const stub = (mod, names) => {
	const m = require(mod);
	for (const n of names)
		m[n] = async () => {
			calls.push(n);
			if (n === 'deleteMember') return true;
			return n === 'getMembers' ? [] : { id: 'X' };
		};
	return m;
};
stub('../../src/modules/topics/topicMemberService', [
	'addMember',
	'updateMember',
	'deleteMember',
	'getMembers',
	'grantAccounts',
]);
stub('../../src/modules/topics/topicApprovalService', ['submit', 'approve', 'assertDecidable']);
stub('../../src/modules/topics/topicAuthorService', ['setAuthors', 'listAuthors']);
stub('../../src/modules/topics/topicService', ['update', 'remove', 'delete', 'getById']);
require('../../src/modules/topics/workflowEngineService').hasActiveDefinition = async () => false;
require('../../src/modules/forms/formCustomValueService').getMany = async () => new Map();
require('../../src/modules/forms/formCustomValueService').save = async () => null;
require('../../src/modules/forms/formCustomValueService').remove = async () => null;
const fileService = require('../../src/modules/topics/fileService');
fileService.findTopicId = async (fileId) => (fileId === 'F2' ? 'TK2' : 'TK1');
fileService.deleteFile = async () => calls.push('deleteFile');

const auth = require('../../src/middlewares/auth');
let currentUser = null;
auth.authenticate = (req, _res, next) => {
	req.user = currentUser;
	next();
};
// formConfigGuard đọc cấu hình form từ CSDL — không liên quan phạm vi
require('../../src/modules/forms/formConfigGuard').formConfigGuard = () => (_req, _res, next) =>
	next();
const router = require('../../src/modules/topics/topics.routes');
const filesRouter = require('../../src/modules/topics/files.routes');

const app = express();
app.use(express.json());
app.use('/topics', router);
app.use('/files', filesRouter);
app.use((err, _req, res, _next) =>
	res.status(err.statusCode || err.status || 500).json({ success: false, message: err.message }),
);
let server;
test.before(async () => {
	await new Promise((resolve) => {
		server = app.listen(0, resolve);
	});
});
test.after(() => server.close());

const user = (grants) => ({
	id: 'U_MIX',
	role_id: 'VT_X',
	department_id: 'K1',
	permissions: new Set(Object.keys(grants)),
	permissionScopes: new Map(Object.entries(grants).filter(([, s]) => s)),
});
// Xem mọi đề tài; sửa chỉ đề tài mình tham gia; duyệt chỉ đề tài cùng khoa; xóa file
const MIX = user({
	'topics:read': 'all',
	'topics:update': 'own',
	'topics:approve': 'department',
	'topics:delete': 'own',
	'users:create': 'all',
	'files:read': null,
	'files:delete': null,
});

const call = async (method, path, body) => {
	currentUser = MIX;
	calls.length = 0;
	const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
		method,
		headers: { 'Content-Type': 'application/json' },
		body: body ? JSON.stringify(body) : undefined,
	});
	return { status: res.status, body: await res.json().catch(() => null), called: [...calls] };
};
const denied = (r) => {
	assert.equal(r.status, 403, JSON.stringify(r.body));
	assert.deepEqual(r.called, [], 'không gọi tầng ghi');
};

test('H079: xem all + sửa own ⇒ POST thêm thành viên vào đề tài không tham gia bị 403', async () => {
	denied(await call('POST', '/topics/TK2/members', { ho_ten: 'A' }));
});

test('H079: xem all + sửa own ⇒ sửa / xóa thành viên đề tài không tham gia bị 403', async () => {
	denied(await call('PUT', '/topics/TK2/members/M1', { ho_ten: 'B' }));
	denied(await call('DELETE', '/topics/TK2/members/M1'));
});

test('H079: xem all + sửa own ⇒ nộp đề tài / sửa đồng tác giả đề tài không tham gia bị 403', async () => {
	denied(await call('POST', '/topics/TK2/submit'));
	denied(await call('PUT', '/topics/TK2/authors', { authors: [] }));
});

test('H079: xem all + sửa own ⇒ grant-accounts ở đề tài không tham gia bị 403 ở chốt phạm vi', async () => {
	denied(await call('POST', '/topics/TK2/members/grant-accounts', {}));
});

test('H080: xem all + duyệt department ⇒ POST /approve đề tài khoa khác bị 403', async () => {
	denied(await call('POST', '/topics/TK2/approve', { status: 'approved' }));
});

test('H080: xem all + sửa own ⇒ xóa file của đề tài không tham gia bị 403 (checkDeleteWindow)', async () => {
	denied(await call('DELETE', '/files/F2'));
});

test('H079 (đối chứng): đề tài mình tham gia / cùng khoa thì qua chốt phạm vi; xem vẫn theo phạm vi xem', async () => {
	assert.notEqual((await call('POST', '/topics/TK1/members', { ho_ten: 'A' })).status, 403);
	assert.notEqual((await call('DELETE', '/topics/TK1/members/M1')).status, 403);
	assert.notEqual((await call('POST', '/topics/TK1/approve', { status: 'approved' })).status, 403);
	assert.notEqual((await call('DELETE', '/files/F1')).status, 403);
	// đọc: phạm vi xem 'all' ⇒ đề tài khoa khác vẫn xem được
	assert.equal((await call('GET', '/topics/TK2/members')).status, 200);
});

test('POST /submit: người không có users:read chỉ thấy email thành viên đã che', async () => {
	const svc = require('../../src/modules/topics/topicApprovalService');
	const stubbed = svc.submit;
	svc.submit = async () => ({
		id: 'TK1',
		members: [{ id: 'M1', email: 'nguyenvana@hospital.example' }],
	});
	try {
		const r = await call('POST', '/topics/TK1/submit');
		assert.equal(r.status, 200);
		assert.match(r.body.data.members[0].email, /\*\*\*@/);
	} finally {
		svc.submit = stubbed;
	}
});

test('H079: xóa thành viên (quyền topics:update) xét phạm vi SỬA, không phải phạm vi xóa đề tài', async () => {
	// sửa 'own' nhưng xóa đề tài 'all' ⇒ trước đây DELETE thành viên xét theo topics:delete = all
	currentUser = null;
	const u = user({ 'topics:read': 'all', 'topics:update': 'own', 'topics:delete': 'all' });
	calls.length = 0;
	currentUser = u;
	const res = await fetch(`http://127.0.0.1:${server.address().port}/topics/TK2/members/M1`, {
		method: 'DELETE',
	});
	assert.equal(res.status, 403);
	assert.deepEqual(calls, []);
});

test('H079: mọi route ghi có mã đề tài đều gắn topicScoped(đúng quyền topics của route), sau authorizePermission', () => {
	let checked = 0;
	for (const layer of router.stack) {
		if (!layer.route) continue;
		const { path, stack } = layer.route;
		if (!/:(id|topic_id)\b/.test(path)) continue;
		const handles = stack.map((l) => l.handle);
		const guards = handles.filter((h) => h.permissionPairs);
		const actions = guards
			.flatMap((h) => h.permissionPairs)
			.filter(([res, act]) => res === 'topics' && act !== 'read')
			.map(([, act]) => act);
		const scoped = handles.filter((h) => h.topicScopeAction).map((h) => h.topicScopeAction);
		const id = `${Object.keys(layer.route.methods).join(',').toUpperCase()} ${path}`;
		for (const act of actions) {
			assert.ok(scoped.includes(act), `${id}: thiếu topicScoped('${act}')`);
			checked++;
		}
		for (const act of scoped)
			assert.ok(actions.includes(act), `${id}: topicScoped('${act}') lệch quyền`);
		const lastGuard = Math.max(...guards.map((g) => handles.indexOf(g)));
		const scopedAt = handles.findIndex((h) => h.topicScopeAction);
		if (scopedAt >= 0)
			assert.ok(scopedAt > lastGuard, `${id}: topicScoped phải sau authorizePermission`);
	}
	assert.ok(checked >= 9, `chỉ kiểm được ${checked} route`);
});
