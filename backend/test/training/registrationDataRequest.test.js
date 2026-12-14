// Yêu cầu của người đăng ký về dữ liệu cá nhân (registration/registrationDataRequestService.js),
// CSDL giả:
//   - loại không hợp lệ / 'other' thiếu nội dung ⇒ 400; trùng loại đang chờ hoặc quá 3 yêu cầu ⇒ 409
//   - ghi hạn phản hồi = DATA_REQUEST_DUE_DAYS ngày, IP / thiết bị; thư xác nhận tới email đã xác minh
//     (bản khai cũ) hoặc email của bản khai; không in mã đăng ký trong thư
//   - đóng yêu cầu: bắt buộc ghi kết quả; đã đóng ⇒ 409, không có ⇒ 404; thư báo kết quả
//   - validator công khai: CCCD / download_token bắt buộc (không nhận email), có captcha
//   - fieldRules: trường optionalOnly (Dân tộc) không bao giờ bắt buộc, admin không đặt bắt buộc được
process.env.JWT_SECRET = 'test-secret';
process.env.TOTP_ENC_KEY = 'a'.repeat(64);
const test = require('node:test');
const assert = require('node:assert/strict');
const { validationResult } = require('express-validator');
const { install } = require('../auth/fakeDb');

let openRows = [];
let updateHit = true;
let existsRow = null;
const ADMIN_ROW = {
	id: '7',
	enrollment_id: 'E1',
	request_type: 'delete',
	content: null,
	status: 'done',
	due_at: new Date('2026-12-12T00:00:00Z'),
	created_at: new Date('2026-12-05T00:00:00Z'),
	resolution: 'Đã xóa giấy tờ',
	handled_at: new Date(),
	handled_by_name: 'Cán bộ ĐT',
	registration_code: 'DKABCDEFGHJK',
	source: 'external',
	verified_email: 'hoa@example.com',
	snapshot: JSON.stringify({ full_name: 'Nguyễn Thị Hoa' }),
	course_id: 'KH1',
	program_id: null,
	enrollment_status: 'pending',
	course_name: 'Khóa 1',
	program_name: null,
};
const log = install(async (text) => {
	if (/SELECT request_type FROM registration_data_requests/.test(text)) return openRows;
	if (/INSERT INTO registration_data_requests/.test(text))
		return [{ id: '7', created_at: new Date(), due_at: new Date() }];
	if (/UPDATE registration_data_requests/.test(text)) return updateHit ? [{ id: '7' }] : [];
	if (/SELECT status FROM registration_data_requests WHERE id/.test(text))
		return existsRow ? [existsRow] : [];
	if (/FROM registration_data_requests q/.test(text)) return [ADMIN_ROW];
	return [];
});

const mails = [];
require('../../src/modules/notifications/mailService').send = async (m) => {
	mails.push(m);
};
const mailQueue = require('../../src/modules/notifications/mailQueue');
const svc = require('../../src/modules/training/registration/registrationDataRequestService');
const {
	DATA_REQUEST_DUE_DAYS,
} = require('../../src/modules/training/registration/registrationPrivacyNotice');
const validators = require('../../src/modules/public/courseRegistration.validators');
const { resolve: resolveForm, validateOverride } = require('../../src/modules/forms/fieldRules');
const {
	COURSE_REGISTRATION_FORM,
} = require('../../src/modules/forms/formRegistry.courseRegistration');

const reg = (over = {}) => ({
	enrollment_id: 'E1',
	registration_code: 'DKABCDEFGHJK',
	course_name: 'Khóa 1',
	snapshot: { full_name: 'Nguyễn Thị Hoa' },
	verified_email: 'hoa@example.com',
	...over,
});
const reset = () => {
	log.length = 0;
	openRows = [];
	updateHit = true;
	existsRow = null;
	mails.length = 0;
};
const status = async (p) => {
	try {
		await p;
		return 200;
	} catch (err) {
		return /** @type {any} */ (err).statusCode;
	}
};

test('create: loại sai / "khác" thiếu nội dung ⇒ 400, không ghi', async () => {
	reset();
	assert.equal(await status(svc.create(reg(), { type: 'drop_table' })), 400);
	assert.equal(await status(svc.create(reg(), { type: 'other', content: '  ' })), 400);
	assert.equal(await status(svc.create(reg(), { type: 'copy', content: 'x'.repeat(1001) })), 400);
	assert.equal(log.filter((q) => /INSERT/.test(q.text)).length, 0);
});

test('create: trùng loại đang chờ hoặc đã có 3 yêu cầu chờ ⇒ 409', async () => {
	reset();
	openRows = [{ request_type: 'delete' }];
	assert.equal(await status(svc.create(reg(), { type: 'delete' })), 409);
	openRows = [{ request_type: 'copy' }, { request_type: 'other' }, { request_type: 'restrict' }];
	assert.equal(await status(svc.create(reg(), { type: 'delete' })), 409);
	// 'khác' được gửi nhiều lần (mỗi lần một nội dung), miễn chưa chạm trần
	openRows = [{ request_type: 'other' }];
	assert.equal(await status(svc.create(reg(), { type: 'other', content: 'Hỏi thêm' })), 200);
});

test('create: ghi hạn phản hồi, IP / thiết bị; thư xác nhận tới email đã xác minh / email bản khai', async () => {
	reset();
	const out = await svc.create(
		reg(),
		{ type: 'withdraw_registration', content: ' Bận việc ' },
		{ ip: '203.0.113.9', userAgent: 'UA' },
	);
	assert.equal(out.status, 'open');
	assert.equal(out.type_label, 'Rút đơn đăng ký');
	const ins = log.find((q) => /INSERT INTO registration_data_requests/.test(q.text));
	assert.equal(ins.inputs.type, 'withdraw_registration');
	assert.equal(ins.inputs.content, 'Bận việc');
	assert.equal(ins.inputs.days, DATA_REQUEST_DUE_DAYS);
	assert.equal(ins.inputs.ip, '203.0.113.9');
	assert.match(ins.text, /make_interval\(days => @days\)/);
	await mailQueue.drain();
	assert.equal(mails.length, 1);
	assert.equal(mails[0].to, 'hoa@example.com');
	assert.equal(mails[0].subject, 'Đã nhận yêu cầu về dữ liệu cá nhân');
	assert.doesNotMatch(mails[0].html, /DKABCDEFGHJK/, 'không in mã đăng ký');

	// Không có email đã xác minh (đăng ký sau khi bỏ OTP) ⇒ gửi tới email của bản khai
	reset();
	await svc.create(
		reg({ verified_email: null, snapshot: { full_name: 'Hoa', email: 'khai@example.com' } }),
		{ type: 'copy' },
	);
	await mailQueue.drain();
	assert.deepEqual(
		mails.map((m) => m.to),
		['khai@example.com'],
	);

	// Không có email nào ⇒ không gửi thư
	reset();
	await svc.create(reg({ verified_email: null }), { type: 'copy' });
	await mailQueue.drain();
	assert.equal(mails.length, 0);
});

test('resolve: phải ghi kết quả; đã đóng ⇒ 409; không có ⇒ 404; thư báo kết quả', async () => {
	reset();
	assert.equal(await status(svc.resolve(7, { status: 'open', resolution: 'x' }, 'U1')), 400);
	assert.equal(await status(svc.resolve(7, { status: 'done', resolution: ' ' }, 'U1')), 400);

	const out = await svc.resolve(7, { status: 'done', resolution: 'Đã xóa giấy tờ' }, 'U1');
	assert.equal(out.status, 'done');
	assert.equal(out.full_name, 'Nguyễn Thị Hoa');
	const up = log.find((q) => /UPDATE registration_data_requests/.test(q.text));
	assert.match(up.text, /WHERE id = @id AND status = 'open'/);
	assert.equal(up.inputs.actor, 'U1');
	await mailQueue.drain();
	assert.equal(mails.length, 1);
	assert.match(mails[0].html, /Đã xóa giấy tờ/);
	assert.equal(mails[0].subject, 'Kết quả yêu cầu về dữ liệu cá nhân');
	assert.doesNotMatch(mails[0].html, /DKABCDEFGHJK/, 'không in mã đăng ký');
	assert.equal(out.has_email, true);

	// Đơn mới không còn email xác minh: has_email theo email bản khai — đúng địa chỉ thư được gửi tới
	reset();
	const saved = { verified_email: ADMIN_ROW.verified_email, snapshot: ADMIN_ROW.snapshot };
	Object.assign(ADMIN_ROW, {
		verified_email: null,
		snapshot: JSON.stringify({ full_name: 'Hoa', email: 'khai@example.com' }),
	});
	try {
		const out2 = await svc.resolve(7, { status: 'done', resolution: 'Đã xóa' }, 'U1');
		assert.equal(out2.has_email, true);
		await mailQueue.drain();
		assert.equal(mails[0].to, 'khai@example.com');
		reset();
		ADMIN_ROW.snapshot = JSON.stringify({ full_name: 'Hoa' });
		assert.equal(
			(await svc.resolve(7, { status: 'done', resolution: 'Đã xóa' }, 'U1')).has_email,
			false,
		);
	} finally {
		Object.assign(ADMIN_ROW, saved);
	}

	reset();
	updateHit = false;
	existsRow = { status: 'done' };
	assert.equal(await status(svc.resolve(7, { status: 'rejected', resolution: 'x' }, 'U1')), 409);
	existsRow = null;
	assert.equal(await status(svc.resolve(7, { status: 'rejected', resolution: 'x' }, 'U1')), 404);
});

const runChain = async (chain, b) => {
	const req = { body: b, params: {}, query: {} };
	for (const m of chain) await m.run(req);
	return validationResult(req)
		.array()
		.map((e) => /** @type {any} */ (e).path);
};

test('validator công khai: cần CCCD / download_token (email không thay được) + captcha + loại', async () => {
	const ok = { national_id: '040301001234', captcha_token: 'x', type: 'delete' };
	assert.deepEqual(await runChain(validators.dataRequest, ok), []);
	assert.ok(
		(
			await runChain(validators.dataRequest, {
				email: 'hoa@example.com',
				captcha_token: 'x',
				type: 'delete',
			})
		).includes(''),
	);
	assert.ok(
		(await runChain(validators.dataRequest, { ...ok, captcha_token: '' })).includes(
			'captcha_token',
		),
	);
	assert.ok((await runChain(validators.dataRequest, { ...ok, type: 'x' })).includes('type'));
	assert.ok((await runChain(validators.dataRequest, { ...ok, type: 'other' })).includes('content'));
});

test('fieldRules: Dân tộc (optionalOnly) không bao giờ bắt buộc, admin không đặt bắt buộc được', () => {
	const override = { fields: { ethnicity: { required: true } } };
	assert.match(String(validateOverride(COURSE_REGISTRATION_FORM, override)), /nhạy cảm/);
	// Cấu hình cũ đã lưu "bắt buộc" trước bản này cũng bị bỏ qua
	const resolved = resolveForm(COURSE_REGISTRATION_FORM, override, 'public');
	assert.equal(resolved.fields.ethnicity.required, false);
});
