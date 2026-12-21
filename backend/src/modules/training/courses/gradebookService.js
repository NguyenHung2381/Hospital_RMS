const { getPool, sql, withTransaction, jsonRows, queryAll, nowSql } = require('../../../config/db');
const { jsonValues } = require('../../../config/db');
const { genGradeId } = require('../../../utils/idGenerator');
const { broadcast } = require('../../events/eventService');
const { httpError } = require('../../../utils/httpError');
const systemSettingService = require('../../settings/systemSettingService');
const certificateService = require('./certificateService');
const courseCmeService = require('./courseCmeService');
const logger = require('../../../config/logger');
const { DEFAULT_RULES, RULE_SETTING_KEYS, evaluate, partHours, round1 } = require('./gradeRules');
const { SESSION_IN_PROGRAM_SQL } = require('./sessionScope');
const { PAPER_GRADER_SQL, SELF_ENROLLMENT_SQL, teachingAccess } = require('./gradebookAccess');

// ─── Bảng điểm 2 phần Lý thuyết + Thực hành (giai đoạn 4) ──────────────────
// 1 dòng grades / lượt ghi danh (subject_id NULL — UQ_grades_enrollment_course).
// theory_score / practice_score thang 10; score / result / classification là kết
// quả tính lại từ 2 phần + chuyên cần (gradeRules.evaluate) để nơi cũ (cổng /me,
// chứng chỉ, báo cáo) đọc tiếp được. Xem 2026-11-22_grading_theory_practice.sql.

const PARTS = ['theory', 'practice'];
const PART_LABEL = { theory: 'lý thuyết', practice: 'thực hành' };

const loadRules = async () => {
	const rules = { ...DEFAULT_RULES };
	for (const [name, key] of Object.entries(RULE_SETTING_KEYS)) {
		const raw = await systemSettingService.getValue(key, '');
		if (raw != null && raw !== '' && Number.isFinite(Number(raw))) rules[name] = Number(raw);
	}
	return rules;
};

// Buổi lý thuyết / thực hành: session_kind, chưa đặt thì vòng thực hành = practice.
const SESSION_KIND_SQL = `COALESCE(s.session_kind, CASE WHEN pl.lesson_kind = 'rotation' THEN 'practice' ELSE 'theory' END)`;

const FULL_ACCESS = { theory: true, practice: true };

// ─── Đọc bảng điểm ─────────────────────────────────────────────────────────
// tx: đọc trong giao dịch đang mở (thấy cả thay đổi chưa commit của chính giao dịch đó)
const loadRows = async (courseId, enrollmentIds, tx) => {
	const req = (tx ? new sql.Request(tx) : (await getPool()).request()).input(
		'course_id',
		sql.VarChar(20),
		courseId,
	);
	const only = enrollmentIds?.length
		? `AND e.id IN (${enrollmentIds.map((id, i) => (req.input(`e${i}`, sql.VarChar(20), id), `@e${i}`)).join(',')})`
		: '';
	const sets = await queryAll(req, [
		`
    SELECT e.id AS enrollment_id, e.trainee_id, t.full_name AS trainee_name,
           tp.id AS program_id, tp.name AS program_name, tp.theory_hours, tp.practice_hours, tp.exam_parts,
           g.id AS grade_id, g.theory_score, g.practice_score, g.theory_flag, g.practice_flag,
           g.theory_attempt, g.practice_attempt, g.score, g.result, g.classification, g.note,
           g.locked_at, g.locked_by, lu.full_name AS locked_by_name,
           cert.id AS certificate_id, cert.cert_no, cert.status AS certificate_status,
           -- Kiểm tra đầu vào: chỉ tham khảo (so với điểm cuối khóa), không tính vào kết quả
           (SELECT AVG(CAST(x.score10 AS FLOAT)) FROM exam_attempts x JOIN exam_papers ep ON ep.id = x.paper_id
            WHERE x.enrollment_id = e.id AND ep.purpose = 'entrance' AND x.status = 'graded') AS entrance_score
    FROM course_enrollments e
    JOIN trainees t ON t.id = e.trainee_id
    -- Khóa chỉ 1 chương trình ⇒ lượt ghi danh chưa chọn chương trình lấy chương trình đó
    LEFT JOIN training_programs tp ON tp.id = COALESCE(e.program_id, (SELECT CASE WHEN COUNT(DISTINCT program_id) = 1 THEN MIN(program_id) END FROM course_programs WHERE course_id = @course_id))
    LEFT JOIN grades g ON g.enrollment_id = e.id AND g.subject_id IS NULL
    LEFT JOIN users lu ON lu.id = g.locked_by
    LEFT JOIN certificates cert ON cert.enrollment_id = e.id
    WHERE e.course_id = @course_id AND e.status = 'approved' ${only}
    ORDER BY t.full_name, e.id
		`,
		`
    -- Chuyên cần: chỉ tính buổi đã điểm danh người đó, thuộc chương trình người đó
    -- theo học (bỏ bản ghi cũ ở buổi của lớp khác); 'late' tính là có mặt.
    SELECT a.enrollment_id, ${SESSION_KIND_SQL} AS kind,
           COUNT(*) AS held, SUM(CASE WHEN a.status = 'absent' THEN 1 ELSE 0 END) AS absent
    FROM class_sessions s
    LEFT JOIN program_lessons pl ON pl.id = s.subject_id
    JOIN attendance a ON a.session_id = s.id
    JOIN course_enrollments e ON e.id = a.enrollment_id
    WHERE s.course_id = @course_id AND ${SESSION_IN_PROGRAM_SQL('s', 'e')}
    GROUP BY a.enrollment_id, ${SESSION_KIND_SQL}
		`,
	]);
	const [rows, att] = sets;
	const attOf = (enrollmentId, kind) => {
		const x = att.find((a) => a.enrollment_id === enrollmentId && a.kind === kind);
		return x ? { held: x.held, absent: x.absent } : { held: 0, absent: 0 };
	};
	return rows.map((row) => ({
		...row,
		theory_score: row.theory_score == null ? null : Number(row.theory_score),
		practice_score: row.practice_score == null ? null : Number(row.practice_score),
		entrance_score: row.entrance_score == null ? null : round1(row.entrance_score),
		theory_attempt: row.theory_attempt ?? 1,
		practice_attempt: row.practice_attempt ?? 1,
		attendance: {
			theory: attOf(row.enrollment_id, 'theory'),
			practice: attOf(row.enrollment_id, 'practice'),
		},
	}));
};

// Phần thi theo cấu hình chương trình (exam_parts), chưa đặt thì suy theo số tiết.
const hoursOf = (row) =>
	partHours({
		theoryHours: row.theory_hours,
		practiceHours: row.practice_hours,
		examParts: row.exam_parts,
	});

const evaluateRow = (row, rules) =>
	evaluate({
		theory: row.theory_score,
		practice: row.practice_score,
		theoryFlag: row.theory_flag,
		practiceFlag: row.practice_flag,
		theoryAttendance: row.attendance.theory,
		practiceAttendance: row.attendance.practice,
		...hoursOf(row),
		rules,
	});

const getGradebook = async (courseId, access = FULL_ACCESS) => {
	const [rules, rows] = await Promise.all([loadRules(), loadRows(courseId)]);
	return {
		rules,
		access,
		locked: rows.length > 0 && rows.every((r) => r.locked_at),
		rows: rows.map((row) => ({ ...row, computed: evaluateRow(row, rules) })),
	};
};

// Ghi score / result / classification tính từ các dòng đã đọc; req: request của pool hoặc của tx.
const writeResults = async (req, rows, rules) => {
	const updates = rows
		.filter((row) => row.grade_id)
		.map((row) => {
			const c = evaluateRow(row, rules);
			return {
				id: row.grade_id,
				score: c.total,
				result: c.result,
				classification: c.classification,
			};
		});
	if (!updates.length) return;
	// 1 câu UPDATE cho cả lớp (trước đây 1 round-trip / học viên)
	await req.input('rows', sql.NVarChar(sql.MAX), JSON.stringify(updates)).query(`
    UPDATE grades SET score = j.score, result = j.result, classification = j.classification
    FROM ${jsonRows('@rows', 'j', [
			['id', 'VARCHAR(20)'],
			['score', 'DECIMAL(5, 2)'],
			['result', 'VARCHAR(20)'],
			['classification', 'NVARCHAR(20)'],
		])}
    WHERE j.id = grades.id
  `);
};

// Ghi lại score / result / classification theo 2 phần (sau mỗi lần sửa điểm).
const recompute = async (courseId, enrollmentIds) => {
	const [rules, rows] = await Promise.all([loadRules(), loadRows(courseId, enrollmentIds)]);
	await writeResults((await getPool()).request(), rows, rules);
};

// ─── Ghi điểm ──────────────────────────────────────────────────────────────
// Dòng điểm tổng của lượt ghi danh; chưa có thì tạo. Tạo mới phải giữ khoá sinh
// mã (genGradeId) rồi xem lại: người tạo song song đã commit thì dùng dòng đó.
// FOR UPDATE: giữ khóa dòng tới hết giao dịch — locked_at / lần thi đọc được là giá trị mới nhất
// (lượt khóa bảng / lưu điểm khác đang chạy phải xong trước) và không đổi cho tới lúc ghi.
const ensureGradeRow = async (tx, enrollmentId, programId, actorId) => {
	const find = async () =>
		(
			await new sql.Request(tx).input('enrollment_id', sql.VarChar(20), enrollmentId).query(`
      SELECT g.id, g.locked_at, g.theory_score, g.practice_score, g.theory_flag, g.practice_flag,
             g.theory_attempt, g.practice_attempt
      FROM grades g WHERE g.enrollment_id = @enrollment_id AND g.subject_id IS NULL
      FOR UPDATE`)
		).recordset[0];
	const found = await find();
	if (found) return found;
	const newId = await genGradeId(tx);
	const again = await find();
	if (again) return again;
	await new sql.Request(tx)
		.input('id', sql.VarChar(20), newId)
		.input('enrollment_id', sql.VarChar(20), enrollmentId)
		.input('program_id', sql.VarChar(20), programId || null)
		.input('actor_id', sql.VarChar(20), actorId).query(`
      INSERT INTO grades (id, enrollment_id, subject_id, program_id, created_by)
      VALUES (@id, @enrollment_id, NULL, @program_id, @actor_id)`);
	return find();
};

// Thi lại: bảng điểm giữ điểm CAO NHẤT các lần (GRADE_MAX_RETAKES), lịch sử ghi điểm thật từng lần.
// Điểm của 1 lần thi = bản ghi MỚI NHẤT của lần đó (điểm nhập nhầm rồi sửa lại không còn được tính);
// bỏ mục 'unlock' — đó là ảnh chụp điểm trên bảng lúc mở khóa (đã là điểm giữ lại), không phải điểm thi.
const writePart = async (tx, grade, enrollmentId, part, score, flag, source, actorId, note) => {
	const attempt = grade[`${part}_attempt`] ?? 1;
	let kept = score;
	if (score != null && attempt > 1) {
		const best = (
			await new sql.Request(tx)
				.input('enrollment_id', sql.VarChar(20), enrollmentId)
				.input('part', sql.VarChar(10), part)
				.input('attempt_no', sql.Int, attempt).query(`
          SELECT MAX(last.score) AS best FROM (
            SELECT h.score, ROW_NUMBER() OVER (PARTITION BY h.attempt_no ORDER BY h.id DESC) AS rn
            FROM grade_history h
            WHERE h.enrollment_id = @enrollment_id AND h.part = @part AND h.attempt_no < @attempt_no
              AND h.source <> 'unlock'
          ) last WHERE last.rn = 1`)
		).recordset[0]?.best;
		if (best != null && Number(best) > Number(score)) kept = Number(best);
	}
	await new sql.Request(tx)
		.input('id', sql.VarChar(20), grade.id)
		.input('score', sql.Decimal(4, 1), kept)
		.input('flag', sql.VarChar(10), flag)
		.input('actor_id', sql.VarChar(20), actorId)
		.query(
			`UPDATE grades SET ${part}_score = @score, ${part}_flag = @flag, updated_at = ${nowSql}, updated_by = @actor_id WHERE id = @id`,
		);
	await new sql.Request(tx)
		.input('enrollment_id', sql.VarChar(20), enrollmentId)
		.input('part', sql.VarChar(10), part)
		.input('attempt_no', sql.Int, attempt)
		.input('score', sql.Decimal(4, 1), score)
		.input('flag', sql.VarChar(10), flag)
		.input('source', sql.VarChar(20), source)
		.input('note', sql.NVarChar(255), note || null)
		.input('actor_id', sql.VarChar(20), actorId).query(`
      INSERT INTO grade_history (enrollment_id, part, attempt_no, score, flag, source, note, changed_by)
      VALUES (@enrollment_id, @part, @attempt_no, @score, @flag, @source, @note, @actor_id)
    `);
};

const normScore = (v) => {
	if (v === null || v === '' || v === undefined) return null;
	const n = Number(v);
	if (!Number.isFinite(n) || n < 0 || n > 10)
		throw httpError(400, `Điểm "${v}" không hợp lệ (0–10).`);
	return round1(n);
};
const normFlag = (v) => {
	if (!v) return null;
	if (!['absent', 'exempt'].includes(v)) throw httpError(400, 'Đánh dấu không hợp lệ.');
	return v;
};

/**
 * Lưu cả bảng 1 lần (1 transaction). rows: [{ enrollment_id, theory_score?, practice_score?,
 * theory_flag?, practice_flag?, note? }] — trường không gửi thì giữ nguyên.
 * access: phần được sửa (GV chỉ phần mình được phân).
 */
const saveBulk = async (
	courseId,
	rows,
	actorId,
	{ access = FULL_ACCESS, source = 'manual' } = {},
) => {
	if (!Array.isArray(rows) || !rows.length) return { saved: 0 };
	const current = new Map((await loadRows(courseId)).map((r) => [r.enrollment_id, r]));
	const changed = [];
	// Không ai sửa được điểm của chính mình — GV ở /me/teaching lẫn cán bộ có courses:update ở
	// PUT /courses/:id/grades/bulk, kể cả phạm vi 'all' (H093): điểm của người nhập do người khác
	// nhập, như chấm bài thi (H048). Dòng của chính mình không đổi gì thì vẫn bỏ qua như cũ.
	const ownEnrollments = new Set();
	const own = await (
		await getPool()
	)
		.request()
		.input('course_id', sql.VarChar(20), courseId)
		.input('uid', sql.VarChar(20), actorId)
		.query(
			`SELECT e.id FROM course_enrollments e WHERE e.course_id = @course_id AND ${SELF_ENROLLMENT_SQL('e.id')}`,
		);
	for (const o of own.recordset) ownEnrollments.add(o.id);

	await withTransaction(async (tx) => {
		for (const input of rows) {
			const row = current.get(input.enrollment_id);
			if (!row) throw httpError(400, 'Có học viên không thuộc khóa học hoặc chưa được duyệt.');

			const edits = [];
			for (const part of PARTS) {
				const hasScore = input[`${part}_score`] !== undefined;
				const hasFlag = input[`${part}_flag`] !== undefined;
				if (!hasScore && !hasFlag) continue;
				const flag = hasFlag ? normFlag(input[`${part}_flag`]) : row[`${part}_flag`];
				const score = flag
					? null
					: hasScore
						? normScore(input[`${part}_score`])
						: row[`${part}_score`];
				if (score === row[`${part}_score`] && flag === (row[`${part}_flag`] ?? null)) continue;
				if (!(hoursOf(row)[`${part}Hours`] > 0))
					throw httpError(
						400,
						`Chương trình của ${row.trainee_name} không thi phần ${PART_LABEL[part]}.`,
					);
				if (!access[part])
					throw httpError(
						403,
						`Bạn không được phân công nhập điểm ${PART_LABEL[part]} của khóa này.`,
					);
				edits.push({ part, score, flag });
			}
			const noteChanged = input.note !== undefined && (input.note || null) !== (row.note || null);
			if (!edits.length && !noteChanged) continue;
			if (ownEnrollments.has(row.enrollment_id))
				throw httpError(403, 'Không được nhập điểm cho chính mình.');
			if (row.locked_at)
				throw httpError(409, `Điểm của ${row.trainee_name} đã khóa, cần mở khóa trước khi sửa.`);

			const grade = await ensureGradeRow(tx, row.enrollment_id, row.program_id, actorId);
			// `current` đọc trước giao dịch: xem lại khóa trên dòng vừa giữ (FOR UPDATE) — cán bộ khác
			// khóa bảng trong lúc này thì dừng cả lượt lưu (rollback), không ghi đè điểm đã khóa.
			if (grade.locked_at)
				throw httpError(
					409,
					`Điểm của ${row.trainee_name} vừa được khóa, cần mở khóa trước khi sửa.`,
				);
			for (const e of edits)
				await writePart(tx, grade, row.enrollment_id, e.part, e.score, e.flag, source, actorId);
			if (noteChanged)
				await new sql.Request(tx)
					.input('id', sql.VarChar(20), grade.id)
					.input('note', sql.NVarChar(255), input.note || null)
					.query('UPDATE grades SET note = @note WHERE id = @id');
			changed.push(row.enrollment_id);
		}
	});

	if (changed.length) {
		await recompute(courseId, changed);
		broadcast('update', { entity: 'grade' });
	}
	return { saved: changed.length };
};

// Điểm từ bài thi trên hệ thống (đã quy về thang 10) — bỏ qua nếu điểm đã khóa.
const setPartFromExam = async (enrollmentId, part, score10, actorId) => {
	const pool = await getPool();
	const info = (
		await pool
			.request()
			.input('id', sql.VarChar(20), enrollmentId)
			.query('SELECT course_id, program_id FROM course_enrollments WHERE id = @id')
	).recordset[0];
	if (!info) return;
	let skipped = false;
	await withTransaction(async (tx) => {
		const grade = await ensureGradeRow(tx, enrollmentId, info.program_id, actorId);
		if (grade.locked_at) {
			skipped = true;
			return;
		}
		await writePart(tx, grade, enrollmentId, part, score10, null, 'exam', actorId);
	});
	if (skipped) return;
	await recompute(info.course_id, [enrollmentId]);
	broadcast('update', { entity: 'grade' });
};

// ─── Khóa điểm / mở khóa ───────────────────────────────────────────────────
// Khóa điểm đóng băng cả KẾT QUẢ (L-11, audit run-5): sửa điểm danh / đổi chương trình của
// lượt đã khóa bị từ chối (assertNotLocked) — phải mở khóa (grades:unlock, ghi grade_history);
// khóa lại không tính lại dòng đã khóa (trừ dòng còn thiếu kết quả); cấp giấy dùng kết quả đã
// lưu lúc khóa.
const lockedEnrollmentIds = async (enrollmentIds) => {
	const ids = [...new Set((enrollmentIds || []).filter(Boolean))];
	if (!ids.length) return new Set();
	const req = (await getPool()).request().input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids));
	// Khóa học đã chốt sổ (courseClosingService) cũng tính là đã khóa — trigger CSDL chặn ghi,
	// bỏ qua ở đây để máy chấm công / điểm danh hàng loạt không hỏng cả lô.
	const r = await req.query(`SELECT enrollment_id FROM grades
    WHERE subject_id IS NULL AND locked_at IS NOT NULL AND enrollment_id IN ${jsonValues('@ids')}
    UNION
    SELECT e.id FROM course_enrollments e JOIN courses c ON c.id = e.course_id
    WHERE c.closed_at IS NOT NULL AND e.id IN ${jsonValues('@ids')}`);
	return new Set(r.recordset.map((x) => x.enrollment_id));
};

const closedEnrollmentIds = async (enrollmentIds) => {
	const ids = [...new Set((enrollmentIds || []).filter(Boolean))];
	if (!ids.length) return new Set();
	const req = (await getPool()).request().input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids));
	const r =
		await req.query(`SELECT e.id FROM course_enrollments e JOIN courses c ON c.id = e.course_id
    WHERE c.closed_at IS NOT NULL AND e.id IN ${jsonValues('@ids')}`);
	return new Set(r.recordset.map((x) => x.id));
};

const assertNotLocked = async (enrollmentIds, what = 'điểm danh / chương trình') => {
	const [closed, locked] = await Promise.all([
		closedEnrollmentIds(enrollmentIds),
		lockedEnrollmentIds(enrollmentIds),
	]);
	if (closed.size)
		throw httpError(
			409,
			`Khóa học đã chốt sổ — cần mở lại sổ (courses:reopen) trước khi sửa ${what}.`,
		);
	if (locked.size)
		throw httpError(
			409,
			`Điểm của học viên đã khóa — cần mở khóa điểm (grades:unlock) trước khi sửa ${what}.`,
		);
};

// canApproveCme: người khóa có cme_records:manage ⇒ CME giảng viên tự duyệt; không thì 'pending'
const lock = async (courseId, actorId, { canApproveCme = false } = {}) => {
	const [rules, rows] = await Promise.all([loadRules(), loadRows(courseId)]);
	if (!rows.length) throw httpError(400, 'Khóa học chưa có học viên được duyệt.');
	await withTransaction(async (tx) => {
		const newlyLocked = new Set();
		for (const row of rows) {
			// ensureGradeRow giữ khóa dòng: lượt lưu điểm đang chạy phải commit xong trước
			const grade = await ensureGradeRow(tx, row.enrollment_id, row.program_id, actorId);
			if (grade.locked_at) continue;
			await new sql.Request(tx)
				.input('id', sql.VarChar(20), grade.id)
				.input('actor_id', sql.VarChar(20), actorId)
				.query(
					`UPDATE grades SET locked_at = ${nowSql}, locked_by = @actor_id WHERE id = @id AND locked_at IS NULL`,
				);
			newlyLocked.add(row.enrollment_id);
		}
		// Chốt kết quả CÙNG giao dịch với khóa: tính lỗi thì không dòng nào bị khóa mà thiếu kết quả.
		// Đọc lại sau khi đã giữ khóa dòng (thấy điểm của lượt lưu vừa commit). Dòng đã khóa từ
		// trước giữ nguyên kết quả đã lưu (L-11), trừ dòng còn thiếu kết quả (lần khóa cũ lỗi giữa
		// chừng) thì tính bù.
		const fresh = await loadRows(courseId, null, tx);
		const targets = fresh.filter(
			(r) => newlyLocked.has(r.enrollment_id) || (r.locked_at && r.result == null),
		);
		await writeResults(new sql.Request(tx), targets, rules);
	});
	broadcast('update', { entity: 'grade' });
	// Khóa điểm ⇒ tự cộng CME giảng viên (công tắc CME_AUTO_LECTURER); lỗi chỉ ghi log
	await courseCmeService
		.syncLecturers(courseId, actorId, { canApprove: canApproveCme })
		.catch((err) => logger.error(`[course-cme] khóa điểm ${courseId}: ${err.message}`));
	return getGradebook(courseId);
};

const unlock = async (courseId, actorId, reason) => {
	// 2 câu trong 1 transaction (PG không nhận nhiều câu có tham số trong 1 lời gọi)
	await withTransaction(async (tx) => {
		const opened = (
			await tx
				.request()
				.input('course_id', sql.VarChar(20), courseId)
				.input('actor_id', sql.VarChar(20), actorId).query(`
      UPDATE grades SET locked_at = NULL, locked_by = NULL, updated_at = ${nowSql}, updated_by = @actor_id
      FROM course_enrollments e
      WHERE e.id = grades.enrollment_id AND e.course_id = @course_id
        AND grades.subject_id IS NULL AND grades.locked_at IS NOT NULL
      RETURNING grades.enrollment_id, grades.theory_attempt, grades.theory_score, grades.theory_flag`)
		).recordset;
		// Gửi lại thao tác mở khóa (không dòng nào đang khóa) ⇒ không ghi lịch sử
		if (!opened?.length) return;
		// Ghi nhật ký vào lịch sử điểm — chỉ những dòng VỪA mở (phần lý thuyết, giữ nguyên điểm hiện có)
		const logged = opened.map((g) => ({
			enrollment_id: g.enrollment_id,
			theory_attempt: g.theory_attempt,
			theory_score: g.theory_score == null ? null : Number(g.theory_score),
			theory_flag: g.theory_flag ?? null,
		}));
		await tx
			.request()
			.input('rows', sql.NVarChar(sql.MAX), JSON.stringify(logged))
			.input('actor_id', sql.VarChar(20), actorId)
			.input('note', sql.NVarChar(255), reason ? `Mở khóa điểm: ${reason}` : 'Mở khóa điểm').query(`
      INSERT INTO grade_history (enrollment_id, part, attempt_no, score, flag, source, note, changed_by)
      SELECT j.enrollment_id, 'theory', j.theory_attempt, j.theory_score, j.theory_flag, 'unlock', @note, @actor_id
      FROM ${jsonRows('@rows', 'j', [
				['enrollment_id', 'VARCHAR(20)'],
				['theory_attempt', 'INT'],
				['theory_score', 'DECIMAL(4, 1)'],
				['theory_flag', 'VARCHAR(10)'],
			])}`);
	});
	broadcast('update', { entity: 'grade' });
	return getGradebook(courseId);
};

// ─── Thi lại ───────────────────────────────────────────────────────────────
// Chỉ khi phần đó chưa đạt (vắng thi / dưới ngưỡng) và còn lượt (1 + GRADE_MAX_RETAKES).
// Tăng lần thi, xóa điểm phần đó để nhập lần mới; điểm cũ còn trong grade_history.
const retake = async (enrollmentId, part, actorId) => {
	if (!PARTS.includes(part)) throw httpError(400, 'Phần thi không hợp lệ.');
	const pool = await getPool();
	const courseId = (
		await pool
			.request()
			.input('id', sql.VarChar(20), enrollmentId)
			.query('SELECT course_id FROM course_enrollments WHERE id = @id')
	).recordset[0]?.course_id;
	if (!courseId) throw httpError(404, 'Không tìm thấy lượt ghi danh.');
	const [rules, [row]] = await Promise.all([loadRules(), loadRows(courseId, [enrollmentId])]);
	if (!row?.grade_id) throw httpError(400, 'Học viên chưa có điểm phần này.');
	if (row.locked_at) throw httpError(409, 'Điểm đã khóa, cần mở khóa trước.');
	const c = evaluateRow(row, rules)[part];
	if (c.passed == null && c.applies)
		throw httpError(400, `Chưa có điểm phần ${PART_LABEL[part]} của lần thi hiện tại.`);
	if (c.passed !== false)
		throw httpError(400, `Học viên chưa trượt phần ${PART_LABEL[part]}, không cần thi lại.`);
	const attempt = row[`${part}_attempt`];
	if (attempt >= 1 + rules.maxRetakes)
		throw httpError(
			409,
			`Đã hết lượt thi lại phần ${PART_LABEL[part]} (tối đa ${rules.maxRetakes} lần).`,
		);

	await withTransaction(async (tx) => {
		// Tăng lượt CÓ ĐIỀU KIỆN: lần thi vẫn là lần đã đọc, chưa quá giới hạn, chưa khóa. Hai yêu cầu
		// chồng nhau thì yêu cầu sau thấy lần thi đã đổi ⇒ 0 dòng, không tiêu thêm lượt.
		const opened = await new sql.Request(tx)
			.input('id', sql.VarChar(20), row.grade_id)
			.input('actor_id', sql.VarChar(20), actorId)
			.input('attempt', sql.Int, attempt)
			.input('max_attempt', sql.Int, 1 + rules.maxRetakes).query(`
        UPDATE grades SET ${part}_attempt = ${part}_attempt + 1, ${part}_score = NULL, ${part}_flag = NULL,
               updated_at = ${nowSql}, updated_by = @actor_id
        WHERE id = @id AND ${part}_attempt = @attempt AND ${part}_attempt < @max_attempt
          AND locked_at IS NULL
        RETURNING ${part}_attempt AS attempt`);
		const newAttempt = opened.recordset?.[0]?.attempt;
		if (!opened.rowsAffected?.[0] || newAttempt == null)
			throw httpError(
				409,
				`Lượt thi lại phần ${PART_LABEL[part]} vừa được mở hoặc điểm vừa bị khóa — tải lại bảng điểm rồi thử lại.`,
			);
		// Số lần thi ghi lịch sử lấy từ chính câu UPDATE trên, không từ dữ liệu đọc trước
		await writePart(
			tx,
			{ id: row.grade_id, [`${part}_attempt`]: Number(newAttempt) },
			enrollmentId,
			part,
			null,
			null,
			'retake',
			actorId,
			`Thi lại lần ${Number(newAttempt) - 1}`,
		);
	});
	await recompute(courseId, [enrollmentId]);
	broadcast('update', { entity: 'grade' });
};

const history = async (enrollmentId) => {
	const pool = await getPool();
	const r = await pool.request().input('id', sql.VarChar(20), enrollmentId).query(`
    SELECT h.*, u.full_name AS changed_by_name
    FROM grade_history h LEFT JOIN users u ON u.id = h.changed_by
    WHERE h.enrollment_id = @id ORDER BY h.changed_at DESC, h.id DESC
  `);
	return r.recordset;
};

// Kết quả hoàn thành của 1 lượt ghi danh đã duyệt — certificateService kiểm điều kiện cấp
// giấy. { locked, result: 'pass'|'fail'|null, reasons }; null nếu lượt không thuộc khóa
// hoặc chưa được duyệt. Chưa khóa: tính bằng evaluateRow như bảng điểm. Đã khóa: kết quả
// ĐÃ LƯU lúc khóa (L-11) — đầu vào đổi sau khi khóa không lật được Trượt thành Đạt.
const lockedResult = (row, computed) =>
	row.locked_at && row.result != null ? row.result : computed.result;
const enrollmentOutcome = async (courseId, enrollmentId) => {
	const [rules, [row]] = await Promise.all([loadRules(), loadRows(courseId, [enrollmentId])]);
	if (!row) return null;
	const c = evaluateRow(row, rules);
	const result = lockedResult(row, c);
	return { locked: !!row.locked_at, result, reasons: result === c.result ? c.reasons : [] };
};

// ─── Cấp giấy chứng nhận hàng loạt cho người Đạt (bảng điểm đã khóa) ─────────
const issueCertificatesForPassed = async (courseId, actorId, expiryDate) => {
	const book = await getGradebook(courseId);
	if (!book.locked) throw httpError(409, 'Cần khóa điểm trước khi cấp giấy chứng nhận hàng loạt.');
	// Bảng đã khóa hết ⇒ xét theo kết quả đã lưu lúc khóa (L-11)
	const targets = book.rows.filter(
		(r) => lockedResult(r, r.computed) === 'pass' && !r.certificate_id,
	);
	const issued = [];
	// verified: vừa kiểm bảng điểm đã khóa + kết quả Đạt ở trên, khỏi tính lại từng người
	for (const r of targets)
		issued.push(
			await certificateService.issueCertificate(r.enrollment_id, actorId, expiryDate, {
				verified: true,
			}),
		);
	// cme_failed: số giấy đã cấp nhưng ghi CME lỗi — giao diện báo cán bộ ghi lại CME
	return { issued: issued.length, cme_failed: issued.filter((c) => c.cme_error).length };
};

module.exports = {
	PAPER_GRADER_SQL,
	SELF_ENROLLMENT_SQL,
	teachingAccess,
	getGradebook,
	saveBulk,
	setPartFromExam,
	lock,
	unlock,
	retake,
	history,
	issueCertificatesForPassed,
	enrollmentOutcome,
	recompute,
	lockedEnrollmentIds,
	assertNotLocked,
};
