// Tự đăng ký khóa học ở cổng học viên (POST /me/courses/:id/register) bằng tài khoản học viên
// ngoại viện (trainees.user_id): ghi danh vào CHÍNH hồ sơ đó. Trước đây mọi tài khoản đi qua
// registerStaff (chỉ tìm hồ sơ theo staff_user_id) ⇒ mỗi lần đăng ký lại tạo 1 hồ sơ trùng gắn cờ
// "Là nhân viên bệnh viện", không CCCD. Tài khoản nhân viên vẫn đi registerStaff như cũ.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

// uid → { is_trainee_account, trainee_id, is_active } — dòng câu "tài khoản + hồ sơ của tôi" trả về
const ACCOUNTS = {
	HV_ACC: { is_trainee_account: 1, trainee_id: 'HV1', is_active: true },
	HV_OFF: { is_trainee_account: 1, trainee_id: 'HV2', is_active: false },
	HV_ORPHAN: { is_trainee_account: 1, trainee_id: null, is_active: null },
	NV1: { is_trainee_account: 0, trainee_id: null, is_active: null },
};
install(async (text, inputs) => {
	if (/FROM courses WHERE id = @id AND is_public_registration/.test(text)) return [{ ok: 1 }];
	if (/LEFT JOIN trainees t ON t\.user_id = u\.id AND t\.hidden_at IS NULL/.test(text)) {
		return ACCOUNTS[inputs.uid] ? [ACCOUNTS[inputs.uid]] : [];
	}
	return [];
});

const portalService = require('../../src/modules/portal/portalService');
const enrollmentService = require('../../src/modules/training/courses/courseEnrollmentService');

const spy = () => {
	const calls = { trainee: [], staff: [] };
	const orig = {
		registerTrainee: enrollmentService.registerTrainee,
		registerStaff: enrollmentService.registerStaff,
	};
	enrollmentService.registerTrainee = async (...a) => {
		calls.trainee.push(a);
		return { id: 'DK_T' };
	};
	enrollmentService.registerStaff = async (...a) => {
		calls.staff.push(a);
		return { id: 'DK_S' };
	};
	return { calls, restore: () => Object.assign(enrollmentService, orig) };
};

test('tài khoản học viên ngoại viện ⇒ ghi danh vào chính hồ sơ của mình, không qua registerStaff', async () => {
	const s = spy();
	try {
		const r = await portalService.registerCourse('KH1', { id: 'HV_ACC' }, 'CT1');
		assert.equal(r.id, 'DK_T');
		assert.deepEqual(s.calls.trainee, [['KH1', 'HV1', 'HV_ACC', { programId: 'CT1' }]]);
		assert.equal(s.calls.staff.length, 0);
	} finally {
		s.restore();
	}
});

test('hồ sơ học viên đang ngừng hoạt động ⇒ 403, không ghi danh', async () => {
	const s = spy();
	try {
		await assert.rejects(portalService.registerCourse('KH1', { id: 'HV_OFF' }), (err) => {
			assert.equal(err.statusCode, 403);
			return true;
		});
		assert.equal(s.calls.trainee.length + s.calls.staff.length, 0);
	} finally {
		s.restore();
	}
});

test('tài khoản học viên không còn hồ sơ (đã xóa / gộp) ⇒ 403, không tạo hồ sơ nhân viên trùng', async () => {
	const s = spy();
	try {
		await assert.rejects(portalService.registerCourse('KH1', { id: 'HV_ORPHAN' }), (err) => {
			assert.equal(err.statusCode, 403);
			return true;
		});
		assert.equal(s.calls.trainee.length + s.calls.staff.length, 0);
	} finally {
		s.restore();
	}
});

test('tài khoản nhân viên ⇒ vẫn đi registerStaff như cũ', async () => {
	const s = spy();
	try {
		const r = await portalService.registerCourse('KH1', { id: 'NV1' }, null);
		assert.equal(r.id, 'DK_S');
		assert.deepEqual(s.calls.staff, [['KH1', 'NV1', 'NV1', { programId: null }]]);
		assert.equal(s.calls.trainee.length, 0);
	} finally {
		s.restore();
	}
});
