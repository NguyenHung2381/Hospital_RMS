// Cấu hình bật/tắt của form đăng ký khóa đào tạo liên tục (TRAINING_REGISTRATION_DOC_CHECK):
// chỉ nhận 'true'/'false' khi admin lưu, và đổi xong
// thì chỗ đọc (qua systemSettingService.getValue + cache) thấy ngay, không cần khởi động lại.
// Công tắc OTP xác minh email (TRAINING_REGISTRATION_EMAIL_OTP) đã bỏ cùng bước xác minh email.
const test = require('node:test');
const assert = require('node:assert/strict');
const { validationResult } = require('express-validator');
const { install } = require('../auth/fakeDb');

const rows = new Map();
install(async (text, inputs) => {
	if (/SELECT \* FROM system_settings/.test(text))
		return [...rows].map(([setting_key, value]) => ({ setting_key, value }));
	if (/INSERT INTO system_settings/.test(text)) rows.set(inputs.key, inputs.value);
	return [];
});
require('../../src/modules/events/eventService').broadcast = () => {};
const svc = require('../../src/modules/settings/systemSettingService');
const docCheck = require('../../src/modules/training/registration/docCheck/docCheckService');

const KEYS = ['TRAINING_REGISTRATION_DOC_CHECK'];

test('khóa nằm trong danh sách cho phép lưu; khóa OTP email đã gỡ', () => {
	for (const key of KEYS) assert.equal(svc.isKey(key), true);
	assert.equal(svc.isKey('TRAINING_REGISTRATION_EMAIL_OTP'), false);
});

test("chỉ nhận 'true' / 'false' (rỗng = bỏ ghi đè); giá trị gõ sai bị từ chối", () => {
	for (const key of KEYS) {
		assert.equal(svc.validateSetting(key, 'true'), null);
		assert.equal(svc.validateSetting(key, 'false'), null);
		assert.equal(svc.validateSetting(key, ''), null);
		assert.equal(svc.validateSetting(key, null), null);
		for (const bad of ['False', 'TRUE', '0', 'tat', ' false'])
			assert.match(svc.validateSetting(key, bad) ?? '', /true\/false/);
	}
	// khóa khác không bị ràng buộc bởi hàm này
	assert.equal(svc.validateSetting('TRAINING_HOLIDAYS', 'bất kỳ'), null);
});

test("công tắc CME tự cộng chỉ nhận 'true' / 'false' (rỗng = bỏ ghi đè)", () => {
	const CME_KEYS = ['CME_AUTO_TRAINEE', 'CME_AUTO_LECTURER'];
	for (const key of CME_KEYS) {
		assert.equal(svc.validateSetting(key, 'true'), null);
		assert.equal(svc.validateSetting(key, 'false'), null);
		assert.equal(svc.validateSetting(key, ''), null);
		assert.equal(svc.validateSetting(key, null), null);
		for (const bad of ['False', 'TRUE', '0', 'tat', ' false'])
			assert.match(svc.validateSetting(key, bad) ?? '', /true\/false/);
	}
});

test('chưa cấu hình ⇒ tự kiểm tra hồ sơ mặc định bật', async () => {
	rows.clear();
	await svc.update('TRAINING_REGISTRATION_DOC_CHECK', '', 'admin');
	assert.equal(await docCheck.isEnabled(), true);
});

test('đổi cấu hình có hiệu lực ngay dù cache đã nạp (không cần khởi động lại)', async () => {
	rows.clear();
	assert.equal(await docCheck.isEnabled(), true); // nạp cache với bảng trống

	await svc.update('TRAINING_REGISTRATION_DOC_CHECK', 'false', 'admin');
	assert.equal(await docCheck.isEnabled(), false);

	await svc.update('TRAINING_REGISTRATION_DOC_CHECK', 'true', 'admin');
	assert.equal(await docCheck.isEnabled(), true);
});

test('trang cấu hình đọc lại được giá trị đang áp dụng (effective)', async () => {
	rows.clear();
	await svc.update('TRAINING_REGISTRATION_DOC_CHECK', 'false', 'admin');
	const all = await svc.getAll();
	assert.equal(
		all.find((r) => r.setting_key === 'TRAINING_REGISTRATION_DOC_CHECK').effective,
		'false',
	);
	// Khóa đã gỡ không còn trong danh sách cấu hình
	assert.equal(svc.isKey('TRAINING_REGISTRATION_REQUIRE_CHECKS'), false);
	assert.ok(!all.some((r) => r.setting_key === 'TRAINING_REGISTRATION_EMAIL_OTP'));
});

// Công tắc ở trang Khóa học (PUT /courses/registration-settings) ghi chung khóa của Cấu hình
// hệ thống. Chỉ còn công tắc tự kiểm tra file hồ sơ (OCR / QR).
test('công tắc tự kiểm tra file hồ sơ: ghi chung khóa TRAINING_REGISTRATION_DOC_CHECK, có hiệu lực ngay', async () => {
	const regSettings = require('../../src/modules/training/registration/registrationSettingsService');
	await svc.update('TRAINING_REGISTRATION_DOC_CHECK', '', 'admin');
	const got = await regSettings.get();
	assert.deepEqual(Object.keys(got).sort(), ['doc_check_enabled', 'doc_check_ocr']);
	assert.equal(got.doc_check_enabled, true, 'tự kiểm tra hồ sơ mặc định bật');
	assert.equal(typeof got.doc_check_ocr, 'boolean', 'có / không có Tesseract tùy máy');

	const off = await regSettings.update({ doc_check_enabled: false }, 'u1');
	assert.equal(off.doc_check_enabled, false);
	assert.equal(rows.get('TRAINING_REGISTRATION_DOC_CHECK'), 'false');
	assert.equal(await docCheck.isEnabled(), false);

	// Không gửi khóa (hoặc gửi công tắc OTP đã bỏ) ⇒ không đổi gì
	assert.equal((await regSettings.update({}, 'u1')).doc_check_enabled, false);
	await regSettings.update({ email_otp_required: true }, 'u1');
	assert.equal(rows.has('TRAINING_REGISTRATION_EMAIL_OTP'), false);

	assert.equal(
		(await regSettings.update({ doc_check_enabled: true }, 'u1')).doc_check_enabled,
		true,
	);
	assert.equal(await docCheck.isEnabled(), true);
});

test('validator PUT /courses/registration-settings: chỉ nhận doc_check_enabled kiểu boolean', async () => {
	const {
		updateRegistrationSettingsRules,
	} = require('../../src/modules/training/courses/registrationSettings.validators');
	const errorsOf = async (body) => {
		const req = { body, params: {}, query: {} };
		for (const rule of updateRegistrationSettingsRules) await rule.run(req);
		return validationResult(req).array();
	};
	assert.deepEqual(await errorsOf({ doc_check_enabled: false }), []);
	assert.equal((await errorsOf({ doc_check_enabled: 'false' })).length > 0, true);
	// Công tắc OTP đã bỏ: gửi riêng nó ⇒ không có cài đặt nào để lưu
	const otpOnly = await errorsOf({ email_otp_required: true });
	assert.ok(otpOnly.some((e) => e.msg === 'Cần ít nhất 1 cài đặt để lưu'));
});
