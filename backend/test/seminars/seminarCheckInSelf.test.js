// Người tham dự tự quét QR hội trường (seminarParticipantService.checkInSelf) — chạy trên
// CSDL giả: kết quả mang danh xưng + tên + tên hội nghị + giờ ghi nhận để màn quét
// (AttendanceCheckIn) báo đúng người vừa điểm danh; không có trong danh sách / thiết bị đã
// điểm danh cho người khác thì không ghi.
process.env.JWT_SECRET = 'test-secret-seminar-checkin-self-0123456789';
require('../../scripts/lib/static-check-env');
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

require('../../src/modules/events/eventService').broadcast = () => {};
// Phương thức QR bật — phần bật/tắt đã có test riêng (utils/attendanceMethods)
require('../../src/utils/attendanceMethods').assertSeminar = async () => {};

const T0 = new Date('2026-12-12T04:07:00Z');
const S = {};
const log = install(async (text) => {
	if (text.includes('AS device_taken')) return S.row ? [S.row] : [];
	if (text.includes('AS seminar_title'))
		return [
			{
				title_prefix: 'BS.',
				full_name: 'Lê Mạnh Hà',
				checked_in_at: T0,
				seminar_title: 'Hội nghị Tim mạch',
			},
		];
	return [];
});

const svc = require('../../src/modules/seminars/seminarParticipantService');
const { signToken } = require('../../src/utils/keys');

const qr = () =>
	signToken('seminar-qr', { seminar_id: 'HN1', purpose: 'seminar_checkin_qr' }, '1m');
const ME = { id: 'U1' };
const writes = () => log.filter((l) => /^\s*UPDATE seminar_participants/.test(l.text));

test('checkInSelf: thành công ⇒ trả tên, danh xưng, tên hội nghị, giờ ghi nhận', async () => {
	S.row = { id: 'P1', device_taken: false };
	log.length = 0;
	const r = await svc.checkInSelf(qr(), 'dev1', ME);
	assert.deepEqual(r, {
		seminar_id: 'HN1',
		title_prefix: 'BS.',
		full_name: 'Lê Mạnh Hà',
		seminar_title: 'Hội nghị Tim mạch',
		checked_in_at: T0,
	});
	assert.equal(writes().length, 1);
	const info = log.find((l) => l.text.includes('AS seminar_title'));
	assert.equal(info.inputs.user_id, 'U1', 'đọc đúng dòng của người vừa quét');
});

test('checkInSelf: không có trong danh sách ⇒ 403; thiết bị đã điểm danh cho người khác ⇒ 403, không ghi', async () => {
	S.row = null;
	log.length = 0;
	await assert.rejects(svc.checkInSelf(qr(), 'dev1', ME), { statusCode: 403 });
	S.row = { id: 'P1', device_taken: true };
	await assert.rejects(svc.checkInSelf(qr(), 'dev1', ME), {
		statusCode: 403,
		message: /Thiết bị này đã dùng/,
	});
	assert.equal(writes().length, 0);
});
