// C17: GET /users với người bị giới hạn theo khoa (users:read phạm vi khoa, vd
// dept_head) — danh sách đã giới hạn khoa nhưng facet dept_counts trước đây bỏ
// giới hạn đó (vì cố ý bỏ bộ lọc khoa người dùng chọn) ⇒ dò được email / vai trò /
// trạng thái của người khoa khác qua số đếm. Chạy qua router + authorizePermission
// + controller + service thật; chỉ thay authenticate và CSDL. CSDL giả lọc dữ liệu
// theo đúng các mệnh đề có mặt trong từng câu SQL sinh ra.
process.env.JWT_SECRET = 'test-secret';
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { install } = require('../auth/fakeDb');
const db = require('../../src/config/db');

const ROLES = [
	{ id: 'VT01', code: 'superadmin' },
	{ id: 'VT09', code: 'admin' },
	{ id: 'VT06', code: 'member' },
	{ id: 'VT07', code: 'dept_head' },
	{ id: 'VT08', code: 'trainee' },
];
const USERS = [
	{
		id: 'NVK10001',
		username: 'k1user',
		full_name: 'Một',
		email: 'one@k1.example.test',
		department_id: 'K1',
		role_id: 'VT06',
		is_active: true,
	},
	{
		id: 'NVK20001',
		username: 'k2admin',
		full_name: 'Hai',
		email: 'zq.hidden@k2.example.test',
		department_id: 'K2',
		role_id: 'VT09',
		is_active: true,
	},
	{
		id: 'NVK20002',
		username: 'k2off',
		full_name: 'Ba',
		email: 'off@k2.example.test',
		department_id: 'K2',
		role_id: 'VT06',
		is_active: false,
	},
	{
		id: 'HVK30001',
		username: 'k3trainee',
		full_name: 'Bốn',
		email: 'tr@k3.example.test',
		department_id: 'K3',
		role_id: 'VT08',
		is_active: true,
	},
];

const pick = (inputs, re) =>
	Object.keys(inputs)
		.filter((k) => re.test(k))
		.map((k) => inputs[k]);
const keep = (text, inputs, u) => {
	if (/@trainee_role/.test(text) && u.role_id === inputs.trainee_role) return false;
	if (/@search\b/.test(text)) {
		const t = String(inputs.search).replace(/%/g, '').toLowerCase();
		if (![u.username, u.full_name, u.email].some((v) => String(v).toLowerCase().includes(t)))
			return false;
	}
	if (/u\.department_id IN \(/.test(text) && !pick(inputs, /^dept\d+$/).includes(u.department_id))
		return false;
	if (/u\.department_id = @limit_dept/.test(text) && u.department_id !== inputs.limit_dept)
		return false;
	if (/u\.role_id IN \(/.test(text) && !pick(inputs, /^rid\d+$/).includes(u.role_id)) return false;
	if (/u\.is_active = @is_active/.test(text)) {
		const want = ['true', '1', true, 1].includes(inputs.is_active);
		if (u.is_active !== want) return false;
	}
	return true;
};
const group = (rows, key) => {
	const m = {};
	rows.forEach((u) => (m[u[key]] = (m[u[key]] || 0) + 1));
	return Object.entries(m).map(([k, count]) => ({ [key]: k, count }));
};

install(async (text, inputs) => {
	if (/FROM roles WHERE code IS NOT NULL/.test(text)) return ROLES;
	if (/COUNT\(\*\) AS total,\s+SUM/.test(text))
		return [{ total: 4, active: 3, inactive: 1, pwd_warn: 0 }];
	if (!/FROM users u/.test(text)) return [];
	const rows = USERS.filter((u) => keep(text, inputs, u));
	if (/GROUP BY u\.department_id/.test(text)) return group(rows, 'department_id');
	if (/GROUP BY u\.role_id/.test(text)) return group(rows, 'role_id');
	if (/SELECT COUNT\(\*\) AS total FROM users u/.test(text)) return [{ total: rows.length }];
	return rows;
});
db.queryAll = async (req, list) => {
	const out = [];
	for (const s of list) out.push((await req.query(s)).recordset);
	return out;
};
require('../../src/modules/forms/formConfigGuard').formConfigGuard = () => (_q, _s, n) => n();
const auth = require('../../src/middlewares/auth');
let actor = null;
auth.authenticate = (req, _res, next) => {
	req.user = actor;
	next();
};
const router = require('../../src/modules/users/users.routes');

const app = express();
app.use(express.json());
app.use('/users', router);
app.use((err, _q, res, _n) =>
	res.status(err.statusCode || err.status || 500).json({ message: err.message }),
);
let server;
test.before(
	() =>
		new Promise((r) => {
			server = app.listen(0, '127.0.0.1', r);
		}),
);
test.after(() => server.close());

// dept_head theo seed: users:read phạm vi khoa
const deptHead = {
	id: 'NVK10000',
	role_id: 'VT07',
	department_id: 'K1',
	permissions: new Set(['users:read']),
	permissionScopes: new Map([['users:read', 'department']]),
};
const admin = {
	id: 'NVK90000',
	role_id: 'VT09',
	department_id: 'K9',
	permissions: new Set(['users:read']),
	permissionScopes: new Map([['users:read', 'all']]),
};
const get = async (who, qs) => {
	actor = who;
	const res = await fetch(`http://127.0.0.1:${server.address().port}/users?${qs}`);
	return { status: res.status, body: (await res.json()).data };
};

test('dept_head tìm theo email khoa khác: danh sách rỗng, dept_counts rỗng', async () => {
	const r = await get(deptHead, 'search=zq.hidden&page=1&limit=20');
	assert.equal(r.status, 200);
	assert.deepEqual(r.body.data, []);
	assert.equal(r.body.pagination.total, 0);
	assert.deepEqual(r.body.dept_counts, {});
	assert.deepEqual(r.body.role_counts, {});
});

test('dept_head: facet theo vai trò / trạng thái / học viên chỉ đếm trong khoa mình', async () => {
	for (const qs of [
		'search=zq.hidden&role_id=VT09',
		'is_active=false',
		'role_id=VT08',
		'search=zq.hidden&department_id=K2',
	]) {
		const r = await get(deptHead, `${qs}&page=1&limit=20`);
		assert.equal(r.status, 200, qs);
		for (const k of Object.keys(r.body.dept_counts)) assert.equal(k, 'K1', qs);
		assert.ok(
			r.body.data.every((u) => u.department_id === 'K1'),
			qs,
		);
	}
	const all = await get(deptHead, 'page=1&limit=20');
	assert.deepEqual(all.body.dept_counts, { K1: 1 });
	assert.deepEqual(all.body.role_counts, { VT06: 1 });
});

test('dept_head không nhận global_stats toàn viện', async () => {
	const r = await get(deptHead, 'page=1&limit=20');
	assert.equal(r.body.global_stats, undefined);
});

test('admin (phạm vi all) vẫn thấy facet mọi khoa và global_stats', async () => {
	const r = await get(admin, 'search=zq.hidden&page=1&limit=20');
	assert.deepEqual(r.body.dept_counts, { K2: 1 });
	assert.equal(r.body.global_stats.total, 4);
	const k = await get(admin, 'department_id=K1&page=1&limit=20');
	// bộ lọc khoa người dùng chọn: facet khoa vẫn bỏ qua để hiện số các khoa khác
	assert.deepEqual(k.body.dept_counts, { K1: 1, K2: 2 });
});
