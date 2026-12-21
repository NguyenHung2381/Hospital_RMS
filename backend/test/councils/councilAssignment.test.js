// Gán đề tài vào hội đồng và ghế thay thế (councilAssignmentService) với CSDL giả:
// chỉ gán đề tài cùng đợt và chưa có hội đồng (đã có ⇒ 409, không gán đè), mọi câu
// ghi chạy trong transaction có người thao tác, đề tài không thuộc hội đồng ⇒ 404/409.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

require('../../src/modules/events/eventService').broadcast = () => {};

const state = { rows: {} };
// state.rows[đoạn SQL] = recordset; rowsAffected giả = độ dài recordset
const log = install(async (text) => {
	// H047: kiểm ghế hội đồng — tài khoản cá nhân đang hoạt động
	if (/FROM users WHERE id = @seat_user_id/.test(text))
		return [{ full_name: 'Người ngồi ghế', is_active: true, is_shared: 0 }];
	for (const [needle, rows] of Object.entries(state.rows)) if (text.includes(needle)) return rows;
	return [];
});
const svc = require('../../src/modules/councils/councilAssignmentService');

const reset = (rows = {}) => {
	log.length = 0;
	state.rows = rows;
};
const texts = () => log.map((l) => l.text);
const actorFirst = () => {
	const t = texts();
	const iActor = t.findIndex((x) => x.includes('app.current_user_id'));
	assert.ok(iActor >= 0, 'có ghi người thao tác');
	return iActor;
};

test('assignTopics: danh sách rỗng ⇒ không truy vấn gì', async () => {
	reset();
	assert.deepEqual(await svc.assignTopics('HD1', [], 'A'), { assigned: 0 });
	assert.deepEqual(await svc.assignTopics('HD1', undefined, 'A'), { assigned: 0 });
	assert.equal(log.length, 0);
});

test('assignTopics: chỉ nhận đề tài cùng đợt và chưa có hội đồng, đề tài mới vào thì xoá buổi cũ, mã đề tài qua tham số', async () => {
	reset({ 'UPDATE topics SET council_id = @council_id': [{}, {}] });
	const r = await svc.assignTopics('HD1', ['DT1', "DT2'; DROP TABLE topics; --", 'DT1'], 'ADMIN');
	assert.deepEqual(r, { assigned: 2 }, 'mã trùng chỉ tính một lần');
	const iActor = actorFirst();
	const t = texts();
	const iUpd = t.findIndex((x) => x.includes('UPDATE topics SET council_id'));
	assert.ok(iActor < iUpd && iUpd < t.indexOf('COMMIT'));
	assert.match(t[iUpd], /round_id = \(SELECT round_id FROM councils WHERE id = @council_id\)/);
	assert.match(t[iUpd], /council_id IS NULL OR council_id = @council_id/, 'không gán đè');
	assert.match(t[iUpd], /session = CASE WHEN council_id IS NULL THEN NULL ELSE session END/);
	assert.ok(
		!t.some((x) => x.includes('DELETE FROM council_seat_substitutes')),
		'không còn chuyển đề tài ⇒ không xoá ghế thay của ai',
	);
	assert.ok(!t[iUpd].includes('DROP TABLE'));
	assert.equal(log[iUpd].inputs.id1, "DT2'; DROP TABLE topics; --");
	assert.equal(log[iUpd].inputs.id2, undefined);
});

test('assignTopics: có đề tài đã ở hội đồng khác (danh sách chọn đã cũ) ⇒ 409 nêu hội đồng đang giữ, rollback cả lô', async () => {
	reset({
		'UPDATE topics SET council_id = @council_id': [{}],
		'AS council_name': [{ title: 'Đề tài X', council_name: 'Hội đồng A' }],
	});
	await assert.rejects(svc.assignTopics('HD2', ['DT1', 'DT2'], 'B'), (err) => {
		assert.equal(err.statusCode, 409);
		assert.match(err.message, /“Đề tài X” \(đang ở Hội đồng A\)/);
		assert.match(err.message, /Chưa gán đề tài nào/);
		return true;
	});
	assert.ok(texts().includes('ROLLBACK'));
	assert.ok(!texts().includes('COMMIT'));

	// Đề tài không còn cùng đợt (không thuộc hội đồng nào khác) — vẫn báo, không im lặng
	reset({ 'UPDATE topics SET council_id = @council_id': [{}] });
	await assert.rejects(svc.assignTopics('HD2', ['DT1', 'DT2'], 'B'), {
		statusCode: 409,
		message: /1 đề tài không còn thuộc đợt/,
	});
});

test('assignTopics trong transaction người gọi: xung đột ném lỗi cho người gọi rollback', async () => {
	reset({ 'UPDATE topics SET council_id = @council_id': [] });
	const tx = new (require('../../src/config/db').sql.Transaction)();
	await assert.rejects(svc.assignTopics('HD1', ['DT1'], 'A', { tx }), { statusCode: 409 });
});

test('unassignTopic: đề tài không còn ở hội đồng này ⇒ 409, không xoá ghế thay', async () => {
	reset();
	await assert.rejects(svc.unassignTopic('HD1', 'DT1', 'A'), {
		statusCode: 409,
		message: /không còn thuộc hội đồng này/,
	});
	assert.ok(!texts().some((x) => x.includes('DELETE FROM council_seat_substitutes')));
});

test('unassignTopic: bỏ gán xoá cả buổi bảo vệ và ghế thay thế', async () => {
	reset({ 'SET council_id = NULL': [{}] });
	await svc.unassignTopic('HD1', 'DT1', 'A');
	actorFirst();
	const upd = texts().find((x) => x.includes('SET council_id = NULL'));
	assert.match(upd, /session = NULL/);
	assert.ok(texts().some((x) => x.includes('DELETE FROM council_seat_substitutes')));
});

test('setTopicSession: đề tài không thuộc hội đồng ⇒ 404', async () => {
	reset();
	await assert.rejects(svc.setTopicSession('HD1', 'DT9', 'morning', 'A'), { statusCode: 404 });
	reset({ 'UPDATE topics SET session': [{}] });
	await svc.setTopicSession('HD1', 'DT1', '', 'A');
	const upd = log.find((l) => l.text.includes('UPDATE topics SET session'));
	assert.equal(upd.inputs.session, null, 'chuỗi rỗng ⇒ bỏ buổi');
	assert.match(upd.text, /council_id = @council_id/);
});

test('setSeatSubstitute: đề tài không thuộc hội đồng ⇒ 404, không ghi', async () => {
	reset();
	await assert.rejects(svc.setSeatSubstitute('HD1', 'DT9', 'chairman', 'U1', 'A'), {
		statusCode: 404,
	});
	assert.ok(!texts().some((x) => /UPDATE council_seat|INSERT INTO council_seat/.test(x)));
});

test('setSeatSubstitute: chưa có ghế thay ⇒ INSERT; đã có ⇒ chỉ UPDATE', async () => {
	reset({ 'SELECT 1 AS x FROM topics': [{ x: 1 }] });
	await svc.setSeatSubstitute('HD1', 'DT1', 'reviewer1', 'U2', 'ADMIN');
	actorFirst();
	const ins = log.find((l) => l.text.includes('INSERT INTO council_seat_substitutes'));
	assert.deepEqual(
		[ins.inputs.topic_id, ins.inputs.role, ins.inputs.user_id],
		['DT1', 'reviewer1', 'U2'],
	);

	reset({ 'SELECT 1 AS x FROM topics': [{ x: 1 }], 'UPDATE council_seat_substitutes': [{}] });
	await svc.setSeatSubstitute('HD1', 'DT1', 'reviewer1', 'U3', 'ADMIN');
	assert.ok(!texts().some((x) => x.includes('INSERT INTO council_seat_substitutes')));
});

test('removeSeatSubstitute: chỉ xoá ghế thay của đề tài thuộc đúng hội đồng', async () => {
	reset();
	await svc.removeSeatSubstitute('HD1', 'DT1', 'member', 'A');
	actorFirst();
	const del = log.find((l) => l.text.includes('DELETE FROM council_seat_substitutes'));
	assert.match(del.text, /topic_id IN \(SELECT id FROM topics WHERE council_id = @council_id\)/);
});
