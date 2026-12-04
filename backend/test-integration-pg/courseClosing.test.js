// Chốt sổ khoá học (2027-03-01_chot_so_khoa_hoc.sql + courseClosingService) — trên PostgreSQL
// THẬT, trong transaction rồi ROLLBACK: chỉ chốt khoá đã kết thúc; đã chốt thì trigger chặn ghi
// điểm, xoá ghi danh, xoá khoá, đổi trạng thái; mở lại sổ cần lý do, ghi nhật ký.
//
//   npm run test:pg
//
// Kết nối: như adapter.test.js (PG_TEST_HOST / PORT / DATABASE / USER / PASSWORD).
const test = require('node:test');
const assert = require('node:assert/strict');

Object.assign(process.env, {
	DB_SERVER: process.env.PG_TEST_HOST || '127.0.0.1',
	DB_PORT: process.env.PG_TEST_PORT || '5432',
	DB_DATABASE: process.env.PG_TEST_DATABASE || 'rms_hospital',
	DB_USER: process.env.PG_TEST_USER || 'rms_app',
	DB_PASSWORD: process.env.PG_TEST_PASSWORD || '',
	DB_ENCRYPT: 'false',
});

const db = require('../src/config/db');
const { isCourseClosed } = require('../src/utils/dbErrors');

test('chốt sổ khoá học: chặn ghi khi đã chốt, mở lại cần lý do (rollback)', async (t) => {
	const { sql } = db;
	const pool = await db.getPool();
	const tx = new sql.Transaction(pool);
	await tx.begin();
	const real = {
		getPool: db.getPool,
		withTransaction: db.withTransaction,
		withActorTransaction: db.withActorTransaction,
	};
	db.getPool = async () => ({ request: () => new sql.Request(tx) });
	db.withTransaction = async (fn) => fn(tx);
	db.withActorTransaction = async (_actor, fn) => fn(tx);
	t.after(async () => {
		Object.assign(db, real);
		await tx.rollback();
		await pool.close();
	});
	require('../src/modules/events/eventService').broadcast = () => {};
	const closing = require('../src/modules/training/courses/courseClosingService');
	const gradebook = require('../src/modules/training/courses/gradebookService');

	const q = (text) => new sql.Request(tx).query(text);
	// Lỗi trong transaction PG huỷ cả transaction ⇒ bọc SAVEPOINT để chạy tiếp
	const fails = async (text) => {
		await q('SAVEPOINT s');
		try {
			await q(text);
		} catch (err) {
			await q('ROLLBACK TO SAVEPOINT s');
			return err;
		}
		await q('RELEASE SAVEPOINT s');
		return null;
	};

	const C = 'KH209912310001';
	const E = 'DK209912310001';
	await q(`INSERT INTO trainees (id, full_name) VALUES ('HV20999901', 'Học viên thử chốt sổ')`);
	// courses.status chỉ lưu 'draft' / 'cancelled'; "đã kết thúc" suy từ end_date
	await q(`INSERT INTO courses (id, name, status, end_date)
	         VALUES ('${C}', 'Khoá thử chốt sổ', 'draft', CURRENT_DATE + 3)`);
	await q(`INSERT INTO course_enrollments (id, course_id, trainee_id, status)
	         VALUES ('${E}', '${C}', 'HV20999901', 'approved')`);
	await q(`INSERT INTO grades (id, enrollment_id, score) VALUES ('KQ209912310001', '${E}', 7)`);

	// Chưa kết thúc ⇒ không chốt được
	await assert.rejects(closing.close(C, null), (e) => e.statusCode === 409);
	await q(`UPDATE courses SET end_date = CURRENT_DATE - 3 WHERE id = '${C}'`);
	await closing.close(C, null);
	await assert.rejects(closing.close(C, null), /đã chốt sổ/);

	// Đã chốt: ghi điểm / thêm điểm / xoá ghi danh / xoá khoá đều bị chặn (RMS01)
	for (const text of [
		`UPDATE grades SET score = 9 WHERE id = 'KQ209912310001'`,
		`INSERT INTO grades (id, enrollment_id, score) VALUES ('KQ209912310002', '${E}', 5)`,
		`DELETE FROM course_enrollments WHERE id = '${E}'`,
		`DELETE FROM courses WHERE id = '${C}'`,
	]) {
		const err = await fails(text);
		assert.ok(err && isCourseClosed(err), `${text} phải bị chặn, nhận: ${err?.message}`);
	}
	// Hủy khoá / dời ngày kết thúc qua ngày chốt khi đang chốt ⇒ CHECK
	for (const text of [
		`UPDATE courses SET status = 'cancelled' WHERE id = '${C}'`,
		`UPDATE courses SET end_date = CURRENT_DATE + 30 WHERE id = '${C}'`,
	]) {
		assert.equal((await fails(text))?.code, '23514', text);
	}
	// Máy chấm công / điểm danh coi lượt ghi danh của khoá đã chốt là đã khoá (bỏ qua, không lỗi)
	assert.ok((await gradebook.lockedEnrollmentIds([E])).has(E));
	await assert.rejects(gradebook.assertNotLocked([E]), /chốt sổ/);

	// Mở lại: cần lý do; sau khi mở thì ghi được
	await assert.rejects(closing.reopen(C, null, 'abc'), (e) => e.statusCode === 400);
	await closing.reopen(C, null, 'Sửa điểm phúc khảo');
	assert.equal(await fails(`UPDATE grades SET score = 9 WHERE id = 'KQ209912310001'`), null);
	assert.equal((await gradebook.lockedEnrollmentIds([E])).size, 0);

	const log = await closing.history(C);
	assert.deepEqual(
		log.map((r) => [r.action, r.reason]),
		[
			['reopen', 'Sửa điểm phúc khảo'],
			['close', null],
		],
	);
});
