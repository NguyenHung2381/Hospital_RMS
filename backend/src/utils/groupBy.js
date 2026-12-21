// Gom phần tử theo khoá: Map khoá → mảng phần tử, giữ thứ tự gặp đầu tiên của khoá và
// thứ tự phần tử trong từng nhóm. Không dùng Map.groupBy (ES2024, ngoài lib của tsconfig).
/**
 * @template T, K
 * @param {Iterable<T>} list
 * @param {(item: T) => K} keyFn
 * @returns {Map<K, T[]>}
 */
const groupBy = (list, keyFn) => {
	/** @type {Map<K, T[]>} */
	const map = new Map();
	for (const item of list) {
		const key = keyFn(item);
		const group = map.get(key);
		if (group) group.push(item);
		else map.set(key, [item]);
	}
	return map;
};

module.exports = { groupBy };
