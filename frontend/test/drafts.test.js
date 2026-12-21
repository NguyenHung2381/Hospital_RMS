// Giữ ô đang gõ khi lưu xong / khi tải lại, và gửi hàng loạt có giới hạn.
import test from 'node:test'
import assert from 'node:assert/strict'
import './tsResolve.js'

const { keepEditedSince } = await import('../src/shared/utils/keepEdited.ts')
const { runBulk, settleAll } = await import('../src/shared/utils/runBulk.ts')

test('keepEditedSince: bỏ ô vừa lưu, giữ ô gõ tiếp trong lúc lưu', () => {
	const sent = { theory: '7', note: 'a' }
	assert.deepEqual(keepEditedSince({ theory: '7', note: 'ab', practice: '8' }, sent), {
		note: 'ab',
		practice: '8',
	})
	assert.deepEqual(keepEditedSince(sent, sent), {})
	// Form cấu hình: giá trị server + ô sửa thêm
	const server = { A: '1', B: '2' }
	assert.deepEqual({ ...server, ...keepEditedSince({ A: '1', B: '9' }, { A: '1', B: '2' }) }, { A: '1', B: '9' })
})

test('settleAll: đúng thứ tự, không quá 4 yêu cầu cùng lúc, lỗi 1 dòng không dừng cả lượt', async () => {
	let running = 0
	let max = 0
	const res = await settleAll([...Array(20).keys()], async (i) => {
		max = Math.max(max, ++running)
		await new Promise((r) => setTimeout(r, (i * 7) % 5))
		running--
		if (i === 3) throw new Error('lỗi 3')
		return i * 2
	})
	assert.equal(max, 4)
	assert.equal(res.length, 20)
	res.forEach((r, i) => {
		if (i === 3) assert.equal(r.reason.message, 'lỗi 3')
		else assert.equal(r.value, i * 2)
	})
	assert.deepEqual(await settleAll([], async () => 1), [])
})

test('runBulk: đếm đúng số lỗi', async () => {
	const r = await runBulk(['a', 'b', 'c'], async (id) => {
		if (id === 'b') throw new Error('x')
	})
	assert.deepEqual([[...r.okIds], r.failedCount], [['a', 'c'], 1])
})
