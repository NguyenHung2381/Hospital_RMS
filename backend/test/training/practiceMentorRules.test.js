// Chọn người hướng dẫn (NHD) cho vòng thực hành GPHN — enrollmentRotationService với CSDL giả:
// chặn NHD ngoài danh sách đủ điều kiện và NHD đã kèm đủ học viên cùng lúc; "Làm mới" bản chụp
// của chính NHD đang gán không bị chặn; gợi ý NHD kèm lý do không chọn được.
// Kèm job nhắc chuyển khoa (practiceReminderService): ai nhận, báo 1 lần.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

require('../../src/modules/events/eventService').broadcast = () => {};

const state = {
	settings: [],
	rotation: null, // vòng đang sửa (SELECT ... FROM enrollment_rotations r ... WHERE r.id = @id)
	candidate: null, // NHD được chọn (users + CCHN)
	busy: [], // vòng khác của NHD (mentorBusy)
	mentors: [], // staffLicenseService.getMentors
	eligibleCount: 3,
	due: [],
	later: [],
	markOnce: new Set(),
};

const log = install(async (text, inputs) => {
	// Bản chụp NHD lúc ghi (mentorSnapshot)
	if (/WHERE u.id = @uid/.test(text))
		return [{ id: inputs.uid, full_name: 'NHD', staff_number: 9 }];
	if (/LEFT JOIN users u ON u.id = @uid/.test(text))
		return state.rotation ? [{ ...state.rotation, ...state.candidate }] : [];
	if (
		/SELECT enrollment_id, department_id, start_date, end_date FROM enrollment_rotations/.test(text)
	)
		return state.rotation ? [state.rotation] : [];
	if (/SELECT o.mentor_user_id, o.enrollment_id/.test(text)) return state.busy;
	if (/FROM users u\s+LEFT JOIN staff_practice_licenses sl/.test(text)) return state.mentors;
	if (/COUNT\(\*\) AS n FROM staff_practice_licenses/.test(text))
		return [{ n: state.eligibleCount }];
	if (/INSERT INTO job_execution_log/.test(text)) {
		if (state.markOnce.has(inputs.dedupe_key)) {
			const err = new Error('trùng');
			// @ts-ignore — lỗi trùng khoá của driver pg (code + severity)
			Object.assign(err, { code: '23505', severity: 'ERROR' });
			throw err;
		}
		state.markOnce.add(inputs.dedupe_key);
		return [];
	}
	if (/r.start_date <= @today AND r.end_date >= @today AND r.end_date <= @until/.test(text))
		return state.due;
	if (/r.result = 'pending' AND r.start_date > @today/.test(text)) return state.later;
	if (/^UPDATE enrollment_rotations SET/.test(text.trim())) return [{}];
	return [];
});

// Cấu hình đọc thẳng từ state (bỏ cache 15 giây của systemSettingService)
const systemSettingService = require('../../src/modules/settings/systemSettingService');
systemSettingService.getValue = async (key, fallback) =>
	state.settings.find((x) => x.setting_key === key)?.value ?? fallback;
const notificationService = require('../../src/modules/notifications/notificationService');
const sent = [];
notificationService.pushWithEmail = async (type, title, userIds, opts) => {
	sent.push({ type, title, userIds, ...opts });
};
const permissionService = require('../../src/modules/access/permissionService');
permissionService.findActiveUserIdsWhere = async () => ['PDT1'];

const rotationService = require('../../src/modules/training/courses/enrollmentRotationService');
const reminder = require('../../src/modules/training/courses/practiceReminderService');

const ROT = {
	enrollment_id: 'E1',
	mentor_user_id: null,
	department_id: 'K1',
	start_date: new Date('2026-07-01T00:00:00Z'),
	end_date: new Date('2026-07-31T00:00:00Z'),
};
const busyOf = (n) =>
	Array.from({ length: n }, (_, i) => ({
		mentor_user_id: 'U9',
		enrollment_id: `X${i}`,
		start_date: new Date('2026-07-01T00:00:00Z'),
		end_date: new Date('2026-07-31T00:00:00Z'),
	}));
const updated = () => log.some((l) => /^UPDATE enrollment_rotations SET/.test(l.text.trim()));

test('chọn NHD ngoài danh sách đủ điều kiện ⇒ 409 (mặc định bật); tắt cấu hình thì chọn được', async () => {
	state.rotation = ROT;
	state.candidate = { full_name: 'Bác sĩ A', mentor_eligible: false };
	state.busy = [];
	state.settings = [];
	log.length = 0;
	await assert.rejects(rotationService.update('VR1', { mentor_user_id: 'U9' }, 'ADMIN'), (err) => {
		assert.equal(err.statusCode, 409);
		assert.match(err.message, /Bác sĩ A chưa có trong danh sách người hướng dẫn đủ điều kiện/);
		return true;
	});
	assert.ok(!updated(), 'không ghi gì');

	state.settings = [{ setting_key: 'PRACTICE_MENTOR_ELIGIBLE_ONLY', value: 'false' }];
	log.length = 0;
	await rotationService.update('VR1', { mentor_user_id: 'U9' }, 'ADMIN');
	assert.ok(updated());
});

test('NHD đã kèm đủ 5 học viên cùng lúc trong khoảng ngày của vòng ⇒ 409; 4 học viên thì được', async () => {
	state.settings = [];
	state.rotation = ROT;
	state.candidate = { full_name: 'Bác sĩ B', mentor_eligible: true };
	state.busy = busyOf(5);
	log.length = 0;
	await assert.rejects(rotationService.update('VR1', { mentor_user_id: 'U9' }, 'ADMIN'), (err) => {
		assert.equal(err.statusCode, 409);
		assert.match(
			err.message,
			/Bác sĩ B đang hướng dẫn 5 học viên cùng lúc trong 01\/07\/2026–31\/07\/2026 \(tối đa 5\)/,
		);
		return true;
	});
	assert.ok(!updated());
	// Hồ sơ đang sửa không tính vào tải (mentorBusy loại @except)
	const busyQuery = log.find((l) => /SELECT o.mentor_user_id, o.enrollment_id/.test(l.text));
	assert.equal(busyQuery.inputs.except, 'E1');

	state.busy = busyOf(4);
	log.length = 0;
	await rotationService.update('VR1', { mentor_user_id: 'U9' }, 'ADMIN');
	assert.ok(updated());
});

test('"Làm mới" bản chụp của chính NHD đang gán: không chặn dù đã quá tải / ngoài danh sách', async () => {
	state.rotation = { ...ROT, mentor_user_id: 'U9' };
	state.candidate = { full_name: 'Bác sĩ C', mentor_eligible: false };
	state.busy = busyOf(9);
	log.length = 0;
	await rotationService.update('VR1', { mentor_user_id: 'U9' }, 'ADMIN');
	assert.ok(updated());
});

test('gợi ý NHD: số học viên đang kèm, lý do không chọn được, người chọn được lên trước', async () => {
	state.rotation = ROT;
	state.settings = [{ setting_key: 'PRACTICE_MENTOR_MAX_TRAINEES', value: '2' }];
	state.mentors = [
		{ user_id: 'U1', full_name: 'Ngoài danh sách', mentor_eligible: false },
		{ user_id: 'U9', full_name: 'Đã đủ', mentor_eligible: true },
		{ user_id: 'U3', full_name: 'Còn chỗ', mentor_eligible: true },
	];
	state.busy = busyOf(2);
	const out = await rotationService.mentorOptions('VR1', { search: '' });
	assert.equal(out.max_mentor_load, 2);
	assert.equal(out.eligible_only, true);
	assert.equal(out.eligible_total, 3);
	assert.deepEqual(
		out.rows.map((r) => [r.user_id, r.load, r.blocked]),
		[
			['U3', 0, null],
			['U1', 0, 'Chưa có trong danh sách NHD đủ điều kiện'],
			['U9', 2, 'Đã kèm đủ 2 học viên cùng lúc'],
		],
	);
	// Chưa gõ tìm ⇒ gợi ý nhân sự của khoa vòng
	const q = log.findLast((l) => /FROM users u\s+LEFT JOIN staff_practice_licenses sl/.test(l.text));
	assert.equal(q.inputs.department_id, 'K1');
});

test('nhắc chuyển khoa: khoa mới + NHD mới, học viên, NHD hiện tại, phòng Đào tạo; mỗi vòng báo 1 lần', async () => {
	state.settings = [];
	// Hôm nay ⇒ vòng kết thúc đúng hôm nay luôn tới ngày báo trước
	const { todayKeyVN } = require('../../src/utils/vnDate');
	const today = todayKeyVN();
	const plus = (n) => {
		const d = new Date(`${today}T00:00:00Z`);
		d.setUTCDate(d.getUTCDate() + n);
		return d;
	};
	state.due = [
		{
			id: 'VR1',
			enrollment_id: 'E1',
			department_name: 'Khoa Cấp Cứu',
			end_date: plus(0),
			mentor_user_id: 'NHD_CU',
			practice_code: '424.BS',
			trainee_name: 'Học Viên A',
			trainee_user_id: 'HV_A',
		},
		{
			id: 'VR9',
			enrollment_id: 'E2',
			department_name: 'Nhi',
			end_date: plus(0),
			mentor_user_id: null,
			practice_code: null,
			trainee_name: 'Học Viên B',
			trainee_user_id: null,
		},
	];
	state.later = [
		{
			id: 'VR2',
			enrollment_id: 'E1',
			start_date: plus(1),
			end_date: plus(60),
			department_name: 'Khoa Phụ Sản',
			current_department_name: 'Khoa Phụ Sản',
			mentor_user_id: 'NHD_MOI',
			mentor_name: 'Bác sĩ Mới',
			head_user_id: 'TRUONG_KHOA',
		},
	];
	sent.length = 0;
	assert.equal(await reminder.run(), 2);
	const byTitle = (re) => sent.find((s) => re.test(s.title));
	const toDept = byTitle(/^Học viên Học Viên A \(424\.BS\) chuyển đến Khoa Phụ Sản/);
	assert.deepEqual(toDept.userIds.sort(), ['NHD_MOI', 'TRUONG_KHOA']);
	assert.equal(toDept.refType, 'practice_record');
	assert.equal(toDept.refId, 'E1');
	assert.equal(toDept.mailEvent, 'PRACTICE_ROTATION');
	assert.deepEqual(byTitle(/^Bạn sẽ chuyển sang Khoa Phụ Sản/).userIds, ['HV_A']);
	assert.deepEqual(byTitle(/kết thúc vòng tại Khoa Cấp Cứu/).userIds, ['NHD_CU']);
	// Học viên B hết vòng ⇒ kết thúc khóa; chưa có tài khoản / NHD thì không ai nhận lẻ
	assert.ok(!sent.some((s) => s.userIds.includes(null)));
	const summary = byTitle(
		/^Thực hành GPHN: 1 học viên sắp chuyển khoa, 1 học viên sắp kết thúc khóa/,
	);
	assert.deepEqual(summary.userIds, ['PDT1']);
	assert.match(summary.message, /Khoa Cấp Cứu → Khoa Phụ Sản/);
	assert.match(summary.message, /Học Viên B: kết thúc khóa/);

	// Chạy lại trong ngày (restart / nhiều worker): không báo trùng
	sent.length = 0;
	assert.equal(await reminder.run(), 0);
	assert.equal(sent.length, 0);
});

test('deptLabel: giữ tên có sẵn Khoa / Trung tâm, thêm "khoa" khi danh mục ghi tắt', () => {
	assert.equal(reminder.deptLabel('Khoa Phụ Sản'), 'Khoa Phụ Sản');
	assert.equal(reminder.deptLabel('Trung tâm Đột quỵ'), 'Trung tâm Đột quỵ');
	assert.equal(reminder.deptLabel('Cấp cứu'), 'khoa Cấp cứu');
});
