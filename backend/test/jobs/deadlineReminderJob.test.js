// Nhắc hạn: máy chủ tắt đúng đêm chạy thì đêm sau nhắc bù với số ngày đúng; gửi lỗi thì nhắc lại.
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const marked = new Set();
const dedupe = require('../../src/jobs/dedupe');
dedupe.markOnce = async (_job, key) => !marked.has(key) && !!marked.add(key);
dedupe.unmark = async (_job, key) => marked.delete(key);
const { todayVN } = require('../../src/utils/vnDate');
const inDays = (n) => new Date(todayVN().getTime() + n * 86400000);
const deadline = (id, n) => ({
	id,
	round_id: 'R1',
	name: id,
	round_name: 'Đợt 1',
	deadline_type: 'supplement',
	deadline_date: inDays(n),
});
let deadlines = [];
let dbDown = false;
const log = install(async (text) => {
	if (/FROM round_deadlines/.test(text)) return deadlines;
	if (dbDown) throw new Error('DB down');
	return [{ id: 'U1' }];
});
const sent = [];
let fails = null;
require('../../src/modules/notifications/notificationService').pushWithEmail = async (
	_type,
	title,
	_users,
	{ message },
) => {
	if (fails && title.endsWith(fails)) throw new Error('lỗi giả lập');
	sent.push(message.replace(/^.*"Đợt 1" /, ''));
};
const job = require('../../src/jobs/deadlineReminderJob');

test('nhắc trong khoảng 3 ngày trước / sau, số ngày đúng, mỗi mốc 1 lần', async () => {
	deadlines = [deadline('A', 3), deadline('B', 1), deadline('C', 0), deadline('D', -2)];
	await job.run();
	const q = log.find((l) => /FROM round_deadlines/.test(l.text));
	assert.deepEqual([q.inputs.from, q.inputs.to], [inDays(-3), inDays(3)]);
	assert.deepEqual(sent, [
		'sẽ hết hạn trong 3 ngày nữa.',
		'sẽ hết hạn trong 1 ngày nữa.',
		'sẽ hết hạn hôm nay.',
		'đã quá hạn 2 ngày.',
	]);
	await job.run();
	assert.equal(sent.length, 4);
});

test('gửi lỗi 1 mốc: mốc sau vẫn nhắc, lần chạy sau nhắc lại mốc lỗi', async () => {
	sent.length = 0;
	deadlines = [deadline('E', 3), deadline('F', 3)];
	fails = 'E';
	await job.run();
	assert.equal(sent.length, 1);
	fails = null;
	await job.run();
	assert.equal(sent.length, 2);
});

test('mất kết nối DB khi đọc người nhận: chưa ghi dấu, đêm sau vẫn nhắc', async () => {
	sent.length = 0;
	deadlines = [deadline('G', 3)];
	dbDown = true;
	await job.run();
	assert.ok(!marked.has('G:upcoming'));
	dbDown = false;
	await job.run();
	assert.equal(sent.length, 1);
});

test('đã nhắc, đêm sau DB lỗi: giữ dấu cũ, không nhắc lần 2', async () => {
	sent.length = 0;
	deadlines = [deadline('H', 3)];
	await job.run();
	dbDown = true;
	await job.run();
	dbDown = false;
	await job.run();
	assert.equal(sent.length, 1);
});
