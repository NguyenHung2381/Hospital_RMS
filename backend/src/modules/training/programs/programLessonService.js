const {
	getPool,
	sql,
	jsonValues,
	jsonRows,
	newIdSql,
	nowSql,
	stringAgg,
	withTransaction,
} = require('../../../config/db');
const { randomId } = require('../../../utils/idGenerator');
const { constraintName } = require('../../../utils/dbErrors');
const { broadcast } = require('../../events/eventService');
const { httpError } = require('../../../utils/httpError');
const { UNITS } = require('../../../utils/trainingDuration');

// Giới hạn mục tiêu bài học (cột description) khi nhập Excel — bằng maxLength của form 'lesson'
const OBJECTIVES_MAX = 4000;

const LESSON_FIELDS = {
	code: sql.NVarChar(50),
	title: sql.NVarChar(255),
	description: sql.NVarChar(sql.MAX),
	theory_hours: sql.Int,
	practice_hours: sql.Int,
	credits: sql.Int,
	lesson_kind: sql.VarChar(10),
	duration_value: sql.Decimal(6, 2),
	duration_unit: sql.VarChar(10),
};

// ─── Bài học (program_lessons) ─────────────────────────────────────────────
// Nội dung DÙNG CHUNG, tách khỏi ngày giờ cụ thể (khác class_sessions của
// courseService, vốn là lịch học 1 khóa cụ thể). 1 bài học có thể được NHIỀU
// chương trình đào tạo cùng sử dụng lại — quan hệ N:N qua bảng bridge
// lesson_programs (mirror course_programs), display_order thuộc về từng lượt
// gắn (khác chương trình có thể sắp cùng 1 bài học ở thứ tự khác nhau), KHÔNG
// thuộc riêng bài học — xem 2026-09-18_lesson_programs_bridge. title/
// description do đó dùng chung: sửa ở đâu cũng ảnh hưởng mọi chương trình
// đang dùng bài học đó.
//
// Bài học loại 'rotation' là 1 vòng thực hành GPHN: có thời lượng và danh sách
// khoa được chọn (lesson_departments) — xem 2026-11-07_training_course_types_rotations.
const lessonDepartmentsSql = `
           (SELECT ${stringAgg('ld.department_id', ',', 'ld.display_order')}
              FROM lesson_departments ld WHERE ld.lesson_id = pl.id) AS department_ids,
           (SELECT ${stringAgg('d.name', ', ', 'ld.display_order')}
              FROM lesson_departments ld JOIN departments d ON d.id = ld.department_id
              WHERE ld.lesson_id = pl.id) AS department_names`;

// Gán lại toàn bộ khoa của 1 vòng (thứ tự = vị trí trong mảng). Xóa cũ + ghi mới luôn
// chạy trong 1 transaction — lệnh ghi lỗi thì danh sách cũ còn nguyên. Truyền `tx` để
// gộp vào transaction của người gọi (lưu bài học + thay khoa cùng thành / cùng hỏng).
const setLessonDepartments = async (lessonId, departmentIds, tx) => {
	if (!tx) return withTransaction((own) => setLessonDepartments(lessonId, departmentIds, own));
	const ids = [...new Set((departmentIds || []).filter(Boolean))];
	await tx
		.request()
		.input('lesson_id', sql.VarChar(20), lessonId)
		.query('DELETE FROM lesson_departments WHERE lesson_id = @lesson_id');
	if (!ids.length) return;
	// 1 câu INSERT cho cả danh sách; khoa không tồn tại thì bỏ qua
	await tx
		.request()
		.input('lesson_id', sql.VarChar(20), lessonId)
		.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids)).query(`
      INSERT INTO lesson_departments (lesson_id, department_id, display_order)
      SELECT @lesson_id, d.id, j.idx
      FROM ${jsonValues('@ids', { withIndex: true })} j JOIN departments d ON d.id = j.value
    `);
};

const assertLessonInput = (data) => {
	if (data.lesson_kind !== undefined && !['theory', 'rotation'].includes(data.lesson_kind))
		throw httpError(400, 'Loại bài học không hợp lệ');
	if (data.duration_unit && !UNITS.includes(data.duration_unit))
		throw httpError(400, 'Đơn vị thời lượng không hợp lệ');
};

// ─── Giảng viên giảng dạy từng bài của chương trình (program_lesson_lecturers) ──
// Dự kiến giảng dạy ở mức chương trình (nhập từ Excel — programLessonLecturerImportService),
// khác lecturer_assignments là phân công thật của 1 khóa học. role: 'main' = GV chính
// (mỗi bài tối đa 1, uq_pll_main) | 'assistant' = GV phụ. Chỉ lấy dòng của bài còn gắn
// vào chương trình. Xem 2026-12-30_giang_vien_bai_hoc_chuong_trinh.
const listLessonLecturers = async (programId) => {
	const pool = await getPool();
	const r = await pool.request().input('program_id', sql.VarChar(20), programId).query(`
    SELECT pll.lesson_id, pll.lecturer_id, pll.role,
           l.full_name, l.academic_degree, l.academic_rank, l.is_active
    FROM program_lesson_lecturers pll
    JOIN lecturers l ON l.id = pll.lecturer_id
    WHERE pll.program_id = @program_id
      AND EXISTS (SELECT 1 FROM lesson_programs lp
                  WHERE lp.program_id = pll.program_id AND lp.lesson_id = pll.lesson_id)
    ORDER BY CASE WHEN pll.role = 'main' THEN 0 ELSE 1 END, l.full_name
  `);
	return r.recordset;
};

/**
 * Đặt lại toàn bộ giảng viên của 1 bài trong 1 chương trình.
 * data = { main: lecturer_id | null, assistants: [lecturer_id] } — GV chính trùng
 * người với GV phụ thì chỉ giữ vai trò chính. Không tự broadcast (nơi gọi nhập cả lô).
 * Xóa cũ + ghi mới luôn chung 1 transaction; truyền `tx` để gộp vào transaction của người
 * gọi (nhập Excel: tạo giảng viên mới + đặt lại giảng viên của bài cùng thành / cùng hỏng).
 */
const setLessonLecturers = async (programId, lessonId, data, actorId, tx) => {
	if (!tx)
		return withTransaction((own) => setLessonLecturers(programId, lessonId, data, actorId, own));
	const main = data.main || null;
	const assistants = [...new Set((data.assistants || []).filter((id) => id && id !== main))];
	const rows = [
		...(main ? [{ lecturer_id: main, role: 'main' }] : []),
		...assistants.map((id) => ({ lecturer_id: id, role: 'assistant' })),
	];
	const req = () =>
		tx
			.request()
			.input('program_id', sql.VarChar(20), programId)
			.input('lesson_id', sql.VarChar(20), lessonId);
	await req().query(
		'DELETE FROM program_lesson_lecturers WHERE program_id = @program_id AND lesson_id = @lesson_id',
	);
	// 1 câu INSERT cho cả GV chính + GV phụ (trước đây 1 round-trip / người)
	if (rows.length)
		await req()
			.input('rows', sql.NVarChar(sql.MAX), JSON.stringify(rows))
			.input('actor_id', sql.VarChar(20), actorId).query(`
        INSERT INTO program_lesson_lecturers (program_id, lesson_id, lecturer_id, role, created_by)
        SELECT @program_id, @lesson_id, j.lecturer_id, j.role, @actor_id
        FROM ${jsonRows('@rows', 'j', [
					['lecturer_id', 'VARCHAR(20)'],
					['role', 'VARCHAR(10)'],
				])}`);
};

// Bài đã gỡ khỏi chương trình thì bỏ luôn giảng viên của bài ở chương trình đó.
const pruneLessonLecturers = async (tx, lessonId) => {
	await tx.request().input('lesson_id', sql.VarChar(20), lessonId).query(`
    DELETE FROM program_lesson_lecturers
    WHERE lesson_id = @lesson_id
      AND NOT EXISTS (SELECT 1 FROM lesson_programs lp
                      WHERE lp.program_id = program_lesson_lecturers.program_id
                        AND lp.lesson_id = program_lesson_lecturers.lesson_id)
  `);
};

// Mỗi bài kèm `lecturers` ([{ lecturer_id, full_name, academic_degree, role }], GV chính trước).
const listLessons = async (programId) => {
	const pool = await getPool();
	const lessonsQuery = pool.request().input('program_id', sql.VarChar(20), programId).query(`
    SELECT lp.id, lp.program_id, lp.display_order,
           pl.id AS lesson_id, pl.code, pl.title, pl.description, pl.is_active,
           pl.theory_hours, pl.practice_hours, pl.total_hours, pl.credits, pl.created_at,
           pl.lesson_kind, pl.duration_value, pl.duration_unit, pl.allow_split,
           ${lessonDepartmentsSql}
    FROM lesson_programs lp
    JOIN program_lessons pl ON pl.id = lp.lesson_id
    WHERE lp.program_id = @program_id
    ORDER BY lp.display_order ASC, pl.created_at ASC
  `);
	const [r, lecturers] = await Promise.all([lessonsQuery, listLessonLecturers(programId)]);
	if (!r.recordset.length) return r.recordset;
	const byLesson = new Map();
	for (const { lesson_id, ...lecturer } of lecturers) {
		if (!byLesson.has(lesson_id)) byLesson.set(lesson_id, []);
		byLesson.get(lesson_id).push(lecturer);
	}
	return r.recordset.map((row) => ({ ...row, lecturers: byLesson.get(row.lesson_id) || [] }));
};

// Bản gọn cho ô chọn bài học (đính kèm vào chương trình, buổi học của khóa): chỉ mã / tên /
// loại / thời lượng — bỏ mô tả, khoa, chương trình (~500KB → ~60KB với ~800 bài).
const listLessonOptions = async () => {
	const pool = await getPool();
	const r = await pool.request().query(`
    SELECT pl.id, pl.code, pl.title, pl.lesson_kind, pl.duration_value, pl.duration_unit, pl.is_active
    FROM program_lessons pl
    ORDER BY pl.title ASC`);
	return r.recordset;
};

// Toàn bộ bài học đang có (không phân biệt chương trình) — nguồn cho picker
// "đính kèm bài học có sẵn" ở FE, để tái dùng thay vì tạo trùng nội dung.
// program_names: hiển thị nhanh đang thuộc chương trình nào (mirror cách
// courseService.js (courseSelect) làm với program_names qua STRING_AGG).
//
// Lấy CẢ bảng nên gộp lesson_departments / lesson_programs 1 lần bằng GROUP BY
// rồi JOIN, thay vì 4 subquery chạy lại cho từng bài học (Query Store: ~6.000
// logical reads/lần với 588 bài, tăng tuyến tính theo số bài).
const listAllLessons = async () => {
	const pool = await getPool();
	const r = await pool.request().query(`
    SELECT pl.*, ldg.department_ids, ldg.department_names, lpg.program_names, lpg.program_ids
    FROM program_lessons pl
    LEFT JOIN (
      SELECT ld.lesson_id,
             ${stringAgg('ld.department_id', ',', 'ld.display_order')} AS department_ids,
             ${stringAgg('d.name', ', ', 'ld.display_order')} AS department_names
      FROM lesson_departments ld LEFT JOIN departments d ON d.id = ld.department_id
      GROUP BY ld.lesson_id
    ) ldg ON ldg.lesson_id = pl.id
    LEFT JOIN (
      SELECT lp.lesson_id, STRING_AGG(tp.name, ', ') AS program_names,
             STRING_AGG(lp.program_id, ',') AS program_ids
      FROM lesson_programs lp LEFT JOIN training_programs tp ON tp.id = lp.program_id
      GROUP BY lp.lesson_id
    ) lpg ON lpg.lesson_id = pl.id
    ORDER BY pl.title ASC
  `);
	return r.recordset;
};

// Tạo bài học mới — KHÔNG còn gắn sẵn vào 1 chương trình cụ thể (khác bản cũ);
// gán chương trình là bước riêng qua setLessonPrograms, để form sửa/tạo bài
// học có thể chọn nhiều chương trình cùng lúc (multi-select) ngay từ đầu.
// Truyền `outerTx` để ghi trong transaction của người gọi (nhập danh mục: chương trình + các
// vòng cùng thành / cùng hỏng) — khi đó không tự broadcast, người gọi báo sau khi commit.
const createLesson = async (data, actorId, outerTx) => {
	assertLessonInput(data);
	const lessonId = randomId('BL', 18);
	// Bài học + danh sách khoa trong 1 transaction: ghi khoa lỗi thì không để lại bài học thiếu khoa
	const write = async (/** @type {any} */ tx) => {
		await tx
			.request()
			.input('code', sql.NVarChar(50), data.code || '')
			.input('title', sql.NVarChar(255), data.title)
			.input('description', sql.NVarChar(sql.MAX), data.description || null)
			.input('is_active', sql.Bit, data.is_active === false ? 0 : 1)
			.input('theory_hours', sql.Int, data.theory_hours || 0)
			.input('practice_hours', sql.Int, data.practice_hours || 0)
			.input('credits', sql.Int, data.credits || 0)
			.input('lesson_kind', sql.VarChar(10), data.lesson_kind || 'theory')
			.input('duration_value', sql.Decimal(6, 2), data.duration_value || null)
			.input(
				'duration_unit',
				sql.VarChar(10),
				data.duration_value ? data.duration_unit || null : null,
			)
			.input('allow_split', sql.Bit, data.allow_split ? 1 : 0)
			.input('actor_id', sql.VarChar(20), actorId)
			.input('lesson_id', sql.VarChar(20), lessonId).query(`
      INSERT INTO program_lessons (id, code, title, description, is_active, theory_hours, practice_hours, credits,
                                   lesson_kind, duration_value, duration_unit, allow_split, created_by)
      VALUES (@lesson_id, @code, @title, @description, @is_active, @theory_hours, @practice_hours, @credits,
              @lesson_kind, @duration_value, @duration_unit, @allow_split, @actor_id);
    `);
		if (Array.isArray(data.department_ids))
			await setLessonDepartments(lessonId, data.department_ids, tx);
	};
	if (outerTx) {
		await write(outerTx);
		return { id: lessonId };
	}
	await withTransaction(write);
	broadcast('update', { entity: 'program_lesson' });
	return { id: lessonId };
};

// Chương trình đào tạo đang gắn với 1 bài học (danh sách id) — nguồn khởi tạo
// cho multi-select ở form sửa.
const getLessonProgramIds = async (lessonId) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('lesson_id', sql.VarChar(20), lessonId)
		.query('SELECT program_id FROM lesson_programs WHERE lesson_id = @lesson_id');
	return r.recordset.map((x) => x.program_id);
};

// Gán danh sách chương trình cho 1 bài học — dùng cho multi-select ở form sửa.
// Chỉ gỡ chương trình bị bỏ chọn và gắn thêm chương trình mới (xếp CUỐI chương
// trình đó); lượt gắn còn giữ thì giữ nguyên dòng, nên thứ tự bài học trong
// chương trình không bị xáo khi chỉ sửa thông tin bài học.
// KHÔNG tự xóa bài học kể cả khi programIds rỗng —
// khác unlinkLesson (gỡ từng cái 1 ở danh sách bài học/chương trình, có dọn
// mồ côi) vì đây là hành động sửa có chủ đích của người dùng trên chính bài
// học, không phải gỡ ngẫu nhiên.
// Gỡ, gắn thêm và dọn giảng viên chung 1 transaction: INSERT lỗi thì rollback, bài học không
// mất chương trình (và giảng viên theo chương trình) giữa chừng.
const setLessonPrograms = async (lessonId, programIds, actorId) => {
	const ids = [...new Set((programIds || []).filter(Boolean))];
	await withTransaction(async (tx) => {
		await tx
			.request()
			.input('lesson_id', sql.VarChar(20), lessonId)
			.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids)).query(`
        DELETE FROM lesson_programs
        WHERE lesson_id = @lesson_id
          AND program_id NOT IN (SELECT j.value FROM ${jsonValues('@ids')} j)
      `);
		if (ids.length)
			await tx
				.request()
				.input('lesson_id', sql.VarChar(20), lessonId)
				.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids))
				.input('actor_id', sql.VarChar(20), actorId).query(`
        INSERT INTO lesson_programs (id, lesson_id, program_id, display_order, created_by)
        SELECT ${newIdSql('LP', 18)}, CAST(@lesson_id AS VARCHAR(20)), tp.id,
               COALESCE((SELECT MAX(x.display_order) FROM lesson_programs x WHERE x.program_id = tp.id), -1) + 1,
               @actor_id
        FROM ${jsonValues('@ids')} j JOIN training_programs tp ON tp.id = j.value
        WHERE NOT EXISTS (SELECT 1 FROM lesson_programs lp
                          WHERE lp.lesson_id = @lesson_id AND lp.program_id = tp.id)
      `);
		await pruneLessonLecturers(tx, lessonId);
	});
	broadcast('update', { entity: 'program_lesson' });
	return getLessonProgramIds(lessonId);
};

// Gắn 1 bài học ĐÃ CÓ (đang thuộc chương trình khác, hoặc chưa gắn đâu) vào
// thêm chương trình này. `tx`: ghi trong transaction của người gọi, không tự broadcast.
const linkLesson = async (programId, lessonId, displayOrder, actorId, tx) => {
	const db = tx ?? (await getPool());
	const newId = randomId('LP', 18);
	const duplicate = () => httpError(409, 'Bài học này đã được gắn vào chương trình rồi.');
	// Kiểm tra trùng nằm trong câu INSERT; 2 request cùng lúc thì UNIQUE uq_lsnprog_lesson_program chặn.
	const ins = await db
		.request()
		.input('program_id', sql.VarChar(20), programId)
		.input('lesson_id', sql.VarChar(20), lessonId)
		.input('display_order', sql.Int, displayOrder || 0)
		.input('actor_id', sql.VarChar(20), actorId)
		.input('new_id', sql.VarChar(20), newId)
		.query(
			`
      INSERT INTO lesson_programs (id, lesson_id, program_id, display_order, created_by)
      -- CAST: tham số dùng cả ở đây lẫn WHERE — PG cần cùng 1 kiểu (không CAST thì text ≠ varchar)
      SELECT @new_id, CAST(@lesson_id AS VARCHAR(20)), CAST(@program_id AS VARCHAR(20)), @display_order, @actor_id
      WHERE NOT EXISTS (SELECT 1 FROM lesson_programs WHERE lesson_id = @lesson_id AND program_id = @program_id)`,
		)
		.catch((err) => {
			throw constraintName(err) === 'uq_lsnprog_lesson_program' ? duplicate() : err;
		});
	if (!ins.rowsAffected[0]) throw duplicate();
	if (!tx) broadcast('update', { entity: 'program_lesson' });
	return { id: newId };
};

// Đính kèm NHIỀU bài học có sẵn cùng lúc (checkbox multi-select ở FE) — bản
// bulk của linkLesson, bỏ qua id đã gắn rồi thay vì throw lỗi 409 như bản đơn
// lẻ, để 1 lượt chọn nhiều không bị hỏng cả loạt vì 1 id trùng.
const linkLessons = async (programId, lessonIds, actorId) => {
	const pool = await getPool();
	const ids = [...new Set((lessonIds || []).filter(Boolean))];
	if (!ids.length) return { linked: 0 };

	const existing = await pool
		.request()
		.input('program_id', sql.VarChar(20), programId)
		.query('SELECT lesson_id FROM lesson_programs WHERE program_id = @program_id');
	const already = new Set(existing.recordset.map((r) => r.lesson_id));

	const maxRow = await pool
		.request()
		.input('program_id', sql.VarChar(20), programId)
		.query(
			'SELECT COALESCE(MAX(display_order), -1) AS max_order FROM lesson_programs WHERE program_id = @program_id',
		);
	const fresh = ids.filter((id) => !already.has(id));
	// 1 câu INSERT cho cả lô (trước đây 2 round-trip / bài). Thứ tự = sau bài cuối + vị trí
	// trong `fresh`; mã bài học không tồn tại thì bỏ qua nhưng vẫn giữ chỗ thứ tự và vẫn
	// tính vào linked như trước.
	if (fresh.length)
		await pool
			.request()
			.input('program_id', sql.VarChar(20), programId)
			.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(fresh))
			.input('base_order', sql.Int, maxRow.recordset[0].max_order + 1)
			.input('actor_id', sql.VarChar(20), actorId).query(`
        INSERT INTO lesson_programs (id, lesson_id, program_id, display_order, created_by)
        SELECT ${newIdSql('LP', 18)}, pl.id, @program_id, @base_order + j.idx, @actor_id
        FROM ${jsonValues('@ids', { type: 'VARCHAR(20)', withIndex: true })} j
        JOIN program_lessons pl ON pl.id = j.value`);
	broadcast('update', { entity: 'program_lesson' });
	return { linked: fresh.length };
};

// Sắp xếp lại thứ tự TOÀN BỘ bài học của 1 chương trình theo mảng link_id đã
// kéo-thả xong ở FE — display_order = vị trí trong mảng.
const reorderLessons = async (programId, linkIds, actorId) => {
	const pool = await getPool();
	const ids = [...new Set((linkIds || []).filter(Boolean))];
	// 1 câu UPDATE cho cả danh sách (trước đây 1 round-trip / bài học)
	if (ids.length)
		await pool
			.request()
			.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids))
			.input('program_id', sql.VarChar(20), programId)
			.input('actor_id', sql.VarChar(20), actorId).query(`
        UPDATE lesson_programs SET display_order = j.idx, updated_at = ${nowSql}, updated_by = @actor_id
        FROM ${jsonValues('@ids', { withIndex: true })} j
        WHERE j.value = lesson_programs.id AND lesson_programs.program_id = @program_id
      `);
	broadcast('update', { entity: 'program_lesson' });
	return listLessons(programId);
};

// Đổi thứ tự hiển thị CỦA 1 LƯỢT GẮN (không ảnh hưởng chương trình khác đang
// dùng chung bài học).
const updateLessonLink = async (linkId, data, actorId) => {
	if (data.display_order === undefined) return;
	const pool = await getPool();
	await pool
		.request()
		.input('id', sql.VarChar(20), linkId)
		.input('display_order', sql.Int, data.display_order)
		.input('actor_id', sql.VarChar(20), actorId)
		.query(
			`UPDATE lesson_programs SET display_order = @display_order, updated_at = ${nowSql}, updated_by = @actor_id WHERE id = @id`,
		);
	broadcast('update', { entity: 'program_lesson' });
};

// Gỡ bài học khỏi 1 chương trình (không đụng tới chương trình khác đang dùng
// chung). Bài học mồ côi (không còn gắn vào chương trình nào) vẫn được giữ
// lại — có màn hình "Bài học" độc lập (ngoài phạm vi 1 chương trình) để tìm
// lại/gắn tiếp hoặc xóa hẳn thủ công, nên không cần tự dọn ở đây nữa.
const unlinkLesson = async (linkId) => {
	const pool = await getPool();
	// Giảng viên của bài ở chương trình này bỏ theo (trước khi mất dòng lượt gắn)
	await pool.request().input('id', sql.VarChar(20), linkId).query(`
    DELETE FROM program_lesson_lecturers
    WHERE EXISTS (SELECT 1 FROM lesson_programs lp
                  WHERE lp.id = @id AND lp.program_id = program_lesson_lecturers.program_id
                    AND lp.lesson_id = program_lesson_lecturers.lesson_id)
  `);
	await pool
		.request()
		.input('id', sql.VarChar(20), linkId)
		.query('DELETE FROM lesson_programs WHERE id = @id');
	broadcast('update', { entity: 'program_lesson' });
};

// Sửa nội dung DÙNG CHUNG (title/description) — ảnh hưởng mọi chương trình
// đang gắn bài học này. `outerTx` như createLesson.
const updateLesson = async (lessonId, data, actorId, outerTx) => {
	assertLessonInput(data);
	// Sửa bài học + thay danh sách khoa trong 1 transaction: lệnh ghi khoa mới lỗi thì cả
	// lượt lưu quay lui — không mất danh sách khoa cũ trong khi thao tác báo lỗi
	const write = async (/** @type {any} */ tx) => {
		const sets = [`updated_at = ${nowSql}`, 'updated_by = @actor_id'];
		const req = tx
			.request()
			.input('id', sql.VarChar(20), lessonId)
			.input('actor_id', sql.VarChar(20), actorId);

		for (const [field, type] of Object.entries(LESSON_FIELDS)) {
			if (data[field] !== undefined) {
				sets.push(`${field} = @${field}`);
				req.input(field, type, data[field] === '' ? null : data[field]);
			}
		}
		for (const flag of ['is_active', 'allow_split']) {
			if (data[flag] === undefined) continue;
			sets.push(`${flag} = @${flag}`);
			req.input(flag, sql.Bit, data[flag] === false || data[flag] === 'false' ? 0 : 1);
		}
		if (sets.length > 2)
			await req.query(`UPDATE program_lessons SET ${sets.join(', ')} WHERE id = @id`);
		if (Array.isArray(data.department_ids))
			await setLessonDepartments(lessonId, data.department_ids, tx);
	};
	if (outerTx) return write(outerTx);
	await withTransaction(write);
	broadcast('update', { entity: 'program_lesson' });
};

// Xóa HẲN bài học (cascade xóa mọi lượt gắn ở mọi chương trình) — dùng khi unlinkLesson phát hiện không còn chương trình nào dùng nữa,
// hoặc gọi trực tiếp để dọn dẹp cưỡng bức.
const removeLesson = async (lessonId) => {
	// Bài học thay cho "môn học" cũ: các cột subject_id trỏ tới bài học (FK không cascade) → gỡ trước khi xóa.
	// Mỗi câu 1 lời gọi (PG không nhận lô nhiều câu có tham số), chạy lần lượt trong 1 transaction.
	const statements = [
		// GV đã có dòng phân công cả khóa thì bỏ dòng theo bài (UQ_lecass_course_subject_lecturer)
		`DELETE FROM lecturer_assignments
     WHERE subject_id = @id AND EXISTS (
       SELECT 1 FROM lecturer_assignments o
       WHERE o.course_id = lecturer_assignments.course_id
         AND o.lecturer_id = lecturer_assignments.lecturer_id AND o.subject_id IS NULL)`,
		'UPDATE lecturer_assignments SET subject_id = NULL WHERE subject_id = @id',
		'UPDATE class_sessions SET subject_id = NULL WHERE subject_id = @id',
		'UPDATE question_bank SET subject_id = NULL WHERE subject_id = @id',
		'UPDATE exam_papers SET subject_id = NULL WHERE subject_id = @id',
		'DELETE FROM grades WHERE subject_id = @id',
		'DELETE FROM program_lessons WHERE id = @id',
	];
	await withTransaction(async (tx) => {
		for (const text of statements)
			await tx.request().input('id', sql.VarChar(20), lessonId).query(text);
	});
	broadcast('update', { entity: 'program_lesson' });
};

module.exports = {
	OBJECTIVES_MAX,
	setLessonDepartments,
	setLessonLecturers,
	listLessons,
	listAllLessons,
	listLessonOptions,
	createLesson,
	getLessonProgramIds,
	setLessonPrograms,
	linkLesson,
	linkLessons,
	reorderLessons,
	updateLessonLink,
	unlinkLesson,
	updateLesson,
	removeLesson,
};
