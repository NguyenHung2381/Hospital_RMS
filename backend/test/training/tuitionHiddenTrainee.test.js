// Học phí "của tôi" (cổng học viên) không còn hồ sơ học viên đã xóa (ẩn): xóa hồ sơ chỉ khóa tài
// khoản học viên riêng, nhân viên nội viện gắn qua staff_user_id vẫn đăng nhập bằng tài khoản nhân
// viên — trước đây vẫn xem học phí, tải phiếu thu, báo / hủy khoản nộp của hồ sơ đã xóa. Phía phòng
// Đào tạo (phiếu thu theo khóa) vẫn thấy đủ.
//
// CSDL giả: hồ sơ HV_DEL (staff_user_id = NV1) ĐÃ ẨN. Câu truy vấn có lọc `t.hidden_at IS NULL`
// thì không thấy dòng nào (đúng như PostgreSQL), không lọc thì thấy.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const ENROLL = {
	enrollment_id: 'DK1',
	enrollment_status: 'approved',
	trainee_id: 'HV_DEL',
	course_id: 'KH1',
	course_name: 'Khóa A',
	trainee_name: 'Người Đã Xóa',
	has_fee_row: 0,
	tuition_fee: 2000000,
};
const PAYMENT = {
	id: 'NP1',
	enrollment_id: 'DK1',
	amount: 2000000,
	method: 'transfer',
	status: 'pending',
	paid_date: '2026-11-20',
	receipt_no: 'BL1',
	trainee_name: 'Người Đã Xóa',
	course_name: 'Khóa A',
};
const hiddenFiltered = (text) => /\bt\.hidden_at IS NULL/.test(text);
install(async (text) => {
	const ofTrainee =
		/JOIN trainees t/.test(text) &&
		/(FROM course_enrollments e|FROM tuition_payments p)/.test(text);
	if (!ofTrainee || hiddenFiltered(text)) return [];
	if (/FROM tuition_payments p/.test(text)) return [PAYMENT];
	return [ENROLL];
});
const tuitionService = require('../../src/modules/training/tuition/tuitionService');

test('học phí của tôi: hồ sơ học viên đã xóa không còn trong danh sách', async () => {
	const { items } = await tuitionService.listMine('NV1');
	assert.deepEqual(items, []);
});

test('phiếu thu của tôi: hồ sơ học viên đã xóa ⇒ 404', async () => {
	await assert.rejects(tuitionService.receiptData('NP1', { userId: 'NV1' }), { statusCode: 404 });
});

test('báo đã chuyển khoản cho hồ sơ đã xóa ⇒ 404, không ghi gì', async () => {
	await assert.rejects(
		tuitionService.submitMine(
			'NV1',
			'DK1',
			{ amount: 1000, paid_date: '2026-11-20', method: 'transfer' },
			{ originalname: 'chung-tu.png', path: '/nonexistent/x.png' },
		),
		{ statusCode: 404 },
	);
});

test('hủy khoản nộp của hồ sơ đã xóa ⇒ không thấy khoản nộp', async () => {
	await assert.rejects(tuitionService.cancelMine('NV1', 'NP1'), (e) => e.statusCode === 404);
});

test('đối chứng: phòng Đào tạo vẫn in được phiếu thu theo khóa của hồ sơ đã xóa', async () => {
	const r = await tuitionService.receiptData('NP1', { courseId: 'KH1' });
	assert.equal(r.id, 'NP1');
});
