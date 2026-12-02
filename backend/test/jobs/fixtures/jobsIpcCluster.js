// Cluster thu nhỏ cho test/jobs/jobsIpc.test.js: primary chuyển tiếp như src/cluster.js; worker 0
// là "worker chạy job nền", worker 1 là "worker nhận upload" gọi docCheckWorker.kick() (không chạy
// vòng xử lý). In ra 1 dòng JSON kết quả rồi thoát.
const cluster = require('node:cluster');
const { relayJobsWorkerMessages, onJobsWorkerMessage } = require('../../../src/utils/jobsIpc');

const done = (result) => {
	process.stdout.write(`RESULT ${JSON.stringify(result)}\n`);
	for (const w of Object.values(cluster.workers ?? {})) w?.kill();
	setTimeout(() => process.exit(0), 200).unref();
};

if (cluster.isPrimary) {
	setTimeout(() => done({ timeout: true }), 15_000).unref();
	/** @type {import('node:cluster').Worker[]} */
	const workers = [];
	relayJobsWorkerMessages(cluster, () => workers[0]);
	cluster.on('message', (worker, /** @type {any} */ msg) => {
		if (msg?.ready) workers.push(cluster.fork({ CLUSTER_WORKER: '1', ROLE: 'uploader' }));
		if (msg?.kicked) done({ kicked: true, by: worker === workers[0] ? 'jobs' : 'other' });
	});
	workers.push(cluster.fork({ CLUSTER_WORKER: '1', ROLE: 'jobs' }));
} else if (process.env.ROLE === 'jobs') {
	onJobsWorkerMessage('doc_check:kick', () => process.send?.({ kicked: true }));
	process.send?.({ ready: true });
} else {
	// Worker nhận upload: vòng xử lý không chạy ở đây ⇒ kick() phải báo sang worker 0
	require('../../../src/modules/training/registration/docCheck/docCheckWorker').kick();
}
