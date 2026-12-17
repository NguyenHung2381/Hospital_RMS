const {
	getPool,
	sql,
	withActorTransaction,
	queryAll,
	vnTodaySql,
	nowSql,
	ilike,
	queryBatch,
	jsonValues,
} = require('../../../config/db');
const { genCourseId, genCourseProgramId } = require('../../../utils/idGenerator');
const { broadcast } = require('../../events/eventService');
const { paging } = require('../../../utils/paging');
const { scopeOf } = require('../../../permissions/authz');
const { todayVN } = require('../../../utils/vnDate');
const { httpError } = require('../../../utils/httpError');
const { ASSIGNED_EXISTS_SQL } = require('./coursePolicy');
const programClassService = require('./programClassService');
const classZaloGroupService = require('./classZaloGroupService');
const { removeUploadedFile } = require('../../../utils/uploadPaths');
const logger = require('../../../config/logger');

// Mỗi khóa học tự có cửa sổ đăng ký riêng (enrollment_start/end_date) và tự
// quyết định có công khai trên cổng đăng ký không cần đăng nhập hay không
// (is_public_registration) — xem 2026-09-15_course_enrollment_window và
// 2026-09-20_drop_training_rounds.
const isEnrollmentOpenRow = (c) => {
	if (c.is_rolling) return true; // khóa mở liên tục (GPHN) — nhận học viên bất cứ lúc nào
	if (!c.enrollment_start_date && !c.enrollment_end_date) return true; // chưa cấu hình = mở
	const today = todayVN();
	const afterStart = !c.enrollment_start_date || today >= new Date(c.enrollment_start_date);
	const beforeEnd = !c.enrollment_end_date || today <= new Date(c.enrollment_end_date);
	return afterStart && beforeEnd;
};

// prerequisites/objectives lưu dạng chuỗi JSON (mảng string) — parse lại cho FE.
const parseJsonList = (v) => {
	if (!v) return [];
	try {
		const parsed = JSON.parse(v);
		// Chỉ nhận chuỗi — dữ liệu cũ lưu object lồng (url/image...) bị bỏ khi đọc.
		return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
	} catch {
		return [];
	}
};

// Trạng thái hiển thị được suy ra hoàn toàn từ ngày tháng thay vì để người
// dùng tự chọn tay (dễ quên cập nhật) — cột courses.status giờ chỉ còn dùng
// để lưu cờ 'cancelled' (hủy khóa học), đây là lựa chọn duy nhất không thể
// suy ra từ ngày tháng nên vẫn cần override thủ công.
const computeDisplayStatus = (c, enrollmentOpen) => {
	if (c.status === 'cancelled') return 'cancelled';
	// Khóa mở liên tục (GPHN): không có ngày khóa — học viên vào/ra theo lịch riêng.
	if (c.is_rolling) return 'in_progress';
	const today = todayVN();
	const startDate = c.start_date ? new Date(c.start_date) : null;
	const endDate = c.end_date ? new Date(c.end_date) : null;
	if (endDate && today > endDate) return 'completed';
	if (startDate && today >= startDate && (!endDate || today <= endDate)) return 'in_progress';
	if (enrollmentOpen) return 'enrolling';
	return 'upcoming';
};

// Bản SQL của computeDisplayStatus (ngày giờ VN) — dùng trong thống kê/báo cáo.
const VN_TODAY = vnTodaySql;
const COURSE_DISPLAY_STATUS = `CASE
    WHEN c.status = 'cancelled' THEN 'cancelled'
    WHEN c.is_rolling = 'true' THEN 'in_progress'
    WHEN c.end_date IS NOT NULL AND ${VN_TODAY} > c.end_date THEN 'completed'
    WHEN c.start_date IS NOT NULL AND ${VN_TODAY} >= c.start_date THEN 'in_progress'
    WHEN (c.enrollment_start_date IS NULL OR ${VN_TODAY} >= c.enrollment_start_date)
     AND (c.enrollment_end_date IS NULL OR ${VN_TODAY} <= c.enrollment_end_date) THEN 'enrolling'
    ELSE 'upcoming'
  END`;

// Mốc chốt sổ (courses.closed_at, migration 2027-03-01_chot_so_khoa_hoc). Đọc qua to_jsonb để
// CSDL chưa chạy migration đó (dev đang chờ) trả NULL thay vì lỗi "column does not exist" —
// không làm hỏng trang chờ duyệt / bước duyệt ghi danh. Cần alias bảng courses là `c`.
const COURSE_CLOSED_AT_SQL = `(to_jsonb(c) ->> 'closed_at')`;

// Loại hình ĐTLT (id cố định, migration 2026-11-07_training_course_types_rotations)
const DTLT_TYPE_ID = 'TRNTP-DTLT';

const normalize = (c) => {
	const enrollmentOpen = isEnrollmentOpenRow(c);
	return {
		...c,
		enrollment_open: enrollmentOpen,
		display_status: computeDisplayStatus(c, enrollmentOpen),
		prerequisites: parseJsonList(c.prerequisites),
		objectives: parseJsonList(c.objectives),
		program_ids: c.program_ids ? c.program_ids.split(',') : [],
	};
};

// Quan hệ course<->training_program là N:N qua bảng bridge course_programs
// (xem 2026-09-16_course_programs_bridge.sql), gán bằng program_ids của form
// khóa học.
const courseSelect = `
  SELECT c.*,
         tf.name AS training_form_name,
         tt.name AS training_type_name,
         tt.attendance_mode AS type_attendance_mode,
         tt.shift_pattern_id AS type_shift_pattern_id,
         -- Mẫu ca tuần đang áp dụng: của khóa ⇒ của loại hình ⇒ mẫu mặc định (shiftService.courseResolver)
         COALESCE(
           (SELECT sp.name FROM shift_patterns sp WHERE sp.id = COALESCE(c.shift_pattern_id, tt.shift_pattern_id)),
           (SELECT sp.name FROM shift_patterns sp WHERE sp.is_default)
         ) AS applied_shift_pattern_name,
         (SELECT STRING_AGG(cp.program_id, ',') FROM course_programs cp WHERE cp.course_id = c.id AND cp.class_no = 1) AS program_ids,
         (SELECT COUNT(*) FROM course_enrollments WHERE course_id = c.id) AS enrollment_count,
         (SELECT COUNT(*) FROM course_enrollments WHERE course_id = c.id AND status = 'approved') AS approved_count,
         (SELECT COUNT(*) FROM course_enrollments WHERE course_id = c.id AND status = 'pending') AS pending_count,
         (SELECT COUNT(*) FROM course_enrollments WHERE course_id = c.id AND status = 'waitlisted') AS waitlisted_count,
         (SELECT STRING_AGG(tp.name, ', ') FROM course_programs cp JOIN training_programs tp ON tp.id = cp.program_id WHERE cp.course_id = c.id AND cp.class_no = 1) AS program_names
  FROM courses c
  LEFT JOIN training_forms tf ON tf.id = c.training_form_id
  LEFT JOIN training_types tt ON tt.id = c.training_type_id
`;

// ─── Courses ──────────────────────────────────────────────────────────────
const getAll = async (
	{
		page = 1,
		limit = 20,
		search = undefined,
		program_id = undefined,
		status = undefined,
		// Trạng thái hiển thị (suy ra từ ngày) — upcoming|enrolling|in_progress|completed|cancelled
		display_status = undefined,
		training_type_id = undefined,
		// Trang "Khóa ĐTLT / CTCV" ẩn đợt GPHN ở tab Tất cả (GPHN quản lý theo hồ sơ)
		exclude_training_type_id = undefined,
	} = {},
	actor = null,
) => {
	const pool = await getPool();
	const pg = paging(page, limit, 100);
	const where = ['1=1'];
	const req = pool.request().input('offset', sql.Int, pg.offset).input('limit', sql.Int, pg.limit);
	if (search) {
		where.push(ilike('c.name', '@search'));
		req.input('search', sql.NVarChar, `%${search}%`);
	}
	if (program_id) {
		where.push(
			'EXISTS (SELECT 1 FROM course_programs cp WHERE cp.course_id = c.id AND cp.program_id = @program_id)',
		);
		req.input('program_id', sql.VarChar(20), program_id);
	}
	if (status) {
		where.push('c.status = @status');
		req.input('status', sql.VarChar(15), status);
	}
	if (display_status) {
		where.push(`${COURSE_DISPLAY_STATUS} = @display_status`);
		req.input('display_status', sql.VarChar(15), display_status);
	}
	if (actor && scopeOf(actor, 'courses') === 'assigned') {
		where.push(ASSIGNED_EXISTS_SQL);
		req.input('actor_id', sql.VarChar(20), actor.id);
	}
	// Đếm theo loại khóa (cho tab) với mọi bộ lọc trừ chính loại khóa.
	const countWhereSql = `WHERE ${where.join(' AND ')}`;
	if (training_type_id) {
		// Khóa chưa gán loại (training_type_id NULL, dữ liệu cũ) không thuộc trang loại nào ⇒ mất
		// khỏi mọi danh sách. Chi tiết khóa coi NULL là ĐTLT ⇒ danh sách ĐTLT gồm luôn để quản lý được.
		where.push(
			training_type_id === DTLT_TYPE_ID
				? '(c.training_type_id = @training_type_id OR c.training_type_id IS NULL)'
				: 'c.training_type_id = @training_type_id',
		);
		req.input('training_type_id', sql.VarChar(20), training_type_id);
	} else if (exclude_training_type_id) {
		where.push('(c.training_type_id IS NULL OR c.training_type_id <> @exclude_type)');
		req.input('exclude_type', sql.VarChar(20), exclude_training_type_id);
	}
	const whereSql = `WHERE ${where.join(' AND ')}`;

	const sets = await queryAll(req, [
		`
    ${courseSelect} ${whereSql} ORDER BY c.created_at DESC
    ${pg.fetchClause}
		`,
		`
    SELECT COUNT(*) AS total FROM courses c ${whereSql}
		`,
		`
    SELECT c.training_type_id, COUNT(*) AS total FROM courses c ${countWhereSql} GROUP BY c.training_type_id
		`,
	]);
	return {
		data: sets[0].map(normalize),
		pagination: { page: pg.page, limit: pg.limit, total: sets[1][0].total },
		// '' = tất cả loại (gồm khóa chưa gán loại)
		type_counts: sets[2].reduce(
			(acc, r) => {
				acc[''] += r.total;
				// Khóa chưa gán loại tính vào ĐTLT — khớp bộ lọc training_type_id ở trên
				const k = r.training_type_id ?? DTLT_TYPE_ID;
				acc[k] = (acc[k] ?? 0) + r.total;
				return acc;
			},
			{ '': 0 },
		),
	};
};

const getById = async (id, actor = null) => {
	const pool = await getPool();
	if (actor && scopeOf(actor, 'courses') === 'assigned') {
		const access = await pool
			.request()
			.input('id', sql.VarChar(20), id)
			.input('actor_id', sql.VarChar(20), actor.id)
			.query(`SELECT 1 AS ok FROM courses c WHERE c.id = @id AND ${ASSIGNED_EXISTS_SQL}`);
		if (!access.recordset[0]) {
			throw httpError(403, 'Không có quyền xem khóa học này');
		}
	}
	const result = await pool
		.request()
		.input('id', sql.VarChar(20), id)
		.query(`${courseSelect} WHERE c.id = @id`);
	return result.recordset[0] ? normalize(result.recordset[0]) : null;
};

// Ghi khóa học và chương trình áp dụng chung 1 transaction (có người thao tác): gắn chương
// trình lỗi thì không để lại khóa học thiếu chương trình. opts.onWrite(tx, id): ghi thêm
// (trường tùy chỉnh) trong cùng transaction.
/** @param {any} data @param {any} actorId @param {{ onWrite?: (tx: any, id: string) => Promise<any> }} [opts] */
const create = async (data, actorId, { onWrite } = {}) => {
	// Link sai ⇒ báo 400 trước khi ghi gì
	const zaloLinks = zaloLinksOf(data.zalo_groups, data.program_ids);
	const id = await withActorTransaction(actorId, async (tx) => {
		const result = await queryBatch(
			tx
				.request()
				.input('new_id', sql.VarChar(20), await genCourseId(tx))
				.input('actor_id', sql.VarChar(20), actorId)
				.input('name', sql.NVarChar(255), data.name)
				.input('training_form_id', sql.VarChar(20), data.training_form_id || null)
				.input('training_type_id', sql.VarChar(20), data.training_type_id || null)
				// NULL = theo kiểu chấm công của loại hình đào tạo (utils/attendanceMode)
				.input('attendance_mode', sql.VarChar(10), data.attendance_mode || null)
				// NULL = theo mẫu ca tuần của loại hình đào tạo (rồi tới mẫu mặc định)
				.input('shift_pattern_id', sql.Int, data.shift_pattern_id || null)
				.input('batch_no', sql.Int, data.batch_no || null)
				.input('is_rolling', sql.Bit, data.is_rolling ? 1 : 0)
				.input('start_date', sql.Date, data.start_date || null)
				.input('end_date', sql.Date, data.end_date || null)
				.input('enrollment_start_date', sql.Date, data.enrollment_start_date || null)
				.input('enrollment_end_date', sql.Date, data.enrollment_end_date || null)
				.input('status', sql.VarChar(15), data.status || 'draft')
				.input('is_public_registration', sql.Bit, data.is_public_registration ? 1 : 0)
				.input('description', sql.NVarChar(sql.MAX), data.description || null)
				.input('prerequisites', sql.NVarChar(sql.MAX), JSON.stringify(data.prerequisites || []))
				.input('objectives', sql.NVarChar(sql.MAX), JSON.stringify(data.objectives || [])),
			[
				`INSERT INTO courses (id, name, training_form_id, training_type_id, attendance_mode, shift_pattern_id, batch_no, is_rolling, start_date, end_date, enrollment_start_date, enrollment_end_date, status, is_public_registration, description, prerequisites, objectives, created_by)
      VALUES (@new_id, @name, @training_form_id, @training_type_id, @attendance_mode, @shift_pattern_id, @batch_no, @is_rolling, @start_date, @end_date, @enrollment_start_date, @enrollment_end_date, @status, @is_public_registration, @description, @prerequisites, @objectives, @actor_id)`,
				`SELECT @new_id AS id`,
			],
		);
		const newId = result.recordset[0].id;
		if (Array.isArray(data.program_ids)) await setPrograms(tx, newId, data.program_ids, actorId);
		await setZaloLinks(tx, newId, zaloLinks);
		if (onWrite) await onWrite(tx, newId);
		return newId;
	});
	broadcast('update', { entity: 'course' });
	const saved = await getById(id);
	// Khóa ĐTLT / CTCV mới ⇒ nhận người trong danh sách chờ của chương trình. Khóa ĐÃ lưu:
	// bước này lỗi thì không được báo "tạo khóa thất bại" (gửi lại sẽ thành khóa thứ hai) —
	// trả khóa kèm cảnh báo; lần sửa khóa sau (update) sẽ nhận người chờ lại.
	if (!programClassService.appliesTo(saved)) return saved;
	try {
		await programClassService.refreshCourse(saved, actorId);
	} catch (err) {
		logger.warn(
			`[course] ${id}: đã tạo nhưng chưa nhận được danh sách chờ — ${err?.message ?? err}`,
		);
		return {
			...saved,
			warnings: [
				'Đã tạo khóa học nhưng chưa nhận được người trong danh sách chờ. Đừng tạo lại khóa — mở khóa này và bấm Lưu để thử lại.',
			],
		};
	}
	return getById(id);
};

// Sửa khóa học và đồng bộ chương trình áp dụng chung 1 transaction (có người thao tác cho
// trigger audit của courses): gắn chương trình lỗi thì rollback cả câu UPDATE.
// Không có khóa ⇒ null (không ghi gì). opts.onWrite như create.
/** @param {any} id @param {any} data @param {any} actorId @param {{ onWrite?: (tx: any, id: string) => Promise<any> }} [opts] */
const update = async (id, data, actorId, { onWrite } = {}) => {
	const found = await withActorTransaction(actorId, async (tx) => {
		const sets = [`updated_at = ${nowSql}`, 'updated_by = @actor_id'];
		const req = tx
			.request()
			.input('id', sql.VarChar(20), id)
			.input('actor_id', sql.VarChar(20), actorId);

		const fieldMap = {
			name: sql.NVarChar(255),
			training_form_id: sql.VarChar(20),
			training_type_id: sql.VarChar(20),
			attendance_mode: sql.VarChar(10),
			shift_pattern_id: sql.Int,
			batch_no: sql.Int,
			is_rolling: sql.Bit,
			start_date: sql.Date,
			end_date: sql.Date,
			enrollment_start_date: sql.Date,
			enrollment_end_date: sql.Date,
			status: sql.VarChar(15),
			is_public_registration: sql.Bit,
			description: sql.NVarChar(sql.MAX),
		};
		for (const [field, type] of Object.entries(fieldMap)) {
			if (data[field] !== undefined) {
				sets.push(`${field} = @${field}`);
				req.input(field, type, data[field] === '' ? null : data[field]);
			}
		}
		if (data.prerequisites !== undefined) {
			sets.push('prerequisites = @prerequisites');
			req.input('prerequisites', sql.NVarChar(sql.MAX), JSON.stringify(data.prerequisites || []));
		}
		if (data.objectives !== undefined) {
			sets.push('objectives = @objectives');
			req.input('objectives', sql.NVarChar(sql.MAX), JSON.stringify(data.objectives || []));
		}

		const upd = await req.query(`UPDATE courses SET ${sets.join(', ')} WHERE id = @id`);
		if (!upd.rowsAffected?.[0]) return false;
		if (Array.isArray(data.program_ids)) await setPrograms(tx, id, data.program_ids, actorId);
		if (onWrite) await onWrite(tx, id);
		return true;
	});
	if (!found) return null;
	broadcast('update', { entity: 'course' });
	const saved = await getById(id);
	// Khóa ĐTLT / CTCV: thêm chương trình / dời ngày ⇒ lớp còn chỗ nhận người chờ.
	if (programClassService.appliesTo(saved)) {
		await programClassService.refreshCourse(saved, actorId);
		return getById(id);
	}
	return saved;
};

// Khóa đã cấp giấy chứng nhận (kể cả đã thu hồi) hoặc đã có CME tự động của khóa thì không
// xóa — khóa ngoại CASCADE sẽ xóa giấy mà dòng CME vẫn còn ở trạng thái đã duyệt, và mất
// hồ sơ khóa học (TT 32/2023 Điều 9.4). Kiểm ngay trong câu DELETE; 0 dòng ⇒ tìm lý do báo 409.
const HAS_CERT_SQL = `EXISTS (SELECT 1 FROM certificates ce JOIN course_enrollments e ON e.id = ce.enrollment_id
                      WHERE e.course_id = @id)`;
const HAS_CME_SQL = `EXISTS (SELECT 1 FROM cme_records WHERE source_type IS NOT NULL AND source_id = @id)`;
// Khoản học phí đã xác nhận (có số biên lai): CASCADE qua course_enrollments sẽ xóa chứng từ tài chính.
const HAS_TUITION_SQL = `EXISTS (SELECT 1 FROM tuition_payments p JOIN course_enrollments e ON e.id = p.enrollment_id
                         WHERE e.course_id = @id AND p.status = 'confirmed')`;
const remove = async (id, actorId) => {
	let qrUrls = [];
	await withActorTransaction(actorId, async (tx) => {
		const run = (text) =>
			tx
				.request()
				.input('id', sql.VarChar(20), id)
				.input('actor_id', sql.VarChar(20), actorId)
				.query(text);
		// Ảnh QR nhóm Zalo của các lớp (course_programs xóa theo CASCADE) — khóa không xóa được
		// thì rollback cả việc đánh dấu này
		const classIds = (
			await run(
				'SELECT id FROM course_programs WHERE course_id = @id AND zalo_qr_file_id IS NOT NULL',
			)
		).recordset.map((r) => r.id);
		qrUrls = await classZaloGroupService.releaseClassQrFiles(tx, classIds, actorId);
		const del = await run(
			`DELETE FROM courses WHERE id = @id AND NOT ${HAS_CERT_SQL} AND NOT ${HAS_CME_SQL} AND NOT ${HAS_TUITION_SQL}`,
		);
		if (del.rowsAffected[0]) return;
		const used = (
			await run(`SELECT CASE WHEN ${HAS_CERT_SQL} THEN 1 ELSE 0 END AS has_cert,
                      CASE WHEN ${HAS_CME_SQL} THEN 1 ELSE 0 END AS has_cme,
                      CASE WHEN ${HAS_TUITION_SQL} THEN 1 ELSE 0 END AS has_tuition`)
		).recordset[0];
		if (used?.has_cert)
			throw httpError(
				409,
				'Khóa học đã cấp giấy chứng nhận, không thể xóa. Hãy thu hồi giấy chứng nhận hoặc đóng khóa thay vì xóa.',
			);
		if (used?.has_cme)
			throw httpError(
				409,
				'Khóa học đã có tín chỉ CME tự động ghi nhận cho học viên / giảng viên, không thể xóa.',
			);
		if (used?.has_tuition)
			throw httpError(
				409,
				'Khóa học đã có khoản học phí được xác nhận (đã cấp biên lai), không thể xóa. Hãy đóng khóa thay vì xóa.',
			);
	});
	qrUrls.forEach(removeUploadedFile);
	broadcast('update', { entity: 'course' });
};

// Hộp thoại xóa khóa học: số dữ liệu sẽ mất theo (CASCADE) + lý do chặn xóa (cùng điều kiện
// remove() và trigger chốt sổ). Khóa có học viên đã duyệt thì frontend bắt gõ lại tên khóa.
// null = không có khóa.
const deleteImpact = async (id) => {
	const pool = await getPool();
	const r = await pool.request().input('id', sql.VarChar(20), id).query(`
    SELECT c.id, c.name,
           (SELECT COUNT(*) FROM course_enrollments e WHERE e.course_id = c.id) AS enrollments,
           (SELECT COUNT(*) FROM course_enrollments e WHERE e.course_id = c.id AND e.status = 'approved') AS approved_enrollments,
           (SELECT COUNT(*) FROM class_sessions s WHERE s.course_id = c.id) AS sessions,
           (SELECT COUNT(*) FROM class_sessions s WHERE s.course_id = c.id AND s.session_date <= ${VN_TODAY}) AS sessions_held,
           (SELECT COUNT(*) FROM attendance a JOIN course_enrollments e ON e.id = a.enrollment_id
             WHERE e.course_id = c.id) AS attendance_records,
           (SELECT COUNT(*) FROM attendance a JOIN course_enrollments e ON e.id = a.enrollment_id
             WHERE e.course_id = c.id AND a.status = 'present') AS attendance_present,
           (SELECT COUNT(*) FROM grades g JOIN course_enrollments e ON e.id = g.enrollment_id
             WHERE e.course_id = c.id) AS grades,
           CASE WHEN ${HAS_CERT_SQL.replaceAll('@id', 'c.id')} THEN 1 ELSE 0 END AS has_cert,
           CASE WHEN ${HAS_CME_SQL.replaceAll('@id', 'c.id')} THEN 1 ELSE 0 END AS has_cme,
           CASE WHEN ${HAS_TUITION_SQL.replaceAll('@id', 'c.id')} THEN 1 ELSE 0 END AS has_tuition,
           ${COURSE_CLOSED_AT_SQL} AS closed_at
    FROM courses c WHERE c.id = @id`);
	const row = r.recordset[0];
	if (!row) return null;
	const n = (v) => Number(v) || 0;
	const blockers = [
		row.has_cert && 'Khóa học đã cấp giấy chứng nhận.',
		row.has_cme && 'Khóa học đã có tín chỉ CME tự động ghi nhận cho học viên / giảng viên.',
		row.has_tuition && 'Khóa học đã có khoản học phí được xác nhận (đã cấp biên lai).',
		row.closed_at && 'Khóa học đã chốt sổ — mở lại sổ trước khi xóa.',
	].filter(Boolean);
	return {
		id: row.id,
		name: row.name,
		enrollments: n(row.enrollments),
		approved_enrollments: n(row.approved_enrollments),
		sessions: n(row.sessions),
		sessions_held: n(row.sessions_held),
		attendance_records: n(row.attendance_records),
		attendance_present: n(row.attendance_present),
		grades: n(row.grades),
		can_delete: blockers.length === 0,
		blockers,
	};
};

// ─── Chương trình đào tạo áp dụng (course_programs, N:N) ────────────────
const listProgramLinks = async (courseId) => {
	const pool = await getPool();
	const r = await pool.request().input('course_id', sql.VarChar(20), courseId).query(`
    SELECT cp.id, cp.course_id, cp.program_id, tp.name AS program_name, tp.code AS program_code,
           tp.training_type_id, tp.duration AS program_duration,
           ${programClassService.CLASS_COLUMNS},
           cp.zalo_group_url, zq.file_url AS zalo_qr_file_url, zq.file_name AS zalo_qr_file_name
    FROM course_programs cp
    JOIN training_programs tp ON tp.id = cp.program_id
    JOIN courses c ON c.id = cp.course_id
    LEFT JOIN training_files zq ON zq.id = cp.zalo_qr_file_id AND zq.is_deleted = 'false'
    WHERE cp.course_id = @course_id
    ORDER BY cp.class_no, cp.created_at
  `);
	// class_rule: khóa ĐTLT / CTCV — đủ class_min thì cán bộ mở lớp, đầy ở class_max (xem programClassService)
	// 1 dòng / chương trình (cột class_* là của lớp 1, như trước) + classes: mọi lớp của chương
	// trình (mở thêm lớp — programClassService.addClass); class_full = mọi lớp đã đầy.
	const byProgram = new Map();
	for (const { class_rule, ...row } of r.recordset) {
		const k = { ...row, class_rule: !!class_rule };
		const link = byProgram.get(k.program_id);
		if (link) link.classes.push(k);
		else byProgram.set(k.program_id, { ...k, classes: [k] });
	}
	return [...byProgram.values()].map((l) => ({
		...l,
		classes: l.classes.map((k) => ({
			id: k.class_id,
			class_no: k.class_no,
			class_opened_at: k.class_opened_at,
			class_start: k.class_start,
			class_end: k.class_end,
			class_approved: k.class_approved,
			// Nhóm lớp Zalo của lớp (classZaloGroupService); ảnh trả dạng { file_url } để được ký link
			zalo_group_url: k.zalo_group_url ?? null,
			zalo_qr: k.zalo_qr_file_url
				? { file_url: k.zalo_qr_file_url, file_name: k.zalo_qr_file_name }
				: null,
		})),
		class_full: l.class_max != null && l.classes.every((k) => k.class_approved >= l.class_max),
	}));
};

// Đồng bộ theo danh sách chọn ở form khóa học: gỡ chương trình bị bỏ, gắn chương trình mới.
// Chạy trong transaction của create / update (`tx`): lỗi giữa chừng thì rollback cả câu ghi
// khóa học, không để khóa học mất liên kết cũ mà chưa có liên kết mới.
const setPrograms = async (tx, courseId, programIds, actorId) => {
	const wanted = new Set(programIds.filter(Boolean).map(String));
	const current = (
		await tx
			.request()
			.input('course_id', sql.VarChar(20), courseId)
			.query('SELECT id, program_id FROM course_programs WHERE course_id = @course_id')
	).recordset;
	const dropIds = current.filter((l) => !wanted.has(l.program_id)).map((l) => l.id);
	// Ảnh QR nhóm Zalo của lớp bị gỡ: đánh dấu xóa cùng transaction (file trên đĩa còn lại tới
	// lần dọn sync-upload-paths — transaction là của người gọi, chưa commit ở đây)
	if (dropIds.length) await classZaloGroupService.releaseClassQrFiles(tx, dropIds, actorId);
	if (dropIds.length)
		await tx
			.request()
			.input('course_id', sql.VarChar(20), courseId)
			.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(dropIds))
			.query(
				`DELETE FROM course_programs WHERE course_id = @course_id AND id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })}`,
			);
	const have = new Set(current.map((l) => l.program_id));
	const toAdd = [...wanted].filter((id) => !have.has(id));
	if (!toAdd.length) return;
	// Mã chương trình không tồn tại thì bỏ qua — kiểm 1 lần cho cả danh sách
	const known = new Set(
		(
			await tx
				.request()
				.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(toAdd))
				.query(
					`SELECT id FROM training_programs WHERE id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })}`,
				)
		).recordset.map((r) => r.id),
	);
	// Mã course_programs sinh tuần tự (genCourseProgramId: MAX+1 dưới khóa advisory theo
	// transaction) nên vẫn ghi từng dòng; MAX+1 thấy dòng vừa chèn trong cùng transaction.
	for (const programId of toAdd.filter((id) => known.has(id))) {
		await tx
			.request()
			.input('new_id', sql.VarChar(20), await genCourseProgramId(tx))
			.input('actor_id', sql.VarChar(20), actorId)
			.input('course_id', sql.VarChar(20), courseId)
			.input('program_id', sql.VarChar(20), programId).query(`
        INSERT INTO course_programs (id, course_id, program_id, status, created_by)
        VALUES (@new_id, @course_id, @program_id, 'active', @actor_id)`);
	}
};

// Nhóm lớp Zalo nhập ngay lúc tạo khóa: { [mã chương trình]: link } — chỉ nhận chương trình
// có trong program_ids và link không rỗng; link phải là http(s) (normalizeUrl báo 400).
const zaloLinksOf = (groups, programIds) => {
	if (!groups || typeof groups !== 'object' || !Array.isArray(programIds)) return [];
	const wanted = new Set(programIds.filter(Boolean).map(String));
	return Object.entries(groups)
		.filter(([programId, url]) => wanted.has(programId) && String(url ?? '').trim())
		.map(([programId, url]) => ({ programId, url: classZaloGroupService.normalizeUrl(url) }));
};

// Ghi link vào lớp 1 của chương trình (lớp mở thêm sau có nhóm riêng, dán ở tab Học viên)
const setZaloLinks = async (tx, courseId, links) => {
	for (const { programId, url } of links)
		await tx
			.request()
			.input('course_id', sql.VarChar(20), courseId)
			.input('program_id', sql.VarChar(20), programId)
			.input('url', sql.NVarChar(500), url).query(`
        UPDATE course_programs SET zalo_group_url = @url
        WHERE course_id = @course_id AND program_id = @program_id AND class_no = 1`);
};

async function listPendingEnrollments(actor) {
	const request = (await getPool()).request();
	const assigned = scopeOf(actor, 'courses') === 'assigned';
	if (assigned) request.input('actor_id', sql.VarChar(20), actor.id);
	const result = await request.query(`
		SELECT e.id, c.id AS course_id, c.name AS course_name, t.full_name AS trainee_name,
		       e.program_id, tp.code AS program_code, tp.name AS program_name, e.registered_at,
		       tt.name AS training_type_name,
		       -- Khóa đã kết thúc / đã chốt sổ ⇒ trang chờ duyệt khóa nút "Duyệt" (backend cũng chặn)
		       ${COURSE_DISPLAY_STATUS} AS course_display_status,
		       ${COURSE_CLOSED_AT_SQL} AS course_closed_at
		FROM course_enrollments e
		JOIN courses c ON c.id = e.course_id
		JOIN trainees t ON t.id = e.trainee_id
		LEFT JOIN training_programs tp ON tp.id = e.program_id
		LEFT JOIN training_types tt ON tt.id = c.training_type_id
		WHERE e.status = 'pending' ${assigned ? 'AND ' + ASSIGNED_EXISTS_SQL : ''}
		ORDER BY e.registered_at, c.name, t.full_name, e.id
	`);
	return result.recordset;
}

module.exports = {
	listPendingEnrollments,
	isEnrollmentOpenRow,
	computeDisplayStatus,
	COURSE_DISPLAY_STATUS,
	COURSE_CLOSED_AT_SQL,
	getAll,
	getById,
	create,
	update,
	remove,
	deleteImpact,
	listProgramLinks,
};
