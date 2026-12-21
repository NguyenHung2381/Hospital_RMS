/**
 * Gọi `deleteBatch` tới khi 1 lô không đầy (< batchSize); nghỉ `pauseMs` giữa các lô để
 * không khoá bảng lâu. Trả tổng số dòng đã xoá.
 * @param {() => Promise<number>} deleteBatch
 * @param {number} batchSize
 * @param {number} pauseMs
 */
const drain = async (deleteBatch, batchSize, pauseMs) => {
	let total = 0;
	for (;;) {
		const n = await deleteBatch();
		total += n;
		if (n < batchSize) return total;
		await new Promise((r) => setTimeout(r, pauseMs));
	}
};

module.exports = { drain };
