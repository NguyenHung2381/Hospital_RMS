// Đăng ký hội nghị công khai (seminarPublicService.registerPublic) trên CSDL giả:
// - kiểm trùng + ghi hồ sơ + trường tùy chỉnh chạy trong 1 transaction, dưới khoá theo
//   (hội nghị, SĐT / tài khoản) — hai lần gửi sát nhau không tạo hai vé;
// - lưu trường tùy chỉnh lỗi ⇒ rollback, không để lại hồ sơ / vé người dùng chưa nhận;
// - nhân viên được ban tổ chức thêm sẵn (không vé) nhận cùng hướng dẫn như khi tra vé.
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const S = { rows: [] };
const log = install(async (text, inputs) => {
	if (/FROM seminars s WHERE s.public_token/.test(text))
		return [{ id: 'HN1', title: 'HN', scope: 'hosted', registration_open: true }];
	if (/SELECT id, code FROM roles/.test(text)) return [{ id: 'VT09', code: 'trainee' }];
	if (/WHERE u.staff_number = @sn/.test(text))
		return [{ id: 'U9', full_name: 'Nguyễn Văn Bình', staff_number: 123, department_name: 'Nội' }];
	if (/WHERE seminar_id = @sid AND user_id = @uid/.test(text))
		return S.rows.filter((r) => r.user_id === inputs.uid);
	if (/WHERE seminar_id = @sid AND phone = @phone/.test(text))
		return S.rows.filter((r) => r.phone === inputs.phone);
	if (/INSERT INTO seminar_participants/.test(text)) {
		S.pending.push({
			user_id: inputs.user_id,
			phone: inputs.phone,
			ticket_code: inputs.ticket_code,
		});
		return [{}];
	}
	return [];
});
require('../../src/modules/events/eventService').broadcast = () => {};
require('../../src/modules/persons/personService').syncPerson = async () => {};
require('../../src/modules/notifications/mailQueue').enqueue = () => {};
const custom = require('../../src/modules/forms/formCustomValueService');
const db = require('../../src/config/db');
// Transaction giả: dòng INSERT chỉ "thấy được" sau COMMIT, ROLLBACK thì bỏ
const origTx = db.withTransaction;
db.withTransaction = async (fn) => {
	S.pending = [];
	try {
		const r = await origTx(fn);
		S.rows.push(...S.pending);
		return r;
	} finally {
		S.pending = [];
	}
};
const svc = require('../../src/modules/seminars/seminarPublicService');

const external = { source: 'external', full_name: 'Khách', phone: '0912345678' };
const reset = () => {
	S.rows = [];
	log.length = 0;
	custom.save = async () => null;
};

test('ngoại viện: khoá theo hội nghị + SĐT, kiểm trùng trong cùng transaction với INSERT', async () => {
	reset();
	const r = await svc.registerPublic('tok', external, { ao: 'M' });
	assert.match(r.ticket_code, /^[0-9a-f]{32}$/);
	const texts = log.map((l) => l.text);
	const lock = texts.findIndex((t) => t === 'LOCK seminar_register:HN1:phone:0912345678');
	const dup = texts.findIndex((t) => /phone = @phone/.test(t));
	const ins = texts.findIndex((t) => /INSERT INTO seminar_participants/.test(t));
	const commit = texts.indexOf('COMMIT');
	assert.ok(lock >= 0 && lock < dup && dup < ins && ins < commit, texts.join('\n'));
	// Gửi lại cùng SĐT sau khi lần đầu đã commit ⇒ "đã đăng ký", không có vé thứ hai
	await assert.rejects(svc.registerPublic('tok', external), { statusCode: 409 });
	assert.equal(S.rows.length, 1);
});

test('lưu trường tùy chỉnh lỗi ⇒ rollback cả hồ sơ lẫn vé, gửi lại được', async () => {
	reset();
	custom.save = async (_k, _id, _v, _a, runner) => {
		assert.ok(runner, 'lưu trường tùy chỉnh trên cùng transaction');
		throw new Error('lỗi CSDL');
	};
	await assert.rejects(svc.registerPublic('tok', external, { ao: 'M' }), /lỗi CSDL/);
	assert.ok(log.some((l) => l.text === 'ROLLBACK'));
	assert.equal(S.rows.length, 0);
	custom.save = async () => null;
	const r = await svc.registerPublic('tok', external, { ao: 'M' });
	assert.match(r.ticket_code, /^[0-9a-f]{32}$/);
	assert.equal(S.rows.length, 1);
});

test('nội viện đã được ban tổ chức thêm (không vé) ⇒ không bảo "xem lại mã QR"', async () => {
	reset();
	S.rows = [{ user_id: 'U9', ticket_code: null }];
	await assert.rejects(
		svc.registerPublic('tok', {
			source: 'internal',
			full_name: 'Nguyễn Văn Bình',
			staff_number: '123',
		}),
		(err) =>
			err.statusCode === 409 &&
			/ban tổ chức thêm/.test(err.message) &&
			!/Xem lại mã QR/.test(err.message),
	);
	// Đã tự đăng ký (có vé) ⇒ vẫn hướng dẫn xem lại mã QR
	S.rows = [{ user_id: 'U9', ticket_code: 'a'.repeat(32) }];
	await assert.rejects(
		svc.registerPublic('tok', {
			source: 'internal',
			full_name: 'Nguyễn Văn Bình',
			staff_number: '123',
		}),
		{ statusCode: 409, message: /Xem lại mã QR/ },
	);
});

// H064: tra vé không trả vé của dòng QR chung ⇒ đăng ký không được chỉ đường sang "Xem lại mã QR"
test('H064: nội viện chỉ có dòng tạo từ QR chung ⇒ 409 hướng dẫn liên hệ BTC, không bảo xem lại mã QR', async () => {
	reset();
	S.rows = [{ user_id: 'U9', ticket_code: 'q'.repeat(32), joined_via_test: true }];
	await assert.rejects(
		svc.registerPublic('tok', {
			source: 'internal',
			full_name: 'Nguyễn Văn Bình',
			staff_number: '123',
		}),
		(err) =>
			err.statusCode === 409 &&
			/mã QR chung/.test(err.message) &&
			!/Xem lại mã QR/.test(err.message),
	);
});
