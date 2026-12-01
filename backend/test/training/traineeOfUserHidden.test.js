// Hồi quy H019: hồ sơ học viên đã ẩn (hidden_at — xóa mềm / bị gộp) không còn là "của tôi" ở
// cổng /me: TRAINEE_OF_USER_SQL, myTraineeId, myProfile đều lọc hidden_at.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

// CSDL giả: tài khoản U1 có 2 hồ sơ — HV_OLD đã ẩn (mới hơn) và HV_LIVE đang dùng. Chỉ "áp"
// điều kiện hidden_at khi câu SQL thật sự có điều kiện đó.
const trainees = [
	{ id: 'HV_OLD', staff_user_id: 'U1', hidden_at: new Date('2026-10-01T00:00:00Z') },
	{ id: 'HV_LIVE', staff_user_id: 'U1', hidden_at: null },
];
const log = install(async (text, inputs) => {
	if (/FROM trainees t/.test(text) && /staff_user_id = @uid/.test(text)) {
		const filtered = /t\.hidden_at IS NULL/.test(text)
			? trainees.filter((t) => !t.hidden_at)
			: trainees;
		return filtered.filter((t) => t.staff_user_id === inputs.uid).map((t) => ({ id: t.id }));
	}
	return [];
});
const { TRAINEE_OF_USER_SQL } = require('../../src/modules/training/trainees/traineeOfUser');
const traineeRecordService = require('../../src/modules/training/trainees/traineeRecordService');

test('H019: TRAINEE_OF_USER_SQL kèm điều kiện hidden_at IS NULL trên đúng bí danh', () => {
	assert.match(TRAINEE_OF_USER_SQL('t'), /t\.hidden_at IS NULL/);
	assert.match(TRAINEE_OF_USER_SQL('x', '@user_id'), /x\.hidden_at IS NULL/);
	assert.match(TRAINEE_OF_USER_SQL('x', '@user_id'), /x\.staff_user_id = @user_id/);
	// điều kiện OR được bọc ngoặc — không "rò" sang điều kiện AND khác của câu
	assert.match(
		TRAINEE_OF_USER_SQL('t'),
		/^\(\(t\.user_id = @uid OR t\.staff_user_id = @uid\) AND t\.hidden_at IS NULL\)$/,
	);
});

test('H019: myTraineeId / myProfile không chọn hồ sơ đã ẩn', async () => {
	assert.equal(await traineeRecordService.myTraineeId('U1'), 'HV_LIVE');
	const p = await traineeRecordService.myProfile('U1');
	assert.equal(p.id, 'HV_LIVE');
	assert.ok(log.some((q) => /t\.hidden_at IS NULL/.test(q.text)));
});

test('H019: chỉ còn hồ sơ đã ẩn ⇒ myTraineeId 404, myProfile null', async () => {
	trainees[1].hidden_at = new Date();
	await assert.rejects(traineeRecordService.myTraineeId('U1'), { statusCode: 404 });
	assert.equal(await traineeRecordService.myProfile('U1'), null);
	trainees[1].hidden_at = null;
});
