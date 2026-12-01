// GET /trainees/merges/:id/undo (chỉ cần trainees:read): CCCD trong field_changes phải bị che
// (••••NNNN) ở cả from lẫn to với người không có trainees:read_sensitive — như chi tiết học viên
// và xem trước gộp (traineeMergeService.preview). Router thật, authenticate giả, CSDL giả.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { install } = require('../auth/fakeDb');

let handler = () => [];
install(async (text, inputs) => handler(text, inputs));
require('../../src/modules/persons/personService').syncPerson = async () => null;
const auth = require('../../src/middlewares/auth');
let ACTOR = null;
auth.authenticate = (req, _res, next) => {
	req.user = ACTOR;
	next();
};
const express = require('express');
const router = require('../../src/modules/training/trainees/trainees.routes');

const NEW_NID = '000000123456';
const OLD_NID = '000000999999';
const MERGED_AT = new Date('2026-11-30T10:00:00Z');
const t = (o) => ({
	id: 'HV1',
	full_name: 'Học viên thử',
	dob: null,
	national_id: null,
	phone: null,
	user_id: null,
	account_granted: false,
	account_granted_at: null,
	staff_user_id: null,
	is_employee: false,
	is_active: true,
	hidden_at: null,
	merged_into_id: null,
	...o,
});
const snap = (x) => JSON.parse(JSON.stringify(x));
// Lúc gộp chọn CCCD của hồ sơ bị gộp ⇒ hoàn tác trả hồ sơ giữ lại về CCCD cũ
const keepBefore = t({ id: 'HV1', national_id: OLD_NID });
const source = t({ id: 'HV2', national_id: NEW_NID });
const keepAfter = { ...snap(keepBefore), national_id: NEW_NID };
const logRows = [
	{
		id: 7,
		kept_id: 'HV1',
		merged_id: 'HV2',
		merged_at: MERGED_AT,
		undone_at: null,
		merged_snapshot: JSON.stringify(snap({ ...source, national_id: null })),
		kept_before: JSON.stringify(snap(keepBefore)),
		moved_json: JSON.stringify({ keep_after: keepAfter }),
	},
];
const kept = t({ ...keepAfter });
const merged = t({
	...source,
	national_id: null,
	is_active: false,
	hidden_at: MERGED_AT,
	merged_into_id: 'HV1',
});
handler = (text) => {
	if (/FROM trainee_merge_log l WHERE \(l\.kept_id, l\.merged_at\)/.test(text)) return logRows;
	if (/SELECT \* FROM trainees WHERE id IN/.test(text)) return [kept, merged];
	if (/created_at > @at/.test(text)) return [{ enrollments: 0, documents: 0 }];
	return [];
};

const getUndo = async (user) => {
	ACTOR = user;
	const app = express();
	app.use('/api/v1/trainees', router);
	app.use((err, _req, res, _next) => res.status(500).json({ err: String(err?.message) }));
	const server = app.listen(0, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	try {
		const body = await new Promise((resolve, reject) => {
			http
				.get(
					{
						host: '127.0.0.1',
						port: server.address().port,
						path: '/api/v1/trainees/merges/7/undo',
					},
					(res) => {
						let b = '';
						res.on('data', (c) => (b += c));
						res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(b) }));
					},
				)
				.on('error', reject);
		});
		return body;
	} finally {
		server.close();
	}
};

const actor = (perms) => ({
	id: 'U_TEST',
	permissions: new Set(perms),
	permissionScopes: new Map(perms.map((p) => [p, null])),
});

test('chỉ có trainees:read: CCCD trong xem trước hoàn tác bị che ở cả from và to', async () => {
	const { status, json } = await getUndo(actor(['trainees:read']));
	assert.equal(status, 200);
	const nid = json.data.field_changes.find((c) => c.field === 'national_id');
	assert.equal(nid.from, '••••3456');
	assert.equal(nid.to, '••••9999');
	assert.ok(!JSON.stringify(json).includes(NEW_NID));
	assert.ok(!JSON.stringify(json).includes(OLD_NID));
});

test('có trainees:read_sensitive: thấy CCCD đầy đủ', async () => {
	const { status, json } = await getUndo(actor(['trainees:read', 'trainees:read_sensitive']));
	assert.equal(status, 200);
	const nid = json.data.field_changes.find((c) => c.field === 'national_id');
	assert.equal(nid.from, NEW_NID);
	assert.equal(nid.to, OLD_NID);
});
