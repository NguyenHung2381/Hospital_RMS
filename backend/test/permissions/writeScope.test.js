// L-03: route ghi dùng phạm vi của quyền ghi (update/delete/approve), không phải phạm vi xem.
process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

// routeDb: CSDL giả cho phần test qua router thật (cuối file)
let routeDb = null;
const log = install(async (text, inputs) => {
	const hit = routeDb?.(text, inputs);
	if (hit) return hit;
	if (/AS is_member/.test(text)) return [{ department_id: 'K1', is_member: 0 }];
	if (/FROM courses c WHERE c\.id = @id AND EXISTS/.test(text)) return [];
	return [];
});
const topicPolicy = require('../../src/modules/topics/topicPolicy');
const coursePolicy = require('../../src/modules/training/courses/coursePolicy');

const actor = (grants) => ({
	id: 'U1',
	department_id: 'K1',
	permissions: new Set(Object.keys(grants)),
	permissionScopes: new Map(Object.entries(grants)),
});
const MIXED_TOPIC = actor({ 'topics:read': 'all', 'topics:delete': 'own', 'topics:update': 'own' });
const MIXED_COURSE = actor({
	'courses:read': 'all',
	'courses:update': 'assigned',
	'courses:delete': 'assigned',
});
const code = (p, c) => assert.rejects(p, (e) => e.statusCode === c || e.status === c);

test('đề tài: xem all nhưng xóa/sửa own ⇒ không xóa/sửa được đề tài người khác', async () => {
	await topicPolicy.assertTopicInScope('DT2', MIXED_TOPIC); // đọc vẫn được
	await code(topicPolicy.assertTopicInScope('DT2', MIXED_TOPIC, 'delete'), 403);
	await code(topicPolicy.assertTopicInScope('DT2', MIXED_TOPIC, 'update'), 403);
});

test('khóa học: xem all nhưng sửa/xóa assigned ⇒ chặn khóa không được phân công', async () => {
	await coursePolicy.assertCourseInScope('KH2', MIXED_COURSE); // đọc vẫn được
	await code(coursePolicy.assertCourseInScope('KH2', MIXED_COURSE, 'delete'), 403);
	await code(coursePolicy.assertCourseChildInScope('sessionId', 'BH', MIXED_COURSE, 'update'), 404);
});

test('vai trò một phạm vi: hành vi không đổi', async () => {
	const all = actor({ 'topics:read': 'all', 'topics:delete': 'all' });
	await topicPolicy.assertTopicInScope('DT2', all, 'delete');
});

// ─── C07: qua router thật (courses.routes.js) ──────────────────────────────────────────────
// Trước đây router.param chọn phạm vi theo HTTP verb (POST ⇒ 'read', PATCH ⇒ 'update'), nên vai
// trò xem 'all' nhưng sửa / duyệt 'assigned' vẫn ghi nhận học phí, khóa điểm, thêm buổi học,
// nhập sổ thực hành... ở khóa KHÔNG được phân công; vai trò sửa 'all' nhưng duyệt 'assigned'
// vẫn xác nhận khoản nộp. Giờ mỗi route ghi gắn courseScoped(<quyền của route>).
require('dotenv').config({ quiet: true, path: require('path').join(__dirname, '../../.env') });
require('../../scripts/lib/static-check-env');
const userStatusCache = require('../../src/permissions/userStatusCache');
const permCache = require('../../src/permissions/permissionCache');

const ROLES = {
	// xem mọi khóa, sửa / duyệt chỉ khóa được phân công
	R_MIX: { 'courses:read': 'all', 'courses:update': 'assigned', 'courses:approve': 'assigned' },
	// sửa mọi khóa nhưng duyệt (học phí, ghi danh) chỉ khóa được phân công
	R_APP: { 'courses:read': 'all', 'courses:update': 'all', 'courses:approve': 'assigned' },
};
const USERS = { U_MIX: 'R_MIX', U_APP: 'R_APP' };
userStatusCache.load = async (id) => ({
	isActive: true,
	roleId: USERS[id],
	departmentId: 'K1',
	accountExpiresAt: null,
	tokenVersion: 0,
	mustChangePassword: false,
	tempPasswordIssuedAt: null,
	totpEnabled: false,
	twofaRequiredSince: null,
});
permCache.load = async (roleId) => {
	const grants = { ...ROLES[roleId], 'trainees:import': 'all' };
	return { keys: new Set(Object.keys(grants)), scopes: new Map(Object.entries(grants)) };
};

const ASSIGNED = { KH1: ['U_MIX', 'U_APP'], KH2: [] }; // KH2: không ai được phân công
const COURSE_OF_CHILD = { DK2: 'KH2', NP2: 'KH2', VR2: 'KH2' };
const ASSIGNED_RE = /FROM courses c WHERE c\.id = @id AND EXISTS/;
routeDb = (text, inputs) => {
	if (ASSIGNED_RE.test(text))
		return (ASSIGNED[inputs.id] || []).includes(inputs.actor_id) ? [{ ok: 1 }] : [];
	if (
		/^SELECT (e\.)?course_id FROM (course_enrollments|tuition_payments|enrollment_rotations)/.test(
			text.trim(),
		) ||
		/SELECT e\.course_id FROM (tuition_payments|enrollment_rotations)/.test(text)
	) {
		const c = COURSE_OF_CHILD[inputs.id];
		return c ? [{ course_id: c }] : null;
	}
	return null;
};

const { signToken } = require('../../src/utils/keys');
const app = require('../../src/app');
let server;
let base;
test.before(async () => {
	server = app.listen(0, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	base = `http://127.0.0.1:${server.address().port}/api/v1/courses`;
});
test.after(() => server.close());

const WRITE_RE = /\b(INSERT|UPDATE|DELETE)\b/;
const call = async (who, method, path, body) => {
	const n = log.length;
	const res = await fetch(base + path, {
		method,
		headers: {
			authorization: `Bearer ${signToken('access', { id: who, tv: 0 }, '5m')}`,
			'content-type': 'application/json',
		},
		body: body ? JSON.stringify(body) : undefined,
	});
	const entries = log.slice(n);
	return {
		status: res.status,
		body: await res.json().catch(() => null),
		scopeChecked: entries.some((e) => ASSIGNED_RE.test(e.text)),
		writes: entries.filter((e) => WRITE_RE.test(e.text)).length,
	};
};
const denied = (r) => {
	assert.equal(r.status, 403, JSON.stringify(r.body));
	assert.equal(r.scopeChecked, true, 'phải tra phân công của khóa');
	assert.equal(r.writes, 0, 'không ghi gì');
};

test('C07: xem all + sửa/duyệt assigned ⇒ POST ghi nhận học phí ở khóa không được phân công bị 403', async () => {
	denied(
		await call('U_MIX', 'POST', '/KH2/tuition/enrollments/DK2/payments', {
			amount: 900000,
			method: 'cash',
			paid_date: '2026-01-02',
		}),
	);
});

test('C07: xem all + sửa assigned ⇒ POST khóa điểm ở khóa không được phân công bị 403', async () => {
	denied(await call('U_MIX', 'POST', '/KH2/grades/lock'));
});

test('C07: xem all + sửa assigned ⇒ POST thêm buổi học ở khóa không được phân công bị 403', async () => {
	denied(await call('U_MIX', 'POST', '/KH2/sessions', { session_date: '2026-01-05' }));
});

test('C07: xem all + sửa assigned ⇒ POST nhập sổ thực hành vào khóa không được phân công bị 403', async () => {
	denied(await call('U_MIX', 'POST', '/KH2/practice-book/import', { dry_run: '1' }));
});

test('C07: sửa all + duyệt assigned ⇒ PATCH xác nhận khoản nộp ở khóa không được phân công bị 403', async () => {
	denied(await call('U_APP', 'PATCH', '/KH2/tuition/payments/NP2/confirm'));
});

test('C07: mã trong body theo quyền của route — duyệt hàng loạt ghi danh khóa khác bị 403', async () => {
	denied(
		await call('U_APP', 'POST', '/enrollments/bulk-decide', { ids: ['DK2'], status: 'approved' }),
	);
});

test('C07: mã trong body — lưu kết quả vòng hàng loạt ở khóa không được phân công bị từ chối từng dòng', async () => {
	const r = await call('U_MIX', 'PUT', '/practice-results/bulk', {
		rows: [{ id: 'VR2', result: 'pass' }],
	});
	assert.equal(r.status, 200);
	assert.equal(r.body.data.saved, 0);
	assert.equal(r.body.data.failed.length, 1);
	assert.equal(r.writes, 0);
});

test('C07 đối chứng: khóa được phân công thì qua chốt phạm vi', async () => {
	const r = await call('U_MIX', 'POST', '/KH1/grades/lock');
	assert.notEqual(r.status, 403, JSON.stringify(r.body));
	// đọc (router.param) với phạm vi xem 'all' vẫn không cần tra phân công
	const g = await call('U_MIX', 'GET', '/KH2/tuition');
	assert.notEqual(g.status, 403, JSON.stringify(g.body));
});

test('C07: mọi route ghi của router khóa học có mã khóa / mã con đều gắn courseScoped(đúng quyền của route)', () => {
	const router = require('../../src/modules/training/courses/courses.routes');
	const coursePolicy = require('../../src/modules/training/courses/coursePolicy');
	const params = ['id', ...Object.keys(coursePolicy.CHILD_COURSE_SQL)];
	let checked = 0;
	for (const layer of router.stack) {
		if (!layer.route) continue;
		const { path, stack } = layer.route;
		if (!params.some((p) => path.split('/').includes(`:${p}`))) continue;
		const handles = stack.map((l) => l.handle);
		const guardAt = handles.findIndex((h) => h.permissionPairs);
		const actions = (handles[guardAt]?.permissionPairs ?? [])
			.filter(([res, act]) => res === 'courses' && act !== 'read')
			.map(([, act]) => act);
		const scoped = handles.filter((h) => h.courseScopeAction).map((h) => h.courseScopeAction);
		const id = `${Object.keys(layer.route.methods).join(',').toUpperCase()} ${path}`;
		for (const act of actions) {
			assert.ok(scoped.includes(act), `${id}: thiếu courseScoped('${act}')`);
			checked++;
		}
		for (const act of scoped)
			assert.ok(actions.includes(act), `${id}: courseScoped('${act}') lệch quyền`);
		const scopedAt = handles.findIndex((h) => h.courseScopeAction);
		if (scopedAt >= 0)
			assert.ok(scopedAt > guardAt, `${id}: courseScoped phải sau authorizePermission`);
	}
	assert.ok(checked >= 50, `chỉ kiểm được ${checked} route`);
});
