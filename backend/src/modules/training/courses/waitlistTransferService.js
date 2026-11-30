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
const programClassService = require('./programClassService');
const { ASSIGNED_EXISTS_SQL } = require('./coursePolicy');

const { APPLIES_SQL, roomOf } = programClassService;

/** Hồ sơ đang chờ ở khóa KHÁC, cùng chương trình với 1 lớp của khóa này. */
const CANDIDATE_SQL = `
  SELECT e.id, e.trainee_id, e.program_id, e.decided_at, e.registered_at,
         e.course_id AS from_course_id, c.name AS from_course_name,
         t.full_name AS trainee_name, t.phone AS trainee_phone, t.email AS trainee_email,
         ${programClassService.WAITLIST_POSITION_SQL('e')} AS waitlist_position
  FROM course_enrollments e
  JOIN courses c ON c.id = e.course_id
  JOIN trainees t ON t.id = e.trainee_id
  JOIN course_programs cp ON cp.course_id = @course_id AND cp.program_id = e.program_id AND cp.class_no = 1
  WHERE e.status = 'waitlisted' AND e.course_id <> @course_id
    AND ${APPLIES_SQL('c')} AND c.status <> 'cancelled'
    -- Đã có hồ sơ cùng chương trình ở đợt này thì không gợi ý (tránh trùng)
    AND NOT EXISTS (SELECT 1 FROM course_enrollments d
                    WHERE d.course_id = @course_id AND d.trainee_id = e.trainee_id AND d.program_id = e.program_id)`;

/** Lớp của khóa áp dụng sĩ số + người chờ ở đợt trước của từng lớp. */
const listCandidates = async (courseId, actor = null) => {
	const classes = (await programClassService.classesOf(courseId)).filter((k) => k.class_rule);
	if (!classes.length) return [];
	const pool = await getPool();
	const req = pool.request().input('course_id', sql.VarChar(20), courseId);
	// router.param chỉ kiểm khóa đích; khóa NGUỒN (alias c) của hồ sơ chờ cũng phải
	// thuộc phạm vi 'assigned' — nếu không lộ họ tên / SĐT / email học viên khóa khác.
	let scopeSql = '';
	if (actor && scopeOf(actor, 'courses') === 'assigned') {
		scopeSql = ` AND ${ASSIGNED_EXISTS_SQL}`;
		req.input('actor_id', sql.VarChar(20), actor.id);
	}
	const rows = (
		await req.query(`${CANDIDATE_SQL}${scopeSql} ORDER BY e.decided_at, e.registered_at, e.id`)
	).recordset;
	return classes
		.map((k) => {
			const room = roomOf(k);
			return {
				program_id: k.program_id,
				program_code: k.program_code,
				program_name: k.program_name,
				started: !!k.started,
				// null = không giới hạn
				room: Number.isFinite(room) ? room : null,
				candidates: rows.filter((r) => r.program_id === k.program_id),
			};
		})
		.filter((k) => k.candidates.length);
};

/**
 * Chuyển các hồ sơ đã chọn sang khóa này. Kiểm lại từng hồ sơ trong giao dịch (vẫn đang
 * chờ, đúng chương trình của khóa, không trùng) và không vượt chỗ trống của lớp.
 */
const transfer = async (courseId, enrollmentIds, actorId) => {
	const moved = [];
	const added = new Map(); // class_id → [program_id, số người], để báo lớp vừa đủ sĩ số
	const toClass = new Map(); // class_id ghi vào hồ sơ ('' = lớp 1) → [mã hồ sơ]
	const full = []; // hồ sơ không chuyển được vì lớp hết chỗ
	await withTransaction(async (tx) => {
		const q = () => new sql.Request(tx);
		// Cùng khóa với fillFromWaitlist: không 2 thao tác cùng chiếm 1 chỗ trống.
		await programClassService.lockWaitlist(tx);
		// Chỗ trống từng lớp (lớp 1 trước) — 1 chương trình có thể có nhiều lớp.
		const classes = (await programClassService.classesOf(courseId, q))
			.filter((k) => k.class_rule)
			.map((k) => ({ ...k, room: roomOf(k) }));
		const valid = (
			await q()
				.input('course_id', sql.VarChar(20), courseId)
				.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(enrollmentIds))
				.query(`${CANDIDATE_SQL} AND e.id IN ${jsonValues('@ids')}
                ORDER BY e.decided_at, e.registered_at, e.id`)
		).recordset;
		for (const e of valid) {
			const k = classes.find((x) => x.program_id === e.program_id && x.room > 0);
			if (!k) {
				full.push(e.trainee_name);
				continue;
			}
			k.room -= 1;
			moved.push(e.id);
			const cid = programClassService.classIdOf(k) ?? '';
			toClass.set(cid, [...(toClass.get(cid) ?? []), e.id]);
			const [, n = 0] = added.get(k.class_id) ?? [];
			added.set(k.class_id, [k.program_id, n + 1]);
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
	programClassService.mailTrainees(
		moved,
		(r) => `Bạn đã được xếp vào lớp ${r.program_name ?? ''} — ${r.course_name}`,
		'Bạn được chuyển từ danh sách chờ vào đợt học mới. Lịch học sẽ được thông báo khi phòng Đào tạo xếp lịch.',
	);
	for (const [classId, [programId, n]] of added)
		await programClassService.notifyIfReady(courseId, programId, n, classId);
	return { moved: moved.length, skipped: enrollmentIds.length - moved.length, full: full.length };
};

module.exports = { listCandidates, transfer };
