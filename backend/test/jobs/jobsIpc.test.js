// Báo việc nền giữa các worker cluster (src/utils/jobsIpc.js): file nộp vào worker bất kỳ thì worker
// chạy hàng đợi kiểm tra hồ sơ (slot 0) phải nhận việc ngay, không chờ lượt quét 30 giây.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { execFile } = require('child_process');
const { notifyJobsWorker } = require('../../src/utils/jobsIpc');

test('notifyJobsWorker: không chạy cluster (dev / test) ⇒ không gửi, không ném lỗi', () => {
	assert.equal(notifyJobsWorker('doc_check:kick'), false);
});

test('cluster thật: docCheckWorker.kick() ở worker khác ⇒ primary chuyển tới worker chạy job nền', async () => {
	const out = await new Promise((resolve, reject) => {
		execFile(
			process.execPath,
			[path.join(__dirname, 'fixtures', 'jobsIpcCluster.js')],
			{ timeout: 30_000, env: { ...process.env, LOG_LEVEL: 'silent' } },
			(err, stdout) => (err && !stdout ? reject(err) : resolve(stdout)),
		);
	});
	const line = String(out)
		.split('\n')
		.find((l) => l.startsWith('RESULT '));
	assert.ok(line, `không có kết quả: ${out}`);
	assert.deepEqual(JSON.parse(line.slice('RESULT '.length)), { kicked: true, by: 'jobs' });
});
