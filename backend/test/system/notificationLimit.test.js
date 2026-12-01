// H008: GET /notifications và danh sách quản trị — `limit`/`page` rác (không phải số, âm, 0)
// trước đây ra NaN rồi lọt xuống OFFSET/FETCH; nay về mặc định, tối đa 100.
const test = require('node:test');
const assert = require('node:assert/strict');

const svc = require('../../src/modules/notifications/notificationService');
const calls = [];
svc.getForUser = async (_id, opts) => (calls.push(opts), { data: [] });
svc.adminGetAll = async (opts) => (calls.push(opts), { data: [] });
const ctrl = require('../../src/modules/notifications/notificationController');

const run = async (handler, query) => {
	calls.length = 0;
	const res = { status: () => res, json: () => res };
	let err;
	await handler({ query, user: { id: 'U1' } }, res, (e) => (err = e));
	if (err) throw err;
	return calls[0];
};

for (const name of ['getAll', 'adminList']) {
	test(`${name}: limit/page rác ⇒ mặc định; lớn ⇒ chặn 100`, async () => {
		for (const [q, page, limit] of [
			[{ limit: 'abc', page: 'x' }, 1, 20],
			[{ limit: '-5', page: '-2' }, 1, 20],
			[{ limit: '0' }, 1, 20],
			[{ limit: '5000', page: '3' }, 3, 100],
			[{ limit: '15' }, 1, 15],
			[{}, 1, 20],
		]) {
			const o = await run(ctrl[name], q);
			assert.equal(o.page, page, JSON.stringify(q));
			assert.equal(o.limit, limit, JSON.stringify(q));
		}
	});
}
