// Cổng cá nhân không còn hồ sơ học viên đã xóa (ẩn): xóa hồ sơ chỉ khóa tài khoản học viên riêng,
// nhân viên nội viện gắn qua staff_user_id vẫn đăng nhập bằng tài khoản nhân viên — trước đây vẫn
// thấy khóa học, điểm, lịch, học phí và tự điểm danh / thi online trên hồ sơ đã xóa. Ghi danh lại
// nhân viên đó tạo hồ sơ mới thay vì ghi vào hồ sơ đã xóa (mà cổng không còn thấy).
//
// CSDL giả: hồ sơ HV_DEL (staff_user_id = NV1) ĐÃ ẨN. Câu truy vấn hồ sơ học viên có lọc
// `hidden_at IS NULL` thì không thấy dòng nào (như PostgreSQL), không lọc thì thấy.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');
const db = require('../../src/config/db');

const hiddenFiltered = (text) => /\bhidden_at IS NULL/.test(text);
const ENROLLED = {
	id: 'KH1',
	name: 'Khóa A',
	status: 'ongoing',
	enrollment_id: 'DK1',
	enrollment_status: 'approved',
};
install(async (text) => {
	if (/FROM course_enrollments e\s+JOIN trainees t/.test(text))
		return hiddenFiltered(text) ? [] : [ENROLLED];
	if (/SELECT id FROM trainees WHERE staff_user_id = @uid/.test(text))
		return hiddenFiltered(text) ? [] : [{ id: 'HV_DEL' }];
	if (/FROM courses/.test(text) && /WHERE c?\.?id = @id/.test(text))
		return [{ id: 'KH1', name: 'Khóa A', status: 'ongoing' }];
	if (/FROM users WHERE id = @uid/.test(text))
		return [{ id: 'NV1', full_name: 'Nhân Viên', email: null, department_id: 'K1' }];
	return [];
});
db.queryAll = async (req, statements) => {
	const out = [];
	for (const s of statements) out.push((await req.query(s)).recordset);
	return out;
};

const { TRAINEE_OF_USER_SQL } = require('../../src/modules/training/trainees/traineeOfUser');
const portalService = require('../../src/modules/portal/portalService');
const traineeService = require('../../src/modules/training/trainees/traineeService');
const enrollmentService = require('../../src/modules/training/courses/courseEnrollmentService');

test('TRAINEE_OF_USER_SQL: chỉ hồ sơ chưa bị xóa', () => {
	assert.match(TRAINEE_OF_USER_SQL('t'), /t\.hidden_at IS NULL/);
	assert.match(TRAINEE_OF_USER_SQL('x', '@user_id'), /x\.staff_user_id = @user_id/);
});

test('cổng cá nhân: khóa học của hồ sơ đã xóa không còn hiện', async () => {
	const r = await portalService.getMyTraining({ id: 'NV1' });
	assert.deepEqual(r.enrolled, []);
});

test('ghi danh lại nhân viên có hồ sơ đã xóa ⇒ tạo hồ sơ mới, không ghi vào hồ sơ đã xóa', async () => {
	const orig = traineeService.create;
	let created = 0;
	traineeService.create = async () => {
		created++;
		throw new Error('STOP_AFTER_CREATE');
	};
	try {
		await assert.rejects(
			enrollmentService.registerStaff('KH1', 'NV1', 'U_ADMIN', { bypassWindow: true }),
			/STOP_AFTER_CREATE/,
		);
		assert.equal(created, 1);
	} finally {
		traineeService.create = orig;
	}
});
