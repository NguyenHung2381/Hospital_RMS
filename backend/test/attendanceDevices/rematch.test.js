// Nút "Ghép lại" nhiều ngày: chờ có hạn rồi chạy tiếp nền, không chạy chồng 2 lần
const test = require('node:test');
const assert = require('node:assert/strict');

const matcher = require('../../src/modules/attendanceDevices/punchMatcher');
const { rematch } = require('../../src/modules/attendanceDevices/deviceAdminService');

const RESULT = { matched: 2, total: 5, seminar_matched: 0, shift_changed: 3 };

test('xong trong thời gian chờ ⇒ trả kết quả thật, đúng số ngày', async (t) => {
	const days = [];
	t.mock.method(matcher, 'rematchRecent', async (d) => {
		days.push(d);
		return RESULT;
	});
	assert.deepEqual(await rematch(90), { ...RESULT, running: false });
	assert.deepEqual(days, [90]);
});

test('quá thời gian chờ ⇒ running, lần bấm sau bị chặn tới khi xong', async (t) => {
	let finish;
	t.mock.method(matcher, 'rematchRecent', () => new Promise((r) => (finish = r)));
	assert.equal((await rematch(90, 5)).running, true);
	await assert.rejects(rematch(7), { statusCode: 409 });
	finish(RESULT);
	await new Promise((r) => setImmediate(r));
	t.mock.method(matcher, 'rematchRecent', async () => RESULT);
	assert.equal((await rematch(7)).running, false);
});

test('lỗi ⇒ báo lỗi và không khóa nút mãi', async (t) => {
	t.mock.method(matcher, 'rematchRecent', async () => {
		throw new Error('hỏng');
	});
	await assert.rejects(rematch(30), /hỏng/);
	t.mock.method(matcher, 'rematchRecent', async () => RESULT);
	assert.equal((await rematch(30)).matched, 2);
});
