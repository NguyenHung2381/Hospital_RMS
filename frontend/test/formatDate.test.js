// Đổi giờ VN ↔ thời điểm thật: lệch 7 giờ / lệch 1 ngày ở đây là sai trên mọi trang.
// Chạy ở nhiều múi giờ máy — kết quả luôn là giờ VN.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
	daysUntil,
	formatDateVN,
	formatStamp,
	parseVnWall,
	stampToMs,
	todayVN,
} from '../src/shared/utils/formatDate.ts'

for (const tz of ['Asia/Ho_Chi_Minh', 'UTC', 'America/New_York']) {
	test(`giờ Việt Nam khi máy đặt múi giờ ${tz}`, (t) => {
		const old = process.env.TZ
		process.env.TZ = tz
		t.after(() => {
			if (old === undefined) delete process.env.TZ
			else process.env.TZ = old
		})
		// 17:30 UTC = 00:30 hôm sau ở VN
		assert.equal(formatDateVN('2026-10-31T17:30:00.000Z'), '01/11/2026')
		assert.match(formatStamp('2026-10-31T17:30:00.000Z'), /00:30.*0?1\/11\/2026/)
		// Cột DATE giữ nguyên ngày
		assert.equal(formatDateVN('2026-10-31'), '31/10/2026')
		assert.equal(formatDateVN('2026-10-31T00:00:00.000Z'), '31/10/2026')
		// Chuỗi không múi giờ là giờ VN
		assert.equal(stampToMs('2026-10-31 07:00'), Date.parse('2026-10-31T00:00:00Z'))
		assert.equal(parseVnWall('2026-10-31', '07:00').getTime(), Date.parse('2026-10-31T00:00:00Z'))

		t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-31T17:30:00Z') })
		assert.equal(todayVN(), '2026-11-01')
		assert.equal(daysUntil('2026-11-01'), 0)
		assert.equal(daysUntil('2026-10-31'), -1)
		assert.equal(daysUntil('2026-11-04'), 3)
	})
}
