// Hardening H108: hàng đợi email trong bộ nhớ có trần — vượt trần thì bỏ job mới + ghi log
// (trước đây không giới hạn: SMTP treo hoặc bị dội đăng ký công khai là RAM phình mãi).
process.env.LOG_LEVEL = 'silent';
process.env.MAIL_QUEUE_MAX = '3';

const test = require('node:test');
const assert = require('node:assert/strict');
const logger = require('../../src/config/logger');
const mailQueue = require('../../src/modules/notifications/mailQueue');

test('H108: vượt MAIL_QUEUE_MAX thì bỏ job, ghi log 1 lần, job đã nhận vẫn chạy', async () => {
	const errors = [];
	const orig = logger.error;
	logger.error = (...a) => errors.push(a.join(' '));
	let release;
	const gate = new Promise((r) => (release = r));
	const ran = [];
	const results = [];
	try {
		for (let i = 0; i < 5; i++)
			results.push(
				mailQueue.enqueue(`mail ${i}`, async () => {
					await gate;
					ran.push(i);
				}),
			);
		assert.deepEqual(results, [true, true, true, false, false]);
		assert.equal(mailQueue.size(), 3);
		assert.equal(mailQueue.droppedCount(), 2);
		assert.equal(errors.length, 1, 'log 1 lần, không dội log');
		assert.match(errors[0], /Hàng đợi đầy/);
		release();
		await mailQueue.drain();
		assert.deepEqual(ran, [0, 1, 2]);
		assert.equal(
			mailQueue.enqueue('sau khi rảnh', async () => {}),
			true,
		);
		await mailQueue.drain();
	} finally {
		logger.error = orig;
	}
});
