// Báo việc cho worker chạy job nền từ worker cluster khác (src/cluster.js: chỉ worker slot 0 chạy
// jobs/index.js). Request được cluster chia vòng tròn cho mọi worker — worker nhận upload thường
// KHÔNG phải worker chạy hàng đợi, nên gửi tin qua primary để worker đó làm ngay thay vì chờ lượt
// quét định kỳ. Không chạy cluster (dev: nodemon src/server.js) ⇒ không có kênh, trả false.
// Gửi hỏng chỉ mất "làm ngay" — lượt quét định kỳ vẫn bắt được việc.
const TYPE = 'rms:jobs-worker';

/**
 * Worker cluster: gửi `topic` tới worker chạy job nền (primary chuyển tiếp).
 * @param {string} topic
 * @returns {boolean} true = đã gửi
 */
const notifyJobsWorker = (topic) => {
	if (process.env.CLUSTER_WORKER !== '1' || !process.send || !process.connected) return false;
	try {
		// Có callback ⇒ lỗi kênh báo qua callback, không thành sự kiện 'error' của process
		process.send({ type: TYPE, topic }, undefined, undefined, () => {});
		return true;
	} catch {
		return false;
	}
};

/**
 * Worker chạy job nền: nghe `topic` do worker khác gửi.
 * @param {string} topic
 * @param {() => void} fn
 * @returns {() => void} huỷ nghe
 */
const onJobsWorkerMessage = (topic, fn) => {
	/** @param {any} msg */
	const listener = (msg) => {
		if (msg?.type === TYPE && msg.topic === topic) fn();
	};
	process.on('message', listener);
	return () => process.off('message', listener);
};

/**
 * Primary: chuyển tin báo việc nền của mọi worker tới worker chạy job nền.
 * @param {import('node:cluster').Cluster} cluster
 * @param {() => import('node:cluster').Worker | null | undefined} getJobsWorker
 */
const relayJobsWorkerMessages = (cluster, getJobsWorker) => {
	cluster.on('message', (_worker, /** @type {any} */ msg) => {
		if (msg?.type !== TYPE || typeof msg.topic !== 'string') return;
		const target = getJobsWorker();
		if (target?.isConnected()) target.send(msg, undefined, () => {});
	});
};

module.exports = { notifyJobsWorker, onJobsWorkerMessage, relayJobsWorkerMessages };
