const {
	getPool,
	sql,
	withTransaction,
	queryAll,
	nowSql,
	outerApply,
	jsonValues,
	queryBatch,
} = require('../../../config/db');
const { genClassSessionId } = require('../../../utils/idGenerator');
const { httpError } = require('../../../utils/httpError');
const { broadcast } = require('../../events/eventService');
const { scopeOf } = require('../../../permissions/authz');
const { ASSIGNED_EXISTS_SQL } = require('./coursePolicy');
const { fmtDateVN } = require('../../../utils/vnDate');
const { assertClassOpen, CLASS_JOIN_SQL } = require('./programClassService');
const { SESSION_IN_PROGRAM_SQL, LECTURER_NAMES_SQL } = require('./sessionScope');
const lessonProgressService = require('./lessonProgressService');
const { TRAINEE_OF_USER_SQL } = require('../trainees/traineeOfUser');
const lecturerAssignmentService = require('./lecturerAssignmentService');
const holidaySync = require('../../settings/holidaySync');
const logger = require('../../../config/logger');

// Buổi o trùng lịch giảng viên với buổi s: cùng GV, cùng ngày, chồng giờ (thiếu
// giờ = cả ngày), khóa chưa hủy. Chỉ cảnh báo, không chặn — GV có thể dạy ghép.
const LECTURER_CLASH_SQL = (s, o) => `
  ${o}.lecturer_id = ${s}.lecturer_id AND ${o}.session_date = ${s}.session_date AND ${o}.id <> ${s}.id
  AND COALESCE(${o}.start_time, '00:00') < COALESCE(${s}.end_time, '23:59')
  AND COALESCE(${s}.start_time, '00:00') < COALESCE(${o}.end_time, '23:59')
  AND EXISTS (SELECT 1 FROM courses oc WHERE oc.id = ${o}.course_id AND oc.status <> 'cancelled')`;

const timeRange = (r) => (r.start_time ? ` ${r.start_time}–${r.end_time ?? ''}` : ' (cả ngày)');

// Cảnh báo trùng lịch cho các buổi vừa tạo / sửa (mỗi cặp trùng 1 dòng).
const findLecturerClashes = async (sessionIds) => {
	if (!sessionIds.length) return [];
	const pool = await getPool();
	const r = await pool.request().input('ids', sql.NVarChar(sql.MAX), JSON.stringify(sessionIds))
		.query(`
    SELECT l.full_name AS lecturer_name, o.session_date, o.start_time, o.end_time, c.name AS course_name,
           pl.title AS subject_name
    FROM class_sessions s
    JOIN class_sessions o ON ${LECTURER_CLASH_SQL('s', 'o')}
    JOIN courses c ON c.id = o.course_id
    LEFT JOIN program_lessons pl ON pl.id = o.subject_id
    JOIN lecturers l ON l.id = s.lecturer_id
    WHERE s.id IN ${jsonValues('@ids')}
    ORDER BY o.session_date, o.start_time
  `);
	return r.recordset.map(
		(x) =>
			`${x.lecturer_name} đã có buổi dạy ngày ${fmtDateVN(x.session_date)}${timeRange(x)} — ${x.subject_name ? `${x.subject_name}, ` : ''}${x.course_name}`,
	);
};

// ─── Buổi học ────────────────────────────────────────────────────────────
// Lịch học toàn hệ thống (trang /admin/dtlt/lich-hoc, /admin/ctcv/lich-hoc): mọi buổi học trong
// khoảng [from, to] kèm tên khóa, cùng các khóa có thời gian học giao khoảng
// đó (để vẽ thanh thời gian khóa học). training_type_id: chỉ khóa của 1 loại
// (lịch học riêng ĐTLT / CTCV). Giảng viên phạm vi 'assigned' chỉ thấy khóa
// mình được phân công.
const listSessionsInRange = async (
	{ from = undefined, to = undefined, course_id = undefined, training_type_id = undefined } = {},
	actor = null,
) => {
	const pool = await getPool();
	const req = pool.request().input('from', sql.Date, from).input('to', sql.Date, to);
	const where = [];
	if (course_id) {
		where.push('c.id = @course_id');
		req.input('course_id', sql.VarChar(20), course_id);
	}
	if (training_type_id) {
		where.push('c.training_type_id = @training_type_id');
		req.input('training_type_id', sql.VarChar(20), training_type_id);
	}
	if (actor && scopeOf(actor, 'courses') === 'assigned') {
		where.push(ASSIGNED_EXISTS_SQL);
		req.input('actor_id', sql.VarChar(20), actor.id);
	}
	const extra = where.length ? ` AND ${where.join(' AND ')}` : '';
	const sets = await queryAll(req, [
		`
    SELECT sess.id, sess.course_id, c.name AS course_name, sess.subject_id, s.title AS subject_name,
           sess.lecturer_id, ${LECTURER_NAMES_SQL('sess', 'l')} AS lecturer_name,
           sess.session_date, sess.start_time, sess.end_time, sess.room
    FROM class_sessions sess
    INNER JOIN courses c ON c.id = sess.course_id
    LEFT JOIN program_lessons s ON s.id = sess.subject_id
    LEFT JOIN lecturers l ON l.id = sess.lecturer_id
    WHERE sess.session_date BETWEEN @from AND @to${extra}
    ORDER BY sess.session_date, sess.start_time
		`,
		`
    SELECT c.id, c.name, c.start_date, c.end_date, c.status
    FROM courses c
    WHERE c.start_date IS NOT NULL AND c.end_date IS NOT NULL
      AND c.start_date <= @to AND c.end_date >= @from${extra}
    ORDER BY c.start_date
		`,
	]);
	return { sessions: sets[0], courses: sets[1] };
};

/**
 * Lịch học của 1 học viên trong [from, to] — cùng dạng với listSessionsInRange để dùng
 * chung giao diện lịch. Chỉ lớp đã duyệt; khóa nhiều chương trình thì chỉ buổi thuộc
 * chương trình đã ghi danh (xem sessionScope). Kèm điểm danh.
 * Chọn học viên theo traineeId (admin) hoặc userId (cổng cá nhân — xem traineeOfUser).
 */
const listTraineeSessions = async ({ from, to, traineeId = null, userId = null }) => {
	const pool = await getPool();
	const who = traineeId ? 't.id = @tid' : TRAINEE_OF_USER_SQL('t');
	// Lượt ghi danh đã duyệt của học viên (thay biến bảng @mine cũ)
	const mine = `(
    SELECT e.id, e.course_id, e.program_id, e.class_id
    FROM course_enrollments e JOIN trainees t ON t.id = e.trainee_id
    WHERE ${who} AND e.status = 'approved')`;
	const resultSets = await queryAll(
		pool
			.request()
			.input('from', sql.Date, from)
			.input('to', sql.Date, to)
			.input('tid', sql.VarChar(20), traineeId)
			.input('uid', sql.VarChar(20), userId),
		[
			`
    SELECT sess.id, sess.course_id, c.name AS course_name, sess.subject_id, s.title AS subject_name,
           sess.lecturer_id, ${LECTURER_NAMES_SQL('sess', 'l')} AS lecturer_name,
           sess.session_date, sess.start_time, sess.end_time, sess.room, a.status AS attendance_status
    FROM class_sessions sess
    JOIN ${mine} m ON m.course_id = sess.course_id
    JOIN courses c ON c.id = sess.course_id AND c.status <> 'cancelled'
    LEFT JOIN program_lessons s ON s.id = sess.subject_id
    LEFT JOIN lecturers l ON l.id = sess.lecturer_id
    LEFT JOIN attendance a ON a.session_id = sess.id AND a.enrollment_id = m.id
    WHERE sess.session_date BETWEEN @from AND @to AND ${SESSION_IN_PROGRAM_SQL('sess', 'm')}
    ORDER BY sess.session_date, sess.start_time
		`,
			`
    -- Thanh thời gian: ngày của lớp (chương trình đã ghi danh), không có thì ngày khóa
    SELECT c.id, CONCAT(c.name, CASE WHEN tp.code IS NULL THEN '' ELSE CONCAT(' · ', tp.code) END) AS name,
           COALESCE(cp.start_date, c.start_date) AS start_date, COALESCE(cp.end_date, c.end_date) AS end_date, c.status
    FROM ${mine} m
    JOIN courses c ON c.id = m.course_id AND c.status <> 'cancelled'
    LEFT JOIN course_programs cp ON ${CLASS_JOIN_SQL('cp', 'm')}
    LEFT JOIN training_programs tp ON tp.id = m.program_id
    WHERE COALESCE(cp.start_date, c.start_date) <= @to AND COALESCE(cp.end_date, c.end_date) >= @from
    ORDER BY start_date
		`,
		],
	);
	return { sessions: resultSets[0], courses: resultSets[1] };
};

const listSessions = async (courseId) => {
	const pool = await getPool();
	const r = await pool.request().input('course_id', sql.VarChar(20), courseId).query(`
    SELECT sess.*, s.title AS subject_name,
           (SELECT cs.class_no FROM course_programs cs WHERE cs.id = sess.class_id) AS class_no,
           l.full_name AS lecturer_name, clash.lecturer_clashes,
           ${TEAM_SQL('sess', 'main')} AS co_lecturers,
           ${TEAM_SQL('sess', 'assistant')} AS assistants
    FROM class_sessions sess
    LEFT JOIN program_lessons s ON s.id = sess.subject_id
    LEFT JOIN lecturers l ON l.id = sess.lecturer_id
    ${outerApply(
			`
      -- Mỗi buổi trùng 1 dòng: bài (LT/TH), giờ — khóa
      SELECT STRING_AGG(CONCAT(
               COALESCE(ol.title, 'Buổi chưa gắn bài'),
               CASE o.session_kind WHEN 'theory' THEN ' (LT)' WHEN 'practice' THEN ' (TH)' ELSE '' END, ', ',
               CASE WHEN o.start_time IS NULL THEN 'chưa đặt giờ' ELSE CONCAT(o.start_time, '–', o.end_time) END,
               ' — ', CASE WHEN o.course_id = sess.course_id THEN 'cùng khóa này' ELSE CONCAT('khóa "', oc.name, '"') END
             ), CHR(10) ORDER BY o.start_time, ol.title) AS lecturer_clashes
      FROM class_sessions o
      JOIN courses oc ON oc.id = o.course_id
      LEFT JOIN program_lessons ol ON ol.id = o.subject_id
      WHERE ${LECTURER_CLASH_SQL('sess', 'o')}
    `,
			'clash',
		)}
    WHERE sess.course_id = @course_id
    ORDER BY sess.session_date, sess.start_time
  `);
	// Adapter PG trả cột json dạng chuỗi ⇒ parse thành mảng [{ id, name }]
	const list = (v) => (typeof v === 'string' ? JSON.parse(v) : v || []);
	return r.recordset.map((x) => ({
		...x,
		co_lecturers: list(x.co_lecturers),
		assistants: list(x.assistants),
	}));
};

// Người dạy thêm của buổi (session_lecturers) theo vai trò — mảng JSON [{ id, name }] theo họ tên.
// 'main' = giảng viên chính thứ 2 trở đi (người đầu ở class_sessions.lecturer_id); 'assistant' = trợ giảng.
const TEAM_SQL = (s, role) => `COALESCE((
      SELECT json_agg(json_build_object('id', al.id, 'name', al.full_name) ORDER BY al.full_name)
      FROM session_lecturers sl JOIN lecturers al ON al.id = sl.lecturer_id
      WHERE sl.session_id = ${s}.id AND sl.role = '${role}'), '[]'::json)`;

// Mỗi danh sách tối đa 50 người (lớp đông giảng viên chính vẫn đủ, chặn gửi bừa)
const assertIds = (ids, label) => {
	const ok =
		ids == null ||
		(Array.isArray(ids) && ids.length <= 50 && ids.every((x) => typeof x === 'string'));
	if (!ok) throw httpError(400, `Danh sách ${label} không hợp lệ.`);
};

/**
 * Danh sách người sẽ lưu từ `ids` (mã GV, nhận cả 'user:<id>' — nhân viên có CCHN, tự tạo hồ sơ
 * GV): bỏ trùng, bỏ người trong `exclude`. Người MỚI thêm phải dạy được khóa này
 * (resolveSessionLecturer — chặn học viên, GV ngừng hoạt động); người đã có trong buổi
 * (`current`) thì giữ nguyên, không kiểm lại (như GV chính: sửa giờ / phòng không vướng người đã
 * nghỉ). Gọi TRƯỚC khi ghi buổi để lỗi không để lại buổi ghi dở.
 */
const resolvePeople = async (courseId, exclude, ids, actorId, current = []) => {
	const wanted = [];
	for (const raw of ids || []) {
		if (!raw) continue;
		const id = current.includes(raw)
			? raw
			: await lecturerAssignmentService.resolveSessionLecturer(courseId, raw, actorId);
		if (id && !exclude.includes(id) && !wanted.includes(id)) wanted.push(id);
	}
	return wanted;
};

/**
 * GV chính thêm + trợ giảng sẽ lưu cho buổi có GV chính đầu `mainId`: GV chính thêm bỏ trùng GV
 * chính đầu; trợ giảng bỏ người đã là GV chính. → { co, assistants }
 */
const resolveTeam = async (courseId, mainId, coIds, assistantIds, actorId, current = []) => {
	assertIds(coIds, 'giảng viên chính');
	assertIds(assistantIds, 'trợ giảng');
	const co = await resolvePeople(courseId, [mainId], coIds, actorId, current);
	const assistants = await resolvePeople(courseId, [mainId, ...co], assistantIds, actorId, current);
	return { co, assistants };
};

/**
 * Danh sách GV chính gửi lên = `lecturer_id` (người đầu) + `co_lecturer_ids` (người thêm). Người
 * đầu trống mà còn người thêm ⇒ người thêm đầu tiên lên làm GV chính đầu (cột class_sessions).
 */
const splitMains = (lecturerId, coIds) => {
	if (lecturerId || !Array.isArray(coIds)) return { lecturerId, coIds };
	const [first, ...rest] = coIds.filter(Boolean);
	return first ? { lecturerId: first, coIds: rest } : { lecturerId, coIds };
};

/** Người dạy thêm đang lưu của buổi: [{ lecturer_id, role }]. */
const currentTeam = async (sessionId) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('id', sql.VarChar(20), sessionId)
		.query('SELECT lecturer_id, role FROM session_lecturers WHERE session_id = @id');
	return r.recordset;
};

/** Ghi lại GV chính thêm + trợ giảng của 1 buổi đúng như `team` (đã qua resolveTeam). */
// `outerTx`: ghi chung transaction của người gọi (tạo buổi + người dạy cùng thành / cùng hỏng).
const writeTeam = async (sessionId, { co = [], assistants = [] }, actorId, outerTx = null) => {
	const run = (fn) => (outerTx ? fn(outerTx) : withTransaction(fn));
	await run(async (tx) => {
		await tx
			.request()
			.input('session_id', sql.VarChar(20), sessionId)
			.query('DELETE FROM session_lecturers WHERE session_id = @session_id');
		// 1 câu INSERT cho cả danh sách mỗi vai trò (vai trò là hằng ⇒ nhúng literal an toàn)
		for (const [role, ids] of [
			['main', co],
			['assistant', assistants],
		]) {
			if (!ids.length) continue;
			await tx
				.request()
				.input('session_id', sql.VarChar(20), sessionId)
				.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids))
				.input('actor_id', sql.VarChar(20), actorId)
				.query(`INSERT INTO session_lecturers (session_id, lecturer_id, role, created_by)
                SELECT @session_id, j.value, '${role}', @actor_id FROM ${jsonValues('@ids', { type: 'VARCHAR(20)' })} j`);
		}
	});
};

// Buổi lý thuyết / thực hành (tính chuyên cần LT/TH ở bảng điểm). NULL = suy ra từ
// loại bài học — xem gradebookService.SESSION_KIND_SQL.
const kindOf = (v) => (['theory', 'practice'].includes(v) ? v : null);

// Giảng viên chỉ chọn ở buổi học — phân công GV theo bài tự cập nhật theo các buổi.
// opts.onWrite(tx, id): ghi thêm (trường tùy chỉnh) trong cùng transaction với buổi học.
/** @param {any} courseId @param {any} data @param {any} actorId @param {{ onWrite?: (tx: any, id: string) => Promise<any> }} [opts] */
const createSession = async (courseId, data, actorId, { onWrite } = {}) => {
	assertIds(data.co_lecturer_ids, 'giảng viên chính');
	assertIds(data.assistant_ids, 'trợ giảng');
	// class_id: buổi riêng của 1 lớp (chương trình mở thêm lớp); không gửi = buổi chung.
	await assertClassOpen(courseId, data.subject_id, data.class_id || null);
	const mains = splitMains(data.lecturer_id, data.co_lecturer_ids);
	const lecturerId = await lecturerAssignmentService.resolveSessionLecturer(
		courseId,
		mains.lecturerId,
		actorId,
	);
	const team = await resolveTeam(
		courseId,
		lecturerId || null,
		mains.coIds,
		data.assistant_ids,
		actorId,
	);
	// Buổi học + người dạy trong 1 transaction: lỗi giữa chừng không để lại buổi "nửa vời"
	// mà người dùng gửi lại thành buổi thứ hai trùng thông tin
	const id = await withTransaction(async (tx) => {
		const inserted = await queryBatch(
			tx
				.request()
				.input('new_id', sql.VarChar(20), await genClassSessionId(tx))
				.input('actor_id', sql.VarChar(20), actorId)
				.input('course_id', sql.VarChar(20), courseId)
				.input('subject_id', sql.VarChar(20), data.subject_id || null)
				.input('class_id', sql.VarChar(20), data.class_id || null)
				.input('lecturer_id', sql.VarChar(20), lecturerId || null)
				.input('session_date', sql.Date, data.session_date)
				.input('start_time', sql.VarChar(5), data.start_time || null)
				.input('end_time', sql.VarChar(5), data.end_time || null)
				.input('session_kind', sql.VarChar(10), kindOf(data.session_kind))
				.input('room', sql.NVarChar(255), data.room || null),
			[
				`INSERT INTO class_sessions (id, course_id, subject_id, class_id, lecturer_id, session_date, start_time, end_time, room, session_kind, created_by)
      VALUES (@new_id, @course_id, @subject_id, @class_id, @lecturer_id, @session_date, @start_time, @end_time, @room, @session_kind, @actor_id)`,
				`SELECT @new_id AS id`,
			],
		);
		const newId = inserted.recordset[0].id;
		if (team.co.length || team.assistants.length) await writeTeam(newId, team, actorId, tx);
		if (onWrite) await onWrite(tx, newId);
		return newId;
	});
	broadcast('update', { entity: 'class_session' });
	// Từ đây buổi học ĐÃ lưu. Các bước sau chỉ là dữ liệu suy ra (phân công theo bài, tiến độ
	// bài, cảnh báo trùng lịch) — lỗi thì báo kèm trong warnings, không biến lượt tạo thành
	// "thất bại" (gửi lại sẽ tạo buổi trùng).
	const warnings = [];
	const followUp = async (label, fn) => {
		try {
			return await fn();
		} catch (err) {
			logger.warn(`[class_session] ${id}: ${label} lỗi — ${err?.message ?? err}`);
			warnings.push(
				`Đã tạo buổi học nhưng chưa ${label} — đừng tạo lại buổi; mở buổi này bấm Lưu lại hoặc báo quản trị.`,
			);
			return null;
		}
	};
	await followUp('cập nhật phân công giảng viên theo bài', async () => {
		const { failed = [] } =
			(await lecturerAssignmentService.syncLessonsFromSessions(
				courseId,
				[data.subject_id],
				actorId,
			)) ?? {};
		if (failed.length) throw new Error(failed.map((f) => f.message).join('; '));
	});
	// Bài có thêm buổi ⇒ học viên đã "xong" bài phải có mặt cả buổi mới (quyết định 13)
	await followUp('tính lại tiến độ bài học của học viên', () =>
		lessonProgressService.recompute({ sessionId: id }),
	);
	const clashes = await followUp('kiểm tra trùng lịch giảng viên', () => findLecturerClashes([id]));
	return { id, warnings: [...(clashes ?? []), ...warnings] };
};

const updateSession = async (sessionId, data, actorId) => {
	const pool = await getPool();
	let movedFromCourse = null; // buổi đổi bài ⇒ tính lại trạng thái bài cả khóa
	const cur = await pool
		.request()
		.input('id', sql.VarChar(20), sessionId)
		.query(
			'SELECT course_id, subject_id, class_id, lecturer_id FROM class_sessions WHERE id = @id',
		);
	const row = cur.recordset[0];
	if (!row) throw httpError(404, 'Không tìm thấy buổi học.');
	let coIds = data.co_lecturer_ids;
	if (coIds !== undefined) {
		assertIds(coIds, 'giảng viên chính');
		// Bỏ GV chính đầu mà còn GV chính thêm ⇒ người thêm đầu tiên lên thay
		if (data.lecturer_id !== undefined) {
			const mains = splitMains(data.lecturer_id, coIds);
			data = { ...data, lecturer_id: mains.lecturerId };
			coIds = mains.coIds;
		}
	}
	// Chỉ kiểm tra GV khi đổi người — sửa giờ / phòng buổi cũ không vướng GV đã nghỉ
	if (data.lecturer_id && data.lecturer_id !== row.lecturer_id) {
		data = {
			...data,
			lecturer_id: await lecturerAssignmentService.resolveSessionLecturer(
				row.course_id,
				data.lecturer_id,
				actorId,
			),
		};
	}
	// GV chính thêm + trợ giảng: kiểm trước khi ghi buổi (lỗi thì buổi giữ nguyên). Gửi 1 trong 2
	// danh sách thì danh sách kia giữ như đang lưu.
	let team = null;
	if (coIds !== undefined || data.assistant_ids !== undefined) {
		const mainId = data.lecturer_id === undefined ? row.lecturer_id : data.lecturer_id || null;
		const current = await currentTeam(sessionId);
		const kept = (role) => current.filter((x) => x.role === role).map((x) => x.lecturer_id);
		team = await resolveTeam(
			row.course_id,
			mainId,
			coIds ?? kept('main'),
			data.assistant_ids ?? kept('assistant'),
			actorId,
			current.map((x) => x.lecturer_id),
		);
	}
	const subjectChanged =
		data.subject_id !== undefined && (row.subject_id ?? '') !== (data.subject_id ?? '');
	const classChanged =
		data.class_id !== undefined && (row.class_id ?? '') !== (data.class_id ?? '');
	if (subjectChanged || classChanged) {
		await assertClassOpen(
			row.course_id,
			data.subject_id === undefined ? row.subject_id : data.subject_id,
			(data.class_id === undefined ? row.class_id : data.class_id) || null,
		);
		movedFromCourse = row.course_id;
	}
	const sets = [`updated_at = ${nowSql}`, 'updated_by = @actor_id'];
	const params = [
		['id', sql.VarChar(20), sessionId],
		['actor_id', sql.VarChar(20), actorId],
	];

	const fieldMap = {
		subject_id: sql.VarChar(20),
		class_id: sql.VarChar(20),
		lecturer_id: sql.VarChar(20),
		session_date: sql.Date,
		start_time: sql.VarChar(5),
		end_time: sql.VarChar(5),
		room: sql.NVarChar(255),
		session_kind: sql.VarChar(10),
	};
	for (const [field, type] of Object.entries(fieldMap)) {
		if (data[field] !== undefined) {
			sets.push(`${field} = @${field}`);
			params.push([
				field,
				type,
				field === 'session_kind' ? kindOf(data[field]) : data[field] === '' ? null : data[field],
			]);
		}
	}
	// Buổi + GV chính + trợ giảng trong 1 transaction: lỗi giữa chừng không để buổi mang GV chính
	// mới với trợ giảng cũ. Buổi vừa bị xóa sau khi đọc ⇒ 404, không báo đã lưu.
	await withTransaction(async (tx) => {
		const req = tx.request();
		for (const [name, type, value] of params) req.input(name, type, value);
		const r = await req.query(`UPDATE class_sessions SET ${sets.join(', ')} WHERE id = @id`);
		if (!r.rowsAffected?.[0]) throw httpError(404, 'Không tìm thấy buổi học (có thể vừa bị xóa).');
		if (team) {
			await writeTeam(sessionId, team, actorId, tx);
		} else if (data.lecturer_id) {
			// GV chính thêm / trợ giảng vừa được đổi thành GV chính đầu ⇒ bỏ khỏi danh sách đó
			await tx
				.request()
				.input('id', sql.VarChar(20), sessionId)
				.input('lecturer_id', sql.VarChar(20), data.lecturer_id)
				.query(
					'DELETE FROM session_lecturers WHERE session_id = @id AND lecturer_id = @lecturer_id',
				);
		}
	});
	broadcast('update', { entity: 'class_session' });
	// Bài cũ (nếu đổi bài) và bài mới đều tính lại GV chính / phụ
	const syncWarnings = await syncLessonWarnings(
		row.course_id,
		[row.subject_id, data.subject_id === undefined ? row.subject_id : data.subject_id],
		actorId,
	);
	if (movedFromCourse) await lessonProgressService.recompute({ courseId: movedFromCourse });
	return { warnings: [...(await findLecturerClashes([sessionId])), ...syncWarnings] };
};

// Đồng bộ phân công GV theo bài sau khi buổi đã lưu: lỗi không làm hỏng lượt lưu nhưng phải báo —
// phân công theo bài đang lệch buổi học. Lưu lại buổi (hoặc nhập lại kế hoạch) sẽ đồng bộ lại.
const syncLessonWarnings = async (courseId, lessonIds, actorId) => {
	const { failed = [] } =
		(await lecturerAssignmentService.syncLessonsFromSessions(courseId, lessonIds, actorId)) ?? {};
	return failed.length
		? [
				`Đã lưu buổi học nhưng chưa cập nhật được phân công giảng viên theo bài (${failed
					.map((f) => f.message)
					.join('; ')}) — mở buổi bấm Lưu lại hoặc báo quản trị.`,
			]
		: [];
};

/**
 * Đặt GV chính (người đầu + người thêm) + trợ giảng cho nhiều buổi của 1 khóa (nhập kế hoạch
 * giảng dạy). Mọi buổi cùng
 * thành / cùng hỏng trong 1 transaction; buổi không còn (vừa bị xóa / chuyển khóa) ⇒ 409, không
 * buổi nào bị ghi. Kiểm người như updateSession: GV chính chỉ kiểm khi có buổi đổi người; trợ
 * giảng chỉ kiểm người chưa là trợ giảng của mọi buổi. KHÔNG đồng bộ phân công theo bài — người
 * gọi gom các bài rồi gọi syncLessonsFromSessions 1 lần. Trả { lessonIds, warnings (trùng lịch) }.
 */
const setSessionsLecturers = async (
	courseId,
	sessionIds,
	{ lecturer_id, co_lecturer_ids = [], assistant_ids },
	actorId,
) => {
	const ids = [...new Set(sessionIds)];
	if (!ids.length) return { lessonIds: [], warnings: [] };
	const pool = await getPool();
	const [cur, asst] = await queryAll(
		pool
			.request()
			.input('course_id', sql.VarChar(20), courseId)
			.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids)),
		[
			`SELECT id, subject_id, lecturer_id FROM class_sessions
       WHERE course_id = @course_id AND id IN ${jsonValues('@ids')}`,
			`SELECT session_id, lecturer_id FROM session_lecturers WHERE session_id IN ${jsonValues('@ids')}`,
		],
	);
	const gone = () =>
		httpError(
			409,
			'Có buổi học vừa bị xóa hoặc chuyển khỏi khóa — chọn lại file để xem trước rồi nhập lại.',
		);
	if (cur.length !== ids.length) throw gone();
	const mainId =
		lecturer_id && cur.some((s) => s.lecturer_id !== lecturer_id)
			? await lecturerAssignmentService.resolveSessionLecturer(courseId, lecturer_id, actorId)
			: lecturer_id || null;
	const inAll = [...new Set(asst.map((a) => a.lecturer_id))].filter((id) =>
		cur.every((s) => asst.some((a) => a.session_id === s.id && a.lecturer_id === id)),
	);
	const team = await resolveTeam(courseId, mainId, co_lecturer_ids, assistant_ids, actorId, inAll);
	await withTransaction(async (tx) => {
		for (const s of cur) {
			const r = await tx
				.request()
				.input('id', sql.VarChar(20), s.id)
				.input('course_id', sql.VarChar(20), courseId)
				.input('lecturer_id', sql.VarChar(20), mainId)
				.input('actor_id', sql.VarChar(20), actorId).query(`UPDATE class_sessions
          SET lecturer_id = @lecturer_id, updated_at = ${nowSql}, updated_by = @actor_id
          WHERE id = @id AND course_id = @course_id`);
			if (!r.rowsAffected?.[0]) throw gone();
			await writeTeam(s.id, team, actorId, tx);
		}
	});
	broadcast('update', { entity: 'class_session' });
	return {
		lessonIds: [...new Set(cur.map((s) => s.subject_id).filter(Boolean))],
		warnings: await findLecturerClashes(ids),
	};
};

const removeSession = async (sessionId, actorId) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('id', sql.VarChar(20), sessionId)
		.query('SELECT course_id, subject_id FROM class_sessions WHERE id = @id');
	await pool
		.request()
		.input('id', sql.VarChar(20), sessionId)
		.query('DELETE FROM class_sessions WHERE id = @id');
	broadcast('update', { entity: 'class_session' });
	// Bớt 1 buổi ⇒ bài có thể vừa đủ điều kiện "đã học"
	const { course_id: courseId, subject_id: lessonId } = r.recordset[0] ?? {};
	if (courseId) {
		await lecturerAssignmentService.syncLessonsFromSessions(courseId, [lessonId], actorId);
		await lessonProgressService.recompute({ courseId });
	}
};

// Tạo nhiều buổi học cùng lúc theo khoảng ngày + các thứ trong tuần được chọn.
// weekdays: mảng số 0=CN..6=T7 (khớp Date.getUTCDay()). Bỏ qua ngày đã có buổi
// học trùng course_id + session_date + start_time (DB không có UNIQUE constraint
// chống trùng lịch — xem ghi chú trong migration).
// opts.onWrite(tx, id): ghi thêm (trường tùy chỉnh) trong CÙNG transaction của từng buổi —
// buổi nào đã có trong lịch thì đã đủ trường tùy chỉnh. Lần trước lỗi giữa chừng thì gửi
// lại cùng lịch: buổi đã lưu bị bỏ qua (đã đủ dữ liệu), buổi chưa lưu được tạo mới.
// Lịch lặp theo thứ BỎ ngày nghỉ lễ (Cấu hình hệ thống → Ngày nghỉ lễ, cùng lịch với gợi ý ngày
// lớp — holidaySync.currentCalendar), trả các ngày đã bỏ ở skipped_holidays. Trước đây sinh cả
// buổi rơi vào ngày lễ, lịch lớp chỉ tô đỏ nhắc dời. Lớp cố ý học ngày lễ thì thêm từng buổi
// (createSession không chặn). data.dates (ngày chỉ định — nhập kế hoạch giảng dạy, nơi đã tự bỏ
// ngày lễ khi lập danh sách) giữ nguyên.
// opts.sameLesson: chỉ coi là trùng khi cùng bài + cùng loại LT/TH (nhập kế hoạch giảng dạy tự
// tạo buổi — bài khác học cùng ngày chưa đặt giờ không chặn buổi của bài này).
/** @param {any} courseId @param {any} data @param {any} actorId @param {{ onWrite?: (tx: any, id: string) => Promise<any>, sameLesson?: boolean }} [opts] */
const createSessionsBulk = async (
	courseId,
	data,
	actorId,
	{ onWrite, sameLesson = false } = {},
) => {
	await assertClassOpen(courseId, data.subject_id, data.class_id || null);
	const { start_date, end_date, weekdays, start_time, end_time, room, subject_id } = data;
	const classId = data.class_id || null;
	assertIds(data.co_lecturer_ids, 'giảng viên chính');
	assertIds(data.assistant_ids, 'trợ giảng');
	const mains = splitMains(data.lecturer_id, data.co_lecturer_ids);
	const lecturer_id = await lecturerAssignmentService.resolveSessionLecturer(
		courseId,
		mains.lecturerId,
		actorId,
	);
	// Lịch lặp: mọi buổi cùng GV chính (nhiều người được) và cùng trợ giảng
	const team = await resolveTeam(
		courseId,
		lecturer_id || null,
		mains.coIds,
		data.assistant_ids || [],
		actorId,
	);
	const weekdaySet = new Set((weekdays || []).map(Number));
	const dates = [];
	const cursor = new Date(`${start_date}T00:00:00Z`);
	const last = new Date(`${end_date}T00:00:00Z`);
	// data.dates (nội bộ — nhập kế hoạch giảng dạy): chỉ các ngày này trong [start_date, end_date]
	const only = Array.isArray(data.dates) ? new Set(data.dates) : null;
	const cal = only ? null : await holidaySync.currentCalendar();
	const skippedHolidays = [];
	while (cursor.getTime() <= last.getTime()) {
		const day = cursor.toISOString().slice(0, 10);
		if (weekdaySet.has(cursor.getUTCDay()) && (!only || only.has(day))) {
			if (cal?.isHoliday(day)) skippedHolidays.push(day);
			else dates.push(day);
		}
		cursor.setUTCDate(cursor.getUTCDate() + 1);
	}

	const createdIds = [];
	let skipped = 0;
	for (const sessionDate of dates) {
		// Trùng ngày + giờ bắt đầu thì bỏ qua: kiểm tra rồi mới thêm (chạy cả 2 DB)
		const id = await withTransaction(async (tx) => {
			const newId = await genClassSessionId(tx);
			const req = () =>
				tx
					.request()
					.input('new_id', sql.VarChar(20), newId)
					.input('actor_id', sql.VarChar(20), actorId)
					.input('course_id', sql.VarChar(20), courseId)
					.input('subject_id', sql.VarChar(20), subject_id || null)
					.input('class_id', sql.VarChar(20), classId)
					.input('lecturer_id', sql.VarChar(20), lecturer_id || null)
					.input('session_date', sql.Date, sessionDate)
					.input('start_time', sql.VarChar(5), start_time || null)
					.input('end_time', sql.VarChar(5), end_time || null)
					.input('session_kind', sql.VarChar(10), kindOf(data.session_kind))
					.input('room', sql.NVarChar(255), room || null);
			const dup = await req().query(`
          SELECT 1 AS x FROM class_sessions
          WHERE course_id = @course_id AND session_date = @session_date
            AND COALESCE(start_time, '') = COALESCE(@start_time, '')
            -- 2 lớp cùng chương trình học song song cùng giờ (khác phòng) vẫn được
            AND COALESCE(class_id, '') = COALESCE(@class_id, '')${
							sameLesson
								? `
            -- buổi chưa ghi loại tính như LT (cùng quy ước bảng điểm)
            AND COALESCE(subject_id, '') = COALESCE(@subject_id, '')
            AND COALESCE(session_kind, 'theory') = COALESCE(@session_kind, 'theory')`
								: ''
						}`);
			if (dup.recordset.length) return null;
			await req().query(`
          INSERT INTO class_sessions (id, course_id, subject_id, class_id, lecturer_id, session_date, start_time, end_time, room, session_kind, created_by)
          VALUES (@new_id, @course_id, @subject_id, @class_id, @lecturer_id, @session_date, @start_time, @end_time, @room, @session_kind, @actor_id)`);
			if (team.co.length || team.assistants.length) await writeTeam(newId, team, actorId, tx);
			if (onWrite) await onWrite(tx, newId);
			return newId;
		});
		if (id) createdIds.push(id);
		else skipped += 1;
	}
	broadcast('update', { entity: 'class_session' });
	// Chạy cả khi không có buổi MỚI (mọi ngày đều đã có buổi): mỗi buổi lưu trong giao dịch
	// riêng, nên lần trước có thể đã lưu buổi rồi lỗi ở bước đồng bộ ⇒ gửi lại cùng lịch phải
	// hoàn tất bước đó. Hai bước đều tính lại từ đầu theo dữ liệu hiện có (chạy lại vô hại).
	if (dates.length) {
		await lecturerAssignmentService.syncLessonsFromSessions(courseId, [subject_id], actorId);
		await lessonProgressService.recompute({ courseId });
	}
	return {
		created: createdIds.length,
		ids: createdIds,
		skipped,
		skipped_holidays: skippedHolidays,
		warnings: await findLecturerClashes(createdIds),
	};
};

module.exports = {
	listSessionsInRange,
	listTraineeSessions,
	listSessions,
	createSession,
	updateSession,
	setSessionsLecturers,
	removeSession,
	createSessionsBulk,
};
