// Các chỗ từng làm mất / sai dữ liệu trên PostgreSQL THẬT: tự tạo dữ liệu
// trong 1 transaction rồi ROLLBACK, không cần dữ liệu mẫu.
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
	JWT_SECRET: 'khoa-chi-dung-trong-test',
});

const db = require('../src/config/db');
const M = '../src/modules/';
const conflict = { statusCode: 409 };

test('an toàn dữ liệu trên PostgreSQL thật (rollback)', async (t) => {
	const { sql } = db;
	const pool = await db.getPool();
	const tx = new sql.Transaction(pool);
	await tx.begin();
	const q = async (text) => (await new sql.Request(tx).query(text)).recordset;
	// Transaction của service ⇒ SAVEPOINT trong transaction của test
	let n = 0;
	const nested = async (fn) => {
		const sp = `sp${++n}`;
		await q(`SAVEPOINT ${sp}`);
		try {
			return await fn(tx);
		} catch (err) {
			await q(`ROLLBACK TO SAVEPOINT ${sp}`);
			throw err;
		}
	};
	const real = { ...db };
	db.getPool = async () => ({ request: () => new sql.Request(tx) });
	db.withTransaction = nested;
	db.withActorTransaction = (_actor, fn) => nested(fn);
	t.after(async () => {
		Object.assign(db, real);
		await tx.rollback();
		await pool.close();
	});
	require(`${M}events/eventService`).broadcast = () => {};

	const E = 'DK209912310003';
	const K = 'KH209912310003';
	await q(`INSERT INTO trainees (id, full_name, national_id, dob)
	         VALUES ('HV20999903', 'Học viên thử', '001299999903', '2000-01-02')`);
	await q(`INSERT INTO courses (id, name, status) VALUES ('${K}', 'Khoá thử', 'draft')`);
	await q(`INSERT INTO course_enrollments (id, course_id, trainee_id, status)
	         VALUES ('${E}', '${K}', 'HV20999903', 'approved')`);

	await t.test('đề đã có bài làm không xoá được; đề trống thì xoá được', async () => {
		const { removePaper } = require(`${M}training/exams/examPaperService`);
		await q(`INSERT INTO exam_papers (id, course_id, title, purpose)
		         VALUES ('EP_THU_1', '${K}', 'Đề 1', 'entrance'), ('EP_THU_2', '${K}', 'Đề 2', 'entrance')`);
		await q(`INSERT INTO exam_attempts (id, paper_id, enrollment_id, question_ids)
		         VALUES ('EA_THU_1', 'EP_THU_1', '${E}', '["QB_THU_1"]')`);
		await assert.rejects(removePaper('EP_THU_1'), conflict);
		await removePaper('EP_THU_2');
		assert.deepEqual(await q(`SELECT id FROM exam_papers WHERE course_id = '${K}'`), [
			{ id: 'EP_THU_1' },
		]);
		assert.equal((await q("SELECT id FROM exam_attempts WHERE id = 'EA_THU_1'")).length, 1);
	});

	await t.test('câu hỏi có trong bài đang làm: không đổi được điểm, sửa chữ được', async () => {
		const { updateQuestion } = require(`${M}training/exams/questionBankService`);
		await q(`INSERT INTO question_bank (id, question_type, question_text, options, correct_option, points)
		         VALUES ('QB_THU_1', 'single_choice', 'Câu 1', '["A","B"]', 'A', 1),
		                ('QB_THU_2', 'single_choice', 'Câu 2', '["A","B"]', 'A', 1)`);
		await assert.rejects(updateQuestion('QB_THU_1', { points: 3 }, null), conflict);
		await updateQuestion('QB_THU_1', { question_text: 'Câu 1 sửa', points: 1 }, null);
		await updateQuestion('QB_THU_2', { points: 3 }, null);
		assert.deepEqual(
			await q(`SELECT question_text, points::int AS points FROM question_bank
			         WHERE id LIKE 'QB_THU_%' ORDER BY id`),
			[
				{ question_text: 'Câu 1 sửa', points: 1 },
				{ question_text: 'Câu 2', points: 3 },
			],
		);
	});

	await t.test(
		'bớt 1 đề lý thuyết: đủ điểm đề còn lại thì vào bảng điểm, không đè điểm tay',
		async () => {
			const { removePaper, updatePaper } = require(`${M}training/exams/examPaperService`);
			const { pushExamScore } = require(`${M}training/exams/examGradingService`);
			const theory = async () =>
				(await q(`SELECT theory_score::float AS s FROM grades WHERE enrollment_id = '${E}'`))[0]?.s;
			const addPaper = (id) =>
				q(`INSERT INTO exam_papers (id, course_id, title, purpose, exam_part, status)
			   VALUES ('${id}', '${K}', '${id}', 'final', 'theory', 'published')`);
			await addPaper('EP_LT_1');
			await addPaper('EP_LT_2');
			await q(`INSERT INTO exam_attempts (id, paper_id, enrollment_id, question_ids, status, auto_score)
		         VALUES ('EA_LT_1', 'EP_LT_1', '${E}', '["QB_THU_1"]', 'graded', 0.8)`);
			await pushExamScore('EA_LT_1', null);
			assert.equal(await theory(), undefined, 'còn thiếu điểm đề 2');
			await removePaper('EP_LT_2', null);
			assert.equal(await theory(), 8);

			// Điểm đã có (cán bộ sửa tay) thì giữ
			await q(`UPDATE grades SET theory_score = 9 WHERE enrollment_id = '${E}'`);
			await addPaper('EP_LT_3');
			await removePaper('EP_LT_3', null);
			assert.equal(await theory(), 9);

			// Chuyển đề thừa về nháp cũng như xoá
			await q(`UPDATE grades SET theory_score = NULL WHERE enrollment_id = '${E}'`);
			await addPaper('EP_LT_4');
			await updatePaper('EP_LT_4', { status: 'draft' }, null);
			assert.equal(await theory(), 8);
		},
	);

	await t.test('tra cứu công khai: chứng chỉ đã thu hồi không hiện số', async () => {
		const { lookupResults } = require(`${M}public/publicPortalService`);
		const look = async () => (await lookupResults('001299999903', '2000-01-02', 'Học viên thử'))[0];
		await q(`INSERT INTO certificates (id, enrollment_id, cert_no, status)
		         VALUES ('CH209912310003', '${E}', 'THU-9903', 'active')`);
		assert.equal((await look()).cert_no, 'THU-9903');
		await q("UPDATE certificates SET status = 'revoked' WHERE id = 'CH209912310003'");
		assert.equal((await look()).cert_no, null);
	});

	await q(`INSERT INTO roles (id, name) VALUES ('VT99', 'Vai trò thử')`);
	await q(`INSERT INTO departments (id, name, code, abbreviation, specialty_group)
	         VALUES ('DV_THU_1', 'Khoa thử 1', 'KPT1', 'KPT1', 'Hệ thử'),
	                ('DV_THU_2', 'Khoa thử 2', 'KPT2', 'KPT2', 'Hệ thử')`);
	await q(`INSERT INTO users (id, username, password, full_name, role_id, department_id, can_sit_council)
	         VALUES ('NV_THU_1', 'u_thu_1', 'x', 'Người thử 1', 'VT99', 'DV_THU_1', true),
	                ('NV_THU_2', 'u_thu_2', 'x', 'Người thử 2', 'VT99', 'DV_THU_2', true)`);
	const actor = {
		id: 'NV_THU_1',
		role_id: 'VT99',
		permissions: new Set(['topics:read', 'topics:approve', 'workflows:manage']),
		permissionScopes: new Map([
			['topics:read', 'all'],
			['topics:approve', 'all'],
		]),
	};
	await q(`INSERT INTO round_types (id, name) VALUES ('RT99', 'Loại thử')`);
	await q(`INSERT INTO research_rounds (id, name, year, round_number, start_date, end_date, public_token, created_by, round_type_id)
	         VALUES ('DOT99991', 'Đợt thử', 2099, 1, '2099-01-01', '2099-12-31', 'tok-thu', 'NV_THU_1', 'RT99')`);

	await t.test('quá hạn bổ sung: đề tài có dấu của bản cũ không bị tự từ chối', async () => {
		const job = require('../src/jobs/supplementDeadlineJob');
		await q(`INSERT INTO round_deadlines (id, round_id, name, deadline_date, deadline_type, created_by)
		         VALUES ('MOC_THU_1', 'DOT99991', 'Hạn bổ sung', '2026-01-01', 'supplement', 'NV_THU_1')`);
		await q(`INSERT INTO topics (id, title, round_id, department_id, status)
		         VALUES ('DT_THU_CU', 'Cũ', 'DOT99991', 'DV_THU_1', 'supplement'),
		                ('DT_THU_MOI', 'Mới', 'DOT99991', 'DV_THU_1', 'supplement')`);
		await q(`INSERT INTO job_execution_log (job_name, dedupe_key)
		         VALUES ('supplement_auto_reject', 'DT_THU_CU:MOC_THU_1')`);
		const rows = await job.findOverdue(new Date('2026-02-01'));
		const tried = (id) => rows.find((r) => r.id === id).tried_before;
		assert.deepEqual([tried('DT_THU_CU'), tried('DT_THU_MOI')], [true, false]);
	});

	await t.test('tự xếp hội đồng chạy được (cột boolean) và chọn người có cờ', async () => {
		const { autoAssign } = require(`${M}councils/councilAutoAssignService`);
		await q(`INSERT INTO topics (id, title, round_id, department_id, status)
		         VALUES ('DT_THU_HD', 'Đề tài hội đồng', 'DOT99991', 'DV_THU_1', 'approved')`);
		const r = await autoAssign(
			{ round_id: 'DOT99991', specialty_groups: ['Hệ thử'], specialty_group: 'Hệ thử' },
			'NV_THU_1',
		);
		assert.match(JSON.stringify(r), /"topics_assigned":1/, JSON.stringify(r));
	});

	await t.test('đề tài nộp lại: quy trình duyệt chạy lại từ bước 1', async () => {
		const wf = require(`${M}topics/workflowEngineService`);
		require(`${M}topics/topicApprovalService`);
		await q("UPDATE workflow_definitions SET is_active = 'false'");
		await q(`INSERT INTO workflow_definitions (id, resource, name, is_active)
		         VALUES ('WFD_THU', 'topics', 'Quy trình thử', true)`);
		await q(`INSERT INTO workflow_steps (id, definition_id, step_order, name)
		         VALUES ('WFS_THU_1', 'WFD_THU', 1, 'B1'), ('WFS_THU_2', 'WFD_THU', 2, 'B2')`);
		await q(`INSERT INTO topics (id, title, round_id, department_id, status)
		         VALUES ('DT_THU_WF', 'Đề tài quy trình', 'DOT99991', 'DV_THU_1', 'submitted')`);
		const step = () => wf.advance('topics', 'DT_THU_WF', 'approved', actor, null);
		await step();
		assert.equal((await step()).status, 'approved');
		// Mở lại đề tài (dữ liệu cũ: không qua bước tự chạy lại) rồi duyệt tiếp
		await q("UPDATE topics SET status = 'submitted' WHERE id = 'DT_THU_WF'");
		const again = await step();
		assert.deepEqual([again.status, again.current_step], ['in_progress', 2]);
		assert.equal((await step()).status, 'approved');
		assert.equal(
			(await q("SELECT status FROM topics WHERE id = 'DT_THU_WF'"))[0].status,
			'approved',
		);
		assert.equal(
			(
				await q(`SELECT COUNT(*)::int AS n FROM workflow_tasks t
				         JOIN workflow_instances i ON i.id = t.instance_id WHERE i.entity_id = 'DT_THU_WF'`)
			)[0].n,
			4,
		);
	});

	await t.test('ngưỡng CME: trùng năm + khoa (hoặc toàn viện) thì 409', async () => {
		const { create } = require(`${M}cme/cmeRequirementService`);
		const add = (department_id) =>
			create({ year: 2099, required_credits: 48, department_id }, 'NV_THU_1');
		await add('DV_THU_1');
		await add(null);
		await assert.rejects(add('DV_THU_1'), conflict);
		await assert.rejects(add(null), conflict);
	});

	await t.test('số CME cuối: không hạ dưới số đã cấp', async () => {
		const { updateRegisterSeq } = require(`${M}seminars/seminarStatsService`);
		await q(`INSERT INTO seminars (id, title) VALUES ('HT_THU', 'Hội thảo thử')`);
		await q(`INSERT INTO seminar_participants (id, seminar_id, full_name, cme_year, cme_seq)
		         VALUES ('SP_THU_1', 'HT_THU', 'Người A', 2099, 7)`);
		await assert.rejects(updateRegisterSeq(2099, 6, 'NV_THU_1'), conflict);
		assert.equal((await updateRegisterSeq(2099, 9, 'NV_THU_1')).last_seq, 9);
	});

	await t.test('CME tự khai đã duyệt: người khai không sửa / xoá được', async () => {
		const cme = require(`${M}cme/cmeRecordService`);
		await q(`INSERT INTO cme_records (id, user_id, title, credits, year, approval_status)
		         VALUES ('CM_THU_1', 'NV_THU_1', 'Tự học', 4, 2099, 'approved'),
		                ('CM_THU_2', 'NV_THU_1', 'Tự học 2', 4, 2099, 'pending')`);
		// notApproved ở chính câu ghi: vừa được duyệt giữa lúc kiểm và lúc ghi
		await assert.rejects(
			cme.update('CM_THU_1', { credits: 40 }, 'NV_THU_1', { notApproved: true }),
			conflict,
		);
		await assert.rejects(cme.remove('CM_THU_1', 'NV_THU_1', { notApproved: true }), conflict);
		await cme.update('CM_THU_2', { credits: 5 }, 'NV_THU_1', { notApproved: true });
		assert.deepEqual(
			await q(`SELECT credits::int AS c FROM cme_records WHERE id LIKE 'CM_THU_%' ORDER BY id`),
			[{ c: 4 }, { c: 5 }],
		);
	});

	await t.test(
		'ghi lại CME cả khoá: giữ dòng quản lý từ chối, tính lại dòng do thu hồi giấy',
		async () => {
			const cme = require(`${M}training/courses/courseCmeService`);
			await q(`UPDATE trainees SET staff_user_id = 'NV_THU_1' WHERE id = 'HV20999903'`);
			await q(
				`INSERT INTO training_types (id, name) VALUES ('TRNTP-DTLT', 'ĐTLT') ON CONFLICT DO NOTHING`,
			);
			await q(
				`INSERT INTO cme_credit_categories (id, name) VALUES ('DT_KHOAHOC', 'Khoá học') ON CONFLICT DO NOTHING`,
			);
			await q(`UPDATE courses SET training_type_id = 'TRNTP-DTLT' WHERE id = '${K}'`);
			await q(`INSERT INTO training_programs (id, name, code, credit_hours)
		         VALUES ('CT_THU_C', 'CT CME', 'CTTHUC', 6)`);
			await q(
				`INSERT INTO course_programs (id, course_id, program_id) VALUES ('CP209912310003', '${K}', 'CT_THU_C')`,
			);
			await q(`UPDATE course_enrollments SET program_id = 'CT_THU_C' WHERE id = '${E}'`);
			await q("UPDATE certificates SET status = 'active' WHERE id = 'CH209912310003'");
			const row = async () =>
				(
					await q(`SELECT approval_status AS s, reject_reason AS r FROM cme_records
				         WHERE source_type = 'course_trainee' AND enrollment_id = '${E}'`)
				)[0];
			assert.equal(await cme.syncTrainees(K, 'NV_THU_2'), 1);
			const reject = (why) =>
				q(`UPDATE cme_records SET approval_status = 'rejected', reject_reason = '${why}'
			   WHERE source_type = 'course_trainee' AND enrollment_id = '${E}'`);
			await reject('Không đúng chuyên ngành');
			await cme.syncTrainees(K, 'NV_THU_2');
			assert.deepEqual(await row(), { s: 'rejected', r: 'Không đúng chuyên ngành' });
			await reject('Thu hồi giấy chứng nhận: sai tên');
			await cme.syncTrainees(K, 'NV_THU_2');
			assert.equal((await row()).r, null);
			assert.notEqual((await row()).s, 'rejected');
		},
	);

	await t.test('vòng thực hành: trượt ở khoa nào phải học lại đúng khoa đó', async () => {
		const { unresolvedFailSql } = require(`${M}training/courses/certificateRepository`);
		await q(`INSERT INTO program_lessons (id, title, code, lesson_kind, duration_value, duration_unit, allow_split)
		         VALUES ('BH_THU_S', 'Vòng chia', 'BHTHUS', 'rotation', 2, 'month', true),
		                ('BH_THU_1', 'Vòng đơn', 'BHTHU1', 'rotation', 1, 'month', false)`);
		const failed = async () => (await q(`SELECT ${unresolvedFailSql(`'${E}'`)} AS f`))[0].f;
		const add = (id, lesson, dept, result, attempt) =>
			q(`INSERT INTO enrollment_rotations (id, enrollment_id, lesson_id, round_title, department_id, result, attempt_no)
			   VALUES ('${id}', '${E}', ${lesson}, 'V', '${dept}', '${result}', ${attempt})`);
		await add('ER_T1', "'BH_THU_S'", 'DV_THU_1', 'fail', 1);
		await add('ER_T2', "'BH_THU_S'", 'DV_THU_2', 'pass', 2);
		assert.equal(await failed(), true, 'học lại ở khoa khác không tính');
		await add('ER_T3', "'BH_THU_S'", 'DV_THU_1', 'pass', 2);
		assert.equal(await failed(), false);
		await add('ER_T4', "'BH_THU_1'", 'DV_THU_1', 'fail', 1);
		await add('ER_T5', "'BH_THU_1'", 'DV_THU_2', 'pass', 2);
		assert.equal(await failed(), false, 'vòng 1 khoa: học lại ở khoa khác vẫn được');
		await add('ER_T6', 'NULL', 'DV_THU_1', 'fail', 1);
		assert.equal(await failed(), true, 'vòng nhập từ sổ giấy, chưa học lại');
		await add('ER_T7', 'NULL', 'DV_THU_1', 'pass', 2);
		assert.equal(await failed(), false, 'vòng nhập từ sổ giấy, đã học lại');
		await q(`DELETE FROM enrollment_rotations WHERE enrollment_id = '${E}'`);
	});

	await t.test('xếp lịch thực hành lỗi giữa chừng thì lịch cũ còn nguyên', async () => {
		const { arrangeOne } = require(`${M}training/courses/practiceAutoService`);
		await q(`INSERT INTO lesson_programs (id, program_id, lesson_id)
		         VALUES ('LP_THU_1', 'CT_THU_C', 'BH_THU_1')`);
		await arrangeOne(E, { startDate: '2099-01-05' }, 'NV_THU_1');
		const rows = () =>
			q(`SELECT id, start_date FROM enrollment_rotations WHERE enrollment_id = '${E}' ORDER BY id`);
		const before = await rows();
		assert.equal(before.length, 1);
		await assert.rejects(arrangeOne(E, { startDate: '2099-02-05' }, 'NV_THU_1'), conflict);
		await q(
			"UPDATE program_lessons SET duration_value = NULL, duration_unit = NULL WHERE id = 'BH_THU_1'",
		);
		await assert.rejects(arrangeOne(E, { startDate: '2099-02-05', replace: true }, 'NV_THU_1'), {
			statusCode: 400,
		});
		assert.deepEqual(await rows(), before);
	});

	await t.test('file đang quét bị treo ở lượt cuối: "Thử lại" nhận lại', async () => {
		const { retryFailed } = require(`${M}training/registration/docCheck/docCheckService`);
		await q(`INSERT INTO course_registrations (enrollment_id, registration_code, source, snapshot)
		         VALUES ('${E}', 'DK-THU-1', 'external', '{}')`);
		await q(`INSERT INTO training_files (id, entity_type, entity_id, file_name, file_url)
		         VALUES ('F_THU_CU', 'enrollment', '${E}', 'a.jpg', '/a'), ('F_THU_MOI', 'enrollment', '${E}', 'b.jpg', '/b')`);
		await q(`INSERT INTO registration_file_checks (enrollment_id, file_id, kind, status, attempts, started_at)
		         VALUES ('${E}', 'F_THU_CU', 'photo', 'running', 3, now() - interval '1 hour'),
		                ('${E}', 'F_THU_MOI', 'photo', 'running', 1, now())`);
		await retryFailed();
		assert.deepEqual(
			await q(
				`SELECT status FROM registration_file_checks WHERE file_id LIKE 'F_THU_%' ORDER BY file_id`,
			),
			[{ status: 'pending' }, { status: 'running' }],
		);
	});

	await t.test('quét lại QR hội thảo: giữ giờ và thiết bị của lần đầu', async () => {
		require('../src/utils/attendanceMethods').assertSeminar = async () => {};
		const { checkInSelf } = require(`${M}seminars/seminarParticipantService`);
		const { signToken } = require('../src/utils/keys');
		await q(`INSERT INTO seminar_participants (id, seminar_id, user_id, full_name)
		         VALUES ('SP_THU_2', 'HT_THU', 'NV_THU_1', 'Người thử 1')`);
		const qr = signToken(
			'seminar-qr',
			{ seminar_id: 'HT_THU', purpose: 'seminar_checkin_qr' },
			'1m',
		);
		await checkInSelf(qr, 'dev-1', { id: 'NV_THU_1' });
		await q(
			`UPDATE seminar_participants SET checked_in_at = now() - interval '2 hours' WHERE id = 'SP_THU_2'`,
		);
		const row = () =>
			q(`SELECT checked_in_at, checkin_device_id FROM seminar_participants WHERE id = 'SP_THU_2'`);
		const first = await row();
		await checkInSelf(qr, 'dev-2', { id: 'NV_THU_1' });
		assert.deepEqual(await row(), first);
	});

	await t.test('ghép lại lượt chấm không đổi gì thì không ghi lại dòng', async () => {
		const { matchPunches } = require(`${M}attendanceDevices/punchMatcher`);
		const [dev] = await q(`INSERT INTO attendance_devices (serial_no, status, purpose)
		                       VALUES ('THU_DEV_1', 'active', 'training') RETURNING id`);
		const [p] = await q(`INSERT INTO attendance_punches (device_id, pin, punched_at)
		                     VALUES (${dev.id}, '99999777', now()) RETURNING id`);
		const at = async () =>
			(await q(`SELECT ctid::text AS c FROM attendance_punches WHERE id = ${p.id}`))[0].c;
		await matchPunches([p.id]);
		const before = await at();
		await matchPunches([p.id]);
		assert.equal(await at(), before);
	});
});
