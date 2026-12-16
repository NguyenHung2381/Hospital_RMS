/**
 * enrollmentProgramService.js — chương trình học viên chọn khi ghi danh và
 * những gì đi theo nó (xem 2026-11-10_enrollment_programs):
 *   - ĐTLT: bài học (lesson_kind 'theory') của chương trình được CHÉP sang
 *     enrollment_lessons để theo dõi tiến độ từng học viên; sửa chương trình
 *     sau này không làm đổi hồ sơ cũ (có nút đồng bộ lại).
 *   - GPHN: các trường đăng ký thực hành của sổ (mã thực hành 226.BS, lĩnh
 *     vực, hình thức hành nghề, thời gian, địa điểm, đơn vị cử đi, NHD chính,
 *     tiến độ). Vòng khoa + NHD từng vòng làm ở giai đoạn sau.
 */
const { getPool, sql, withTransaction, nowSql } = require('../../../config/db');
const { isUniqueViolation } = require('../../../utils/dbErrors');
const { broadcast } = require('../../events/eventService');
const { httpError } = require('../../../utils/httpError');
const lessonProgressService = require('./lessonProgressService');
const enrollmentEventService = require('./enrollmentEventService');

/** Mã — tên chương trình theo id (ghi lịch sử đổi chương trình). Lỗi ⇒ {} (chỉ để hiển thị). */
const programNames = async (ids) => {
	const want = ids.filter(Boolean);
	if (!want.length) return {};
	try {
		const pool = await getPool();
		const req = pool.request();
		const params = want.map((id, i) => (req.input(`p${i}`, sql.VarChar(20), id), `@p${i}`));
		const rows = (
			await req.query(
				`SELECT id, code, name FROM training_programs WHERE id IN (${params.join(',')})`,
			)
		).recordset;
		return Object.fromEntries(rows.map((r) => [r.id, r.code ? `${r.code} — ${r.name}` : r.name]));
	} catch {
		return {};
	}
};

const PROGRESS = ['in_progress', 'completed', 'dropped'];

const ENROLLMENT_FIELDS = {
	practice_code: sql.NVarChar(30),
	professional_field: sql.NVarChar(200),
	practice_form: sql.NVarChar(300),
	start_date: sql.Date,
	end_date: sql.Date,
	total_duration: sql.NVarChar(50),
	practice_location: sql.NVarChar(500),
	sending_unit: sql.NVarChar(200),
	vehicle_plate: sql.NVarChar(20),
	main_mentor_user_id: sql.VarChar(20),
	progress_status: sql.VarChar(15),
	progress_date: sql.Date,
	progress_reason: sql.NVarChar(500),
	note: sql.NVarChar(500),
};

// Chương trình phải là 1 chương trình áp dụng của khóa (course_programs).
const assertProgramInCourse = async (courseId, programId) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('course_id', sql.VarChar(20), courseId)
		.input('program_id', sql.VarChar(20), programId)
		.query(
			'SELECT 1 AS ok FROM course_programs WHERE course_id = @course_id AND program_id = @program_id',
		);
	if (!r.recordset[0]) throw httpError(400, 'Chương trình không thuộc khóa học này.');
};

// Chép bài học lý thuyết của chương trình sang hồ sơ học viên. replace=true:
// bỏ bài không còn trong chương trình (giữ nguyên tiến độ bài còn lại).
// tx: chạy trong giao dịch đang mở của người gọi (registerTrainee — hồ sơ vừa INSERT chưa
// commit nên phải đọc qua chính giao dịch đó); không có thì tự mở giao dịch riêng.
const syncLessons = async (enrollmentId, { replace = false, tx = null } = {}) => {
	const programId =
		(
			await (tx ?? (await getPool()))
				.request()
				.input('id', sql.VarChar(20), enrollmentId)
				.query('SELECT program_id FROM course_enrollments WHERE id = @id')
		).recordset[0]?.program_id ?? null;
	// Bài của chương trình ứng với dòng enrollment_lessons đang xét
	const inProgram = `SELECT lp.display_order FROM lesson_programs lp
       WHERE lp.program_id = @program_id AND lp.lesson_id = enrollment_lessons.lesson_id`;
	const write = async (db) => {
		const run = (text) =>
			db
				.request()
				.input('id', sql.VarChar(20), enrollmentId)
				.input('program_id', sql.VarChar(20), programId)
				.query(text);
		if (replace) {
			await run(`DELETE FROM enrollment_lessons
       WHERE enrollment_id = @id AND NOT EXISTS (${inProgram})`);
		}
		await run(`UPDATE enrollment_lessons SET display_order = (${inProgram})
       WHERE enrollment_id = @id AND EXISTS (${inProgram})`);
		const r = await run(`
      INSERT INTO enrollment_lessons (enrollment_id, lesson_id, display_order)
      SELECT CAST(@id AS VARCHAR(20)), lp.lesson_id, lp.display_order
      FROM lesson_programs lp
      JOIN program_lessons pl ON pl.id = lp.lesson_id
      WHERE lp.program_id = @program_id AND pl.lesson_kind = 'theory' AND pl.is_active = 'true'
        AND NOT EXISTS (SELECT 1 FROM enrollment_lessons el WHERE el.enrollment_id = @id AND el.lesson_id = lp.lesson_id)`);
		return r.rowsAffected[0] ?? 0;
	};
	const added = tx ? await write(tx) : await withTransaction(write);
	// Bài vừa chép: trạng thái tính theo điểm danh đã có (lessonProgressService)
	await lessonProgressService.recompute({ enrollmentId }, { tx });
	return { added };
};

const listLessons = async (enrollmentId) => {
	const pool = await getPool();
	const r = await pool.request().input('id', sql.VarChar(20), enrollmentId).query(`
    SELECT el.lesson_id, el.display_order, el.status, el.completed_at,
           pl.code, pl.title, pl.theory_hours, pl.practice_hours, pl.total_hours, pl.credits
    FROM enrollment_lessons el
    JOIN program_lessons pl ON pl.id = el.lesson_id
    WHERE el.enrollment_id = @id
    ORDER BY el.display_order, pl.title
  `);
	return r.recordset;
};

// GPHN: điền lĩnh vực chuyên môn / hình thức hành nghề MẶC ĐỊNH của chương trình
// (danh mục, xem 2026-12-03_danh_muc_thuc_hanh_gphn) vào hồ sơ — chỉ ô còn trống.
// tx: như syncLessons.
const fillPracticeDefaults = async (enrollmentId, { tx = null } = {}) => {
	const pool = tx ?? (await getPool());
	await pool.request().input('id', sql.VarChar(20), enrollmentId).query(`
    UPDATE course_enrollments
    SET professional_field = COALESCE(course_enrollments.professional_field, pf.name),
        practice_form = COALESCE(course_enrollments.practice_form, f.name)
    FROM training_programs tp
    LEFT JOIN professional_fields pf ON pf.id = tp.professional_field_id
    LEFT JOIN practice_forms f ON f.id = tp.practice_form_id
    WHERE tp.id = course_enrollments.program_id AND course_enrollments.id = @id
      AND (pf.id IS NOT NULL OR f.id IS NOT NULL)
      AND (course_enrollments.professional_field IS NULL OR course_enrollments.practice_form IS NULL)`);
};

// Sửa thông tin 1 lượt ghi danh: đổi chương trình (chép lại bài học), trường
// thực hành GPHN, tiến độ. Chỉ ghi trường có trong data.
const updateEnrollment = async (enrollmentId, data, actorId) => {
	const pool = await getPool();
	const cur = (
		await pool
			.request()
			.input('id', sql.VarChar(20), enrollmentId)
			.query(
				'SELECT id, course_id, program_id, progress_status FROM course_enrollments WHERE id = @id',
			)
	).recordset[0];
	if (!cur) throw httpError(404, 'Không tìm thấy đăng ký.');
	if (data.progress_status !== undefined && !PROGRESS.includes(data.progress_status))
		throw httpError(400, 'Tiến độ không hợp lệ');

	const programChanged =
		data.program_id !== undefined && (data.program_id || null) !== cur.program_id;
	if (programChanged && data.program_id)
		await assertProgramInCourse(cur.course_id, data.program_id);
	// Chương trình quyết định phần thi / số tiết ⇒ đầu vào kết quả; đã khóa điểm thì phải mở
	// khóa trước (L-11, audit run-5). require muộn: gradebookService kéo theo nhiều module.
	if (programChanged)
		await require('./gradebookService').assertNotLocked([enrollmentId], 'chương trình');

	const sets = [`updated_at = ${nowSql}`, 'updated_by = @actor_id'];
	/** @type {[string, any, any][]} tham số câu UPDATE, gắn vào request trong giao dịch */
	const params = [
		['id', sql.VarChar(20), enrollmentId],
		['actor_id', sql.VarChar(20), actorId],
	];
	if (programChanged) {
		// Lớp thuộc chương trình cũ ⇒ bỏ (NULL = lớp 1 của chương trình mới).
		sets.push('program_id = @program_id', 'class_id = NULL');
		params.push(['program_id', sql.VarChar(20), data.program_id || null]);
	}
	for (const [field, type] of Object.entries(ENROLLMENT_FIELDS)) {
		if (data[field] === undefined) continue;
		sets.push(`${field} = @${field}`);
		const v = data[field] === '' ? null : data[field];
		params.push([field, type, field === 'progress_status' ? v || 'in_progress' : v]);
	}
	// Đổi chương trình + chép lại bài học + điền mặc định thực hành cùng 1 giao dịch: trước
	// đây chép bài sau khi đã lưu chương trình mới ⇒ bước chép lỗi thì hồ sơ mang chương
	// trình mới mà vẫn giữ bài học của chương trình cũ, lưu lại thì không còn "đổi" để chép.
	await withTransaction(async (tx) => {
		const req = tx.request();
		for (const [name, type, value] of params) req.input(name, type, value);
		await req.query(`UPDATE course_enrollments SET ${sets.join(', ')} WHERE id = @id`);
		if (programChanged) await syncLessons(enrollmentId, { replace: true, tx });
		if (programChanged && data.program_id) await fillPracticeDefaults(enrollmentId, { tx });
	}).catch((err) => {
		if (isUniqueViolation(err)) {
			throw httpError(
				409,
				String(err.message).includes('practice_code')
					? 'Mã thực hành đã được dùng cho hồ sơ khác.'
					: 'Học viên đã ghi danh chương trình này trong khóa rồi.',
			);
		}
		throw err;
	});
	broadcast('update', { entity: 'course_enrollment' });
	const nextProgress =
		data.progress_status === undefined
			? cur.progress_status
			: data.progress_status || 'in_progress';
	if (nextProgress !== cur.progress_status)
		await enrollmentEventService.record(enrollmentId, 'progress', {
			from: cur.progress_status,
			to: nextProgress,
			note: nextProgress === 'dropped' ? data.progress_reason : null,
			actorId,
		});
	if (programChanged) {
		const names = await programNames([cur.program_id, data.program_id || null]);
		await enrollmentEventService.record(enrollmentId, 'program', {
			from: names[cur.program_id] ?? null,
			to: names[data.program_id] ?? null,
			actorId,
		});
	}
	// Cán bộ đánh dấu "Hoàn thành" hồ sơ thực hành GPHN ⇒ báo học viên (không ném lỗi;
	// hồ sơ không thuộc khóa thực hành thì bỏ qua). require muộn: tránh vòng phụ thuộc
	// practiceAutoService ↔ enrollmentProgramService.
	if (data.progress_status === 'completed' && cur.progress_status !== 'completed')
		await require('./practiceCompletionService').notifyCompleted([enrollmentId]);
};

module.exports = {
	assertProgramInCourse,
	syncLessons,
	fillPracticeDefaults,
	listLessons,
	updateEnrollment,
};
