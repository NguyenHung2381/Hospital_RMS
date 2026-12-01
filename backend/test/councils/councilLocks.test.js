// Hardening H5 — hội đồng:
//   H046: đánh giá tiến độ bị khóa khi chủ tịch đã chốt kết luận hoặc hội đồng 'finalized';
//         kết luận bị khóa khi hội đồng 'finalized'.
//   H047: server chặn tài khoản dùng chung của khoa (dept_head) và tài khoản đã khóa khi xếp
//         ghế hội đồng (thêm / sửa ghế, ghế thay thế theo đề tài, nhập Excel / xếp tự động).
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const state = {
	councilStatus: 'draft',
	conclusion: null,
	roles: ['reviewer1'],
	users: {},
};
const log = install(async (text, inputs) => {
	if (/FROM roles WHERE code IS NOT NULL/.test(text)) return [{ id: 'VT_DEPT', code: 'dept_head' }];
	// ghế của người dùng với đề tài
	if (/SELECT role FROM \(/.test(text)) return state.roles.map((role) => ({ role }));
	if (/SELECT c\.status AS council_status/.test(text))
		return [{ council_status: state.councilStatus, conclusion: state.conclusion }];
	if (/FROM users WHERE id = @seat_user_id/.test(text)) {
		const u = state.users[inputs.seat_user_id];
		return u
			? [
					{
						full_name: u.full_name,
						is_active: u.is_active,
						is_shared: u.role_id === 'VT_DEPT' ? 1 : 0,
					},
				]
			: [];
	}
	if (/SELECT 1 AS x FROM topics WHERE id = @topic_id AND council_id/.test(text)) return [{ x: 1 }];
	if (/SELECT @new_id AS id/.test(text)) return [{ id: 'HD1_TV1' }];
	return [];
});
require('../../src/modules/events/eventService').broadcast = () => {};
const progress = require('../../src/modules/councils/councilProgressService');
const councilService = require('../../src/modules/councils/councilService');
const assignment = require('../../src/modules/councils/councilAssignmentService');

const writes = (from, re) => log.slice(from).filter((e) => re.test(e.text));
const REVIEW_WRITE = /(UPDATE|INSERT INTO) council_progress_reviews/;
const RESULT_WRITE = /(UPDATE|INSERT INTO) council_topic_results/;

const reset = (over = {}) =>
	Object.assign(state, { councilStatus: 'draft', conclusion: null, roles: ['reviewer1'] }, over);

test('H046: chủ tịch đã chốt kết luận ⇒ ghế không sửa đánh giá tiến độ được nữa (409, không ghi)', async () => {
	reset({ conclusion: 'pass' });
	const from = log.length;
	await assert.rejects(progress.upsertReview('DT1', 'U1', { rating: 'behind' }), {
		statusCode: 409,
		code: 'COUNCIL_CONCLUDED',
	});
	assert.equal(writes(from, REVIEW_WRITE).length, 0);
	// kiểm có khoá dòng đề tài, trong cùng transaction với câu ghi
	assert.match(writes(from, /council_status/)[0].text, /FOR UPDATE OF t/);
});

test('H046: hội đồng đã finalized ⇒ không sửa đánh giá, không sửa kết luận', async () => {
	reset({ councilStatus: 'finalized' });
	let from = log.length;
	await assert.rejects(progress.upsertReview('DT1', 'U1', { rating: 'on_track' }), {
		statusCode: 409,
		code: 'COUNCIL_FINALIZED',
	});
	assert.equal(writes(from, REVIEW_WRITE).length, 0);

	reset({ councilStatus: 'finalized', roles: ['chairman'] });
	from = log.length;
	await assert.rejects(progress.upsertResult('DT1', 'U_CT', { conclusion: 'fail' }), {
		statusCode: 409,
		code: 'COUNCIL_FINALIZED',
	});
	assert.equal(writes(from, RESULT_WRITE).length, 0);
});

test('H046 (đối chứng): chưa chốt ⇒ ghế lưu đánh giá; chủ tịch sửa kết luận khi hội đồng chưa finalized', async () => {
	reset();
	let from = log.length;
	await progress.upsertReview('DT1', 'U1', { rating: 'on_track', progress_percent: 50 });
	assert.ok(writes(from, REVIEW_WRITE).length >= 1);

	reset({ conclusion: 'pass', roles: ['chairman'] });
	from = log.length;
	await progress.upsertResult('DT1', 'U_CT', { conclusion: 'revise' });
	assert.ok(writes(from, RESULT_WRITE).length >= 1);
});

test('H046: getMyProgress trả trạng thái hội đồng để giao diện khóa form', async () => {
	const from = log.length;
	await progress.getMyProgress('U1').catch(() => {});
	assert.match(log.slice(from)[0].text, /c\.status AS council_status/);
});

// ─── H047 ────────────────────────────────────────────────────────────────────
state.users = {
	U_OK: { full_name: 'Nguyễn Văn A', is_active: true, role_id: 'VT_STAFF' },
	U_DEPT: { full_name: 'Khoa Nội (dùng chung)', is_active: true, role_id: 'VT_DEPT' },
	U_LOCKED: { full_name: 'Trần Thị B', is_active: false, role_id: 'VT_STAFF' },
};
const SEAT_WRITE = /INSERT INTO council_members|UPDATE council_members|council_seat_substitutes/;

for (const [uid, code] of [
	['U_DEPT', 'COUNCIL_SEAT_SHARED_ACCOUNT'],
	['U_LOCKED', 'COUNCIL_SEAT_INACTIVE_ACCOUNT'],
]) {
	test(`H047: ${uid} ⇒ không thêm ghế, không đổi người ngồi ghế, không đặt ghế thay thế`, async () => {
		let from = log.length;
		await assert.rejects(
			councilService.addMember('HD1', { user_id: uid, role: 'reviewer1' }, 'ADMIN'),
			{ statusCode: 400, code },
		);
		assert.equal(writes(from, SEAT_WRITE).length, 0);

		from = log.length;
		await assert.rejects(councilService.updateMember('HD1', 'HD1_TV1', { user_id: uid }, 'ADMIN'), {
			statusCode: 400,
			code,
		});
		assert.equal(writes(from, SEAT_WRITE).length, 0);

		from = log.length;
		await assert.rejects(assignment.setSeatSubstitute('HD1', 'DT1', 'reviewer1', uid, 'ADMIN'), {
			statusCode: 400,
			code,
		});
		assert.equal(writes(from, SEAT_WRITE).length, 0);
	});
}

test('H047: user_id không tồn tại ⇒ 400', async () => {
	await assert.rejects(
		councilService.addMember('HD1', { user_id: 'U_NONE', role: 'chairman' }, 'ADMIN'),
		{ statusCode: 400 },
	);
});

test('H047 (đối chứng): tài khoản cá nhân đang hoạt động / người ngoài viện ⇒ xếp ghế bình thường', async () => {
	let from = log.length;
	await councilService.addMember('HD1', { user_id: 'U_OK', role: 'reviewer1' }, 'ADMIN');
	assert.equal(writes(from, /INSERT INTO council_members/).length, 1);

	from = log.length;
	await councilService.addMember(
		'HD1',
		{ external_reviewer_id: 'NN1', role: 'reviewer2' },
		'ADMIN',
	);
	assert.equal(writes(from, /INSERT INTO council_members/).length, 1);
	assert.equal(writes(from, /seat_user_id/).length, 0, 'ghế ngoài viện không tra tài khoản');

	from = log.length;
	await assignment.setSeatSubstitute('HD1', 'DT1', 'reviewer1', 'U_OK', 'ADMIN');
	assert.equal(writes(from, /council_seat_substitutes/).length >= 1, true);
});
