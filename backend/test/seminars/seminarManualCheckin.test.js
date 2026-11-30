// Điểm danh tay của ban tổ chức (seminarParticipantService.checkInManual / undoCheckInManual)
// — chạy trên CSDL giả: ghi checkin_method = 'manual', đã điểm danh thì giữ giờ cũ; chỉ huỷ
// được điểm danh tay và khi chưa cấp số CME.
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const state = { row: null };
const log = install(async (text, inputs) => {
	if (/^SELECT id, seminar_id, full_name, checked_in_at, checkin_method, cme_seq/.test(text.trim()))
		return state.row && inputs.sid === state.row.seminar_id && inputs.pid === state.row.id
			? [{ ...state.row }]
			: [];
	if (/SET checked_in_at = [^N].*checkin_method = 'manual'/.test(text)) {
		if (!state.row.checked_in_at)
			state.row = { ...state.row, checked_in_at: '2026-11-30T02:00:00Z', checkin_method: 'manual' };
		return [];
	}
	if (/SET checked_in_at = NULL, checkin_method = NULL/.test(text)) {
		state.row = { ...state.row, checked_in_at: null, checkin_method: null };
		return [];
	}
	return [];
});

const svc = require('../../src/modules/seminars/seminarParticipantService');

const person = (over = {}) => ({
	id: 'P1',
	seminar_id: 'HN1',
	full_name: 'Lê Văn Khách',
	checked_in_at: null,
	checkin_method: null,
	cme_seq: null,
	...over,
});

test('điểm danh tay: ghi giờ + checkin_method = manual', async () => {
	state.row = person();
	const r = await svc.checkInManual('HN1', 'P1', 'U-admin');
	assert.equal(r.already, false);
	assert.equal(r.checkin_method, 'manual');
	assert.ok(r.checked_in_at);
	const upd = log.find((l) => /checkin_method = 'manual'/.test(l.text));
	assert.match(upd.text, /checked_in_at IS NULL/, 'không ghi đè giờ điểm danh có sẵn');
});

test('đã điểm danh (quét vé) → giữ nguyên, báo already', async () => {
	state.row = person({ checked_in_at: '2026-11-30T01:00:00Z', checkin_method: 'ticket' });
	log.length = 0;
	const r = await svc.checkInManual('HN1', 'P1', 'U-admin');
	assert.equal(r.already, true);
	assert.equal(r.checkin_method, 'ticket');
	assert.equal(
		log.some((l) => /^\s*UPDATE/.test(l.text)),
		false,
	);
});

test('người không thuộc hội nghị → 404', async () => {
	state.row = person();
	await assert.rejects(svc.checkInManual('HN2', 'P1', 'U-admin'), (e) => e.statusCode === 404);
});

test('huỷ điểm danh: chỉ điểm danh tay, chưa cấp CME', async () => {
	state.row = person({ checked_in_at: '2026-11-30T01:00:00Z', checkin_method: 'manual' });
	const r = await svc.undoCheckInManual('HN1', 'P1', 'U-admin');
	assert.equal(r.checked_in_at, null);

	state.row = person({ checked_in_at: '2026-11-30T01:00:00Z', checkin_method: 'device' });
	await assert.rejects(svc.undoCheckInManual('HN1', 'P1', 'U-admin'), (e) => e.statusCode === 409);

	state.row = person({
		checked_in_at: '2026-11-30T01:00:00Z',
		checkin_method: 'manual',
		cme_seq: 7,
	});
	await assert.rejects(svc.undoCheckInManual('HN1', 'P1', 'U-admin'), (e) => e.statusCode === 409);
});
