/**
 * enrollmentRotationService.js — vòng thực hành GPHN của 1 lượt ghi danh: khoa,
 * ngày, người hướng dẫn (NHD) từng vòng. Xem 2026-11-11_enrollment_rotations.
 *   - generate: sinh vòng từ bài học 'rotation' của chương trình đã chọn.
 *   - schedule: xếp lịch nối tiếp từ 1 ngày bắt đầu (rotationPlanner).
 *   - update: đổi khoa / ngày / NHD (chụp lại thông tin NHD) / kết quả.
 *   - retake: học lại vòng không đạt (dòng mới, attempt_no + 1).
 *   - move: đổi thứ tự 1 vòng lên/xuống (rồi "Tính lại ngày").
 *   - carryOver: công nhận vòng đã Đạt ở hồ sơ khác của cùng học viên.
 * Vòng đã có kết quả (Đạt / Không đạt) là lịch sử: sinh lại / xếp lại không xóa, không đổi ngày.
 * Danh sách trả kèm cảnh báo từng dòng (không chặn).
 * Chọn NHD (update / mentorOptions — rotationMentorService) thì CHẶN: NHD ngoài danh sách đủ điều kiện (cấu hình
 * PRACTICE_MENTOR_ELIGIBLE_ONLY, mặc định bật) và NHD đã kèm đủ PRACTICE_MENTOR_MAX_TRAINEES
 * học viên cùng lúc trong khoảng ngày của vòng. Đổi ngày / nhập sổ cũ vẫn chỉ cảnh báo.
 */
const {
	getPool,
	sql,
	newIdSql,
	withTransaction,
	nowSql,
	crossApply,
	stringAgg,
	nstr,
	queryBatch,
	jsonRows,
} = require('../../../config/db');
const { broadcast } = require('../../events/eventService');
const { httpError } = require('../../../utils/httpError');
const { formatDuration } = require('../../../utils/trainingDuration');
const { todayKeyVN } = require('../../../utils/vnDate');
const { noticeDays, workCalendar, noticeDate, rotationPhase } = require('./practiceTimeline');
const { planSchedule, describeSpan, findWarnings, dayStr } = require('./rotationPlanner');
const {
	maxMentorLoad,
	mentorEligibleOnly,
	mentorBusy,
	loadOf,
	assertMentorAllowed,
	mentorOptions,
} = require('./rotationMentorService');

const SEQ_STEP = 10;
const RESULTS = ['pending', 'pass', 'fail'];
const newId = newIdSql('VR', 18);

const notify = () => broadcast('update', { entity: 'course_enrollment' });

const getEnrollment = async (pool, enrollmentId) => {
	const r = await pool
		.request()
		.input('id', sql.VarChar(20), enrollmentId)
		.query('SELECT id, program_id, start_date, end_date FROM course_enrollments WHERE id = @id');
	if (!r.recordset[0]) throw httpError(404, 'Không tìm thấy đăng ký.');
	return r.recordset[0];
};

// Vòng (bài học 'rotation') của chương trình + khoa được chọn của từng vòng.
const loadRounds = async (pool, programId) => {
	const r = await pool.request().input('program_id', sql.VarChar(20), programId || '').query(`
    SELECT pl.id, pl.code, pl.title, pl.duration_value, pl.duration_unit, pl.allow_split, lp.display_order,
           (SELECT ${stringAgg('ld.department_id', ',', 'ld.display_order')}
              FROM lesson_departments ld WHERE ld.lesson_id = pl.id) AS department_ids
    FROM lesson_programs lp
    JOIN program_lessons pl ON pl.id = lp.lesson_id
    WHERE lp.program_id = @program_id AND pl.lesson_kind = 'rotation'
    ORDER BY lp.display_order, pl.title
  `);
	return r.recordset.map((x) => ({
		...x,
		department_ids: x.department_ids ? x.department_ids.split(',') : [],
	}));
};

const list = async (enrollmentId) => {
	const pool = await getPool();
	const enrollment = await getEnrollment(pool, enrollmentId);
	const [rows, rounds, maxLoad, notice, cal] = await Promise.all([
		pool.request().input('id', sql.VarChar(20), enrollmentId).query(`
      SELECT r.*, pl.code AS round_code, pl.allow_split, pl.duration_value AS round_duration_value,
             pl.duration_unit AS round_duration_unit, d.name AS current_department_name,
             ub.full_name AS result_by_name
      FROM enrollment_rotations r
      LEFT JOIN program_lessons pl ON pl.id = r.lesson_id
      LEFT JOIN departments d ON d.id = r.department_id
      LEFT JOIN users ub ON ub.id = r.result_by
      WHERE r.enrollment_id = @id
      ORDER BY r.seq, r.created_at
    `),
		loadRounds(pool, enrollment.program_id),
		maxMentorLoad(),
		noticeDays(),
		workCalendar(),
	]);
	const today = todayKeyVN();
	const previous = await pool
		.request()
		.input('id', sql.VarChar(20), enrollmentId)
		.query(`SELECT COUNT(*) AS n ${CARRY_FROM}`);
	const allowedDepartments = new Map(rounds.map((x) => [x.id, x.department_ids]));
	// Số học viên KHÁC mà NHD kèm cùng lúc (đỉnh) trong khoảng ngày của từng vòng
	const withMentor = rows.recordset.filter((r) => r.mentor_user_id && r.start_date && r.end_date);
	const days = withMentor.flatMap((r) => [dayStr(r.start_date), dayStr(r.end_date)]).sort();
	const busy = await mentorBusy(
		pool,
		withMentor.map((r) => r.mentor_user_id),
		days[0],
		days.at(-1),
		enrollmentId,
	);
	const warnings = findWarnings(rows.recordset, {
		enrollment,
		allowedDepartments,
		mentorLoad: new Map(
			withMentor.map((r) => [r.id, loadOf(busy, r.mentor_user_id, r.start_date, r.end_date)]),
		),
		maxLoad,
	});
	return {
		rows: rows.recordset.map((r) => ({
			...r,
			allowed_department_ids: allowedDepartments.get(r.lesson_id) ?? [],
			warnings: warnings.get(r.id) ?? [],
			// Trạng thái hôm nay + ngày bắt đầu báo "sắp chuyển khoa" (practiceTimeline)
			phase: rotationPhase(r, today, notice, cal),
			notice_date: noticeDate(r.end_date, notice, cal),
		})),
		rounds,
		max_mentor_load: maxLoad,
		notice_days: notice,
		previous_passed: previous.recordset[0].n,
	};
};

// Bấm 2 lần: lần sau chờ lần trước xong rồi mới đọc vòng đang có, không chép / sinh trùng
const lockEnrollment = (tx, enrollmentId) =>
	tx
		.request()
		.input('id', sql.VarChar(20), enrollmentId)
		.query('SELECT id FROM course_enrollments WHERE id = @id FOR UPDATE');

// Sinh vòng từ chương trình. Đã có vòng thì chỉ sinh lại khi replace=true: xóa vòng chưa có
// kết quả, giữ vòng Đạt / Không đạt và chỉ sinh vòng (khoa) chưa Đạt.
const generateInTx = async (tx, enrollmentId, { replace = false } = {}, actorId) => {
	await lockEnrollment(tx, enrollmentId);
	const enrollment = await getEnrollment(tx, enrollmentId);
	if (!enrollment.program_id) throw httpError(400, 'Hồ sơ chưa chọn chương trình.');
	const rounds = await loadRounds(tx, enrollment.program_id);
	if (!rounds.length) throw httpError(400, 'Chương trình chưa có vòng thực hành nào.');
	const existing = await tx
		.request()
		.input('id', sql.VarChar(20), enrollmentId)
		.query('SELECT COUNT(*) AS n FROM enrollment_rotations WHERE enrollment_id = @id');
	if (existing.recordset[0].n && !replace)
		throw httpError(409, 'Hồ sơ đã có vòng thực hành — chọn "Sinh lại" để thay toàn bộ.');

	const kept = replace
		? (
				await queryBatch(tx.request().input('id', sql.VarChar(20), enrollmentId), [
					`DELETE FROM enrollment_rotations WHERE enrollment_id = @id AND result = 'pending'`,
					`SELECT lesson_id, department_id, result, attempt_no, seq FROM enrollment_rotations WHERE enrollment_id = @id`,
				])
			).recordset
		: [];
	let seq = Math.max(0, ...kept.map((k) => k.seq));
	for (const round of rounds) {
		// Vòng chia nhiều khoa: mỗi khoa 1 dòng; vòng chỉ có 1 khoa thì gán sẵn khoa đó
		const depts = round.allow_split
			? round.department_ids.length
				? round.department_ids
				: [null]
			: [round.department_ids.length === 1 ? round.department_ids[0] : null];
		for (const deptId of depts) {
			const same = kept.filter(
				(k) =>
					k.lesson_id === round.id && (!round.allow_split || !deptId || k.department_id === deptId),
			);
			if (same.some((k) => k.result === 'pass')) continue;
			seq += SEQ_STEP;
			await tx
				.request()
				.input('enrollment_id', sql.VarChar(20), enrollmentId)
				.input('lesson_id', sql.VarChar(20), round.id)
				.input('round_title', sql.NVarChar(255), round.title)
				.input('seq', sql.Int, seq)
				.input('attempt_no', sql.Int, Math.max(0, ...same.map((k) => k.attempt_no)) + 1)
				.input('department_id', sql.VarChar(20), deptId)
				// Vòng chia nhiều khoa: để trống ⇒ xếp lịch chia đều thời lượng vòng cho số khoa
				.input(
					'duration_text',
					sql.NVarChar(50),
					round.allow_split ? null : formatDuration(round.duration_value, round.duration_unit),
				)
				.input('actor_id', sql.VarChar(20), actorId).query(`
          -- CAST: @department_id dùng cả ở cột lẫn subquery — không CAST thì PG suy text ≠ varchar (42P08)
          INSERT INTO enrollment_rotations (id, enrollment_id, lesson_id, round_title, seq, attempt_no, department_id, department_name, duration_text, created_by)
          VALUES (${newId}, @enrollment_id, @lesson_id, @round_title, @seq, @attempt_no, CAST(@department_id AS VARCHAR(20)),
                  (SELECT name FROM departments WHERE id = @department_id), @duration_text, @actor_id);
        `);
		}
	}
};

const generate = async (enrollmentId, opts, actorId) => {
	await withTransaction((tx) => generateInTx(tx, enrollmentId, opts, actorId));
	notify();
	return list(enrollmentId);
};

// Thêm 1 dòng cho vòng `lessonId` của chương trình:
//   - vòng đã có trong hồ sơ: thêm 1 khoa nữa — chèn ngay sau dòng cuối của vòng đó;
//   - vòng chưa có (xóa nhầm, chương trình thêm vòng sau khi đã xếp, hoặc xếp tay từng vòng):
//     thêm vào cuối, lấy tên / thời lượng / khoa (nếu vòng chỉ có 1 khoa) như khi tự sinh.
// Trả 'segment' (thêm khoa cho vòng đã có) hoặc 'round' (thêm vòng mới).
const addSegment = async (enrollmentId, lessonId, actorId) => {
	const added = await withTransaction(async (tx) => {
		const req = () =>
			tx
				.request()
				.input('enrollment_id', sql.VarChar(20), enrollmentId)
				.input('lesson_id', sql.VarChar(20), lessonId)
				.input('actor_id', sql.VarChar(20), actorId);
		const after = (
			await req().query(
				'SELECT MAX(seq) AS seq FROM enrollment_rotations WHERE enrollment_id = @enrollment_id AND lesson_id = @lesson_id',
			)
		).recordset[0]?.seq;
		if (after == null) {
			const enrollment = await getEnrollment(tx, enrollmentId);
			const round = (await loadRounds(tx, enrollment.program_id)).find((x) => x.id === lessonId);
			if (!round) throw httpError(400, 'Vòng này không thuộc chương trình của hồ sơ.');
			const dept = round.department_ids.length === 1 ? round.department_ids[0] : null;
			// Vòng chia nhiều khoa: để trống thời lượng ⇒ xếp lịch chia đều (như generate)
			const dur = round.allow_split
				? null
				: formatDuration(round.duration_value, round.duration_unit);
			await req()
				.input('round_title', sql.NVarChar(255), round.title)
				.input('department_id', sql.VarChar(20), dept)
				.input('duration_text', sql.NVarChar(50), dur).query(`
          INSERT INTO enrollment_rotations (id, enrollment_id, lesson_id, round_title, seq, department_id, department_name, duration_text, created_by)
          VALUES (${newId}, CAST(@enrollment_id AS VARCHAR(20)), @lesson_id, @round_title,
                  COALESCE((SELECT MAX(seq) FROM enrollment_rotations WHERE enrollment_id = @enrollment_id), 0) + ${SEQ_STEP},
                  CAST(@department_id AS VARCHAR(20)), (SELECT name FROM departments WHERE id = @department_id),
                  @duration_text, CAST(@actor_id AS VARCHAR(20)));`);
			return 'round';
		}
		await req()
			.input('after', sql.Int, after)
			.query(
				'UPDATE enrollment_rotations SET seq = seq + 1 WHERE enrollment_id = @enrollment_id AND seq > @after',
			);
		await req().input('after', sql.Int, after).query(`
      INSERT INTO enrollment_rotations (id, enrollment_id, lesson_id, round_title, seq, created_by)
      SELECT ${newId}, enrollment_id, lesson_id, round_title, @after + 1, CAST(@actor_id AS VARCHAR(20))
      FROM enrollment_rotations WHERE enrollment_id = @enrollment_id AND lesson_id = @lesson_id
      ORDER BY seq OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY`);
		return 'segment';
	});
	notify();
	return added;
};

// Vòng thực hành (hồ sơ + thứ tự) — không có thì 404.
const findRotation = async (tx, rotationId) => {
	const cur = (
		await tx
			.request()
			.input('id', sql.VarChar(20), rotationId)
			.query('SELECT enrollment_id, seq FROM enrollment_rotations WHERE id = @id')
	).recordset[0];
	if (!cur) throw httpError(404, 'Không tìm thấy vòng thực hành.');
	return cur;
};

// Bản chụp NHD từ hồ sơ nhân sự + CCHN (cùng nguồn với GET /staff-licenses/mentors).
const mentorSnapshot = async (pool, userId) => {
	const r = await pool.request().input('uid', sql.VarChar(20), userId).query(`
    SELECT u.id, u.full_name, u.staff_number, u.date_of_birth, u.gender, u.phone_number,
           COALESCE(sl.qualification, q.name) AS qualification,
           sl.license_no, sl.issued_date, COALESCE(sl.practice_scope, sl.adjusted_scope) AS practice_scope
    FROM users u
    LEFT JOIN staff_practice_licenses sl ON sl.user_id = u.id
    LEFT JOIN qualifications q ON q.id = u.qualification_id
    WHERE u.id = @uid
  `);
	const u = r.recordset[0];
	if (!u) throw httpError(404, 'Không tìm thấy người hướng dẫn.');
	return {
		mentor_name: u.full_name,
		mentor_salutation: u.gender === 'male' ? 'ông' : u.gender === 'female' ? 'bà' : null,
		mentor_staff_no: u.staff_number != null ? String(u.staff_number) : null,
		mentor_dob: u.date_of_birth,
		mentor_qualification: u.qualification,
		mentor_license_no: u.license_no,
		mentor_license_date: u.issued_date,
		mentor_phone: u.phone_number,
		mentor_scope: u.practice_scope,
	};
};

const SNAPSHOT_TYPES = {
	mentor_name: sql.NVarChar(150),
	mentor_salutation: sql.NVarChar(10),
	mentor_staff_no: sql.NVarChar(20),
	mentor_dob: sql.Date,
	mentor_qualification: sql.NVarChar(200),
	mentor_license_no: sql.NVarChar(50),
	mentor_license_date: sql.Date,
	mentor_phone: sql.NVarChar(30),
	mentor_scope: sql.NVarChar(1000),
};

const ROW_FIELDS = {
	start_date: sql.Date,
	end_date: sql.Date,
	duration_text: sql.NVarChar(50),
	// ông/bà sửa tay được khi hồ sơ nhân sự chưa có giới tính
	mentor_salutation: sql.NVarChar(10),
	result: sql.VarChar(10),
	note: sql.NVarChar(500),
	// Nhận xét của người hướng dẫn khi đánh giá vòng (GĐ3)
	result_comment: sql.NVarChar(1000),
};

// source: ai nhập kết quả — 'mentor' (NHD tự đánh giá ở /me/mentoring) | 'staff' (Phòng Đào tạo).
const update = async (rotationId, data, actorId, { source = 'staff' } = {}) => {
	if (data.result !== undefined && !RESULTS.includes(data.result))
		throw httpError(400, 'Kết quả không hợp lệ');
	const pool = await getPool();
	const sets = [`updated_at = ${nowSql}`, 'updated_by = @actor_id'];
	const req = pool
		.request()
		.input('id', sql.VarChar(20), rotationId)
		.input('actor_id', sql.VarChar(20), actorId);
	const changingMentor = data.mentor_user_id !== undefined;
	for (const [field, type] of Object.entries(ROW_FIELDS)) {
		if (data[field] === undefined) continue;
		// Đổi NHD cùng lúc: ông/bà ghi ở khối bản chụp bên dưới (giá trị nhập tay được ưu tiên)
		if (changingMentor && field in SNAPSHOT_TYPES) continue;
		sets.push(`${field} = @${field}`);
		req.input(field, type, data[field] === '' ? null : data[field]);
	}
	// Kết quả đổi ⇒ ghi lại ai nhập, lúc nào, nguồn; về "chưa đánh giá" thì xóa. Cột ở vế
	// phải là giá trị TRƯỚC khi UPDATE nên so được kết quả cũ / mới.
	if (data.result !== undefined) {
		// CAST: @result còn được gán thẳng vào cột result ở trên — không CAST thì PG suy text ≠ varchar (42P08)
		const changed = (col, val) =>
			`${col} = CASE WHEN CAST(@result AS VARCHAR(10)) = 'pending' THEN NULL WHEN result = CAST(@result AS VARCHAR(10)) THEN ${col} ELSE ${val} END`;
		sets.push(changed('result_at', nowSql));
		sets.push(changed('result_by', '@actor_id'));
		sets.push(changed('result_source', '@result_source'));
		req.input('result_source', sql.VarChar(10), source);
	}
	// Đổi ngày mà không ghi thời lượng ⇒ tự ghi lại chữ thời lượng theo ngày
	if (data.duration_text === undefined && data.start_date && data.end_date) {
		sets.push('duration_text = @auto_duration');
		req.input('auto_duration', sql.NVarChar(50), describeSpan(data.start_date, data.end_date));
	}
	if (data.department_id !== undefined) {
		// CAST: @department_id dùng cả ở cột lẫn subquery — không CAST thì PG suy text ≠ varchar (42P08)
		sets.push('department_id = CAST(@department_id AS VARCHAR(20))');
		sets.push('department_name = (SELECT name FROM departments WHERE id = @department_id)');
		req.input('department_id', sql.VarChar(20), data.department_id || null);
	}
	if (changingMentor && data.mentor_user_id) await assertMentorAllowed(pool, rotationId, data);
	if (changingMentor) {
		sets.push('mentor_user_id = @mentor_user_id');
		req.input('mentor_user_id', sql.VarChar(20), data.mentor_user_id || null);
		const snap = data.mentor_user_id ? await mentorSnapshot(pool, data.mentor_user_id) : {};
		for (const [field, type] of Object.entries(SNAPSHOT_TYPES)) {
			sets.push(`${field} = @${field}`);
			const manual =
				data.mentor_user_id && data[field] !== undefined ? data[field] || null : undefined;
			req.input(field, type, manual !== undefined ? manual : (snap[field] ?? null));
		}
	}
	const r = await req
		.query(`UPDATE enrollment_rotations SET ${sets.join(', ')} WHERE id = @id`)
		.catch((err) => {
			if (String(err.message).includes('CHK_enrrot_dates'))
				throw httpError(400, 'Ngày kết thúc phải sau ngày bắt đầu.');
			throw err;
		});
	if (!r.rowsAffected[0]) throw httpError(404, 'Không tìm thấy vòng thực hành.');
	notify();
};

// Chụp lại thông tin NHD hiện tại (sau khi CCHN của NHD được cập nhật).
const refreshMentor = async (rotationId, actorId) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('id', sql.VarChar(20), rotationId)
		.query('SELECT mentor_user_id FROM enrollment_rotations WHERE id = @id');
	const uid = r.recordset[0]?.mentor_user_id;
	if (!uid) throw httpError(400, 'Vòng này chưa có người hướng dẫn.');
	await update(rotationId, { mentor_user_id: uid }, actorId);
};

// Học lại vòng: đánh dấu dòng hiện tại "không đạt", thêm dòng mới cùng vòng/khoa ngay sau.
const retake = async (rotationId, actorId) => {
	await withTransaction(async (tx) => {
		const cur = await findRotation(tx, rotationId);
		const req = () =>
			tx
				.request()
				.input('id', sql.VarChar(20), rotationId)
				.input('actor_id', sql.VarChar(20), actorId)
				.input('enrollment_id', sql.VarChar(20), cur.enrollment_id)
				.input('seq', sql.Int, cur.seq);
		await req().query(`
      UPDATE enrollment_rotations SET result = 'fail', updated_at = ${nowSql}, updated_by = @actor_id,
        result_at = CASE WHEN result = 'fail' THEN result_at ELSE ${nowSql} END,
        result_by = CASE WHEN result = 'fail' THEN result_by ELSE @actor_id END,
        result_source = CASE WHEN result = 'fail' THEN result_source ELSE 'staff' END
      WHERE id = @id`);
		await req().query(
			'UPDATE enrollment_rotations SET seq = seq + 1 WHERE enrollment_id = @enrollment_id AND seq > @seq',
		);
		await req().input('note', sql.NVarChar(500), 'Học lại vòng').query(`
      INSERT INTO enrollment_rotations (id, enrollment_id, lesson_id, round_title, seq, department_id, department_name,
                                        duration_text, attempt_no, note, created_by)
      SELECT ${newId}, enrollment_id, lesson_id, round_title, @seq + 1, department_id, department_name,
             duration_text, attempt_no + 1, @note, CAST(@actor_id AS VARCHAR(20))
      FROM enrollment_rotations WHERE id = @id`);
	});
	notify();
};

// Đổi chỗ với vòng liền trên / dưới (học khoa khác trước rồi mới sang Cấp cứu…).
const move = async (rotationId, up, actorId) => {
	await withTransaction(async (tx) => {
		const cur = await findRotation(tx, rotationId);
		const other = (
			await tx
				.request()
				.input('enrollment_id', sql.VarChar(20), cur.enrollment_id)
				.input('seq', sql.Int, cur.seq).query(`
          SELECT id, seq FROM enrollment_rotations
          WHERE enrollment_id = @enrollment_id AND seq ${up ? '<' : '>'} @seq
          ORDER BY seq ${up ? 'DESC' : 'ASC'} OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY`)
		).recordset[0];
		if (!other) return;
		await tx
			.request()
			.input('id', sql.VarChar(20), rotationId)
			.input('other', sql.VarChar(20), other.id)
			.input('seq', sql.Int, cur.seq)
			.input('other_seq', sql.Int, other.seq)
			.input('actor_id', sql.VarChar(20), actorId).query(`
        UPDATE enrollment_rotations
        SET seq = CASE WHEN id = @id THEN @other_seq ELSE @seq END, updated_at = ${nowSql}, updated_by = @actor_id
        WHERE id IN (@id, @other)`);
	});
	notify();
};

// Vòng Đạt ở hồ sơ KHÁC của cùng học viên mà chương trình hồ sơ này có vòng tương ứng
// (cùng vòng, hoặc vòng có khoa đó) và hồ sơ này chưa có — dùng chung cho đếm và chép (@id = hồ sơ).
const CARRY_FROM = `
  FROM enrollment_rotations o
  JOIN course_enrollments oe ON oe.id = o.enrollment_id
  JOIN course_enrollments e ON e.id = @id AND e.trainee_id = oe.trainee_id AND oe.id <> e.id
  ${crossApply(
		`
    SELECT pl.id, pl.title FROM lesson_programs lp
    JOIN program_lessons pl ON pl.id = lp.lesson_id AND pl.lesson_kind = 'rotation'
    WHERE lp.program_id = e.program_id
      AND (pl.id = o.lesson_id OR EXISTS (SELECT 1 FROM lesson_departments ld
                                          WHERE ld.lesson_id = pl.id AND ld.department_id = o.department_id))
    ORDER BY CASE WHEN pl.id = o.lesson_id THEN 0 ELSE 1 END, lp.display_order OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY`,
		'm',
	)}
  WHERE o.result = 'pass'
    AND NOT EXISTS (SELECT 1 FROM enrollment_rotations x
                    WHERE x.enrollment_id = @id AND x.result = 'pass' AND x.lesson_id = m.id
                      AND COALESCE(x.department_id, '') = COALESCE(o.department_id, ''))`;

/** Chép vòng Đạt từ hồ sơ trước sang hồ sơ này (giữ ngày, khoa, NHD). Trả số vòng đã chép. */
const carryOver = async (enrollmentId, actorId, tx) => {
	await lockEnrollment(tx, enrollmentId);
	const cols = [
		'start_date',
		'end_date',
		'duration_text',
		'mentor_user_id',
		...Object.keys(SNAPSHOT_TYPES),
	];
	const r = await tx
		.request()
		.input('id', sql.VarChar(20), enrollmentId)
		.input('actor_id', sql.VarChar(20), actorId).query(`
      INSERT INTO enrollment_rotations (id, enrollment_id, lesson_id, round_title, seq, department_id, department_name,
                                        ${cols.join(', ')}, result, note, created_by)
      SELECT ${newId}, @id, m.id, m.title, o.seq, o.department_id, o.department_name,
             ${cols.map((c) => `o.${c}`).join(', ')}, 'pass',
             CONCAT(${nstr('Công nhận từ hồ sơ ')}, COALESCE(oe.practice_code, oe.id)), @actor_id
      ${CARRY_FROM}`);
	return r.rowsAffected[0] ?? 0;
};

const remove = async (rotationId) => {
	const pool = await getPool();
	await pool
		.request()
		.input('id', sql.VarChar(20), rotationId)
		.query('DELETE FROM enrollment_rotations WHERE id = @id');
	notify();
};

// Xếp lịch các vòng chưa có kết quả nối tiếp từ startDate theo thứ tự (ghi đè ngày cũ);
// vòng Đạt / Không đạt giữ nguyên. Hồ sơ chưa có ngày bắt đầu/kết thúc thì lấy theo lịch vừa xếp.
const schedule = async (enrollmentId, startDate, actorId) => {
	if (!/^\d{4}-\d{2}-\d{2}/.test(String(startDate || '')))
		throw httpError(400, 'Cần ngày bắt đầu.');
	const pool = await getPool();
	const enrollment = await getEnrollment(pool, enrollmentId);
	const [rows, rounds] = await Promise.all([
		pool
			.request()
			.input('id', sql.VarChar(20), enrollmentId)
			.query(
				"SELECT id, lesson_id, duration_text FROM enrollment_rotations WHERE enrollment_id = @id AND result = 'pending' ORDER BY seq, created_at",
			),
		loadRounds(pool, enrollment.program_id),
	]);
	const plan = planSchedule(rows.recordset, new Map(rounds.map((x) => [x.id, x])), startDate);
	if (plan.length) {
		// 1 câu UPDATE cho cả lịch (trước đây 1 round-trip / vòng); chỉ vòng của hồ sơ này
		await pool
			.request()
			.input('enrollment_id', sql.VarChar(20), enrollmentId)
			.input('rows', sql.NVarChar(sql.MAX), JSON.stringify(plan))
			.input('actor_id', sql.VarChar(20), actorId).query(`
        UPDATE enrollment_rotations SET start_date = j.start_date, end_date = j.end_date,
               updated_at = ${nowSql}, updated_by = @actor_id
        FROM ${jsonRows('@rows', 'j', [
					['id', 'VARCHAR(20)'],
					['start_date', 'DATE'],
					['end_date', 'DATE'],
				])}
        WHERE j.id = enrollment_rotations.id AND enrollment_rotations.enrollment_id = @enrollment_id`);
		const first = plan[0].start_date;
		const last = plan[plan.length - 1].end_date;
		await pool
			.request()
			.input('id', sql.VarChar(20), enrollmentId)
			.input('start_date', sql.Date, first)
			.input('end_date', sql.Date, last)
			.input('total', sql.NVarChar(50), describeSpan(first, last)).query(`
        UPDATE course_enrollments
        SET start_date = COALESCE(start_date, @start_date), end_date = COALESCE(end_date, @end_date),
            total_duration = COALESCE(total_duration, @total)
        WHERE id = @id`);
	}
	notify();
	return { scheduled: plan.length, skipped: rows.recordset.length - plan.length };
};

module.exports = {
	list,
	loadRounds,
	mentorSnapshot,
	SNAPSHOT_TYPES,
	maxMentorLoad,
	mentorEligibleOnly,
	mentorBusy,
	mentorOptions,
	generate,
	generateInTx,
	addSegment,
	update,
	refreshMentor,
	retake,
	move,
	carryOver,
	remove,
	schedule,
};
