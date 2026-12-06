// Người thiếu quyền 'trainees:read_sensitive' nhận CCCD đã che (••••8901) từ GET /trainees/:id.
// Form sửa gửi lại nguyên giá trị đó thì traineeService.update phải bỏ qua national_id — trước đây
// câu UPDATE ghi thẳng '••••8901' đè lên số CCCD thật. Người có quyền vẫn sửa / xoá CCCD như cũ.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const REAL_ID = '038201018901';
const log = install(async (text) => {
	if (/^\s*UPDATE trainees SET/.test(text)) return [{}]; // rowsAffected = 1
	if (/FROM trainees t/.test(text) && /WHERE t\.id = @id/.test(text))
		return [{ id: 'HV1', full_name: 'Học Viên', national_id: REAL_ID }];
	return [];
});

const traineeService = require('../../src/modules/training/trainees/traineeService');
const { isMaskedNationalId } = require('../../src/modules/training/trainees/traineeListService');

const lastUpdate = () => {
	const u = log.filter((e) => /^\s*UPDATE trainees SET/.test(e.text)).at(-1);
	assert.ok(u, 'phải có câu UPDATE trainees');
	return u;
};
const setsNationalId = (text) => /\bnational_id = @national_id\b/.test(text);

test('isMaskedNationalId: chỉ nhận giá trị đã che', () => {
	assert.equal(isMaskedNationalId('••••8901'), true);
	assert.equal(isMaskedNationalId('••••'), true);
	assert.equal(isMaskedNationalId(REAL_ID), false);
	assert.equal(isMaskedNationalId(''), false);
	assert.equal(isMaskedNationalId(null), false);
	assert.equal(isMaskedNationalId(undefined), false);
});

test('CCCD đã che gửi lại ⇒ không ghi đè CCCD, các trường khác vẫn lưu', async () => {
	const row = await traineeService.update(
		'HV1',
		{ full_name: 'Học Viên', national_id: '••••8901', phone: '0901234567' },
		'U1',
	);
	assert.ok(row);
	const u = lastUpdate();
	assert.equal(setsNationalId(u.text), false, u.text);
	assert.equal('national_id' in u.inputs, false);
	assert.match(u.text, /\bphone = @phone\b/);
	assert.equal(u.inputs.phone, '0901234567');
});

test('người có quyền nhập CCCD mới ⇒ vẫn ghi như trước', async () => {
	await traineeService.update('HV1', { national_id: '038201019999' }, 'U1');
	const u = lastUpdate();
	assert.equal(setsNationalId(u.text), true, u.text);
	assert.equal(u.inputs.national_id, '038201019999');
});

test('xoá trống CCCD ⇒ vẫn ghi NULL như trước', async () => {
	await traineeService.update('HV1', { national_id: '' }, 'U1');
	const u = lastUpdate();
	assert.equal(setsNationalId(u.text), true, u.text);
	assert.equal(u.inputs.national_id, null);
});
