// POST /topics/import-excel khi có quy trình duyệt nhiều bước active: trạng thái đề tài chỉ đổi
// qua engine (như PUT /topics/:id và /approve). Trước đây controller chỉ đòi topics:approve
// rồi service ghi status bằng topicService.update(..., true) — vai trò admin mẫu (không có
// workflows:manage, không phải người được phân công bước) đặt thẳng Đã duyệt / Từ chối / Đã
// hủy cho đề tài đang chờ duyệt. Giờ: controller trả 409 ngay (cả bước xem trước), và service
// nhận người gọi thật (req.user) thay cho mã.
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');
const TEMPLATES = require('../../database/seed/system-roles.json');

let workflowActive = false;
install(async (text) => {
	if (/SELECT 1 AS x WHERE EXISTS \(SELECT 1 FROM workflow_definitions/.test(text))
		return workflowActive ? [{ x: 1 }] : [];
	return [];
});
const topicImportService = require('../../src/modules/topics/topicImportService');
const calls = [];
topicImportService.importExcel = async (input, actor) => {
	calls.push({ input, actor });
	return { dry_run: !!input.dry_run, inserted: 0, summary: {} };
};
const ctrl = require('../../src/modules/topics/topicController');

const seedUser = (code, extra = []) => {
	const t = TEMPLATES[code];
	const keys = new Set([...Object.keys(t.grants), ...extra]);
	if (t.superuser) keys.add('system:manage');
	return {
		id: `U_${code}`,
		role_id: t.id,
		permissions: keys,
		permissionScopes: new Map(Object.entries(t.grants).filter(([, s]) => s)),
	};
};

const callImport = async (user, body) => {
	calls.length = 0;
	const out = { status: 200, body: null };
	const res = {
		status(code) {
			out.status = code;
			return res;
		},
		json(b) {
			out.body = b;
			return res;
		},
	};
	let err = null;
	await ctrl.importExcel({ user, body, file: { buffer: Buffer.alloc(0) } }, res, (e) => {
		err = e;
	});
	if (err) out.status = err.statusCode || err.status || 500;
	return out;
};

for (const status of ['approved', 'rejected', 'cancelled']) {
	for (const dry_run of ['1', '0']) {
		test(`quy trình active, admin (không workflows:manage) nhập "${status}" dry_run=${dry_run} ⇒ 409, không gọi service`, async () => {
			workflowActive = true;
			const r = await callImport(seedUser('admin'), { status, round_id: 'R1', dry_run });
			assert.equal(r.status, 409);
			assert.match(r.body.message, /quy trình duyệt nhiều bước/);
			assert.equal(calls.length, 0);
		});
	}
}

test('quy trình active: nhập "Chờ duyệt" vẫn được; service nhận người gọi thật (req.user)', async () => {
	workflowActive = true;
	const admin = seedUser('admin');
	const r = await callImport(admin, { status: 'submitted', round_id: 'R1' });
	assert.equal(r.status, 200);
	assert.equal(calls.length, 1);
	assert.equal(calls[0].actor, admin);
});

test('quy trình active: có workflows:manage (sửa dữ liệu) thì nhập trạng thái cuối được', async () => {
	workflowActive = true;
	const r = await callImport(seedUser('admin', ['workflows:manage']), {
		status: 'approved',
		round_id: 'R1',
	});
	assert.equal(r.status, 200);
	assert.equal(calls.length, 1);
});

test('không có quy trình active: admin nhập "Đã duyệt" như cũ', async () => {
	workflowActive = false;
	const r = await callImport(seedUser('admin'), { status: 'approved', round_id: 'R1' });
	assert.equal(r.status, 200);
	assert.equal(calls.length, 1);
	assert.equal(calls[0].input.defaults.status, 'approved');
});
