/**
 * portalService.js — Dữ liệu "của tôi" cho cổng người dùng ngoài NCKH: khóa học
 * mình học / dạy, lịch học sắp tới, CME tích lũy trong năm. Chỉ đọc theo
 * actor.id (trainees.user_id / staff_user_id, lecturers.user_id, seminar_participants.user_id,
 * cme_records.user_id) nên không cần quyền courses:read / seminars:read.
 */
const {
	getPool,
	sql,
	queryAll,
	vnTodaySql: VN_TODAY,
	crossApply,
	dateAdd,
} = require('../../config/db');
const courseDocumentService = require('../training/courses/courseDocumentService');
const courseEnrollmentService = require('../training/courses/courseEnrollmentService');
const courseService = require('../training/courses/courseService');
const programClassService = require('../training/courses/programClassService');
const { SESSION_IN_PROGRAM_SQL, LECTURER_NAMES_SQL } = require('../training/courses/sessionScope');
const { TRAINEE_OF_USER_SQL } = require('../training/trainees/traineeOfUser');
const publicPortalService = require('../public/publicPortalService');
const examService = require('../training/exams/examService');
const practiceResultService = require('../training/courses/practiceResultService');
const trainingProgramService = require('../training/programs/trainingProgramService');
const { httpError } = require('../../utils/httpError');
const { ROLE, inputRoleId } = require('../access/roleCodes');
const { getUserCme } = require('../cme/cmeUserService');
const { getUserCycleSafe } = require('../cme/cmeCycleService');

const UPCOMING_DAYS = 30;

const withStatus = ({ enrollment_start_date, enrollment_end_date, ...c }) => ({
	...c,
	display_status: courseService.computeDisplayStatus(
		c,
		courseService.isEnrollmentOpenRow({ enrollment_start_date, enrollment_end_date }),
	),
});

const getMyTraining = async (actor) => {
	const pool = await getPool();
	const sets = await queryAll(pool.request().input('uid', sql.VarChar(20), actor.id), [
		`
    SELECT c.id, c.name, c.start_date, c.end_date, c.status,
           c.enrollment_start_date, c.enrollment_end_date,
           -- Khóa GPHN mở liên tục: trạng thái "đang học" + ngày thực hành của hồ sơ mình (như trang chi tiết)
           c.is_rolling, e.start_date AS practice_start, e.end_date AS practice_end,
           e.id AS enrollment_id, e.status AS enrollment_status, e.registered_at, tp.name AS program_name,
           ${programClassService.CLASS_NO_SQL('e')} AS class_no,
           CASE WHEN e.status = 'waitlisted' THEN ${programClassService.WAITLIST_POSITION_SQL('e')} END AS waitlist_position,
           cert.cert_no, cert.issue_date AS cert_issue_date, cert.status AS cert_status,
           (SELECT COUNT(*) FROM class_sessions s WHERE s.course_id = c.id AND ${SESSION_IN_PROGRAM_SQL('s', 'e')}) AS session_count,
           (SELECT COUNT(*) FROM attendance a JOIN class_sessions s ON s.id = a.session_id
            WHERE a.enrollment_id = e.id AND a.status IN ('present', 'late') AND ${SESSION_IN_PROGRAM_SQL('s', 'e')}) AS attended_count,
           (SELECT COUNT(*) FROM course_documents d WHERE d.course_id = c.id AND d.is_public = 'true')
           + (SELECT COUNT(*) FROM course_programs cp JOIN program_documents pd ON pd.program_id = cp.program_id
              WHERE cp.course_id = c.id AND cp.class_no = 1 AND pd.is_public = 'true'
                AND (e.program_id IS NULL OR cp.program_id = e.program_id)) AS document_count
    FROM course_enrollments e
    JOIN trainees t ON t.id = e.trainee_id AND ${TRAINEE_OF_USER_SQL('t')}
    JOIN courses c ON c.id = e.course_id
    LEFT JOIN training_programs tp ON tp.id = e.program_id
    LEFT JOIN certificates cert ON cert.enrollment_id = e.id
    ORDER BY c.start_date DESC
		`,
		`
    SELECT g.enrollment_id, s.title AS subject_name, g.theory_score, g.practice_score,
           g.theory_flag, g.practice_flag, g.regular_score, g.midterm_score,
           g.final_score, g.score, g.result, g.classification
    FROM grades g
    JOIN course_enrollments e ON e.id = g.enrollment_id
    JOIN trainees t ON t.id = e.trainee_id AND ${TRAINEE_OF_USER_SQL('t')}
    LEFT JOIN program_lessons s ON s.id = g.subject_id
		`,
		`
    SELECT c.id, c.name, c.start_date, c.end_date, c.status,
           c.enrollment_start_date, c.enrollment_end_date, x.subjects,
           (SELECT COUNT(*) FROM course_enrollments WHERE course_id = c.id AND status = 'approved') AS approved_count,
           (SELECT COUNT(*) FROM class_sessions WHERE course_id = c.id) AS session_count
    FROM courses c
    ${crossApply(
			`
      SELECT COUNT(*) AS n, STRING_AGG(s.title, ', ') AS subjects
      FROM lecturer_assignments la
      JOIN lecturers l ON l.id = la.lecturer_id AND l.user_id = @uid
      LEFT JOIN program_lessons s ON s.id = la.subject_id
      WHERE la.course_id = c.id
    `,
			'x',
		)}
    WHERE x.n > 0
    ORDER BY c.start_date DESC
		`,
		`
    SELECT sess.id, sess.course_id, c.name AS course_name, s.title AS subject_name,
           ${LECTURER_NAMES_SQL('sess', 'l')} AS lecturer_name, sess.session_date, sess.start_time, sess.end_time, sess.room,
           CASE WHEN EXISTS (
             SELECT 1 FROM lecturer_assignments la JOIN lecturers lec ON lec.id = la.lecturer_id
             WHERE la.course_id = c.id AND lec.user_id = @uid
           ) THEN 'teaching' ELSE 'learning' END AS my_role
    FROM class_sessions sess
    JOIN courses c ON c.id = sess.course_id AND c.status <> 'cancelled'
    LEFT JOIN program_lessons s ON s.id = sess.subject_id
    LEFT JOIN lecturers l ON l.id = sess.lecturer_id
    WHERE sess.session_date >= ${VN_TODAY}
      AND sess.session_date < ${dateAdd('DAY', UPCOMING_DAYS, VN_TODAY)}
      AND (
        EXISTS (SELECT 1 FROM course_enrollments e JOIN trainees t ON t.id = e.trainee_id
                WHERE e.course_id = c.id AND e.status = 'approved' AND ${TRAINEE_OF_USER_SQL('t')}
                  AND ${SESSION_IN_PROGRAM_SQL('sess', 'e')})
        OR EXISTS (SELECT 1 FROM lecturer_assignments la JOIN lecturers lec ON lec.id = la.lecturer_id
                   WHERE la.course_id = c.id AND lec.user_id = @uid)
      )
    ORDER BY sess.session_date, sess.start_time
		`,
		`
    -- Bài tôi dạy: từng bài được phân (GV chính / phụ) + số buổi mình đã được xếp dạy bài đó
    SELECT la.id, la.course_id, c.name AS course_name, c.start_date, c.end_date,
           s.code AS lesson_code, s.title AS lesson_title, la.role, la.hours,
           (SELECT COUNT(*) FROM class_sessions cs
            WHERE cs.course_id = la.course_id AND cs.subject_id = la.subject_id
              AND (cs.lecturer_id = la.lecturer_id
                OR EXISTS (SELECT 1 FROM session_lecturers sl
                           WHERE sl.session_id = cs.id AND sl.lecturer_id = la.lecturer_id))) AS session_count
    FROM lecturer_assignments la
    JOIN lecturers l ON l.id = la.lecturer_id AND l.user_id = @uid
    JOIN courses c ON c.id = la.course_id AND c.status <> 'cancelled'
    JOIN program_lessons s ON s.id = la.subject_id
    ORDER BY c.start_date DESC, c.name, s.title
		`,
	]);
	const [enrolled, grades, teaching, sessions, myLessons] = sets;
	// Đề đang mở mà mình chưa nộp — nhắc trên thẻ khóa học (tab "Thi online" đã gộp vào đây).
	const papers = await examService.listAvailablePapersForUser(actor);
	const openExamCount = (courseId) =>
		papers.filter(
			(p) => p.course_id === courseId && (!p.attempt_status || p.attempt_status === 'in_progress'),
		).length;

	const enrolledIds = new Set(enrolled.map((e) => e.id));
	const openCourses = (await publicPortalService.getOpenCourses()).filter(
		(c) => !enrolledIds.has(c.id),
	);

	return {
		enrolled: enrolled.map((e) => ({
			...withStatus(e),
			open_exam_count: openExamCount(e.id),
			grades: grades.filter((g) => g.enrollment_id === e.enrollment_id),
		})),
		teaching: teaching.map(withStatus),
		teaching_lessons: myLessons,
		upcoming_sessions: sessions,
		open_courses: openCourses,
	};
};

// Đã được duyệt trong khóa; programCol: và đúng chương trình đã chọn khi ghi danh
// (lượt ghi danh cũ chưa có chương trình thì xem được mọi chương trình của khóa).
const APPROVED_IN_COURSE = (courseCol, programCol) => `EXISTS (
    SELECT 1 FROM course_enrollments e JOIN trainees t ON t.id = e.trainee_id
    WHERE e.course_id = ${courseCol} AND e.status = 'approved' AND ${TRAINEE_OF_USER_SQL('t')}${
			programCol ? ` AND (e.program_id IS NULL OR e.program_id = ${programCol})` : ''
		})`;

// Tiến độ từng bài của 1 lượt ghi danh (enrollment_lessons — tính từ điểm danh,
// lessonProgressService) + số buổi của bài trong lớp mình / số buổi có mặt, và
// kết quả cả khóa. Chỉ gọi sau khi đã chắc lượt ghi danh là của actor.
const getEnrollmentProgress = async (enrollmentId) => {
	const pool = await getPool();
	const [progress, grades] = await queryAll(
		pool.request().input('eid', sql.VarChar(20), enrollmentId),
		[
			`
    SELECT el.lesson_id, el.status, el.completed_at,
           (SELECT COUNT(*) FROM class_sessions s
            WHERE s.course_id = e.course_id AND s.subject_id = el.lesson_id
              AND ${SESSION_IN_PROGRAM_SQL('s', 'e')}) AS session_count,
           (SELECT COUNT(*) FROM attendance a JOIN class_sessions s ON s.id = a.session_id
            WHERE a.enrollment_id = e.id AND s.subject_id = el.lesson_id
              AND a.status IN ('present', 'late')) AS attended_count
    FROM enrollment_lessons el
    JOIN course_enrollments e ON e.id = el.enrollment_id
    WHERE el.enrollment_id = @eid
		`,
			`
    SELECT g.theory_score, g.practice_score, g.theory_flag, g.practice_flag,
           g.score, g.result, g.classification,
           CASE WHEN g.locked_at IS NULL THEN 0 ELSE 1 END AS locked
    FROM grades g WHERE g.enrollment_id = @eid AND g.subject_id IS NULL
		`,
		],
	);
	const g = grades[0];
	return { progress, grade: g ? { ...g, locked: Number(g.locked) === 1 } : null };
};

/**
 * Gắn tiến độ vào bài của chương trình. Bài không có trong hồ sơ (vòng thực hành,
 * hoặc chương trình thêm bài sau khi ghi danh) ⇒ progress_status null.
 * @param {Record<string, any>[]} lessons
 * @param {Record<string, any>[]} progress
 * @returns {Record<string, any>[]}
 */
const mergeLessonProgress = (lessons, progress) => {
	const byLesson = new Map(progress.map((p) => [p.lesson_id, p]));
	return lessons.map((l) => {
		const p = byLesson.get(l.id);
		return {
			...l,
			progress_status: p ? p.status : null,
			completed_at: p ? p.completed_at : null,
			session_count: p ? Number(p.session_count) : 0,
			attended_count: p ? Number(p.attended_count) : 0,
		};
	});
};

// Chi tiết 1 khóa mình đang học: tài liệu học viên được xem (is_public) + đề thi.
// Chỉ học viên đã được duyệt mới thấy nội dung; đang chờ duyệt thì chỉ thấy thông tin khóa.
const getMyCourse = async (courseId, actor) => {
	const pool = await getPool();
	const sets = await queryAll(
		pool.request().input('id', sql.VarChar(20), courseId).input('uid', sql.VarChar(20), actor.id),
		[
			`
    SELECT c.id, c.name, c.description, c.start_date, c.end_date, c.status,
           c.enrollment_start_date, c.enrollment_end_date, e.status AS enrollment_status,
           c.is_rolling, e.id AS enrollment_id,
           -- Hồ sơ thực hành GPHN (khóa mở liên tục) — học viên xem ở tab "Thực hành"
           e.practice_code, e.professional_field, e.practice_form, e.sending_unit, e.total_duration,
           e.start_date AS practice_start, e.end_date AS practice_end, e.progress_status,
           tp.name AS program_name,
           -- Lớp của mình khi chương trình mở thêm lớp (NULL = chỉ 1 lớp) + ngày học của lớp
           ${programClassService.CLASS_NO_SQL('e')} AS class_no,
           (SELECT cpx.start_date FROM course_programs cpx WHERE ${programClassService.CLASS_JOIN_SQL('cpx', 'e')}) AS class_start,
           (SELECT cpx.end_date FROM course_programs cpx WHERE ${programClassService.CLASS_JOIN_SQL('cpx', 'e')}) AS class_end,
           -- Chuyên cần của lượt ghi danh này (buổi thuộc lớp mình — sessionScope)
           (SELECT COUNT(*) FROM class_sessions s WHERE s.course_id = c.id AND ${SESSION_IN_PROGRAM_SQL('s', 'e')}) AS session_count,
           (SELECT COUNT(*) FROM attendance a JOIN class_sessions s ON s.id = a.session_id
            WHERE a.enrollment_id = e.id AND a.status IN ('present', 'late') AND ${SESSION_IN_PROGRAM_SQL('s', 'e')}) AS attended_count
    FROM course_enrollments e
    JOIN trainees t ON t.id = e.trainee_id AND ${TRAINEE_OF_USER_SQL('t')}
    JOIN courses c ON c.id = e.course_id
    LEFT JOIN training_programs tp ON tp.id = e.program_id
    WHERE c.id = @id
    ORDER BY CASE WHEN e.status = 'approved' THEN 0 ELSE 1 END OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY
		`,
			`
    SELECT d.id, d.doc_type, d.title, d.exam_type, d.source_type, d.external_url, d.created_at,
           f.file_name, f.file_url, f.mime_type, f.file_size
    FROM course_documents d
    LEFT JOIN training_files f ON f.id = d.file_id AND f.is_deleted = 'false'
    WHERE d.course_id = @id AND d.is_public = 'true'
    ORDER BY d.created_at DESC
		`,
			`
    -- Bài học: khóa → chương trình học viên đã chọn khi ghi danh → bài học theo thứ tự trong chương trình.
    SELECT tp.id AS program_id, tp.name AS program_name, pl.id, pl.code, pl.title, pl.description,
           pl.theory_hours, pl.practice_hours, pl.total_hours, pl.credits, pl.lesson_kind
    FROM course_programs cp
    JOIN training_programs tp ON tp.id = cp.program_id
    JOIN lesson_programs lp ON lp.program_id = cp.program_id
    JOIN program_lessons pl ON pl.id = lp.lesson_id AND pl.is_active = 'true'
    WHERE cp.course_id = @id AND cp.class_no = 1 AND ${APPROVED_IN_COURSE('@id', 'cp.program_id')}
    ORDER BY tp.name, lp.display_order, pl.created_at
		`,
			`
    -- Tài liệu gán ở chương trình đào tạo (program_documents) của chương trình mình đã ghi danh
    SELECT d.id, d.program_id, tp.name AS program_name, d.title, d.source_type, d.external_url, d.created_at,
           f.file_name, f.file_url, f.mime_type, f.file_size
    FROM course_programs cp
    JOIN training_programs tp ON tp.id = cp.program_id
    JOIN program_documents d ON d.program_id = cp.program_id AND d.is_public = 'true'
    LEFT JOIN training_files f ON f.id = d.file_id AND f.is_deleted = 'false'
    WHERE cp.course_id = @id AND cp.class_no = 1 AND ${APPROVED_IN_COURSE('@id', 'cp.program_id')}
    ORDER BY tp.name, d.created_at DESC
		`,
			`
    -- Nhóm lớp Zalo của LỚP mình (course_programs của hồ sơ đã duyệt — CLASS_JOIN_SQL). Hồ sơ cũ
    -- chưa có chương trình thì xem nhóm lớp 1 của mọi chương trình trong khóa (như tài liệu).
    SELECT DISTINCT tp.id AS program_id, tp.name AS program_name, cpx.class_no, cpx.zalo_group_url,
           f.file_url, f.file_name
    FROM course_enrollments e
    JOIN trainees t ON t.id = e.trainee_id AND ${TRAINEE_OF_USER_SQL('t')}
    JOIN course_programs cpx ON (e.program_id IS NOT NULL AND ${programClassService.CLASS_JOIN_SQL('cpx', 'e')})
                             OR (e.program_id IS NULL AND cpx.course_id = e.course_id AND cpx.class_no = 1)
    JOIN training_programs tp ON tp.id = cpx.program_id
    LEFT JOIN training_files f ON f.id = cpx.zalo_qr_file_id AND f.is_deleted = 'false'
    WHERE e.course_id = @id AND e.status = 'approved'
      AND (cpx.zalo_group_url IS NOT NULL OR f.id IS NOT NULL)
    ORDER BY program_name, class_no
		`,
		],
	);
	const [, courseDocs, lessons, programDocs, zaloRows] = sets;
	const course = sets[0][0];
	if (!course) throw httpError(404, 'Bạn không tham gia khóa học này.');
	const approved = course.enrollment_status === 'approved';
	const { progress, grade } = approved
		? await getEnrollmentProgress(course.enrollment_id)
		: { progress: [], grade: null };
	return {
		...withStatus(course),
		// kind: 'program' = tài liệu của chương trình (mở qua /me/program-documents),
		// 'course' = tài liệu riêng của khóa (/me/documents)
		documents: approved
			? [
					...programDocs.map((d) => ({
						...d,
						kind: 'program',
						doc_type: 'material',
						exam_type: null,
					})),
					...courseDocs.map((d) => ({ ...d, kind: 'course' })),
				]
			: [],
		lessons: approved ? mergeLessonProgress(lessons, progress) : [],
		// Nhóm lớp Zalo của lớp mình (classZaloGroupService) — chỉ học viên đã được duyệt
		zalo_groups: approved
			? zaloRows.map((z) => ({
					program_id: z.program_id,
					program_name: z.program_name,
					class_no: z.class_no,
					url: z.zalo_group_url ?? null,
					qr: z.file_url ? { file_url: z.file_url, file_name: z.file_name } : null,
				}))
			: [],
		// Kết quả cả khóa (1 dòng grades / lượt ghi danh — gradebookService) — tab "Chương trình"
		grade,
		papers: approved
			? (await examService.listAvailablePapersForUser(actor)).filter(
					(p) => p.course_id === courseId,
				)
			: [],
		// Vòng thực hành GPHN của hồ sơ: lịch, khoa, người hướng dẫn, kết quả (GĐ3)
		rotations: approved ? await practiceResultService.listForTrainee(course.enrollment_id) : [],
	};
};

// Học viên mở tài liệu → tăng lượt tải (route quản trị cần courses:read /
// training_programs:read, học viên không có). kind 'program' = tài liệu của chương trình,
// được xem khi chương trình thuộc khóa mình đã được duyệt (và là chương trình mình ghi danh).
const DOC_ACCESS_SQL = {
	course: `SELECT 1 AS ok FROM course_documents d
    WHERE d.id = @id AND d.is_public = 'true' AND ${APPROVED_IN_COURSE('d.course_id')}`,
	program: `SELECT 1 AS ok FROM program_documents d
    JOIN course_programs cp ON cp.program_id = d.program_id AND cp.class_no = 1
    WHERE d.id = @id AND d.is_public = 'true' AND ${APPROVED_IN_COURSE('cp.course_id', 'cp.program_id')}`,
};

const openDocument = async (docId, actor, kind = 'course') => {
	const pool = await getPool();
	const ok = (
		await pool
			.request()
			.input('id', sql.VarChar(20), docId)
			.input('uid', sql.VarChar(20), actor.id)
			.query(DOC_ACCESS_SQL[kind])
	).recordset[0];
	if (!ok) throw httpError(404, 'Không tìm thấy tài liệu.');
	return kind === 'program'
		? trainingProgramService.incrementProgramDocumentDownload(docId)
		: courseDocumentService.incrementDocumentDownload(docId);
};

// Tự đăng ký khóa học — chỉ khóa bật "đăng ký công khai" (cùng danh sách với
// cổng công khai), vẫn theo cửa sổ đăng ký và ở trạng thái 'pending' chờ duyệt.
// programId: 1 trong các chương trình của khóa (bắt buộc khi khóa có > 1).
const registerCourse = async (courseId, actor, programId = null) => {
	const pool = await getPool();
	const row = (
		await pool
			.request()
			.input('id', sql.VarChar(20), courseId)
			.query(
				"SELECT 1 AS ok FROM courses WHERE id = @id AND is_public_registration = 'true' AND status <> 'cancelled'",
			)
	).recordset[0];
	if (!row) {
		throw httpError(403, 'Khóa học không mở đăng ký cho cá nhân.');
	}
	// Tài khoản học viên cấp riêng (ngoại viện — trainees.user_id): ghi danh vào CHÍNH hồ sơ đó.
	// Trước đây mọi tài khoản đi qua registerStaff — hàm này chỉ tìm hồ sơ theo staff_user_id
	// nên với học viên ngoại viện lại tạo thêm 1 hồ sơ trùng gắn cờ "Là nhân viên bệnh viện".
	const own = (
		await (
			await inputRoleId(pool.request(), 'trainee_role', ROLE.TRAINEE)
		)
			.input('uid', sql.VarChar(20), actor.id)
			.query(
				`SELECT CASE WHEN u.role_id = @trainee_role THEN 1 ELSE 0 END AS is_trainee_account,
				        t.id AS trainee_id, t.is_active
				 FROM users u
				 LEFT JOIN trainees t ON t.user_id = u.id AND t.hidden_at IS NULL
				 WHERE u.id = @uid
				 ORDER BY t.created_at DESC OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY`,
			)
	).recordset[0];
	if (own?.trainee_id) {
		if (!own.is_active)
			throw httpError(403, 'Hồ sơ học viên của bạn đang ngừng hoạt động — liên hệ phòng Đào tạo.');
		return courseEnrollmentService.registerTrainee(courseId, own.trainee_id, actor.id, {
			programId,
		});
	}
	// Tài khoản học viên mà hồ sơ đã xóa / gộp: không rơi xuống nhánh nhân viên (sẽ tạo hồ sơ trùng)
	if (Number(own?.is_trainee_account) === 1)
		throw httpError(
			403,
			'Tài khoản chưa gắn với hồ sơ học viên nào — liên hệ phòng Đào tạo để được hỗ trợ.',
		);
	return courseEnrollmentService.registerStaff(courseId, actor.id, actor.id, { programId });
};

// CME của tôi trong 1 năm (cmeUserService.getUserCme). Kèm vé QR hội nghị đã tự đăng
// ký ở cổng công khai — mở lại vé khi lỡ đóng trang / mất ảnh QR (đã đăng nhập = chính chủ).
// Kèm khối `cycle`: tiến độ đủ 120 giờ trong 05 năm liên tục của chính người dùng (cmeCycleService),
// không phụ thuộc `year`. Không tính được thì cycle = null, phần còn lại của trang vẫn trả bình thường.
const getMyCme = async (actor, year) => {
	const [cme, cycle] = await Promise.all([
		getUserCme(actor.id, year, { withTicket: true }),
		getUserCycleSafe(actor.id),
	]);
	return { ...cme, cycle };
};

// Danh mục quy đổi để người dùng chọn khi tự khai CME
const getCmeCategories = async () => {
	const pool = await getPool();
	return (
		await pool.request().query(`
    SELECT c.id, c.name, g.name AS group_name, c.conversion_method, c.conversion_value, c.unit_label
    FROM cme_credit_categories c LEFT JOIN cme_credit_groups g ON g.id = c.group_id
    ORDER BY g.name, c.name`)
	).recordset;
};

module.exports = {
	getMyTraining,
	getMyCourse,
	mergeLessonProgress,
	openDocument,
	registerCourse,
	getMyCme,
	getCmeCategories,
};
