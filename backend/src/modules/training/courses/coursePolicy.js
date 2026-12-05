const { getPool, sql } = require('../../../config/db');
const { scopeOf } = require('../../../permissions/authz');
const { effectiveScope } = require('../../../permissions/actionScope');
const { httpError } = require('../../../utils/httpError');

// EXISTS: khóa có giảng viên = actor được phân công dạy hay không (điều kiện
// dùng chung cho cả getAll và getById khi scope === 'assigned'). Giảng viên đã
// ngừng hoạt động / xóa mềm (lec.is_active) không còn quyền theo phân công cũ.
const ASSIGNED_EXISTS_SQL = `EXISTS (
    SELECT 1 FROM lecturer_assignments la
    INNER JOIN lecturers lec ON lec.id = la.lecturer_id
    WHERE la.course_id = c.id AND lec.user_id = @actor_id AND lec.is_active = 'true'
  )`;

// ─── Kiểm tra theo bản ghi (chống IDOR) ─────────────────────────────────────
// Phạm vi 'assigned' (giảng viên) chỉ thao tác được khóa học mình được phân
// công. authorizePermission ở route không biết khóa học cụ thể — trước đây chỉ
// danh sách + chi tiết khóa học lọc theo phân công, còn học viên / buổi học /
// điểm danh / tài liệu / điểm / chứng chỉ của khóa khác vẫn đọc-sửa được theo
// mã. modules/training/courses/courses.routes.js gắn các hàm dưới qua router.param.
// `action` ≠ 'read': dùng phạm vi hiệu lực của hành động (L-03) — vai trò xem 'all'
// nhưng sửa/xóa chỉ 'assigned' vẫn bị giới hạn khi ghi.
const courseScope = (actor, action = 'read') =>
	action === 'read' ? scopeOf(actor, 'courses') : effectiveScope(actor, 'courses', action);

const assertCourseInScope = async (courseId, actor, action = 'read') => {
	if (courseScope(actor, action) !== 'assigned') return;
	const pool = await getPool();
	const ok = (
		await pool
			.request()
			.input('id', sql.VarChar(20), String(courseId))
			.input('actor_id', sql.VarChar(20), actor.id)
			.query(`SELECT 1 AS ok FROM courses c WHERE c.id = @id AND ${ASSIGNED_EXISTS_SQL}`)
	).recordset[0];
	if (!ok) {
		throw httpError(403, 'Không có quyền thao tác trên khóa học này');
	}
};

// Mã bản ghi con → khóa học chứa nó (tên tham số route → câu truy vấn)
const CHILD_COURSE_SQL = {
	enrollmentId: 'SELECT course_id FROM course_enrollments WHERE id = @id',
	rotationId: `SELECT e.course_id FROM enrollment_rotations r
	             JOIN course_enrollments e ON e.id = r.enrollment_id WHERE r.id = @id`,
	sessionId: 'SELECT course_id FROM class_sessions WHERE id = @id',
	docId: 'SELECT course_id FROM course_documents WHERE id = @id',
	assignmentId: 'SELECT course_id FROM lecturer_assignments WHERE id = @id',
	gradeId: `SELECT e.course_id FROM grades g
	          JOIN course_enrollments e ON e.id = g.enrollment_id WHERE g.id = @id`,
	certId: `SELECT e.course_id FROM certificates c
	         JOIN course_enrollments e ON e.id = c.enrollment_id WHERE c.id = @id`,
	paymentId: `SELECT e.course_id FROM tuition_payments p
	            JOIN course_enrollments e ON e.id = p.enrollment_id WHERE p.id = @id`,
	// id là bigint — so dạng chữ để mã sai dạng (router.param chạy trước validator) chỉ ra 404
	dataRequestId: `SELECT e.course_id FROM registration_data_requests q
	                JOIN course_enrollments e ON e.id = q.enrollment_id WHERE q.id::text = @id`,
};

const assertCourseChildInScope = async (paramName, childId, actor, action = 'read') => {
	if (courseScope(actor, action) !== 'assigned') return;
	const pool = await getPool();
	const row = (
		await pool
			.request()
			.input('id', sql.VarChar(20), String(childId))
			.query(CHILD_COURSE_SQL[paramName])
	).recordset[0];
	if (!row) throw httpError(404, 'Không tìm thấy dữ liệu');
	await assertCourseInScope(row.course_id, actor, action);
};

// Middleware gắn NGAY SAU authorizePermission(['courses', action]) trên từng route ghi:
// kiểm khóa học của :id và mọi mã bản ghi con trên đường dẫn theo phạm vi hiệu lực của
// đúng quyền route đòi (update / approve / create / delete) — không suy ra từ HTTP verb.
// Trước đây router.param chọn action theo verb (POST ⇒ 'read', PATCH ⇒ 'update'), nên vai
// trò xem 'all' nhưng sửa / duyệt 'assigned' vẫn ghi nhận học phí, khóa điểm, cấp chứng
// chỉ... ở khóa không được phân công. router.param giờ chỉ kiểm phạm vi xem.
// `courseScopeAction` cho test/permissions đối chiếu với quyền của route.
const courseScoped = (action) => {
	const middleware = async (req, _res, next) => {
		try {
			if (req.params.id) await assertCourseInScope(req.params.id, req.user, action);
			for (const name of Object.keys(CHILD_COURSE_SQL)) {
				if (req.params[name]) {
					await assertCourseChildInScope(name, req.params[name], req.user, action);
				}
			}
			next();
		} catch (err) {
			next(err);
		}
	};
	middleware.courseScopeAction = action;
	return middleware;
};

module.exports = {
	ASSIGNED_EXISTS_SQL,
	assertCourseInScope,
	courseScope,
	CHILD_COURSE_SQL,
	assertCourseChildInScope,
	courseScoped,
};
