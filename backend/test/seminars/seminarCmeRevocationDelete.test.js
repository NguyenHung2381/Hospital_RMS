// Xoá số CME đã thu hồi: số CHƯA trao giấy (lúc thu hồi chưa "Đã ký nhận") và số thu hồi trước khi
// có cột trạng thái (NULL) xoá được; số đã trao giữ lại trong sổ.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

let deletable = new Set();
const log = install(async (text, inputs) => {
	if (/DELETE FROM seminar_cme_revocations/.test(text)) {
		return Object.keys(inputs)
			.filter((k) => /^r\d+$/.test(k) && deletable.has(inputs[k]))
			.map((k) => ({ id: inputs[k] }));
	}
	return [];
});
require('../../src/modules/events/eventService').broadcast = () => {};
const { deleteRevocations } = require('../../src/modules/seminars/seminarCmeService');
const stats = require('../../src/modules/seminars/seminarStatsService');

test('điều kiện xoá: chưa ký nhận lúc thu hồi (kể cả không ghi trạng thái)', () => {
	assert.equal(
		stats.REVOCATION_DELETABLE_SQL,
		"(r.cme_status IS NULL OR r.cme_status <> 'signed')",
	);
});

test('câu DELETE kèm điều kiện chưa trao; ID lặp / rác bị bỏ; trả số đã xoá và số giữ lại', async () => {
	deletable = new Set([1, 3]);
	log.length = 0;
	const r = await deleteRevocations([1, '1', 2, 3, 'x', -5], 'U1');
	assert.deepEqual(r, { deleted: 2, kept: 1 });
	const del = log.find((l) => /DELETE FROM seminar_cme_revocations/.test(l.text));
	assert.match(del.text, /r\.cme_status IS NULL OR r\.cme_status <> 'signed'/);
	assert.deepEqual(
		Object.entries(del.inputs)
			.filter(([k]) => /^r\d+$/.test(k))
			.map(([, v]) => v),
		[1, 2, 3],
	);
});

test('không số nào xoá được (đã trao) ⇒ 409', async () => {
	deletable = new Set();
	await assert.rejects(deleteRevocations([7], 'U1'), { statusCode: 409 });
});

test('danh sách trống ⇒ 400', async () => {
	await assert.rejects(deleteRevocations([], 'U1'), { statusCode: 400 });
	await assert.rejects(deleteRevocations(['abc'], 'U1'), { statusCode: 400 });
});
