/**
 * waitlistTransferService.js — "Người chờ từ đợt trước" (docs/ke-hoach-thiet-ke-lai-luong-dao-tao.md
 * GĐ4, quyết định 12c). Nội viện vào danh sách chờ khi lớp đầy; đợt mới cùng chương
 * trình KHÔNG tự kéo người sang nữa — tab Học viên của đợt mới gợi ý danh sách,
 * phòng Đào tạo chọn rồi bấm chuyển. Chuyển = đổi course_id của hồ sơ sang đợt này
 * và duyệt luôn (giữ decided_at để thứ tự chờ không đổi), trong giới hạn chỗ trống.
 */
const { getPool, sql, jsonValues, nowSql, withTransaction } = require('../../../config/db');
const { broadcast } = require('../../events/eventService');
const { httpError } = require('../../../utils/httpError');
const { scopeOf } = require('../../../permissions/authz');
const courseService = require('./courseService');
const programClassService = require('./programClassService');
const admissionEmail = require('./admissionEmail');
const traineeAccountService = require('../trainees/traineeAccountService');
const enrollmentEventService = require('./enrollmentEventService');
const { assertNotLecturerOfCourse } = require('./courseEnrollmentService');
const { ASSIGNED_EXISTS_SQL } = require('./coursePolicy');
const { assertCourseApprovable } = require('./courseStateGuards');
const logger = require('../../../config/logger');

const { APPLIES_SQL, roomOf } = programClassService;

/**
 * Hồ sơ đang chờ ở một ĐỢT TRƯỚC (khóa tạo trước khóa này), cùng chương trình với khóa này.
 * Chỉ chuyển xuôi: người chờ ở đợt mới hơn không bị kéo ngược về khóa cũ còn chỗ.
 */
const CANDIDATE_SQL = `
  SELECT e.id, e.trainee_id, e.program_id, e.decided_at, e.registered_at,
         e.course_id AS from_course_id, c.name AS from_course_name,
         t.full_name AS trainee_name, t.phone AS trainee_phone, t.email AS trainee_email,
         ${programClassService.WAITLIST_POSITION_SQL('e')} AS waitlist_position
  FROM course_enrollments e
  JOIN courses c ON c.id = e.course_id
  JOIN trainees t ON t.id = e.trainee_id
  JOIN courses tc ON tc.id = @course_id
  JOIN course_programs cp ON cp.course_id = tc.id AND cp.program_id = e.program_id AND cp.class_no = 1
  WHERE e.status = 'waitlisted' AND e.course_id <> @course_id
    AND (c.created_at, c.id) < (tc.created_at, tc.id)
    AND ${APPLIES_SQL('c')} AND c.status <> 'cancelled'
    -- Đã có hồ sơ cùng chương trình ở đợt này thì không gợi ý (tránh trùng)
    AND NOT EXISTS (SELECT 1 FROM course_enrollments d
                    WHERE d.course_id = @course_id AND d.trainee_id = e.trainee_id AND d.program_id = e.program_id)`;

/**
 * 1 học viên có thể đang chờ cùng chương trình ở nhiều đợt trước — chỉ giữ hồ sơ chờ lâu
 * nhất (rows đã xếp theo thứ tự chờ). Chuyển cả 2 sẽ đụng uq_enroll_course_trainee_program
 * và hỏng cả lượt.
 */
const oncePerTrainee = (rows) => {
	const seen = new Set();
	return rows.filter((r) => {
		const key = `${r.trainee_id}|${r.program_id}`;
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
};

/**
 * Người chờ ở đợt trước, gộp theo CHƯƠNG TRÌNH (không theo lớp): danh sách chờ là của
 * chương trình, máy chủ tự xếp vào lớp còn chỗ đầu tiên (lớp 1 trước). Gộp theo lớp thì
 * chương trình có 2 lớp sẽ hiện cùng người chờ ở 2 nhóm.
 */
const listCandidates = async (courseId, actor = null) => {
	const pool = await getPool();
	const req = pool.request().input('course_id', sql.VarChar(20), courseId);
	// router.param chỉ kiểm khóa đích; khóa NGUỒN (alias c) của hồ sơ chờ cũng phải
	// thuộc phạm vi 'assigned' — nếu không lộ họ tên / SĐT / email học viên khóa khác.
	let scopeSql = '';
	if (actor && scopeOf(actor, 'courses') === 'assigned') {
		scopeSql = ` AND ${ASSIGNED_EXISTS_SQL}`;
		req.input('actor_id', sql.VarChar(20), actor.id);
	}
	const [all, found] = await Promise.all([
		programClassService.classesOf(courseId),
		req.query(`${CANDIDATE_SQL}${scopeSql} ORDER BY e.decided_at, e.registered_at, e.id`),
	]);
	const classes = all.filter((k) => k.class_rule);
	if (!classes.length) return [];
	const rows = oncePerTrainee(found.recordset);
	const programs = new Map(); // program_id → các lớp (lớp 1 trước — classesOf đã xếp)
	for (const k of classes) programs.set(k.program_id, [...(programs.get(k.program_id) ?? []), k]);
	return [...programs.values()]
		.map((ks) => {
			const room = ks.reduce((n, k) => n + roomOf(k), 0);
			// Lớp sẽ nhận người trước (còn chỗ đầu tiên) — để báo "đã khai giảng"
			const next = ks.find((k) => roomOf(k) > 0) ?? ks[0];
			return {
				program_id: ks[0].program_id,
				program_code: ks[0].program_code,
				program_name: ks[0].program_name,
				class_count: ks.length,
				started: !!next.started,
				// Tổng chỗ trống các lớp của chương trình — null = không giới hạn
				room: Number.isFinite(room) ? room : null,
				candidates: rows.filter((r) => r.program_id === ks[0].program_id),
			};
		})
		.filter((k) => k.candidates.length);
};

/**
 * Chuyển các hồ sơ đã chọn sang khóa này. Kiểm lại từng hồ sơ trong giao dịch (vẫn đang
 * chờ ở đợt trước, đúng chương trình của khóa, không trùng — kể cả 2 hồ sơ chờ của cùng
 * 1 học viên) và không vượt chỗ trống của lớp.
 */
const transfer = async (courseId, enrollmentIds, actorId) => {
	const moved = [];
	const added = new Map(); // class_id → [program_id, số người, class_id], để báo lớp vừa đủ sĩ số
	const toClass = new Map(); // class_id ghi vào hồ sơ ('' = lớp 1) → [mã hồ sơ]
	const fromCourse = new Map(); // tên khóa cũ → [mã hồ sơ], để ghi lịch sử
	const full = []; // hồ sơ không chuyển được vì lớp hết chỗ
	// Chuyển từ danh sách chờ = duyệt vào lớp ⇒ cùng chặn như decideEnrollment: khóa đã kết thúc
	// / đã chốt sổ không nhận thêm ai (QA 2026-12-08).
	const course = await courseService.getById(courseId);
	if (!course) throw httpError(404, 'Khóa học không tồn tại.');
	assertCourseApprovable(course);
	await withTransaction(async (tx) => {
		const q = () => new sql.Request(tx);
		// Cùng khóa với fillFromWaitlist: không 2 thao tác cùng chiếm 1 chỗ trống.
		await programClassService.lockWaitlist(tx);
		// Chỗ trống từng lớp (lớp 1 trước) — 1 chương trình có thể có nhiều lớp.
		const classes = (await programClassService.classesOf(courseId, q))
			.filter((k) => k.class_rule)
			.map((k) => ({ ...k, room: roomOf(k) }));
		const valid = oncePerTrainee(
			(
				await q()
					.input('course_id', sql.VarChar(20), courseId)
					.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(enrollmentIds))
					.query(`${CANDIDATE_SQL} AND e.id IN ${jsonValues('@ids')}
                ORDER BY e.decided_at, e.registered_at, e.id`)
			).recordset,
		);
		for (const e of valid) {
			const k = classes.find((x) => x.program_id === e.program_id && x.room > 0);
			if (!k) {
				full.push(e.trainee_name);
				continue;
			}
			await assertNotLecturerOfCourse(courseId, e.trainee_id, tx).catch((err) => {
				// Chuyển nhiều người 1 lần: nói rõ ai để bỏ chọn người đó
				if (err.statusCode === 400) err.message = `${e.trainee_name}: ${err.message}`;
				throw err;
			});
			k.room -= 1;
			moved.push(e.id);
			fromCourse.set(e.from_course_name, [...(fromCourse.get(e.from_course_name) ?? []), e.id]);
			const cid = programClassService.classIdOf(k) ?? '';
			toClass.set(cid, [...(toClass.get(cid) ?? []), e.id]);
			const [, n = 0] = added.get(k.class_id) ?? [];
			added.set(k.class_id, [k.program_id, n + 1, k.class_id]);
		}
		if (!moved.length) {
			throw httpError(
				409,
				full.length
					? 'Lớp đã đủ sĩ số tối đa — không chuyển thêm được.'
					: 'Không còn hồ sơ chờ hợp lệ để chuyển (có thể đã được chuyển trước đó).',
			);
		}
		// 1 câu UPDATE cho mỗi lớp nhận người (trước đây 1 round-trip / hồ sơ), vẫn trong giao
		// dịch và khóa danh sách chờ ở trên
		for (const [cid, ids] of toClass)
			await q()
				.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids))
				.input('course_id', sql.VarChar(20), courseId)
				.input('class_id', sql.VarChar(20), cid || null)
				.input('actor_id', sql.VarChar(20), actorId).query(`
        UPDATE course_enrollments
        SET course_id = @course_id, class_id = @class_id, status = 'approved', updated_at = ${nowSql}, updated_by = @actor_id
        WHERE id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })} AND status = 'waitlisted'`);
	});
	broadcast('update', { entity: 'course' });
	broadcast('update', { entity: 'course_enrollment' });
	for (const [from, ids] of fromCourse)
		await enrollmentEventService.record(ids, 'transfer', { from, to: course.name, actorId });
	// Cấp tài khoản trước khi dựng thư trúng tuyển (thư ghi thông tin đăng nhập)
	await traineeAccountService.grantForEnrollments(moved, actorId);
	// Vào lớp đã mở ⇒ thư trúng tuyển luôn; lớp chưa mở ⇒ thư báo xếp lớp như cũ.
	admissionEmail.sendAdmissionEmails(moved, {
		otherwise: (ids) =>
			programClassService.mailTrainees(
				ids,
				(r) => `Bạn đã được xếp vào lớp ${r.program_name ?? ''} — ${r.course_name}`,
				'Bạn được chuyển từ danh sách chờ vào đợt học mới. Lịch học sẽ được thông báo khi phòng Đào tạo xếp lịch.',
			),
	});
	// Giao dịch đã xong — báo "lớp đủ sĩ số" lỗi thì chỉ ghi log, không để giao diện tưởng
	// chuyển thất bại (bấm lại sẽ gặp "không còn hồ sơ chờ hợp lệ").
	await programClassService.notifyManyIfReady(courseId, [...added.values()], (err) =>
		logger.error('[waitlist-transfer] notify failed:', err.message),
	);
	return { moved: moved.length, skipped: enrollmentIds.length - moved.length, full: full.length };
};

module.exports = { listCandidates, transfer };
