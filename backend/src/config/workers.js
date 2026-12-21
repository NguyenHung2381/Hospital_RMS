const os = require('node:os');

/**
 * Số worker của cụm (src/cluster.js): WEB_CONCURRENCY, không đặt thì số core (tối đa 4), ít
 * nhất 1. utils/rateLimit.js dùng cùng công thức để chia ngưỡng khi đếm bằng bộ nhớ dự phòng.
 */
const clusterWorkers = () =>
	Math.max(1, Number(process.env.WEB_CONCURRENCY) || Math.min(os.availableParallelism(), 4));

module.exports = { clusterWorkers };
