// Tab Số tiết giảng dạy: cộng các khóa của từng giảng viên, người nhiều tiết đã dạy lên trước.
import test from 'node:test'
import assert from 'node:assert/strict'
import './tsResolve.js'

const { groupTeachingHours } = await import('../src/features/lecturer/utils/teachingHours.ts')

const row = (id, course, taught, planned) => ({
	lecturer_id: id,
	lecturer_name: id,
	course_id: course,
	taught_hours: taught,
	planned_hours: planned,
})

test('mỗi giảng viên 1 dòng, tổng không dư số lẻ', () => {
	const out = groupTeachingHours([row('A', 'K1', 0.1, 5), row('B', 'K1', 4, 4), row('A', 'K2', 0.2, 1.5)])
	assert.deepEqual(
		out.map((l) => [l.id, l.taught, l.planned, l.courses.map((c) => c.course_id)]),
		[
			['B', 4, 4, ['K1']],
			['A', 0.3, 6.5, ['K1', 'K2']],
		],
	)
})
