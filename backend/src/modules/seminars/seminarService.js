/**
 * seminarService.js — Quản lý Hội thảo / Hội nghị (bảng seminars).
 *
 * Độc lập với nghiệp vụ NCKH. Danh sách người tham dự nằm ở
 * seminarParticipantService; ở đây chỉ CRUD sự kiện + số liệu tổng hợp.
 */
const { getPool, sql, withActorTransaction, queryAll, nowSql, ilike } = require('../../config/db');
const { SEMINAR_CREDITS_SQL } = require('../cme/cmeConversion');
const attendanceMethods = require('../../utils/attendanceMethods');
const { randomId, randomHex32 } = require('../../utils/idGenerator');
const { broadcast } = require('../events/eventService');
const { paging } = require('../../utils/paging');
const { splitList, inClause, buildWhere } = require('../../utils/sqlFilters');
const fs = require('fs');
const path = require('path');
const { httpError } = require('../../utils/httpError');
const { UPLOADS_ROOT, SAFE_ID } = require('../../utils/uploadPaths');
const { normalizeTime, normalizeAgenda } = require('../../utils/seminarSchedule');
const seminarTests = require('./seminarTestService');
const seminarDocuments = require('./seminarDocumentService');
const trainingFileService = require('../training/trainingFileService');
const ht = require('./hospitalTraining');
const { realEmail } = require('../../utils/maskEmail');
const {
	countSelect,
	statsHosted,
	statsCme,
	cmeRegister,
	updateRegisterSeq,
} = require('./seminarStatsService');

const EVENT_TYPES = [
	'conference',
	'sci_seminar',
	'intl_seminar',
	'sci_conference',
	'sci_activity',
	'training',
	'other',
];
const SCOPES = ['external', 'hosted'];

// Cột đếm dùng chung cho list + detail

const getAll = async ({
	page = 1,
	limit = 20,
	search = undefined,
	scope = undefined,
	event_type = undefined,
	year = undefined,
	grants_cme = undefined,
	hospital_training = undefined,
} = {}) => {
	const pool = await getPool();
	const pg = paging(page, limit, 20);
	const req = pool.request().input('offset', sql.Int, pg.offset).input('limit', sql.Int, pg.limit);

	const clauses = [];
	if (search) {
		req.input('search', sql.NVarChar, `%${search}%`);
		clauses.push(
			`(${ilike('s.title', '@search')} OR ${ilike('s.location', '@search')} OR ${ilike('s.speakers', '@search')} OR ${ilike('s.host_chair', '@search')})`,
		);
	}
	clauses.push(inClause(req, 's.scope', 'sc', splitList(scope), sql.VarChar));
	clauses.push(inClause(req, 's.event_type', 'et', splitList(event_type), sql.VarChar));
	if (year !== undefined && year !== '' && year !== null) {
		req.input('year', sql.Int, parseInt(year, 10));
		clauses.push('s.event_year = @year');
	}
	if (grants_cme === '1' || grants_cme === 'true' || grants_cme === true) {
		clauses.push("s.grants_cme = 'true'");
	}
	clauses.push(ht.trainingFilter(hospital_training));
	const where = buildWhere(clauses);

	const sets = await queryAll(req, [
		`
    SELECT s.*, ${countSelect}, ${ht.trainingSelect}
    FROM seminars s ${ht.trainingJoin}
    ${where}
    ORDER BY COALESCE(s.start_date, s.created_at) DESC, s.created_at DESC
    ${pg.fetchClause}
		`,
		`
    SELECT COUNT(*) AS total FROM seminars s ${where}
		`,
	]);
	return {
		data: sets[0].map(ht.parseTraining),
		pagination: {
			page: pg.page,
			limit: pg.limit,
			total: sets[1][0].total,
		},
	};
};

// Người nội viện có liên kết tài khoản: nhập theo MNV / thêm theo khoa chỉ lưu họ tên, MNV, khoa
// ⇒ trường để trống lấy theo hồ sơ cán bộ (như đăng ký công khai — seminarPublicService.register),
// đơn vị công tác = cơ sở (Cài đặt → Tín chỉ CME). Giá trị đã ghi trên dòng luôn được giữ.
const withStaffProfile = (p, facilityName) => {
	if (!p.user_id) return p;
	const blank = (v) => v == null || String(v).trim() === '';
	const pick = (own, fallback) => (blank(own) ? (fallback ?? own) : own);
	const gender = pick(p.gender, p.user_gender);
	return {
		...p,
		// Cột "Ông/Bà" (varchar 10) — suy từ giới tính như giấy chứng nhận (prefixOf); trình độ
		// nằm ở TĐCM, không đưa mã trình độ vào đây (vd "CN Dinh dưỡng" quá 10 ký tự ⇒ lưu form lỗi)
		title_prefix: pick(
			p.title_prefix,
			gender === 'male' ? 'Ông' : gender === 'female' ? 'Bà' : null,
		),
		dob: p.dob ?? (p.dob_text ? null : p.user_dob),
		gender,
		organization: pick(p.organization, p.source === 'internal' ? facilityName : null),
		qualification_raw: pick(p.qualification_raw, p.user_qualification),
		phone: pick(p.phone, p.user_phone),
		email: pick(p.email, realEmail(p.user_email) ?? realEmail(p.user_person_email)),
	};
};

const getById = async (id) => {
	const pool = await getPool();
	const sets = await queryAll(pool.request().input('id', sql.VarChar(20), id), [
		`
      SELECT s.*, ${countSelect}, ${ht.trainingSelect}, pf.name AS professional_field_name
      FROM seminars s ${ht.trainingJoin}
      LEFT JOIN professional_fields pf ON pf.id = s.professional_field_id
      WHERE s.id = @id
		`,
		`
      SELECT p.*,
             u.full_name  AS user_full_name,
             u.staff_number AS user_staff_number,
             d.name       AS user_department_name,
             u.date_of_birth AS user_dob,
             -- Bảng users thường thiếu giới tính / SĐT ⇒ lấy thêm ở hồ sơ người (persons)
             COALESCE(u.gender, pe.gender) AS user_gender,
             COALESCE(NULLIF(TRIM(u.phone_number), ''), pe.phone) AS user_phone,
             u.email      AS user_email,
             pe.email     AS user_person_email,
             q.name       AS user_qualification,
             -- Giờ tín chỉ sẽ ghi khi cấp nếu chưa nhập tay (Phụ lục I, cme/cmeConversion.js)
             ${SEMINAR_CREDITS_SQL} AS cme_credits_auto,
             -- Phạm vi hành nghề: nhân viên đã khai lĩnh vực ở hồ sơ CCHN mà không có lĩnh vực
             -- của hội nghị ⇒ cảnh báo (TT 32/2023 — cập nhật kiến thức phù hợp phạm vi hành nghề)
             (s.professional_field_id IS NOT NULL AND p.user_id IS NOT NULL
               AND EXISTS (SELECT 1 FROM staff_license_fields lf WHERE lf.user_id = p.user_id)
               AND NOT EXISTS (SELECT 1 FROM staff_license_fields lf
                               WHERE lf.user_id = p.user_id AND lf.field_id = s.professional_field_id)) AS field_mismatch
      FROM seminar_participants p
      JOIN seminars s ON s.id = p.seminar_id
      LEFT JOIN users u ON u.id = p.user_id
      LEFT JOIN departments d ON d.id = u.department_id
      LEFT JOIN qualifications q ON q.id = u.qualification_id
      LEFT JOIN persons pe ON pe.id = u.person_id
      WHERE p.seminar_id = @id
      ORDER BY
        CASE p.participation_type WHEN 'chair' THEN 0 WHEN 'speaker' THEN 1
             WHEN 'organizer' THEN 2 WHEN 'attendee' THEN 3 ELSE 4 END,
        p.cme_seq, p.full_name
		`,
		`SELECT ${seminarTests.TEST_COLS} FROM seminar_tests t WHERE t.seminar_id = @id ${seminarTests.ORDER}`,
		`
      SELECT ${seminarTests.SUBMISSION_COLS}
      FROM seminar_test_submissions r JOIN seminar_tests t ON t.id = r.test_id
      WHERE t.seminar_id = @id
		`,
	]);
	const seminar = sets[0][0] && ht.parseTraining(sets[0][0]);
	if (!seminar) return null;
	// Các lần tải độc lập (trên pool) chạy song song: cài đặt cơ sở, phương thức điểm danh theo
	// loại hội nghị, văn bản liên quan
	const [facility, methods, documents] = await Promise.all([
		require('../cme/cmeFacility').facilityInfo(),
		attendanceMethods.forSeminarType(seminar.event_type),
		seminarDocuments.list(id),
	]);
	// Lĩnh vực của hội nghị ngoài phạm vi chuyên môn cơ sở được phê duyệt (Cài đặt → Tín chỉ CME)
	const approved = facility.approvedFields;
	seminar.field_out_of_scope =
		!!seminar.professional_field_id &&
		approved.length > 0 &&
		!approved.includes(seminar.professional_field_id);
	// Đề kiểm tra + bài làm (nhiều đề / hội nghị) — participants[].test_results theo đề
	const results = new Map();
	for (const r of sets[3]) {
		if (!results.has(r.participant_id)) results.set(r.participant_id, []);
		results.get(r.participant_id).push(r);
	}
	seminar.tests = sets[2];
	// Phương thức điểm danh dùng được theo loại hội nghị (utils/attendanceMethods) — ẩn nút quét vé...
	seminar.checkin_methods = attendanceMethods.publicSeminar(methods);
	seminar.participants = sets[1].map((p) => ({
		...withStaffProfile(p, facility.name),
		test_results: results.get(p.id) ?? [],
	}));
	// Văn bản liên quan (số, ngày ban hành, file) — tab "Văn bản"
	seminar.documents = documents;
	return seminar;
};

// ─── Chuẩn hóa payload ───────────────────────────────────────────────────────
const normalizeType = (t) => (EVENT_TYPES.includes(t) ? t : 'other');
const normalizeScope = (s) => (SCOPES.includes(s) ? s : 'external');
const yearOf = (data) => {
	if (data.event_year) return parseInt(data.event_year, 10) || null;
	const d = data.start_date || data.date_text;
	const m = d && String(d).match(/(20\d{2})/);
	return m ? parseInt(m[1], 10) : null;
};

// Giờ 'HH:mm' của hội nghị. Đề kiểm tra (nhiều đề / hội nghị) sửa qua seminarTestService.
const TIME_FIELDS = {
	start_time: 'Giờ bắt đầu',
	end_time: 'Giờ kết thúc',
};

// Ghi sự kiện mới (INSERT + khoa bắt buộc trong 1 giao dịch) rồi phát sự kiện cập nhật; trả id.
// Nhập Excel hàng loạt gọi thẳng hàm này — không cần đọc lại chi tiết từng sự kiện.
const insertSeminar = async (input, actorId) => {
	const data = ht.applyLessonCredits(input);
	const newId = randomId('SEM', 17);
	await withActorTransaction(actorId, async (tx) => {
		await tx
			.request()
			.input('new_id', sql.VarChar(20), newId)
			.input('public_token', sql.VarChar(32), randomHex32())
			.input('actor_id', sql.VarChar(20), actorId)
			.input('title', sql.NVarChar(500), data.title)
			.input('event_type', sql.VarChar(30), normalizeType(data.event_type))
			.input('event_type_raw', sql.NVarChar(100), data.event_type_raw || null)
			.input('scope', sql.VarChar(20), normalizeScope(data.scope))
			.input('location', sql.NVarChar(255), data.location || null)
			.input('start_date', sql.Date, data.start_date || null)
			.input('end_date', sql.Date, data.end_date || null)
			.input(
				'start_time',
				sql.VarChar(5),
				normalizeTime(data.start_time, TIME_FIELDS.start_time) ?? null,
			)
			.input('end_time', sql.VarChar(5), normalizeTime(data.end_time, TIME_FIELDS.end_time) ?? null)
			.input('date_text', sql.NVarChar(100), data.date_text || null)
			.input('event_year', sql.Int, yearOf(data))
			.input('host_chair', sql.NVarChar(255), data.host_chair || null)
			.input('speakers', sql.NVarChar(sql.MAX), data.speakers || null)
			.input('permit_doc_no', sql.NVarChar(255), data.permit_doc_no || null)
			.input('co_organizers', sql.NVarChar(500), data.co_organizers || null)
			.input('grants_cme', sql.Bit, data.grants_cme ? 1 : 0)
			.input('cme_default_credits', sql.Decimal(4, 1), data.cme_default_credits ?? null)
			.input('coordinator', sql.NVarChar(100), data.coordinator || null)
			.input('notes', sql.NVarChar(sql.MAX), data.notes || null)
			.input('manual_participant_count', sql.Int, data.manual_participant_count ?? null)
			.input('manual_internal_count', sql.Int, data.manual_internal_count ?? null)
			.input('manual_external_count', sql.Int, data.manual_external_count ?? null)
			.input('manual_foreign_count', sql.Int, data.manual_foreign_count ?? null)
			.input('manual_cme_count', sql.Int, data.manual_cme_count ?? null)
			.input('organizer_department_id', sql.VarChar(20), data.organizer_department_id || null)
			.input('topic_id', sql.VarChar(20), data.topic_id || null)
			.input('lesson_hours', sql.Decimal(4, 1), data.lesson_hours ?? null)
			.input('session_count', sql.Decimal(3, 1), blankNull(data.session_count))
			.input('professional_field_id', sql.VarChar(20), data.professional_field_id || null).query(`
      INSERT INTO seminars
        (id, title, event_type, event_type_raw, scope, location, start_date, end_date,
         start_time, end_time, date_text, event_year, host_chair, speakers, permit_doc_no, co_organizers,
         grants_cme, cme_default_credits, coordinator, notes,
         manual_participant_count, manual_internal_count, manual_external_count,
         manual_foreign_count, manual_cme_count, organizer_department_id, topic_id, lesson_hours,
         session_count, professional_field_id, public_token, created_by)
      VALUES
        (@new_id, @title, @event_type, @event_type_raw, @scope, @location, @start_date, @end_date,
         @start_time, @end_time, @date_text, @event_year, @host_chair, @speakers, @permit_doc_no, @co_organizers,
         @grants_cme, @cme_default_credits, @coordinator, @notes,
         @manual_participant_count, @manual_internal_count, @manual_external_count,
         @manual_foreign_count, @manual_cme_count, @organizer_department_id, @topic_id, @lesson_hours,
         @session_count, @professional_field_id, @public_token, @actor_id)
    `);
		await ht.setRequiredDepartments(tx, newId, data.required_department_ids);
	});
	broadcast('update', { entity: 'seminar' });
	return newId;
};

const create = async (input, actorId) => getById(await insertSeminar(input, actorId));

const blankNull = (v) => (v === '' || v === undefined ? null : v);

const FIELD_TYPES = {
	title: sql.NVarChar(500),
	event_type_raw: sql.NVarChar(100),
	location: sql.NVarChar(255),
	start_date: sql.Date,
	end_date: sql.Date,
	date_text: sql.NVarChar(100),
	host_chair: sql.NVarChar(255),
	speakers: sql.NVarChar(sql.MAX),
	permit_doc_no: sql.NVarChar(255),
	co_organizers: sql.NVarChar(500),
	cme_default_credits: sql.Decimal(4, 1),
	coordinator: sql.NVarChar(100),
	notes: sql.NVarChar(sql.MAX),
	manual_participant_count: sql.Int,
	manual_internal_count: sql.Int,
	manual_external_count: sql.Int,
	manual_foreign_count: sql.Int,
	manual_cme_count: sql.Int,
	session_count: sql.Decimal(3, 1),
	professional_field_id: sql.VarChar(20),
	...ht.TRAINING_FIELD_TYPES,
};

const update = async (id, payload, actorId) => {
	const data = ht.applyLessonCredits(payload);
	const sets = [`updated_at = ${nowSql}`, 'updated_by = @actor_id'];
	// Gom tham số trước (chuẩn hoá giờ có thể ném 400), rồi ghi thông tin + khoa bắt buộc
	// trong CÙNG 1 giao dịch: trước đây 2 giao dịch riêng ⇒ lỗi ở bước khoa thì thông tin
	// đã lưu, danh sách khoa vẫn cũ (lưu dở).
	/** @type {[string, any, any][]} */
	const params = [
		['id', sql.VarChar(20), id],
		['actor_id', sql.VarChar(20), actorId],
	];
	const input = (/** @type {string} */ name, /** @type {any} */ type, /** @type {any} */ value) =>
		params.push([name, type, value]);

	for (const [key, type] of Object.entries(FIELD_TYPES)) {
		if (data[key] !== undefined) {
			sets.push(`${key} = @${key}`);
			input(key, type, data[key] === '' ? null : data[key]);
		}
	}
	const times = {};
	for (const [key, label] of Object.entries(TIME_FIELDS)) {
		times[key] = normalizeTime(data[key], label);
		if (times[key] !== undefined) {
			sets.push(`${key} = @${key}`);
			input(key, sql.VarChar(5), times[key]);
		}
	}
	if (data.agenda !== undefined) {
		sets.push('agenda = @agenda');
		input('agenda', sql.NVarChar(sql.MAX), normalizeAgenda(data.agenda));
	}
	if (data.event_type !== undefined) {
		sets.push('event_type = @event_type');
		input('event_type', sql.VarChar(30), normalizeType(data.event_type));
	}
	if (data.scope !== undefined) {
		sets.push('scope = @scope');
		input('scope', sql.VarChar(20), normalizeScope(data.scope));
	}
	if (data.grants_cme !== undefined) {
		sets.push('grants_cme = @grants_cme');
		input('grants_cme', sql.Bit, data.grants_cme ? 1 : 0);
	}
	if (data.event_year !== undefined || data.start_date !== undefined) {
		sets.push('event_year = @event_year');
		input('event_year', sql.Int, yearOf(data));
	}

	await withActorTransaction(actorId, async (tx) => {
		const upd = tx.request();
		for (const [name, type, value] of params) upd.input(name, type, value);
		await upd.query(`UPDATE seminars SET ${sets.join(', ')} WHERE id = @id`);
		if (Array.isArray(data.required_department_ids))
			await ht.setRequiredDepartments(tx, id, data.required_department_ids);
	});
	broadcast('update', { entity: 'seminar' });
	return getById(id);
};

// Chặn xóa khi còn người đã được cấp số CME (tránh mất số trong sổ năm).
// Kiểm tra và DELETE trong cùng giao dịch, khoá các dòng người tham dự trước (FOR UPDATE,
// cùng thứ tự id với issueCme): lượt cấp số đang chạy phải xong rồi mới đếm, nên số vừa cấp
// không bị ON DELETE CASCADE xoá mất cùng sự kiện (H042).
const remove = async (id, actorId) => {
	const docFiles = await withActorTransaction(actorId, async (tx) => {
		await tx
			.request()
			.input('id', sql.VarChar(20), id)
			.query(`SELECT id FROM seminar_participants WHERE seminar_id = @id ORDER BY id FOR UPDATE`);
		const check = await tx
			.request()
			.input('id', sql.VarChar(20), id)
			.query(
				`SELECT COUNT(*) AS n FROM seminar_participants WHERE seminar_id = @id AND cme_seq IS NOT NULL`,
			);
		const n = Number(check.recordset[0].n);
		if (n > 0) {
			throw httpError(
				409,
				`Không thể xóa: đã có ${n} người được cấp số CME trong sự kiện này. Hãy thu hồi số CME trước.`,
			);
		}
		const files = await seminarDocuments.fileIdsOf(tx, id);
		await tx
			.request()
			.input('id', sql.VarChar(20), id)
			.input('actor_id', sql.VarChar(20), actorId)
			.query(
				`DELETE FROM seminars WHERE id = @id
           AND NOT EXISTS (SELECT 1 FROM seminar_participants
                           WHERE seminar_id = @id AND cme_seq IS NOT NULL)`,
			);
		return files;
	});
	// File văn bản liên quan (dòng seminar_documents đã xoá theo sự kiện — ON DELETE CASCADE)
	for (const fid of docFiles) await trainingFileService.softDelete(fid, actorId).catch(() => {});
	// Ảnh bài test của sự kiện (uploads/seminars/<id>/)
	if (SAFE_ID.test(id))
		fs.rm(path.join(UPLOADS_ROOT, 'seminars', id), { recursive: true, force: true }, () => {});
	broadcast('update', { entity: 'seminar' });
};

module.exports = {
	getAll,
	getById,
	withStaffProfile,
	insertSeminar,
	create,
	update,
	remove,
	statsHosted,
	statsCme,
	cmeRegister,
	updateRegisterSeq,
};
