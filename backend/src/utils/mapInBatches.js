// Chạy fn cho từng phần tử theo lô `size` phần tử song song (giữ thứ tự kết quả) — để một
// request không chiếm hết kết nối của pool DB khi danh sách dài.
/**
 * @template T, R
 * @param {T[]} items
 * @param {number} size
 * @param {(item: T, index: number) => Promise<R>} fn
 * @returns {Promise<R[]>}
 */
const mapInBatches = async (items, size, fn) => {
	const out = [];
	for (let i = 0; i < items.length; i += size)
		out.push(...(await Promise.all(items.slice(i, i + size).map((x, j) => fn(x, i + j)))));
	return out;
};

module.exports = { mapInBatches };
