// Quy đổi giờ tín chỉ hội nghị theo vai trò — Thông tư 32/2023/TT-BYT, Phụ lục I.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
	seminarCredits,
	creditsMismatch,
	SEMINAR_CREDITS_SQL,
} = require('../../src/modules/cme/cmeConversion');

test('đại biểu 1,5 giờ/buổi; dự 2 buổi = 3 giờ', () => {
	const r = seminarCredits({ participationType: 'attendee', sessionCount: 2 });
	assert.equal(r.credits, 3);
	assert.equal(r.basis, 'role');
});

test('đại biểu chỉ dự 1 trong 2 buổi ⇒ theo số buổi của người đó', () => {
	assert.equal(
		seminarCredits({ participationType: 'attendee', sessionCount: 2, cmeSessions: 1 }).credits,
		1.5,
	);
});

test('chủ trì 2 giờ/buổi', () => {
	assert.equal(seminarCredits({ participationType: 'chair', sessionCount: 2 }).credits, 4);
	assert.equal(
		seminarCredits({ participationType: 'chair', sessionCount: 2, cmeSessions: 1 }).credits,
		2,
	);
});

test('báo cáo viên 2 giờ/báo cáo, không khai = 1 báo cáo', () => {
	assert.equal(seminarCredits({ participationType: 'speaker', sessionCount: 2 }).credits, 2);
	assert.equal(seminarCredits({ participationType: 'speaker', reportCount: 3 }).credits, 6);
	// Hội nghị cũ: chưa khai số buổi lẫn số báo cáo ⇒ tín chỉ mặc định như trước
	assert.equal(seminarCredits({ participationType: 'speaker', defaultCredits: 8 }).credits, 8);
	assert.equal(
		seminarCredits({ participationType: 'speaker', defaultCredits: 8 }).basis,
		'default',
	);
});

test('hội nghị chưa khai số buổi ⇒ dùng tín chỉ mặc định', () => {
	const r = seminarCredits({ participationType: 'attendee', defaultCredits: 3 });
	assert.deepEqual([r.credits, r.basis], [3, 'default']);
	assert.equal(seminarCredits({ participationType: 'attendee' }).basis, 'none');
});

test('tập huấn tính theo số tiết (tín chỉ mặc định), không quy đổi theo buổi', () => {
	const r = seminarCredits({
		participationType: 'attendee',
		eventType: 'training',
		sessionCount: 2,
		defaultCredits: 4,
	});
	assert.deepEqual([r.credits, r.basis], [4, 'default']);
});

test('SQL quy đổi khớp quy tắc: tập huấn, báo cáo viên, chủ trì, đại biểu', () => {
	assert.match(SEMINAR_CREDITS_SQL, /s.event_type = 'training' THEN s.cme_default_credits/);
	assert.match(SEMINAR_CREDITS_SQL, /COALESCE\(p.cme_report_count, 1\) \* 2.0/);
	assert.match(SEMINAR_CREDITS_SQL, /'chair' THEN 2.0 ELSE 1.5/);
	assert.match(SEMINAR_CREDITS_SQL, /COALESCE\(p.cme_sessions, s.session_count\)/);
});

// Nhập Excel hội nghị: số gõ tay được giữ, chỉ cảnh báo khi lệch mức Phụ lục I (19/12/2026)
test('creditsMismatch: khớp mức theo vai trò ⇒ null; lệch ⇒ mức đúng + cách tính', () => {
	const base = { eventType: 'hoi_nghi', sessionCount: 2 };
	assert.equal(creditsMismatch({ ...base, credits: 3, participationType: 'attendee' }), null);
	assert.equal(creditsMismatch({ ...base, credits: 4, participationType: 'chair' }), null);
	assert.deepEqual(creditsMismatch({ ...base, credits: 4, participationType: 'attendee' }), {
		expected: '3',
		formula: '2 buổi × 1,5 giờ',
	});
	// vai trò khác (ban tổ chức, học viên) tính như đại biểu — giống lúc cấp hàng loạt
	assert.equal(creditsMismatch({ ...base, credits: 3, participationType: 'organizer' }), null);
});

test('creditsMismatch: báo cáo viên chỉ cần là bội số của 2 giờ (file không có số báo cáo)', () => {
	const base = { eventType: 'hoi_nghi', sessionCount: 1, participationType: 'speaker' };
	assert.equal(creditsMismatch({ ...base, credits: 2 }), null);
	assert.equal(creditsMismatch({ ...base, credits: 6 }), null);
	assert.equal(creditsMismatch({ ...base, credits: 3 })?.expected, 'bội số của 2');
	assert.ok(creditsMismatch({ ...base, credits: 0 }));
});

test('creditsMismatch: tập huấn 1 tiết = 1 giờ ⇒ so với số tiết (tín chỉ mặc định)', () => {
	const base = { eventType: 'training', participationType: 'attendee', defaultCredits: 4 };
	assert.equal(creditsMismatch({ ...base, credits: 4 }), null);
	assert.deepEqual(creditsMismatch({ ...base, credits: 6 }), {
		expected: '4',
		formula: '4 tiết × 1 giờ (tập huấn)',
	});
	assert.equal(creditsMismatch({ ...base, credits: 6, defaultCredits: null }), null);
});

test('creditsMismatch: không có mức để so (chưa khai số buổi) hoặc chưa có số ⇒ null', () => {
	for (const participationType of ['attendee', 'chair', 'speaker'])
		assert.equal(
			creditsMismatch({ credits: 9, participationType, eventType: 'hoi_nghi', defaultCredits: 3 }),
			null,
		);
	assert.equal(
		creditsMismatch({ credits: null, participationType: 'attendee', sessionCount: 2 }),
		null,
	);
	assert.equal(
		creditsMismatch({ credits: 3.04, participationType: 'attendee', sessionCount: 2 }),
		null,
		'làm tròn 1 chữ số như cột numeric(4,1)',
	);
});
