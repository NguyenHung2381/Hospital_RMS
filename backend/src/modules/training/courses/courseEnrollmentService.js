const {
	getPool,
	sql,
	withTransaction,
	boolExpr,
	vnTodaySql,
	nowSql,
} = require('../../../config/db');
const { genCourseEnrollmentId } = require('../../../utils/idGenerator');
// Gọi db.lockResource lúc chạy để test thay được
const db = require('../../../config/db');
const { constraintName } = require('../../../utils/dbErrors');
const { broadcast } = require('../../events/eventService');
const mailService = require('../../notifications/mailService');
const mailQueue = require('../../notifications/mailQueue');
const logger = require('../../../config/logger');
const admissionEmail = require('./admissionEmail');
const traineeAccountService = require('../trainees/traineeAccountService');
const rejectionLetters = require('../../notifications/rejectionLetters');
const trainingCenter = require('../trainingCenter');
const { ROLE, inputRoleId } = require('../../access/roleCodes');
const { getById } = require('./courseService');
const { assertNotCancelled, assertCourseApprovable } = require('./courseStateGuards');
const { httpError } = require('../../../utils/httpError');
const enrollmentProgramService = require('./enrollmentProgramService');
const programClassService = require('./programClassService');
const formCustomValueService = require('../../forms/formCustomValueService');
const { removeUploadedFile } = require('../../../utils/uploadPaths');
const { DOC_STATE_SQL } = require('../trainees/traineeDocumentSql');
const { INTERNAL_TRAINEE_SQL } = require('../trainees/traineeInternal');
const approvalGate = require('../registration/registrationApprovalGate');
const enrollmentEventService = require('./enrollmentEventService');
const practiceCodeService = require('./practiceCodeService');

// ─── Đăng ký khóa học ────────────────────────────────────────────────────
// 1 dòng ghi danh kèm học viên / chương trình / tiến độ — dùng chung cho danh sách của khóa và 1 hồ sơ.
const enrollmentSelect = (whereSql) => `
    SELECT e.*,
           -- hồ sơ học viên đã ẩn danh (registrationAnonymizeService) để tên rỗng
           COALESCE(NULLIF(t.full_name, ''), 'Đã ẩn danh') AS trainee_name,
           t.phone AS trainee_phone, t.email AS trainee_email,
           ${boolExpr(INTERNAL_TRAINEE_SQL('t'))} AS is_internal,
           ${DOC_STATE_SQL('t')} AS trainee_doc_state,
           u.full_name AS decided_by_name,
           tp.code AS program_code, tp.name AS program_name, mm.full_name AS main_mentor_name,
           (SELECT COUNT(*) FROM enrollment_lessons el WHERE el.enrollment_id = e.id) AS lesson_total,
           (SELECT COUNT(*) FROM enrollment_lessons el WHERE el.enrollment_id = e.id AND el.status = 'done') AS lesson_done,
           (SELECT COUNT(*) FROM enrollment_rotations er WHERE er.enrollment_id = e.id) AS rotation_total,
           CASE WHEN e.status = 'waitlisted' THEN ${programClassService.WAITLIST_POSITION_SQL('e')} END AS waitlist_position,
           -- Lớp (2, 3…) khi chương trình mở thêm lớp; NULL = chỉ 1 lớp / chưa duyệt
           ${programClassService.CLASS_NO_SQL('e')} AS class_no,
           -- Bản khai từ form đăng ký (nếu có) — annotateEnrollments gom thành 'registration'
           ${approvalGate.ENROLLMENT_COLUMNS_SQL}
    FROM course_enrollments e
    JOIN trainees t ON t.id = e.trainee_id
    LEFT JOIN users u ON u.id = e.decided_by
    LEFT JOIN training_programs tp ON tp.id = e.program_id
    LEFT JOIN users mm ON mm.id = e.main_mentor_user_id
    ${approvalGate.ENROLLMENT_JOIN_SQL}
    WHERE ${whereSql}`;

/**
 * sensitive = người gọi có trainees:read_sensitive ⇒ trả mã đăng ký đầy đủ; mặc định che
 * (annotateEnrollments) vì route chỉ cần courses:read.
 * @param {string} courseId
 * @param {{ sensitive?: boolean }} [opts]
 */
const listEnrollments = async (courseId, { sensitive = false } = {}) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('course_id', sql.VarChar(20), courseId)
		.query(`${enrollmentSelect('e.course_id = @course_id')} ORDER BY e.registered_at DESC`);
	return approvalGate.annotateEnrollments(r.recordset, { sensitive });
};

/**
 * 1 hồ sơ ghi danh (trang chi tiết Hồ sơ thực hành GPHN). sensitive: như listEnrollments.
 * @param {string} enrollmentId
 * @param {{ sensitive?: boolean }} [opts]
 */
const getEnrollment = async (enrollmentId, { sensitive = false } = {}) => {
	const pool = await getPool();
	const found = (
		await pool
			.request()
			.input('id', sql.VarChar(20), enrollmentId)
			.query(enrollmentSelect('e.id = @id'))
	).recordset[0];
	if (!found) throw httpError(404, 'Không tìm thấy hồ sơ ghi danh.');
	const [row] = await approvalGate.annotateEnrollments([found], { sensitive });
	// Trường tùy chỉnh người đăng ký điền ở cổng công khai (Cấu hình form 'course_registration')
	row.registration_custom = await formCustomValueService.get('course_registration', enrollmentId);
	// Trường tùy chỉnh của hồ sơ ghi danh / thực hành (Cấu hình form 'enrollment')
	row.custom = await formCustomValueService.get('enrollment', enrollmentId);
	return row;
};

// Học viên đang học / chờ duyệt / trong danh sách chờ ở một khóa KHÁC chưa kết thúc thì không
// ghi danh khóa mới — áp cho mọi đường ghi danh (cổng công khai, cổng học viên, ghi danh hộ,
// nhập Excel). Kết thúc = tiến độ Hoàn thành / Nghỉ học, hoặc đã qua ngày kết thúc (của hồ sơ
// thực hành, không có thì của lớp, rồi của khóa); khóa đã hủy và hồ sơ bị từ chối / rút không tính.
// Thay cho cấu hình TRAINING_ALLOW_MULTI_PROGRAM (cũ: chỉ kiểm khi tắt và chỉ khác chương trình).
const STUDYING_ELSEWHERE_SQL = `
      SELECT c.name AS course_name
      FROM course_enrollments e
      JOIN courses c ON c.id = e.course_id AND c.status <> 'cancelled'
      LEFT JOIN course_programs cp ON ${programClassService.CLASS_JOIN_SQL('cp', 'e')}
      WHERE e.trainee_id = @trainee_id AND e.course_id <> @course_id
        AND e.status IN ('pending', 'approved', 'waitlisted')
        AND COALESCE(e.progress_status, 'in_progress') = 'in_progress'
        AND (COALESCE(e.end_date, cp.end_date, c.end_date) IS NULL
             OR COALESCE(e.end_date, cp.end_date, c.end_date) >= ${vnTodaySql})
      ORDER BY e.id OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY`;

const assertNotStudyingElsewhere = async (courseId, traineeId) => {
	const pool = await getPool();
	const busy = (
		await pool
			.request()
			.input('trainee_id', sql.VarChar(20), traineeId)
			.input('course_id', sql.VarChar(20), courseId)
			.query(STUDYING_ELSEWHERE_SQL)
	).recordset[0];
	if (busy)
		throw httpError(
			409,
			`Học viên đang học khóa "${busy.course_name}" chưa kết thúc — không đăng ký được khóa học khác.`,
			{ code: 'STUDYING_ELSEWHERE', courseName: busy.course_name },
		);
};

// Giảng viên của khóa không được là học viên của chính khóa đó (cùng quy tắc với
// lecturerAssignmentService.assertAssignable, nhưng kiểm ở chiều ngược lại: khi ghi
// danh / duyệt). Khớp theo hồ sơ người (person_id) hoặc tài khoản (user_id / staff_user_id).
// Tính cả giảng viên đã ngừng hoạt động: phân công cũ vẫn là lịch sử dạy khóa này.
const assertNotLecturerOfCourse = async (courseId, traineeId) => {
	const pool = await getPool();
	const conflict = (
		await pool
			.request()
			.input('course_id', sql.VarChar(20), courseId)
			.input('trainee_id', sql.VarChar(20), traineeId).query(`
      SELECT 1 AS conflict
      FROM lecturer_assignments la
      JOIN lecturers l ON l.id = la.lecturer_id
      JOIN trainees t ON t.id = @trainee_id
      WHERE la.course_id = @course_id
        AND ((l.person_id IS NOT NULL AND l.person_id = t.person_id)
          OR (l.user_id IS NOT NULL AND (l.user_id = t.user_id OR l.user_id = t.staff_user_id)))
      OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY`)
	).recordset[0];
	if (conflict)
		throw httpError(400, 'Giảng viên của khóa học không thể ghi danh làm học viên của khóa này.');
};

// Thêm học viên vào khóa học. Chặn nếu khóa học đang đóng cửa sổ đăng ký, trừ
// khi options.bypassWindow (admin / quản lý đào tạo ghi danh hộ — xem
// courseController.registerTrainee). options.programId: chương trình học viên
// chọn (phải thuộc khóa) — bài học lý thuyết của chương trình tự gắn theo.
const registerTrainee = async (
	courseId,
	traineeId,
	actorId,
	{ bypassWindow = false, programId = null } = {},
) => {
	const course = await getById(courseId);
	if (!course) {
		throw httpError(404, 'Khóa học không tồn tại.');
	}
	// Trước cả bypassWindow: ghi danh hộ cũng không vào được khóa đã hủy
	assertNotCancelled(course);
	assertCourseApprovable(course, 'ghi danh thêm học viên');
	if (!course.enrollment_open && !bypassWindow) {
		throw httpError(403, 'Khóa học hiện không trong thời gian đăng ký.');
	}
	await assertNotLecturerOfCourse(courseId, traineeId);
	await assertNotStudyingElsewhere(courseId, traineeId);
	// Khóa có chương trình ⇒ mỗi lượt ghi danh theo đúng 1 chương trình (khóa chỉ
	// có 1 thì tự chọn). Khóa chưa gán chương trình nào thì ghi danh trơn như cũ.
	if (!programId && course.program_ids.length === 1) programId = course.program_ids[0];
	if (!programId && course.program_ids.length)
		throw httpError(400, 'Vui lòng chọn chương trình học.');
	if (programId) await enrollmentProgramService.assertProgramInCourse(courseId, programId);
	// Lớp đầy: ngoại viện bị chặn ngay khi đăng ký (12b); nội viện vẫn nhận, duyệt thì vào danh sách chờ.
	if (programId) await programClassService.assertRoomForTrainee(course, programId, traineeId);

	const duplicate = () =>
		httpError(
			409,
			programId
				? 'Học viên này đã ghi danh chương trình này trong khóa rồi.'
				: 'Học viên này đã đăng ký khóa học rồi.',
		);
	// Kiểm tra trùng nằm trong câu INSERT (… WHERE NOT EXISTS); 2 request cùng lúc thì
	// UNIQUE uq_enroll_course_trainee_program chặn.
	// Chép bài học + điền mặc định thực hành chạy trong CÙNG giao dịch với INSERT: trước đây
	// chạy sau khi commit ⇒ bước sau lỗi thì API báo thất bại mà lượt ghi danh vẫn còn (thiếu
	// bài học), thử lại thì bị 409 "đã ghi danh".
	const id = await withTransaction(async (tx) => {
		const newId = await genCourseEnrollmentId(tx);
		const ins = await tx
			.request()
			.input('new_id', sql.VarChar(20), newId)
			.input('actor_id', sql.VarChar(20), actorId)
			.input('course_id', sql.VarChar(20), courseId)
			.input('trainee_id', sql.VarChar(20), traineeId)
			.input('program_id', sql.VarChar(20), programId || null).query(`
      INSERT INTO course_enrollments (id, course_id, trainee_id, program_id, status, created_by)
      -- CAST: tham số dùng cả ở đây lẫn WHERE — PG cần cùng 1 kiểu (không CAST thì text ≠ varchar)
      SELECT @new_id, CAST(@course_id AS VARCHAR(20)), CAST(@trainee_id AS VARCHAR(20)),
             CAST(@program_id AS VARCHAR(20)), 'pending', @actor_id
      WHERE NOT EXISTS (SELECT 1 FROM course_enrollments WHERE trainee_id = @trainee_id AND course_id = @course_id
                        AND COALESCE(program_id, '') = COALESCE(@program_id, ''))`);
		if (!ins.rowsAffected[0]) throw duplicate();
		if (programId) {
			await enrollmentProgramService.syncLessons(newId, { tx });
			await enrollmentProgramService.fillPracticeDefaults(newId, { tx });
		}
		return newId;
	}).catch((err) => {
		throw constraintName(err) === 'uq_enroll_course_trainee_program' ? duplicate() : err;
	});
	broadcast('update', { entity: 'course_enrollment' });
	return { id };
};

// Nhân viên nội viện (users) CHƯA có hồ sơ học viên — hiện chung với danh sách
// học viên ở ô "thêm học viên" của khóa học. Người đã có hồ sơ (trainees.staff_user_id)
// thì đã nằm trong GET /trainees nên loại ra, tránh trùng 2 dòng. Bỏ tài khoản
// vai trò Học viên (cấp riêng ở mục Học viên, không phải nhân viên).
const listStaffCandidates = async () => {
	const pool = await getPool();
	const result = await (
		await inputRoleId(pool.request(), 'trainee_role', ROLE.TRAINEE)
	).query(`
    SELECT u.id, u.full_name, u.staff_number, d.name AS department_name
    FROM users u
    LEFT JOIN departments d ON d.id = u.department_id
    WHERE u.is_active = 'true'
      AND COALESCE(u.role_id, '') <> @trainee_role
      AND NOT EXISTS (SELECT 1 FROM trainees t WHERE t.staff_user_id = u.id AND t.hidden_at IS NULL)
    ORDER BY u.full_name
  `);
	return result.recordset;
};

// Hồ sơ học viên tạo từ nhân viên này (mới nhất, chưa bị xóa), không có ⇒ undefined. Hồ sơ đã xóa
// thì ghi danh lại tạo hồ sơ mới — ghi vào hồ sơ đã xóa thì cổng cá nhân không thấy (traineeOfUser).
// conn: pool hoặc tx.
const findStaffTrainee = async (conn, userId) =>
	(
		await conn
			.request()
			.input('uid', sql.VarChar(20), userId)
			.query(
				'SELECT id FROM trainees WHERE staff_user_id = @uid AND hidden_at IS NULL ORDER BY created_at DESC OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY',
			)
	).recordset[0]?.id;

// Ghi danh 1 nhân viên nội viện: dùng lại hồ sơ học viên tạo từ nhân viên này nếu
// có, chưa có thì tự tạo từ thông tin users (is_employee = true, staff_user_id = nhân
// viên). Hồ sơ KHÔNG gắn user_id vào tài khoản nhân viên (tài khoản học viên cấp
// riêng), nhưng staff_user_id đủ để nhân viên xem khóa học / lịch / điểm danh, tự
// quét QR và thi online ngay bằng tài khoản nội viện (xem traineeOfUser.js).
const registerStaff = async (
	courseId,
	userId,
	actorId,
	{ bypassWindow = false, programId = null } = {},
) => {
	const course = await getById(courseId);
	if (!course) {
		throw httpError(404, 'Khóa học không tồn tại.');
	}
	if (!course.enrollment_open && !bypassWindow) {
		throw httpError(403, 'Khóa học hiện không trong thời gian đăng ký.');
	}

	const pool = await getPool();
	let traineeId = await findStaffTrainee(pool, userId);

	if (!traineeId) {
		const userRes = await pool
			.request()
			.input('uid', sql.VarChar(20), userId)
			.query(
				"SELECT id, full_name, email, department_id FROM users WHERE id = @uid AND is_active = 'true'",
			);
		const user = userRes.recordset[0];
		if (!user) {
			throw httpError(404, 'Nhân viên không tồn tại hoặc đã bị khóa.');
		}
		// require muộn — traineeService kéo theo topicMemberService/personService, tránh vòng require.
		const traineeService = require('../trainees/traineeService');
		// Tạo hồ sơ + gắn staff_user_id trong CÙNG giao dịch (onWrite): trước đây gắn ở bước
		// riêng ⇒ bước gắn lỗi thì còn hồ sơ không gắn ai, thử lại tạo thêm hồ sơ trùng.
		// Khoá theo nhân viên: 2 lượt ghi danh cùng lúc (bấm 2 lần, 2 khóa) — lượt sau chờ lượt
		// trước commit, thấy hồ sơ đã gắn ⇒ bỏ hồ sơ vừa tạo (rollback), dùng hồ sơ có sẵn.
		try {
			const trainee = await traineeService.create(
				{
					full_name: user.full_name,
					email: user.email,
					department_id: user.department_id,
					is_employee: true,
				},
				actorId,
				{
					fetch: false,
					onWrite: async (tx, newId) => {
						if (!(await db.lockResource(tx, `staff_trainee:${userId}`, 15000)))
							throw httpError(503, 'Hệ thống đang bận, vui lòng thử lại.');
						const existing = await findStaffTrainee(tx, userId);
						if (existing) throw Object.assign(new Error('linked'), { linkedTraineeId: existing });
						await tx
							.request()
							.input('tid', sql.VarChar(20), newId)
							.input('uid', sql.VarChar(20), userId)
							.query('UPDATE trainees SET staff_user_id = @uid WHERE id = @tid');
					},
				},
			);
			traineeId = trainee.id;
		} catch (err) {
			if (!err?.linkedTraineeId) throw err;
			traineeId = err.linkedTraineeId;
		}
	}

	return registerTrainee(courseId, traineeId, actorId, { bypassWindow, programId });
};

// Duyệt/từ chối đăng ký. Khóa ĐTLT / CTCV: lớp (chương trình) đầy ⇒ nội viện vào
// danh sách chờ đợt sau, ngoại viện bị chặn 409 (programClassService.statusOnApprove).
// notify = false: không gửi email báo học viên — nhập sổ thực hành GPHN ghi lại hồ sơ đã có
// trên giấy, không phải lượt duyệt đăng ký mới (trước đây nhập sổ tạo thẳng 'approved', không mail).
// Hàng đợi thư chạy tuần tự ⇒ chờ có trần, người gọi quên mở cũng không treo cả hàng đợi.
const ACCOUNT_WAIT_MS = 30_000;
const waitAccount = (ready) =>
	Promise.race([
		Promise.resolve(ready).catch(() => {}),
		new Promise((r) => setTimeout(r, ACCOUNT_WAIT_MS).unref()),
	]);

// accountReady: Promise người gọi mở sau khi cấp tài khoản cho học viên vừa duyệt
// (courseController.grantAccountsOnApprove) — thư trúng tuyển ghi tên đăng nhập / mật khẩu nên
// job gửi thư chờ nó (tối đa ACCOUNT_WAIT_MS), không thì thư dựng trước lúc cấp xong.
// grantAccount: tự cấp tài khoản cho học viên vừa duyệt ngay tại đây (đường không đi qua
// courseController, vd nhập Excel) — thư trúng tuyển chờ cấp xong như trên.
const decideEnrollment = async (
	enrollmentId,
	decision,
	actorId,
	note,
	{ notify = true, accountReady = null, grantAccount = false } = {},
) => {
	if (grantAccount && decision === 'approved') {
		/** @type {(value?: unknown) => void} */
		let open = () => {};
		const ready = new Promise((r) => {
			open = r;
		});
		try {
			const item = await decideEnrollment(enrollmentId, decision, actorId, note, {
				notify,
				accountReady: ready,
			});
			if (item.status === 'approved')
				await traineeAccountService.grantForEnrollments([enrollmentId], actorId);
			return item;
		} finally {
			open();
		}
	}
	const pool = await getPool();
	const current = await pool
		.request()
		.input('id', sql.VarChar(20), enrollmentId)
		.query('SELECT * FROM course_enrollments WHERE id = @id');
	const row = current.recordset[0];
	if (!row) {
		throw httpError(404, 'Không tìm thấy đăng ký.');
	}

	const course = await getById(row.course_id);
	if (decision === 'approved') {
		assertNotCancelled(course);
		assertCourseApprovable(course);
		// Duyệt hồ sơ cũ (ghi danh trước khi người đó được phân công giảng dạy) cũng phải chặn.
		await assertNotLecturerOfCourse(row.course_id, row.trainee_id);
	}
	const classRule = !!row.program_id && programClassService.appliesTo(course);

	// Duyệt vào lớp có sĩ số: đếm chỗ trống + ghi phải nằm trong cùng khoá với
	// fillFromWaitlist / waitlistTransferService.transfer (khoá chung course-class-waitlist,
	// giữ tới khi commit). Trước đây đọc chỗ trống rồi ghi riêng, không khoá ⇒ 2 người duyệt
	// cùng lúc (hoặc duyệt trong lúc đang kéo người chờ vào lớp) cùng lấy 1 chỗ, vượt sĩ số.
	// Đếm chỗ (statusOnApprove) đọc qua kết nối khác: mọi thao tác giữ khoá trước đã commit.
	const { finalStatus, prevStatus, classId } = await withTransaction(async (tx) => {
		let prev = row.status;
		let next = decision;
		// Lớp của hồ sơ (course_enrollments.class_id, NULL = lớp 1): duyệt vào lớp còn chỗ đầu
		// tiên; đã duyệt thì giữ lớp cũ; rời lớp (từ chối / chờ) thì bỏ lớp.
		let setClass = classRule;
		let placed = null;
		if (decision === 'approved' && classRule) {
			await programClassService.lockWaitlist(tx);
			// Đọc lại sau khi có khoá: người khác có thể vừa duyệt / xếp chính hồ sơ này
			const cur = (
				await tx
					.request()
					.input('id', sql.VarChar(20), enrollmentId)
					.query('SELECT status FROM course_enrollments WHERE id = @id')
			).recordset[0];
			if (!cur) throw httpError(404, 'Không tìm thấy đăng ký.');
			prev = cur.status;
			// Hồ sơ đã duyệt (đang chiếm chỗ) thì giữ nguyên, kể cả lớp.
			if (prev !== 'approved') {
				const p = await programClassService.placeOnApprove(course, row.program_id, row.trainee_id);
				next = p?.status ?? decision;
				placed = p?.classId ?? null;
			} else setClass = false;
		}
		await tx
			.request()
			.input('id', sql.VarChar(20), enrollmentId)
			.input('status', sql.VarChar(15), next)
			.input('decided_by', sql.VarChar(20), actorId)
			.input('class_id', sql.VarChar(20), placed)
			.input('note', sql.NVarChar(500), note || null).query(`
        UPDATE course_enrollments
        SET status = @status, decided_by = @decided_by, decided_at = ${nowSql}, note = @note,
            ${setClass ? 'class_id = @class_id,' : ''}
            -- Hủy duyệt = đã duyệt rồi chuyển sang từ chối (vế phải đọc trạng thái CŨ).
            -- Nhánh chọn ở JS: so @status với chuỗi trong SQL làm PG suy 2 kiểu cho cùng
            -- tham số (SET varchar + so text) ⇒ lỗi 42P08 "inconsistent types deduced".
            withdrawn_at = ${
							next !== 'rejected'
								? 'NULL'
								: `CASE WHEN status = 'approved' THEN now() ELSE withdrawn_at END`
						},
            updated_at = ${nowSql}, updated_by = @decided_by
        WHERE id = @id
      `);
		// Khóa GPHN: duyệt là có Mã thực hành (in đơn đề nghị, giấy tờ) — cùng transaction
		if (next === 'approved') await practiceCodeService.assignOnApprove(tx, enrollmentId, actorId);
		return { finalStatus: next, prevStatus: prev, classId: placed };
	});
	if (prevStatus !== finalStatus || note)
		await enrollmentEventService.record(enrollmentId, 'decide', {
			from: prevStatus,
			to: finalStatus,
			note,
			actorId,
		});

	let waitlistPosition = null;
	if (classRule) {
		if (finalStatus === 'approved' && prevStatus !== 'approved')
			await programClassService.notifyIfReady(course.id, row.program_id, 1, classId);
		// Rời lớp ⇒ lớp có chỗ trống, gọi người chờ vào.
		else if (prevStatus === 'approved' && finalStatus !== 'approved')
			await programClassService.fillFromWaitlist(course.id, actorId, { programId: row.program_id });
		if (finalStatus === 'waitlisted') {
			// Nội viện, lớp đầy: chờ đợt sau — cán bộ chuyển tay khi có đợt mới (waitlistTransferService).
			const after = (
				await pool.request().input('id', sql.VarChar(20), enrollmentId).query(`
          SELECT ${programClassService.WAITLIST_POSITION_SQL('e')} AS waitlist_position
          FROM course_enrollments e WHERE e.id = @id`)
			).recordset[0];
			waitlistPosition = after?.waitlist_position ?? null;
		}
	}

	// Học viên là thực thể độc lập, KHÔNG bắt buộc có tài khoản đăng nhập ⇒
	// không thể dùng notificationService (yêu cầu user_id). Báo trực tiếp qua
	// email tới trainees.email nếu có.
	const trainee = await pool
		.request()
		.input('trainee_id', sql.VarChar(20), row.trainee_id)
		.query('SELECT full_name, email FROM trainees WHERE id = @trainee_id');
	const traineeEmail = trainee.recordset[0]?.email;
	if (traineeEmail && notify) {
		const title =
			finalStatus === 'approved'
				? 'Đăng ký khóa học đã được duyệt'
				: finalStatus === 'waitlisted'
					? `Lớp đã đủ người — bạn ở vị trí thứ ${waitlistPosition ?? '?'} trong danh sách chờ khóa sau`
					: 'Đăng ký khóa học bị từ chối';
		// Không chờ SMTP: duyệt hàng loạt N đăng ký từng phải chờ N lần gửi mail
		// nối tiếp ngay trong request.
		const fullName = trainee.recordset[0].full_name;
		const sendPlain = (extra = null) =>
			mailService.send({
				event: 'COURSE_ENROLLMENT',
				to: traineeEmail,
				subject: title,
				html: mailService.renderNotificationEmail({
					fullName,
					title,
					message: [note, extra].filter(Boolean).join('\n\n') || null,
				}),
			});
		// Được duyệt ⇒ thư "Thông báo trúng tuyển" theo mẫu của Trung tâm (admissionEmail.js), dựng
		// trong job nền (truy vấn lịch khai giảng, học phí, nhóm Zalo) — nhưng chỉ khi lớp đã mở
		// (khóa không theo lớp thì luôn coi là đã mở). Lớp chưa mở: báo đã duyệt, thư trúng tuyển
		// gửi lúc cán bộ bấm "Mở lớp" (programClassService.openClass). Dựng lỗi thì vẫn gửi thư
		// báo duyệt ngắn như trước, học viên không mất tin.
		// Từ chối / hủy duyệt ⇒ thư "Thông báo kết quả xét duyệt" theo văn phong Trung tâm
		// (rejectionLetters.js): lý do (ghi chú duyệt), người liên hệ. Dựng lỗi thì vẫn gửi thư ngắn như trước.
		const sendRejected = async () => {
			const withdrawn = prevStatus === 'approved';
			const extra = (
				await pool.request().input('id', sql.VarChar(20), enrollmentId).query(`
          SELECT tp.name AS program_name
          FROM course_enrollments e
          LEFT JOIN training_programs tp ON tp.id = e.program_id
          WHERE e.id = @id`)
			).recordset[0];
			const heading = withdrawn
				? 'Thông báo hủy kết quả duyệt đơn đăng ký'
				: 'Thông báo kết quả xét duyệt đơn đăng ký';
			return mailService.send({
				event: 'COURSE_ENROLLMENT',
				to: traineeEmail,
				subject: trainingCenter.subjectOf(heading),
				html: rejectionLetters.renderEnrollmentRejectedEmail({
					fullName,
					courseName: course?.name,
					programName: extra?.program_name ?? null,
					reason: note,
					withdrawn,
					contact: await trainingCenter.contactOf(),
				}),
				attachments: [mailService.LOGO_ATTACHMENT],
			});
		};
		mailQueue.enqueue('đăng ký khóa học', async () => {
			if (finalStatus === 'rejected') {
				try {
					return await sendRejected();
				} catch (err) {
					logger.error(`[mail] dựng thư từ chối ${enrollmentId} lỗi:`, err);
					return sendPlain();
				}
			}
			if (finalStatus !== 'approved') return sendPlain();
			if (accountReady) await waitAccount(accountReady);
			let mail = null;
			try {
				mail = await admissionEmail.composeAdmissionEmail(enrollmentId, note);
			} catch (err) {
				logger.error(`[mail] dựng thư trúng tuyển ${enrollmentId} lỗi:`, err);
			}
			if (!mail) return sendPlain();
			if (!mail.ready)
				return sendPlain(
					'Thông báo trúng tuyển (thời gian, địa điểm khai giảng, nhóm Zalo lớp, học phí) sẽ được gửi qua email khi lớp đủ sĩ số và được mở.',
				);
			return mailService.send({
				event: 'COURSE_ENROLLMENT',
				to: mail.to,
				subject: mail.subject,
				html: mail.html,
				attachments: [mailService.LOGO_ATTACHMENT],
			});
		});
	}

	// Khóa GPHN: duyệt chỉ là duyệt — xếp vòng / khoa / NHD là bước riêng (practiceAutoService.arrange).
	broadcast('update', { entity: 'course_enrollment' });
	return {
		id: enrollmentId,
		trainee_id: row.trainee_id,
		status: finalStatus,
		waitlist_position: waitlistPosition,
	};
};

// Lỗi ở 1 đăng ký không dừng cả lô.
const bulkDecideEnrollments = async (ids, decision, actorId, note, opts = {}) => {
	const results = [];
	for (const id of ids) {
		try {
			results.push(await decideEnrollment(id, decision, actorId, note, opts));
		} catch (err) {
			results.push({ id, error: err.message });
		}
	}
	return results;
};

// attendance.enrollment_id KHÔNG cascade (2 đường CASCADE cùng hội tụ về
// attendance qua session_id lẫn enrollment_id bị SQL Server chặn — xem ghi
// chú trong migration) — phải tự xóa điểm danh liên quan trước.
const removeEnrollment = async (enrollmentId, actorId = null) => {
	const pool = await getPool();
	const r = await pool.request().input('id', sql.VarChar(20), enrollmentId).query(`
    SELECT e.program_id, e.course_id, e.status, c.training_type_id, c.is_rolling
    FROM course_enrollments e JOIN courses c ON c.id = e.course_id WHERE e.id = @id`);
	// Đã cấp giấy chứng nhận (còn hiệu lực hay đã thu hồi) thì không xóa — khóa ngoại sẽ xóa
	// theo giấy mà CME tự động vẫn còn, và mất hồ sơ (TT 32/2023 Điều 9.4). Kiểm ngay trong
	// câu DELETE; 0 dòng vì có giấy ⇒ ném 409, transaction rollback (kể cả điểm danh đã xóa).
	// File hồ sơ đăng ký (training_files 'course_registration') không xóa theo khóa ngoại ⇒ dọn
	// trong cùng transaction, xóa file trên đĩa sau commit (require muộn: tránh vòng phụ thuộc)
	const { removeDossierFilesTx } = require('../registration/registrationAnonymizeService');
	let dossierUrls = [];
	await withTransaction(async (tx) => {
		const run = (text) => tx.request().input('id', sql.VarChar(20), enrollmentId).query(text);
		await run('DELETE FROM attendance WHERE enrollment_id = @id');
		dossierUrls = await removeDossierFilesTx(tx, enrollmentId, actorId);
		// Khoản học phí đã xác nhận (có số biên lai) cũng chặn xóa: FK CASCADE sẽ xóa chứng từ
		// tài chính và số biên lai MAX+1 có thể bị cấp lại cho khoản khác.
		const del = await run(`DELETE FROM course_enrollments WHERE id = @id
      AND NOT EXISTS (SELECT 1 FROM certificates ce WHERE ce.enrollment_id = @id)
      AND NOT EXISTS (SELECT 1 FROM tuition_payments p WHERE p.enrollment_id = @id AND p.status = 'confirmed')`);
		if (del.rowsAffected[0]) return;
		const cert = await run('SELECT 1 AS x FROM certificates WHERE enrollment_id = @id');
		if (cert.recordset[0])
			throw httpError(
				409,
				'Học viên đã được cấp giấy chứng nhận, không thể xóa lượt ghi danh. Hãy thu hồi giấy chứng nhận thay vì xóa.',
			);
		const paid = await run(
			"SELECT 1 AS x FROM tuition_payments WHERE enrollment_id = @id AND status = 'confirmed'",
		);
		if (paid.recordset[0])
			throw httpError(
				409,
				'Học viên đã có khoản học phí được xác nhận (đã cấp biên lai), không thể xóa lượt ghi danh.',
			);
	});
	for (const url of dossierUrls) removeUploadedFile(url);
	await formCustomValueService.remove('course_registration', enrollmentId);
	await formCustomValueService.remove('enrollment', enrollmentId);
	broadcast('update', { entity: 'course_enrollment' });
	// Rút khỏi lớp chưa khai giảng ⇒ người đầu danh sách chờ của chương trình được gọi vào.
	const gone = r.recordset[0];
	if (gone?.status === 'approved' && gone.program_id && programClassService.appliesTo(gone))
		await programClassService.fillFromWaitlist(gone.course_id, actorId, {
			programId: gone.program_id,
		});
};

module.exports = {
	listEnrollments,
	getEnrollment,
	registerTrainee,
	listStaffCandidates,
	registerStaff,
	decideEnrollment,
	bulkDecideEnrollments,
	removeEnrollment,
};
