// Tab Lượt chấm / Lệnh đồng bộ gộp dòng theo ngày: không được mất lượt nào, không giấu lệnh lỗi.
import test from 'node:test'
import assert from 'node:assert/strict'
import './tsResolve.js'

const { commandText, groupCommands, groupPunches, punchTimes } = await import(
	'../src/features/attendance-device/utils/dayGroups.ts'
)

const punch = (id, at, over = {}) => ({ id, punched_at: at, pin: '1', device_id: 1, result: 'no_trainee', ...over })
const cmd = (id, over = {}) => ({
	id,
	device_id: 2,
	kind: 'fp_upsert',
	trainee_id: 'HV20260004',
	trainee_name: 'A',
	pin: '20260004',
	finger: String(id),
	status: 'done',
	return_code: 0,
	created_at: '2026-12-24T10:29:00Z',
	summary: `lệnh ${id}`,
	...over,
})

test('lượt chấm: một người một dòng mỗi ngày (giờ VN), giờ tăng dần, chấm lặp đếm số lần', () => {
	const groups = groupPunches([
		punch(5, '2026-12-24T08:15:40Z'),
		punch(4, '2026-12-24T08:15:10Z'),
		punch(3, '2026-12-24T07:47:00Z', { pin: '9' }),
		punch(2, '2026-12-23T17:30:00Z'), // 00:30 ngày 24 giờ VN
		punch(1, '2026-12-23T16:30:00Z'), // 23:30 ngày 23 giờ VN
	])
	assert.deepEqual(
		groups.map((g) => [g.day, g.items.map((p) => p.id)]),
		[
			['2026-12-24', [5, 4, 2]],
			['2026-12-24', [3]],
			['2026-12-23', [1]],
		],
	)
	assert.deepEqual(punchTimes(groups[0].items), [
		['00:30', 1],
		['15:15', 2],
	])
})

test('lệnh: gộp tên + vân tay của một học viên; lệnh lỗi và lệnh của cả máy đứng riêng', () => {
	const groups = groupCommands([
		cmd(7),
		cmd(6),
		cmd(5, { kind: 'user_upsert', finger: null }),
		cmd(4, { status: 'failed', return_code: -2 }),
		cmd(3, { kind: 'user_delete', finger: null }),
		cmd(2, { kind: 'query_attlog', trainee_id: null, trainee_name: null, pin: null }),
		cmd(1, { kind: 'query_attlog', trainee_id: null, trainee_name: null, pin: null }),
	])
	assert.deepEqual(
		groups.map((g) => [g.items.map((c) => c.id), commandText(g.items)]),
		[
			[[7, 6, 5], 'Gửi mã và tên · Chép vân tay ngón 6, 7'],
			[[4], 'Chép vân tay ngón 4'],
			[[3], 'Xóa khỏi máy'],
			[[2], 'lệnh 2'],
			[[1], 'lệnh 1'],
		],
	)
})
