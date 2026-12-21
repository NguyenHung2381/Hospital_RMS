const {
	getPool,
	sql,
	withTransaction,
	queryAll,
	nowSql,
	formatDate,
	castBool,
	queryBatch,
} = require('../../../config/db');
const { genLecturerAssignmentId } = require('../../../utils/idGenerator');
const { isUniqueViolation } = require('../../../utils/dbErrors');
const { broadcast } = require('../../events/eventService');
const { ROLE, roleIdOf } = require('../../access/roleCodes');
const { httpError } = require('../../../utils/httpError');
const lecturerService = require('../lecturers/lecturerService');
const logger = require('../../../config/logger');

// lecturer_assignments.subject_id trỏ program_lessons (tên cột cũ từ thời "môn học").
// role: 'main' = GV chính (mỗi bài tối đa 1, UQ_lecass_main) | 'assistant' = GV phụ.
// subject_id NULL = phân công cả khóa. Xem 2026-11-20_lecturer_assignment_roles.sql.

// ─── Phân công giảng viên ────────────────────────────────────────────────
const listAssignments = async (courseId) => {
	const pool = await getPool();
	const r = await pool.request().input('course_id', sql.VarChar(20), courseId).query(`
    SELECT a.*, l.full_name AS lecturer_name, l.specialty, s.title AS subject_name
    FROM lecturer_assignments a
    JOIN lecturers l ON l.id = a.lecturer_id
    LEFT JOIN program_lessons s ON s.id = a.subject_id
    WHERE a.course_id = @course_id
    ORDER BY a.created_at DESC
  `);
	return r.recordset;
};

// Bài học (không tính vòng thực hành GPHN) thuộc các chương trình của khóa — các
// dòng của bảng Bài học × Giảng viên. 1 bài nằm ở 2 chương trình của khóa chỉ lấy 1 dòng;
// program_ids (cách nhau dấu phẩy) để lọc lịch học theo chương trình.
const listCourseLessons = async (courseId) => {
	const pool = await getPool();
	const r = await pool.request().input('course_id', sql.VarChar(20), courseId).query(`
    SELECT pl.id, pl.code, pl.title, pl.theory_hours, pl.practice_hours, pl.total_hours,
           MIN(tp.name) AS program_name, STRING_AGG(cp.program_id, ',') AS program_ids
    FROM course_programs cp
    JOIN training_programs tp ON tp.id = cp.program_id
    JOIN lesson_programs lp ON lp.program_id = cp.program_id
    JOIN program_lessons pl ON pl.id = lp.lesson_id AND pl.lesson_kind <> 'rotation' AND pl.is_active = 'true'
    WHERE cp.course_id = @course_id AND cp.class_no = 1
    GROUP BY pl.id, pl.code, pl.title, pl.theory_hours, pl.practice_hours, pl.total_hours
    ORDER BY MIN(tp.name), MIN(lp.display_order), pl.title
  `);
	return r.recordset;
};

/** Tiền tố id cho nhân viên có CCHN chưa là giảng viên trong ô chọn — phân công thì tự tạo hồ sơ GV. */
const STAFF_PREFIX = 'user:';

/**
 * Ứng viên giảng viên của khóa, `group`:
 * - 'department': GV có tài khoản thuộc khoa của chương trình trong khóa
 * - 'staff': nhân viên khoa đó có CCHN, chưa là GV (id = 'user:<user_id>')
 * - 'other': chuyên gia ngoài viện / GV chưa gắn tài khoản (chưa biết khoa) / GV đã phân công
 * GV đã biết thuộc khoa khác thì ẩn. Chương trình không gắn khoa ⇒ lấy mọi GV.
 */
const listLecturerCandidates = async (courseId) => {
	const pool = await getPool();
	// Khoa của các chương trình trong khóa (rỗng ⇒ không giới hạn theo khoa)
	const depts = `(SELECT tp.department_id FROM course_programs cp JOIN training_programs tp ON tp.id = cp.program_id
          WHERE cp.course_id = @course_id AND tp.department_id IS NOT NULL)`;
	const r = await pool.request().input('course_id', sql.VarChar(20), courseId).query(`
    SELECT l.id, l.full_name, l.specialty, l.is_external, l.academic_degree, l.academic_rank,
           d.name AS department_name,
           CASE WHEN u.department_id IN ${depts} THEN 'department' ELSE 'other' END AS "group"
    FROM lecturers l
    LEFT JOIN users u ON u.id = l.user_id
    LEFT JOIN departments d ON d.id = u.department_id
    WHERE l.is_active = 'true'
      AND (NOT EXISTS ${depts} OR u.department_id IS NULL OR u.department_id IN ${depts}
        OR l.id IN (SELECT lecturer_id FROM lecturer_assignments WHERE course_id = @course_id))
    UNION ALL
    SELECT CONCAT('${STAFF_PREFIX}', u.id), u.full_name, sl.primary_specialty, ${castBool("'false'")}, NULL, NULL,
           d.name, 'staff'
    FROM staff_practice_licenses sl
    JOIN users u ON u.id = sl.user_id
    LEFT JOIN departments d ON d.id = u.department_id
    WHERE sl.license_no IS NOT NULL AND u.is_active = 'true'
      AND u.department_id IN ${depts}
      AND NOT EXISTS (SELECT 1 FROM lecturers l WHERE l.user_id = u.id)
    ORDER BY full_name;
  `);
	return r.recordset;
};

// 'user:<id>' (nhân viên có CCHN) ⇒ hồ sơ GV của người đó, chưa có thì tạo.
// courseId: khóa sắp phân công — người đang học khóa đó (đã duyệt / danh sách chờ, cùng điều
// kiện với assertAssignable) bị chặn TRƯỚC khi tạo hồ sơ GV, không để lại hồ sơ GV mới khi
// phân công bị từ chối.
const resolveLecturerId = async (id, actorId, courseId = null) => {
	if (!id || !String(id).startsWith(STAFF_PREFIX)) return id;
	const userId = String(id).slice(STAFF_PREFIX.length);
	const pool = await getPool();
	const r = await pool
		.request()
		.input('uid', sql.VarChar(20), userId)
		.input('course_id', sql.VarChar(20), courseId).query(`
    SELECT (SELECT id FROM lecturers WHERE user_id = @uid ORDER BY id OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY) AS lecturer_id,
           sl.license_no, u.full_name,
           (SELECT COUNT(*) FROM course_enrollments e
            JOIN trainees t ON t.id = e.trainee_id
            WHERE e.course_id = @course_id AND e.status IN ('approved', 'waitlisted')
              AND (t.staff_user_id = u.id
                OR (u.person_id IS NOT NULL AND t.person_id = u.person_id))) AS enrolled
    FROM users u LEFT JOIN staff_practice_licenses sl ON sl.user_id = u.id
    WHERE u.id = @uid
  `);
	const row = r.recordset[0];
	if (row?.lecturer_id) return row.lecturer_id;
	if (!row?.license_no) throw httpError(400, 'Nhân viên không có chứng chỉ hành nghề.');
	if (courseId && Number(row.enrolled) > 0)
		throw httpError(
			400,
			`${row.full_name} đang là học viên của khóa học, không thể phân công làm giảng viên.`,
		);
	const { created, skipped } = await lecturerService.createFromStaff([userId], actorId);
	if (!created[0]) throw httpError(400, skipped[0]?.reason || 'Không tạo được hồ sơ giảng viên.');
	return created[0].id;
};

// Không phân công học viên làm giảng viên: chặn tài khoản học viên (VT08) và
// người đang học chính khóa này (khớp theo hồ sơ người / tài khoản). Chỉ tính ghi
// danh đã được duyệt / danh sách chờ — đăng ký 'pending' từ cổng công khai (ẩn danh)
// chưa ai xác minh nên không được chặn việc phân công giảng viên.
const assertAssignable = async (request, courseId, lecturerId) => {
	const check = await request
		.input('course_id', sql.VarChar(20), courseId)
		.input('lecturer_id', sql.VarChar(20), lecturerId).query(`
      SELECT l.full_name, l.is_active, u.role_id,
             (SELECT COUNT(*) FROM course_enrollments e
              JOIN trainees t ON t.id = e.trainee_id
              WHERE e.course_id = @course_id AND e.status IN ('approved', 'waitlisted')
                AND ((l.person_id IS NOT NULL AND t.person_id = l.person_id)
                  OR (l.user_id IS NOT NULL AND t.staff_user_id = l.user_id))) AS enrolled
      FROM lecturers l
      LEFT JOIN users u ON u.id = l.user_id
      WHERE l.id = @lecturer_id
    `);
	const lec = check.recordset[0];
	if (!lec || !lec.is_active) {
		throw httpError(404, 'Giảng viên không tồn tại hoặc đã ngừng hoạt động.');
	}
	if (lec.role_id && lec.role_id === (await roleIdOf(ROLE.TRAINEE))) {
		throw httpError(400, 'Không thể phân công tài khoản học viên làm giảng viên.');
	}
	if (lec.enrolled > 0) {
		throw httpError(
			400,
			`${lec.full_name} đang là học viên của khóa học, không thể phân công làm giảng viên.`,
		);
	}
};

// tx: transaction (khoá sinh mã giữ tới khi commit)
const insertAssignment = async (
	tx,
	{ courseId, lecturerId, subjectId, role, hours, note, actorId },
) =>
	queryBatch(
		new sql.Request(tx)
			.input('new_id', sql.VarChar(20), await genLecturerAssignmentId(tx))
			.input('actor_id', sql.VarChar(20), actorId)
			.input('course_id', sql.VarChar(20), courseId)
			.input('lecturer_id', sql.VarChar(20), lecturerId)
			.input('subject_id', sql.VarChar(20), subjectId || null)
			.input('role', sql.VarChar(10), role === 'assistant' ? 'assistant' : 'main')
			.input('hours', sql.Int, hours ?? null)
			.input('note', sql.NVarChar(255), note || null),
		[
			`INSERT INTO lecturer_assignments (id, course_id, lecturer_id, subject_id, role, hours, note, created_by)
      VALUES (@new_id, @course_id, @lecturer_id, @subject_id, @role, @hours, @note, @actor_id)`,
			`SELECT @new_id AS id`,
		],
	);

// maxHours (nếu có): trần số tiết — giờ giảng là cơ sở tính tín chỉ CME tự động nên không được
// vượt số tiết của bài / chương trình. clamp=true: cắt xuống trần thay vì báo lỗi (đồng bộ nền).
const toHours = (v, maxHours = null, clamp = false) => {
	if (v === undefined || v === null || v === '') return null;
	const n = Number(v);
	if (!Number.isInteger(n) || n < 0) throw httpError(400, 'Số tiết phải là số nguyên không âm.');
	if (maxHours !== null && n > maxHours) {
		if (clamp) return maxHours;
		throw httpError(
			400,
			`Số tiết không được vượt quá ${maxHours} tiết (số tiết của bài học / chương trình).`,
		);
	}
	return n;
};

const hasValue = (v) => v !== undefined && v !== null && v !== '';

// Số tiết LT + TH của 1 bài học (chưa khai ⇒ 0) — khớp cách courseCmeService tính số tiết bài.
const lessonHoursOf = async (req, lessonId) => {
	const r = await req.input('lesson_id', sql.VarChar(20), lessonId).query(`
    SELECT COALESCE(theory_hours, 0) + COALESCE(practice_hours, 0) AS max_hours
    FROM program_lessons WHERE id = @lesson_id`);
	return Number(r.recordset[0]?.max_hours ?? 0);
};

// Phân công cả khóa (không gắn bài): trần = tổng số tiết LT + TH các chương trình của khóa.
const courseHoursOf = async (req, courseId) => {
	const r = await req.input('course_id', sql.VarChar(20), courseId).query(`
    SELECT COALESCE(SUM(COALESCE(tp.theory_hours, 0) + COALESCE(tp.practice_hours, 0)), 0) AS max_hours
    FROM course_programs cp JOIN training_programs tp ON tp.id = cp.program_id
    WHERE cp.course_id = @course_id AND cp.class_no = 1`);
	return Number(r.recordset[0]?.max_hours ?? 0);
};

const assignLecturer = async (courseId, data, actorId) => {
	const pool = await getPool();
	// Kiểm số tiết TRƯỚC khi có thể tạo hồ sơ GV từ nhân viên (resolveLecturerId): sai thì
	// không để lại hồ sơ GV mới. Chỉ truy vấn trần khi có nhập số tiết.
	let maxHours = null;
	if (hasValue(data.hours)) {
		maxHours = data.subject_id
			? await lessonHoursOf(pool.request(), data.subject_id)
			: await courseHoursOf(pool.request(), courseId);
	}
	const hours = toHours(data.hours, maxHours);
	const lecturerId = await resolveLecturerId(data.lecturer_id, actorId, courseId);
	await assertAssignable(pool.request(), courseId, lecturerId);
	try {
		const result = await withTransaction((tx) =>
			insertAssignment(tx, {
				courseId,
				lecturerId,
				subjectId: data.subject_id,
				role: data.role,
				hours,
				note: data.note,
				actorId,
			}),
		);
		broadcast('update', { entity: 'lecturer_assignment' });
		return { id: result.recordset[0].id };
	} catch (err) {
		if (isUniqueViolation(err)) {
			throw httpError(409, 'Giảng viên đã được phân công (hoặc bài đã có giảng viên chính).');
		}
		throw err;
	}
};

/**
 * Đặt lại toàn bộ giảng viên của 1 bài trong khóa (1 dòng của bảng Bài học × Giảng viên).
 * data = { main: { lecturer_id, hours } | null, assistants: [{ lecturer_id, hours }] }.
 * GV bị bỏ khỏi bài thì xóa phân công; GV giữ lại thì giữ nguyên mã phân công.
 */
const setLessonLecturers = async (
	courseId,
	lessonId,
	data,
	actorId,
	{ clampHours = false } = {},
) => {
	const pool = await getPool();
	// Trần số tiết mỗi GV = số tiết LT + TH của bài (chỉ truy vấn khi có nhập số tiết)
	const anyHours = [...(data.assistants || []), data.main].some(
		(a) => a?.lecturer_id && hasValue(a.hours),
	);
	const maxHours = anyHours ? await lessonHoursOf(pool.request(), lessonId) : null;
	// Kiểm bài thuộc khóa + số tiết TRƯỚC khi tạo hồ sơ GV từ nhân viên (resolveLecturerId):
	// bị từ chối thì danh mục giảng viên không thay đổi.
	const inCourse = await pool
		.request()
		.input('course_id', sql.VarChar(20), courseId)
		.input('lesson_id', sql.VarChar(20), lessonId).query(`
      SELECT 1 AS ok WHERE EXISTS (SELECT 1 FROM course_programs cp
      JOIN lesson_programs lp ON lp.program_id = cp.program_id
      WHERE cp.course_id = @course_id AND lp.lesson_id = @lesson_id)
    `);
	if (!inCourse.recordset.length) {
		throw httpError(400, 'Bài học không thuộc chương trình của khóa học.');
	}
	const picks = [
		...(data.assistants || [])
			.filter((a) => a?.lecturer_id)
			.map((a) => ({ id: a.lecturer_id, role: 'assistant', hours: a.hours })),
		// GV chính ghi đè nếu trùng người với GV phụ (đặt sau cùng)
		...(data.main?.lecturer_id
			? [{ id: data.main.lecturer_id, role: 'main', hours: data.main.hours }]
			: []),
	].map((p) => ({ ...p, hours: toHours(p.hours, maxHours, clampHours) }));
	// GV có sẵn kiểm trước; nhân viên chưa có hồ sơ GV kiểm ngay trong resolveLecturerId
	const checked = new Set();
	for (const p of picks)
		if (!String(p.id).startsWith(STAFF_PREFIX) && !checked.has(p.id)) {
			await assertAssignable(pool.request(), courseId, p.id);
			checked.add(p.id);
		}
	const wanted = new Map();
	for (const p of picks)
		wanted.set(await resolveLecturerId(p.id, actorId, courseId), {
			role: p.role,
			hours: p.hours,
		});

	// Mã GV có được từ nhân viên ('user:…') — mã đã kiểm ở vòng trên thì không kiểm lại
	for (const lecturerId of wanted.keys())
		if (!checked.has(lecturerId)) await assertAssignable(pool.request(), courseId, lecturerId);

	await withTransaction(async (tx) => {
		const keep = [...wanted.keys()];
		const req = new sql.Request(tx)
			.input('course_id', sql.VarChar(20), courseId)
			.input('lesson_id', sql.VarChar(20), lessonId);
		keep.forEach((id, i) => req.input(`l${i}`, sql.VarChar(20), id));
		const notKept = keep.length
			? `AND lecturer_id NOT IN (${keep.map((_, i) => `@l${i}`).join(', ')})`
			: '';
		// Hạ hết về 'assistant' trước để đổi GV chính không vướng UQ_lecass_main.
		const sets = await queryAll(req, [
			`DELETE FROM lecturer_assignments
      WHERE course_id = @course_id AND subject_id = @lesson_id ${notKept}`,
			`UPDATE lecturer_assignments SET role = 'assistant'
      WHERE course_id = @course_id AND subject_id = @lesson_id`,
			`SELECT id, lecturer_id FROM lecturer_assignments
      WHERE course_id = @course_id AND subject_id = @lesson_id`,
		]);
		const existing = sets[sets.length - 1];
		const existingId = new Map(existing.map((r) => [r.lecturer_id, r.id]));
		for (const [lecturerId, { role, hours }] of wanted) {
			const id = existingId.get(lecturerId);
			if (id) {
				await new sql.Request(tx)
					.input('id', sql.VarChar(20), id)
					.input('role', sql.VarChar(10), role)
					.input('hours', sql.Int, hours)
					.input('actor_id', sql.VarChar(20), actorId).query(`
            UPDATE lecturer_assignments
            SET role = @role, hours = @hours, updated_at = ${nowSql}, updated_by = @actor_id
            WHERE id = @id
          `);
			} else {
				await insertAssignment(tx, {
					courseId,
					lecturerId,
					subjectId: lessonId,
					role,
					hours,
					note: null,
					actorId,
				});
			}
		}
	});
	broadcast('update', { entity: 'lecturer_assignment' });
};

/**
 * Phân công của 1 bài suy ra từ các buổi học: GV dạy nhiều buổi nhất (bằng nhau
 * thì GV dạy sớm nhất) là GV chính, còn lại là GV phụ. Giữ số tiết đã nhập của
 * người còn trong bài. rows: [{ lecturer_id, n, first_slot }] đã xếp theo thứ tự đó.
 */
const lessonLecturersFromSessions = (rows, hoursOf = new Map()) => {
	const pick = (r) => ({ lecturer_id: r.lecturer_id, hours: hoursOf.get(r.lecturer_id) ?? null });
	return rows.length ? { main: pick(rows[0]), assistants: rows.slice(1).map(pick) } : null;
};

// Giảng viên chọn ở buổi học: nhân viên CCHN ('user:<id>') ⇒ hồ sơ GV; chặn người
// không được dạy khóa này (học viên của khóa…) trước khi lưu buổi.
const resolveSessionLecturer = async (courseId, id, actorId) => {
	if (!id) return id;
	const lecturerId = await resolveLecturerId(id, actorId, courseId);
	const pool = await getPool();
	await assertAssignable(pool.request(), courseId, lecturerId);
	return lecturerId;
};

/**
 * Phân công 1 bài suy ra từ các buổi học, kèm phân công đang lưu:
 * { data (null = chưa buổi nào gán GV), existing: [{ lecturer_id, role, hours }], inCourse }.
 */
const lessonSyncPlan = async (courseId, lessonId) => {
	const pool = await getPool();
	const [mains, existing, inCourse, assistants] = await queryAll(
		pool
			.request()
			.input('course_id', sql.VarChar(20), courseId)
			.input('lesson_id', sql.VarChar(20), lessonId),
		[
			// GV chính của buổi: người đầu (class_sessions.lecturer_id) + GV chính thêm (role 'main').
			// Hòa số buổi ⇒ ưu tiên người đứng đầu ở nhiều buổi hơn (thứ tự ghi trong ô Giảng viên).
			`
      SELECT m.lecturer_id, COUNT(*) AS n,
             MIN(CONCAT(${formatDate('m.session_date', 'YYYY-MM-DD')}, COALESCE(m.start_time, ''))) AS first_slot
      FROM (
        SELECT lecturer_id, session_date, start_time, 1 AS head
        FROM class_sessions
        WHERE course_id = @course_id AND subject_id = @lesson_id AND lecturer_id IS NOT NULL
        UNION ALL
        SELECT sl.lecturer_id, cs.session_date, cs.start_time, 0 AS head
        FROM session_lecturers sl JOIN class_sessions cs ON cs.id = sl.session_id
        WHERE cs.course_id = @course_id AND cs.subject_id = @lesson_id AND sl.role = 'main'
      ) m
      GROUP BY m.lecturer_id
      ORDER BY COUNT(*) DESC, SUM(m.head) DESC, first_slot, m.lecturer_id
			`,
			`
      SELECT lecturer_id, role, hours FROM lecturer_assignments
      WHERE course_id = @course_id AND subject_id = @lesson_id
			`,
			`
      SELECT 1 AS ok WHERE EXISTS (SELECT 1 FROM course_programs cp
      JOIN lesson_programs lp ON lp.program_id = cp.program_id
      WHERE cp.course_id = @course_id AND lp.lesson_id = @lesson_id)
			`,
			// Trợ giảng các buổi (session_lecturers) ⇒ GV phụ của bài
			`
      SELECT sl.lecturer_id, COUNT(*) AS n
      FROM session_lecturers sl JOIN class_sessions cs ON cs.id = sl.session_id
      WHERE cs.course_id = @course_id AND cs.subject_id = @lesson_id AND sl.role = 'assistant'
      GROUP BY sl.lecturer_id
      ORDER BY COUNT(*) DESC, sl.lecturer_id
			`,
		],
	);
	const rows = [
		...mains,
		...assistants.filter((a) => !mains.some((m) => m.lecturer_id === a.lecturer_id)),
	];
	return {
		data: lessonLecturersFromSessions(rows, new Map(existing.map((x) => [x.lecturer_id, x.hours]))),
		existing,
		inCourse: inCourse.length > 0,
	};
};

// Phân công đang lưu đã đúng người, đúng GV chính như các buổi chưa. Bài chưa buổi nào gán GV /
// ngoài chương trình của khóa ⇒ đồng bộ bỏ qua nên coi như khớp.
const planInSync = ({ data, existing, inCourse }) => {
	if (!data || !inCourse) return true;
	const want = new Map([
		[data.main.lecturer_id, 'main'],
		...data.assistants.map((a) => [a.lecturer_id, 'assistant']),
	]);
	return existing.length === want.size && existing.every((x) => want.get(x.lecturer_id) === x.role);
};

/**
 * Đồng bộ phân công GV theo bài từ buổi học (bỏ ô "GV chính / GV phụ" nhập tay ở
 * bảng Lịch học): GV chính = người đứng chính nhiều buổi nhất; GV phụ = các GV chính
 * khác + trợ giảng của các buổi (session_lecturers). Bài chưa có buổi nào gán GV thì giữ nguyên phân công cũ; bài
 * ngoài chương trình của khóa thì bỏ qua. Lỗi ở đây không chặn việc lưu buổi học, nhưng trả về
 * { failed: [{ lessonId, message }] } để người gọi báo cho người dùng (phân công theo bài lệch buổi học).
 */
const syncLessonsFromSessions = async (courseId, lessonIds, actorId) => {
	const failed = [];
	for (const lessonId of new Set(lessonIds.filter(Boolean))) {
		try {
			const { data, inCourse } = await lessonSyncPlan(courseId, lessonId);
			// Số tiết đã lưu có thể vượt trần nếu bài vừa bị giảm số tiết ⇒ cắt xuống thay vì làm hỏng đồng bộ
			if (data && inCourse)
				await setLessonLecturers(courseId, lessonId, data, actorId, { clampHours: true });
		} catch (err) {
			logger.error(`[lecturer-assignment] đồng bộ GV bài ${lessonId}: ${err.message}`);
			failed.push({ lessonId, message: err.message });
		}
	}
	return { failed };
};

/** Các bài (trong lessonIds) có phân công theo bài lệch với buổi học — cần đồng bộ lại. */
const lessonsOutOfSync = async (courseId, lessonIds) => {
	const out = [];
	for (const lessonId of new Set(lessonIds.filter(Boolean))) {
		if (!planInSync(await lessonSyncPlan(courseId, lessonId))) out.push(lessonId);
	}
	return out;
};

const removeAssignment = async (assignmentId) => {
	const pool = await getPool();
	await pool
		.request()
		.input('id', sql.VarChar(20), assignmentId)
		.query('DELETE FROM lecturer_assignments WHERE id = @id');
	broadcast('update', { entity: 'lecturer_assignment' });
};

module.exports = {
	listAssignments,
	listCourseLessons,
	listLecturerCandidates,
	assignLecturer,
	setLessonLecturers,
	removeAssignment,
	lessonLecturersFromSessions,
	resolveSessionLecturer,
	syncLessonsFromSessions,
	lessonsOutOfSync,
	planInSync,
};
