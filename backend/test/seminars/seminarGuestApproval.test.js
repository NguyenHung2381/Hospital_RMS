// Duyệt khách — dòng hệ thống tự thêm khi làm bài qua QR chung (joined_via_test) —
// seminarParticipantService.approveGuest / unapproveGuest, chạy trên CSDL giả: chỉ duyệt được
// khách, duyệt lại giữ giờ cũ, đã cấp số CME thì không bỏ duyệt; CME_ELIGIBLE_SQL đòi khách
// phải được duyệt.
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const state = { row: null };
const log = install(async (text, inputs) => {
	if (
		/^SELECT id, seminar_id, full_name, joined_via_test, guest_approved_at, cme_seq/.test(
			text.trim(),
		)
	)
		return state.row && inputs.sid === state.row.seminar_id && inputs.pid === state.row.id
			? [{ ...state.row }]
			: [];
	if (/SET guest_approved_at = [^N].*guest_approved_by = @actor_id/.test(text)) {
		if (state.row.joined_via_test && !state.row.guest_approved_at)
			state.row = {
				...state.row,
				guest_approved_at: '2026-12-01T02:00:00Z',
				guest_approved_by: inputs.actor_id,
			};
		return [];
	}
	// fakeDb: rowsAffected = số phần tử trả về
	if (/SET guest_approved_at = NULL, guest_approved_by = NULL/.test(text)) {
		if (state.row.cme_seq != null) return [];
		state.row = { ...state.row, guest_approved_at: null, guest_approved_by: null };
		return [{}];
	}
	return [];
});

const svc = require('../../src/modules/seminars/seminarParticipantService');
const { CME_ELIGIBLE_SQL } = require('../../src/modules/seminars/seminarCmeService');

const guest = (over = {}) => ({
	id: 'P1',
	seminar_id: 'HN1',
	full_name: 'Lê Văn Khách',
	joined_via_test: true,
	guest_approved_at: null,
	cme_seq: null,
	...over,
});

test('duyệt khách: ghi giờ duyệt, không ghi đè lần duyệt trước', async () => {
	state.row = guest();
	log.length = 0;
	const r = await svc.approveGuest('HN1', 'P1', 'U-admin');
	assert.equal(r.already, false);
	assert.ok(r.guest_approved_at);
	const upd = log.find((l) => /SET guest_approved_at/.test(l.text));
	assert.match(upd.text, /guest_approved_at IS NULL/);
	assert.match(upd.text, /joined_via_test/);
});

test('đã duyệt → giữ nguyên, báo already', async () => {
	state.row = guest({ guest_approved_at: '2026-11-30T01:00:00Z' });
	log.length = 0;
	const r = await svc.approveGuest('HN1', 'P1', 'U-admin');
	assert.equal(r.already, true);
	assert.equal(r.guest_approved_at, '2026-11-30T01:00:00Z');
	assert.equal(
		log.some((l) => /^\s*UPDATE/.test(l.text)),
		false,
	);
});

test('người có trong danh sách đăng ký (không phải khách) → 409; không thuộc hội nghị → 404', async () => {
	state.row = guest({ joined_via_test: false });
	await assert.rejects(svc.approveGuest('HN1', 'P1', 'U-admin'), (e) => e.statusCode === 409);
	state.row = guest();
	await assert.rejects(svc.approveGuest('HN2', 'P1', 'U-admin'), (e) => e.statusCode === 404);
});

test('bỏ duyệt: được khi chưa cấp số CME', async () => {
	state.row = guest({ guest_approved_at: '2026-11-30T01:00:00Z' });
	const r = await svc.unapproveGuest('HN1', 'P1', 'U-admin');
	assert.equal(r.guest_approved_at, null);

	state.row = guest({ guest_approved_at: '2026-11-30T01:00:00Z', cme_seq: 7 });
	await assert.rejects(svc.unapproveGuest('HN1', 'P1', 'U-admin'), (e) => e.statusCode === 409);
});

test('điều kiện CME: khách phải được ban tổ chức duyệt', () => {
	assert.match(CME_ELIGIBLE_SQL, /NOT p\.joined_via_test OR p\.guest_approved_at IS NOT NULL/);
});
