// Hồi quy hardening H096 / H097 cho hồ sơ giảng viên:
//   H096 một tài khoản chỉ gắn 1 hồ sơ giảng viên — tạo / sửa liên kết tới tài khoản đã gắn
//        hồ sơ khác ⇒ 409 (kèm UNIQUE uq_lecturers_user_id cho trường hợp đua);
//   H097 bật lại GV đã xóa mềm / ngừng hoạt động mà còn phân công / chấm bài cũ cần quyền
//        sửa mọi khóa + quản lý thi (như đổi tài khoản liên kết).
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const state = {
	linkedTo: /** @type {Record<string, string>} */ ({}), // user_id → mã GV đang gắn
	lec: { user_id: 'U_OLD', is_active: false, assignments: 1, graders: 0 },
	uniqueRace: false,
};
const log = install(async (text, inputs) => {
	if (/FROM roles WHERE code IS NOT NULL/.test(text)) return [{ id: 'VT08', code: 'trainee' }];
	if (/SELECT role_id FROM users WHERE id = @uid/.test(text)) return [{ role_id: 'VT02' }];
	if (/SELECT id FROM lecturers WHERE user_id = @uid/.test(text)) {
		const id = state.linkedTo[inputs.uid];
		return id && id !== inputs.except_id ? [{ id }] : [];
	}
	if (/SELECT l\.is_active,/.test(text)) return [state.lec];
	if (/AS assignments/.test(text)) return [state.lec];
	if (/INSERT INTO lecturers/.test(text) && state.uniqueRace) {
		const err = Object.assign(new Error('duplicate key'), {
			code: '23505',
			severity: 'ERROR',
			constraint: 'uq_lecturers_user_id',
		});
		throw err;
	}
	if (/^\s*UPDATE lecturers SET/.test(text)) return [{}];
	if (/FROM lecturers l\s+LEFT JOIN users u ON u\.id = l\.user_id/.test(text))
		return [{ id: 'GV1', full_name: 'Giảng viên A' }];
	return [];
});
require('../../src/modules/events/eventService').broadcast = () => {};
require('../../src/modules/persons/personService').syncPerson = async () => null;
const lecturerService = require('../../src/modules/training/lecturers/lecturerService');

const actor = (perms, scopes = {}) => ({
	id: 'U_ACTOR',
	permissions: new Set(perms),
	permissionScopes: new Map(Object.entries(scopes)),
});
const lecturersOnly = actor(['lecturers:update']);
const fullAuthority = actor(['lecturers:update', 'courses:update', 'exams:manage'], {
	'courses:update': 'all',
});
const wrote = (from, re) => log.slice(from).some((q) => re.test(q.text));

test.beforeEach(() => {
	state.linkedTo = {};
	state.lec = { user_id: 'U_OLD', is_active: false, assignments: 1, graders: 0 };
	state.uniqueRace = false;
});

test('H096: tạo GV gắn tài khoản đã liên kết GV khác ⇒ 409, không INSERT', async () => {
	state.linkedTo.U1 = 'GV_CU';
	const from = log.length;
	await assert.rejects(
		lecturerService.create({ user_id: 'U1', full_name: 'B' }, 'U_ACTOR'),
		(e) => e.statusCode === 409 && /GV_CU/.test(e.message),
	);
	assert.equal(wrote(from, /INSERT INTO lecturers/), false);
});

test('H096: sửa user_id sang tài khoản đã gắn GV khác ⇒ 409; gắn lại chính tài khoản của mình thì được', async () => {
	state.lec.is_active = true;
	state.linkedTo.U1 = 'GV_KHAC';
	const from = log.length;
	await assert.rejects(
		lecturerService.update('GV1', { user_id: 'U1' }, 'U_ACTOR', { actor: fullAuthority }),
		{ statusCode: 409 },
	);
	assert.equal(wrote(from, /^\s*UPDATE lecturers SET/), false);
	state.linkedTo.U_OLD = 'GV1';
	assert.ok(
		await lecturerService.update('GV1', { user_id: 'U_OLD' }, 'U_ACTOR', { actor: lecturersOnly }),
	);
});

test('H096: hai yêu cầu cùng lúc — UNIQUE uq_lecturers_user_id ⇒ 409 thay vì lỗi 500', async () => {
	state.uniqueRace = true;
	await assert.rejects(lecturerService.create({ user_id: 'U2', full_name: 'C' }, 'U_ACTOR'), {
		statusCode: 409,
	});
});

test('H097: bật lại GV ngừng hoạt động còn phân công cũ chỉ với lecturers:update ⇒ 403, không ghi', async () => {
	const from = log.length;
	await assert.rejects(
		lecturerService.update('GV1', { is_active: true }, 'U_ACTOR', { actor: lecturersOnly }),
		{ statusCode: 403 },
	);
	assert.equal(wrote(from, /^\s*UPDATE lecturers SET/), false);
	// còn quyền chấm đề (exam_paper_graders) cũng vậy
	state.lec = { user_id: 'U_OLD', is_active: false, assignments: 0, graders: 2 };
	await assert.rejects(
		lecturerService.update('GV1', { is_active: true }, 'U_ACTOR', { actor: lecturersOnly }),
		{ statusCode: 403 },
	);
});

test('H097 đối chứng: đủ quyền khóa học thì bật lại được; GV không còn phân công hoặc đang hoạt động thì lecturers:update là đủ', async () => {
	assert.ok(
		await lecturerService.update('GV1', { is_active: true }, 'U_ACTOR', { actor: fullAuthority }),
	);
	state.lec = { user_id: 'U_OLD', is_active: false, assignments: 0, graders: 0 };
	assert.ok(
		await lecturerService.update('GV1', { is_active: true }, 'U_ACTOR', { actor: lecturersOnly }),
	);
	state.lec = { user_id: 'U_OLD', is_active: true, assignments: 5, graders: 1 };
	assert.ok(
		await lecturerService.update('GV1', { is_active: true, full_name: 'A' }, 'U_ACTOR', {
			actor: lecturersOnly,
		}),
	);
	// ngừng hoạt động (chỉ bớt quyền) không cần kiểm
	state.lec = { user_id: 'U_OLD', is_active: true, assignments: 5, graders: 1 };
	assert.ok(
		await lecturerService.update('GV1', { is_active: false }, 'U_ACTOR', { actor: lecturersOnly }),
	);
});

test('H096: migration gỡ liên kết hồ sơ ngừng hoạt động trùng, dừng khi còn trùng hồ sơ đang hoạt động', () => {
	const fs = require('node:fs');
	const path = require('node:path');
	const sqlText = fs.readFileSync(
		path.join(__dirname, '../../database/migrations/2027-02-08_unique_tai_khoan_giang_vien.sql'),
		'utf8',
	);
	assert.match(sqlText, /SET user_id = NULL[\s\S]*l\.is_active = false/);
	assert.match(sqlText, /RAISE EXCEPTION/);
	assert.match(
		sqlText,
		/CREATE UNIQUE INDEX IF NOT EXISTS uq_lecturers_user_id\s+ON lecturers \(user_id\) WHERE user_id IS NOT NULL/,
	);
});
