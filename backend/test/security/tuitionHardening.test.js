// Hồi quy hardening học phí:
//   H094 đã cấu hình số tài khoản nhận học phí ⇒ giao dịch ngân hàng thiếu account_no không
//        được tự khớp: vào hàng chờ 'wrong_account' cho cán bộ xem như sai tài khoản có mã ghi danh;
//   H095 học viên gỡ khoản nộp ĐÃ BỊ TỪ CHỐI: xóa mềm (hidden_at), giữ dòng + chứng từ làm lịch
//        sử duyệt; khoản còn chờ thì rút lại (xóa) như cũ.
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

let handler = (_t, _i) => [];
const log = install(async (text, inputs) => handler(text, inputs));
const since = (n, re) => log.slice(n).filter((e) => re.test(e.text));

require('../../src/modules/events/eventService').broadcast = () => {};
require('../../src/modules/notifications/notificationService').push = async () => {};
const bankSettings = require('../../src/modules/training/tuition/bank/bankSettings');
let accountNo = '0011001234567';
bankSettings.getConfig = async () => ({ auto: true, accountNo });
const bankPayment = require('../../src/modules/training/tuition/bank/bankPayment');
bankPayment.findSummary = async () => null;
const trainingFileService = require('../../src/modules/training/trainingFileService');
const softDeleted = [];
trainingFileService.softDelete = async (id) => {
	softDeleted.push(id);
};

const bankReconcileService = require('../../src/modules/training/tuition/bank/bankReconcileService');
const tuitionService = require('../../src/modules/training/tuition/tuitionService');

const ingestOne = async (txn) => {
	handler = (text) => {
		if (/INSERT INTO tuition_bank_transactions/.test(text)) return [{ id: 7 }];
		return [];
	};
	const n = log.length;
	const result = await bankReconcileService.ingest('generic', [txn]);
	return {
		result,
		wrongAccount: since(n, /UPDATE tuition_bank_transactions/).some(
			(e) => e.inputs.reason === 'wrong_account' || /reason = 'wrong_account'/.test(e.text),
		),
	};
};

test('H094: đã cấu hình số tài khoản, giao dịch không có account_no ⇒ không tự khớp, vào hàng chờ (wrong_account)', async () => {
	accountNo = '0011001234567';
	const { result, wrongAccount } = await ingestOne({
		external_id: 'FT1',
		amount: 500000,
		content: 'HP DK202611050001',
	});
	assert.equal(result.unmatched, 1);
	assert.equal(wrongAccount, true);
});

test('H094: sai số tài khoản — có mã ghi danh ⇒ hàng chờ; không có mã ⇒ bỏ qua; dấu gạch không tính là khác', async () => {
	accountNo = '0011001234567';
	const txn = (external_id, account_no, content) =>
		ingestOne({ external_id, amount: 500000, account_no, content });
	const withCode = await txn('FT4', '999', 'HP DK202611050001');
	assert.deepEqual([withCode.result.unmatched, withCode.wrongAccount], [1, true]);
	const other = await txn('FT5', '999', 'tien thue nha');
	assert.deepEqual([other.result.ignored, other.wrongAccount], [1, true]);
	assert.equal((await txn('FT6', '0011-001.234.567', 'HP DK202611050001')).wrongAccount, false);
});

test('H094 đối chứng: đúng số tài khoản ⇒ xét khớp; chưa cấu hình số tài khoản ⇒ không đòi', async () => {
	accountNo = '0011001234567';
	let r = await ingestOne({
		external_id: 'FT2',
		amount: 500000,
		content: 'HP DK202611050001',
		account_no: '001 1001 234 567',
	});
	assert.equal(r.wrongAccount, false);
	assert.equal(r.result.ignored, 0);
	accountNo = '';
	r = await ingestOne({ external_id: 'FT3', amount: 500000, content: 'HP DK202611050001' });
	assert.equal(r.wrongAccount, false);
	assert.equal(r.result.ignored, 0);
});

const cancelWorld = (status) => (text) => {
	if (/SELECT p\.id, p\.proof_file_id, p\.status FROM tuition_payments/.test(text))
		return [{ id: 'NP202611260001', proof_file_id: 'TF1', status }];
	if (/UPDATE tuition_payments SET hidden_at/.test(text)) return [{ id: 'NP202611260001' }];
	if (/DELETE FROM tuition_payments/.test(text)) return [{ id: 'NP202611260001' }];
	return [];
};

test('H095: gỡ khoản bị từ chối ⇒ xóa mềm (hidden_at), không DELETE, không xóa chứng từ', async () => {
	softDeleted.length = 0;
	handler = cancelWorld('rejected');
	const n = log.length;
	await tuitionService.cancelMine('U_HV', 'NP202611260001');
	assert.equal(since(n, /DELETE FROM tuition_payments/).length, 0);
	const upd = since(n, /UPDATE tuition_payments SET hidden_at/);
	assert.equal(upd.length, 1);
	assert.match(upd[0].text, /status = 'rejected'/);
	assert.deepEqual(softDeleted, []);
});

test('H095 đối chứng: khoản còn chờ duyệt vẫn rút lại được (DELETE chỉ khi còn pending)', async () => {
	softDeleted.length = 0;
	handler = cancelWorld('pending');
	const n = log.length;
	await tuitionService.cancelMine('U_HV', 'NP202611260001');
	const del = since(n, /DELETE FROM tuition_payments/);
	assert.equal(del.length, 1);
	assert.match(del[0].text, /status = 'pending'/);
	assert.deepEqual(softDeleted, ['TF1']);
});

test('H095: danh sách của học viên không hiện khoản đã gỡ; SELECT gỡ bỏ qua khoản đã ẩn', async () => {
	handler = (text) => {
		if (
			/FROM course_enrollments e\s+JOIN courses c/.test(text) &&
			/e\.status = 'approved'/.test(text)
		)
			return [
				{
					enrollment_id: 'DK1',
					enrollment_status: 'approved',
					has_fee_row: 1,
					base_amount: 1000000,
					discount_amount: 0,
					tuition_fee: 1000000,
				},
			];
		if (/FROM tuition_payments p/.test(text) && /p\.hidden_at/.test(text))
			return [
				{ id: 'NP1', enrollment_id: 'DK1', amount: 100, status: 'rejected', hidden_at: new Date() },
				{ id: 'NP2', enrollment_id: 'DK1', amount: 200, status: 'rejected', hidden_at: null },
			];
		return [];
	};
	const out = await tuitionService.listMine('U_HV');
	assert.deepEqual(
		out.items[0].payments.map((p) => p.id),
		['NP2'],
	);
	handler = () => [];
	const n = log.length;
	await assert.rejects(tuitionService.cancelMine('U_HV', 'NP1'), { statusCode: 404 });
	assert.match(since(n, /SELECT p\.id, p\.proof_file_id/)[0].text, /p\.hidden_at IS NULL/);
});
