const test = require('node:test');
const assert = require('node:assert/strict');
const { mapInBatches } = require('../../src/utils/mapInBatches');

test('mapInBatches: giữ thứ tự kết quả, không quá `size` lời gọi chạy cùng lúc', async () => {
	let running = 0;
	let peak = 0;
	const out = await mapInBatches([5, 1, 4, 2, 3, 0, 6], 3, async (x, i) => {
		running += 1;
		peak = Math.max(peak, running);
		await new Promise((r) => setTimeout(r, x));
		running -= 1;
		return `${i}:${x}`;
	});
	assert.deepEqual(out, ['0:5', '1:1', '2:4', '3:2', '4:3', '5:0', '6:6']);
	assert.equal(peak, 3);
	assert.deepEqual(await mapInBatches([], 4, async () => 1), []);
});
