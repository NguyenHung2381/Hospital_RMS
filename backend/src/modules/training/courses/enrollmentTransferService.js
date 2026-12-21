/**
 * enrollmentTransferService.js — "Chuyển lớp / khóa" cho 1 hồ sơ ghi danh.
 *
 * - Cùng khóa, khác lớp: giao cho programClassService.moveToClass (chỉ hồ sơ đã duyệt).
 * - Sang khóa (đợt) khác cùng chương trình: đổi course_id / class_id của CHÍNH hồ sơ, nên
 *   bản khai đăng ký, hồ sơ giấy tờ, học phí và các lần nộp tiền đi theo (học phí tính theo
 *   chương trình — không đổi). Không đổi chương trình: đổi chương trình là đăng ký mới.
 *   Hồ sơ đã có dữ liệu học tập ở khóa cũ (điểm danh, điểm, bài thi, chứng chỉ, kết quả
 *   thực hành, bài học đã hoàn thành) thì không chuyển — dữ liệu đó gắn với buổi học / bài
 *   thi của khóa cũ, chuyển sang sẽ lạc chỗ.
 *
 * Trạng thái ở khóa đích: chờ duyệt giữ chờ duyệt; đã duyệt phải có chỗ trong lớp đích
 * (đầy ⇒ 409); đang chờ (danh sách chờ) có chỗ thì vào lớp, hết chỗ thì vẫn chờ ở khóa đích.
 */
const { getPool, sql, nowSql, vnTodaySql, withTransaction } = require('../../../config/db');
const { broadcast } = require('../../events/eventService');
const { httpError } = require('../../../utils/httpError');
const { mapInBatches } = require('../../../utils/mapInBatches');
const logger = require('../../../config/logger');
const programClassService = require('./programClassService');
const admissionEmail = require('./admissionEmail');
const traineeAccountService = require('../trainees/traineeAccountService');
const enrollmentEventService = require('./enrollmentEventService');
const { assertNotLecturerOfCourse } = require('./courseEnrollmentService');
const { ASSIGNED_EXISTS_SQL, courseScope } = require('./coursePolicy');

const { roomOf, classIdOf } = programClassService;

const MOVABLE = ['approved', 'pending', 'waitlisted'];

const ENROLLMENT_SQL = `
  SELECT e.id, e.course_id, e.trainee_id, e.program_id, e.class_id, e.status,
         t.full_name AS trainee_name, c.name AS course_name
  FROM course_enrollments e
  JOIN trainees t ON t.id = e.trainee_id
  JOIN courses c ON c.id = e.course_id
  WHERE e.id = @id`;

// Dữ liệu học tập đã phát sinh ở khóa hiện tại — có thì không chuyển khóa được.
const STARTED_SQL = `
  SELECT
    (SELECT COUNT(*) FROM attendance WHERE enrollment_id = @id) AS attendance,
    (SELECT COUNT(*) FROM grades WHERE enrollment_id = @id) AS grades,
    (SELECT COUNT(*) FROM exam_attempts WHERE enrollment_id = @id) AS exams,
    (SELECT COUNT(*) FROM certificates WHERE enrollment_id = @id) AS certificates,
    (SELECT COUNT(*) FROM enrollment_rotations WHERE enrollment_id = @id AND result <> 'pending') AS rotations,
    (SELECT COUNT(*) FROM enrollment_lessons WHERE enrollment_id = @id AND status = 'done') AS lessons`;

const STARTED_LABELS = {
	attendance: 'điểm danh',
	grades: 'điểm',
	exams: 'bài thi',
	certificates: 'chứng chỉ',
	rotations: 'kết quả thực hành',
	lessons: 'bài học đã hoàn thành',
};

/** Khóa nhận được người: chưa hủy, chưa kết thúc (theo ngày), có chương trình của hồ sơ. */
const OPEN_COURSE_SQL = (c) => `${c}.status NOT IN ('cancelled', 'closed', 'completed')
    AND (${c}.is_rolling = 'true' OR ${c}.end_date IS NULL OR ${c}.end_date >= ${vnTodaySql})`;

const loadEnrollment = async (id, q) => {
	const req = q ? q() : (await getPool()).request();
	const e = (await req.input('id', sql.VarChar(20), id).query(ENROLLMENT_SQL)).recordset[0];
	if (!e) throw httpError(404, 'Không tìm thấy hồ sơ ghi danh');
	return e;
};

/** Các lớp (của chương trình hồ sơ) gọn cho giao diện. */
const classView = (k) => ({
	class_id: k.class_id,
	class_no: k.class_no,
	class_max: k.class_max,
	class_approved: k.class_approved,
	class_min: k.class_min,
	opened: !!k.class_opened_at,
	started: !!k.started,
	start_date: k.class_start,
	end_date: k.class_end,
	room: Number.isFinite(roomOf(k)) ? roomOf(k) : null,
});

/**
 * Nơi có thể chuyển hồ sơ tới: các lớp khác của khóa hiện tại (chỉ khi đã duyệt) và các
 * khóa khác còn nhận người có cùng chương trình. Phạm vi 'assigned' chỉ thấy khóa mình được
 * phân công.
 */
const listTargets = async (enrollmentId, actor) => {
	const e = await loadEnrollment(enrollmentId);
	if (!e.program_id) throw httpError(400, 'Hồ sơ chưa có chương trình — không chuyển được.');
	const pool = await getPool();
	const req = pool
		.request()
		.input('program_id', sql.VarChar(20), e.program_id)
		.input('course_id', sql.VarChar(20), e.course_id)
		.input('trainee_id', sql.VarChar(20), e.trainee_id);
	let scopeSql = '';
	if (actor && courseScope(actor, 'approve') === 'assigned') {
		scopeSql = ` AND ${ASSIGNED_EXISTS_SQL}`;
		req.input('actor_id', sql.VarChar(20), actor.id);
	}
	const courses = (
		await req.query(`
      SELECT c.id, c.name, c.start_date, c.end_date, c.is_rolling,
             (c.id = @course_id) AS is_current,
             EXISTS (SELECT 1 FROM course_enrollments d
                     WHERE d.course_id = c.id AND d.trainee_id = @trainee_id
                       AND d.program_id = @program_id AND c.id <> @course_id) AS duplicate
      FROM courses c
      WHERE EXISTS (SELECT 1 FROM course_programs cp WHERE cp.course_id = c.id AND cp.program_id = @program_id)
        AND (c.id = @course_id OR (${OPEN_COURSE_SQL('c')}${scopeSql}))
      ORDER BY (c.id = @course_id) DESC, c.start_date NULLS LAST, c.created_at, c.id`)
	).recordset;
	const classesByCourse = await mapInBatches(courses, 4, (c) =>
		programClassService.classesOfProgram(c.id, e.program_id),
	);
	const out = [];
	let sourceRule = false;
	for (const [i, c] of courses.entries()) {
		const classes = classesByCourse[i];
		const isCurrent = !!c.is_current;
		if (isCurrent) sourceRule = !!classes[0]?.class_rule;
		// Khóa hiện tại = đổi lớp: hồ sơ đã duyệt + khóa xét lớp. Chương trình mới 1 lớp vẫn hiện —
		// giao diện cho "Mở lớp mới" rồi chuyển sang ngay.
		if (isCurrent && !(e.status === 'approved' && classes[0]?.class_rule)) continue;
		out.push({
			course_id: c.id,
			course_name: c.name,
			start_date: c.start_date,
			end_date: c.end_date,
			is_rolling: !!c.is_rolling,
			is_current: isCurrent,
			duplicate: !!c.duplicate,
			class_rule: !!classes[0]?.class_rule,
			classes: classes.map(classView),
		});
	}
	return {
		enrollment: {
			id: e.id,
			status: e.status,
			course_id: e.course_id,
			course_name: e.course_name,
			program_id: e.program_id,
			class_id: e.class_id,
			trainee_name: e.trainee_name,
			// Khóa hiện tại xét sĩ số theo lớp (có danh sách chờ nhận chỗ trống khi rời lớp)
			class_rule: sourceRule,
		},
		targets: out,
	};
};

/**
 * Chuyển 1 hồ sơ sang lớp classId của khóa courseId (classId bỏ trống ⇒ lớp còn chỗ đầu tiên).
 * @returns {Promise<{ course_id: string, course_name: string, class_no: number|null, status: string }>}
 */
const transfer = async (enrollmentId, { courseId, classId = null }, actor) => {
	const actorId = actor.id;
	const current = await loadEnrollment(enrollmentId);
	if (courseId === current.course_id) {
		if (!classId) throw httpError(400, 'Vui lòng chọn lớp');
		const r = await programClassService.moveToClass(courseId, [enrollmentId], classId, actorId);
		return {
			course_id: courseId,
			course_name: current.course_name,
			class_no: r.class_no,
			status: 'approved',
		};
	}

	let result;
	let source;
	let target;
	await withTransaction(async (tx) => {
		const q = () => new sql.Request(tx);
		// Cùng khóa với fillFromWaitlist / duyệt: không 2 thao tác cùng chiếm 1 chỗ trống.
		await programClassService.lockWaitlist(tx);
		const e = await loadEnrollment(enrollmentId, q);
		source = e;
		if (!MOVABLE.includes(e.status))
			throw httpError(409, 'Hồ sơ đã bị từ chối / hủy duyệt — duyệt lại trước khi chuyển khóa.');
		if (!e.program_id) throw httpError(400, 'Hồ sơ chưa có chương trình — không chuyển được.');

		const scope = courseScope(actor, 'approve') === 'assigned';
		// 1 câu: khóa đích + hồ sơ trùng ở khóa đích + dữ liệu học tập đã có (STARTED_SQL, cột s.*)
		// — vẫn báo lỗi theo thứ tự 404 → 403 → đã kết thúc → thiếu chương trình → trùng → đã học.
		const reqC = q()
			.input('id', sql.VarChar(20), e.id)
			.input('course_id', sql.VarChar(20), courseId)
			.input('trainee_id', sql.VarChar(20), e.trainee_id)
			.input('program_id', sql.VarChar(20), e.program_id);
		if (scope) reqC.input('actor_id', sql.VarChar(20), actorId);
		const course = (
			await reqC.query(`
        SELECT c.id, c.name, (${OPEN_COURSE_SQL('c')}) AS open,
               EXISTS (SELECT 1 FROM course_programs cp WHERE cp.course_id = c.id AND cp.program_id = @program_id) AS has_program,
               EXISTS (SELECT 1 FROM course_enrollments d
                       WHERE d.course_id = @course_id AND d.trainee_id = @trainee_id AND d.program_id = @program_id) AS dup,
               s.*
               ${scope ? `, ${ASSIGNED_EXISTS_SQL} AS in_scope` : ''}
        FROM courses c CROSS JOIN (${STARTED_SQL}) s WHERE c.id = @course_id`)
		).recordset[0];
		if (!course) throw httpError(404, 'Không tìm thấy khóa học đích');
		if (scope && !course.in_scope)
			throw httpError(403, 'Không có quyền thao tác trên khóa học này');
		if (!course.open) throw httpError(409, 'Khóa đích đã hủy hoặc đã kết thúc.');
		if (!course.has_program) throw httpError(409, 'Khóa đích không có chương trình của học viên.');
		if (course.dup)
			throw httpError(409, `${e.trainee_name} đã có hồ sơ chương trình này ở khóa đích.`);

		await assertNotLecturerOfCourse(courseId, e.trainee_id, tx);

		const found = Object.keys(STARTED_LABELS).filter((k) => Number(course[k]) > 0);
		if (found.length)
			throw httpError(
				409,
				`Học viên đã có ${found.map((k) => STARTED_LABELS[k]).join(', ')} ở khóa hiện tại — không chuyển khóa được.`,
			);

		const classes = await programClassService.classesOfProgram(courseId, e.program_id, q);
		const rule = !!classes[0]?.class_rule;
		let status = e.status;
		let k = null;
		if (rule && status !== 'pending') {
			k = classId
				? classes.find((x) => x.class_id === classId)
				: classes.find((x) => roomOf(x) > 0);
			if (classId && !k) throw httpError(404, 'Không tìm thấy lớp trong khóa đích.');
			if (k && roomOf(k) > 0) status = 'approved';
			else if (e.status === 'waitlisted')
				k = null; // hết chỗ: vẫn chờ, ở khóa đích
			else
				throw httpError(
					409,
					k
						? `Lớp ${k.class_no} của khóa đích đã đủ sĩ số tối đa.`
						: 'Các lớp của khóa đích đã đủ sĩ số tối đa.',
				);
		} else if (!rule && status === 'waitlisted') {
			status = 'approved'; // khóa không giới hạn sĩ số: không có danh sách chờ
		}
		if (classId && !k && status === 'pending')
			throw httpError(400, 'Hồ sơ chưa duyệt — chỉ chọn khóa, lớp được xếp khi duyệt.');

		await q()
			.input('id', sql.VarChar(20), e.id)
			.input('course_id', sql.VarChar(20), courseId)
			.input('class_id', sql.VarChar(20), k ? classIdOf(k) : null)
			.input('status', sql.VarChar(15), status)
			.input('actor_id', sql.VarChar(20), actorId).query(`
        UPDATE course_enrollments
        SET course_id = @course_id, class_id = @class_id, status = @status,
            updated_at = ${nowSql}, updated_by = @actor_id
        WHERE id = @id`);
		target = k;
		result = {
			course_id: courseId,
			course_name: course.name,
			class_no: k?.class_no ?? null,
			status,
		};
	});

	broadcast('update', { entity: 'course' });
	broadcast('update', { entity: 'course_enrollment' });
	logger.info(
		`[enrollment-transfer] ${enrollmentId}: ${source.course_id} → ${courseId} (${source.status} → ${result.status}) by ${actorId}`,
	);
	await enrollmentEventService.record(enrollmentId, 'transfer', {
		from: source.course_name,
		to: result.class_no ? `${result.course_name} · Lớp ${result.class_no}` : result.course_name,
		actorId,
	});

	// Báo học viên: vào lớp đã mở ⇒ thư trúng tuyển; còn lại ⇒ thư báo chuyển khóa.
	const notice = (ids) =>
		programClassService.mailTrainees(
			ids,
			(r) => `Bạn đã được chuyển sang ${r.course_name}`,
			result.status === 'approved'
				? `Phòng Đào tạo đã chuyển bạn từ ${source.course_name} sang ${result.course_name}. Lịch học sẽ được thông báo khi lớp được xếp lịch.`
				: result.status === 'waitlisted'
					? `Phòng Đào tạo đã chuyển hồ sơ chờ của bạn từ ${source.course_name} sang ${result.course_name}. Bạn sẽ được báo khi lớp có chỗ.`
					: `Phòng Đào tạo đã chuyển hồ sơ đăng ký của bạn từ ${source.course_name} sang ${result.course_name}. Hồ sơ đang chờ duyệt.`,
		);
	if (result.status === 'approved') {
		// Hồ sơ chờ duyệt / danh sách chờ thành "đã duyệt" ở khóa mới ⇒ cấp tài khoản như duyệt tay,
		// trước khi dựng thư trúng tuyển (thư ghi thông tin đăng nhập)
		await traineeAccountService.grantForEnrollments([enrollmentId], actorId);
		admissionEmail.sendAdmissionEmails([enrollmentId], { otherwise: notice });
	} else notice([enrollmentId]);

	// Sau giao dịch: lỗi báo tin / gọi người chờ không được làm thao tác (đã ghi) trông như thất bại.
	try {
		if (result.status === 'approved' && target)
			await programClassService.notifyIfReady(courseId, source.program_id, 1, target.class_id);
		// Hồ sơ rời một chỗ đã duyệt ở khóa cũ ⇒ người chờ của khóa cũ được gọi vào.
		if (source.status === 'approved')
			await programClassService.fillFromWaitlist(source.course_id, actorId, {
				programId: source.program_id,
			});
	} catch (err) {
		logger.error('[enrollment-transfer] after-transfer failed:', err.message);
	}
	return result;
};

module.exports = { listTargets, transfer };
