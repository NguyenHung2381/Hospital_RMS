import test from 'node:test'
import assert from 'node:assert/strict'
import { feedbackStore, showToast } from '../src/shared/utils/feedback.ts'

test('toast cùng key thay nhau, toast khác giữ nguyên', (t) => {
	t.mock.timers.enable({ apis: ['setTimeout'] })
	const undo = (key) => ({ label: 'Hoàn tác', onClick: () => {}, key })
	showToast('success', 'A', undo('mark'))
	showToast('success', 'B', undo())
	showToast('info', 'C')
	showToast('success', 'D', undo('mark'))
	assert.deepEqual(
		feedbackStore.getSnapshot().toasts.map((x) => x.msg),
		['B', 'C', 'D'],
	)
})
