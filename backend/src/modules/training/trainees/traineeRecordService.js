const { getPool, sql, queryAll, nowSql, withActorTransaction } = require('../../../config/db');
const { removeUploadedFile } = require('../../../utils/uploadPaths');
const { broadcast } = require('../../events/eventService');
const { httpError } = require('../../../utils/httpError');
const trainingFileService = require('../trainingFileService');
const traineeService = require('./traineeService');
const gradebookService = require('../courses/gradebookService');
const { SESSION_IN_PROGRAM_SQL } = require('../courses/sessionScope');
const { TRAINEE_OF_USER_SQL } = require('./traineeOfUser');
const docCheckService = require('../registration/docCheck/docCheckService');
const docCheckWorker = require('../registration/docCheck/docCheckWorker');
const logger = require('../../../config/logger');
const mailService = require('../../notifications/mailService');
const mailQueue = require('../../notifications/mailQueue');
const rejectionLetters = require('../../notifications/rejectionLetters');
const trainingCenter = require('../trainingCenter');
const { labelOf } = require('../registration/registrationFileKinds');

// ─── Hồ sơ học viên đầy đủ (giai đoạn 3, docs/ke-hoach-nang-cap-dao-tao.md) ─────
// Chỉ đọc: điểm danh, kết quả & điểm, hồ sơ PDF của học viên.
// Ghi: duyệt file học viên tự nộp; học viên tự nộp file ở cổng /me (status 'pending').

const { DOC_STATE_SQL } = require('./traineeDocumentSql');
const { PROFILE_DOC_TYPE, assertPdf } = require('./traineeProfilePdf');

const assertTrainee = async (pool, traineeId) => {
	const t = (
		await pool
			.request()
			.input('id', sql.VarChar(20), traineeId)
			.query('SELECT id, user_id, full_name FROM trainees WHERE id = @id')
	).recordset[0];
	if (!t) throw httpError(404, 'Không tìm thấy học viên.');
	return t;
};

// ─── Hồ sơ PDF ─────────────────────────────────────────────────────────────
// Mỗi học viên nộp 1 file PDF đầy đủ thông tin. state: done | pending | missing
// (xem traineeDocumentSql.js). File cũ nộp theo loại giấy tờ vẫn liệt kê kèm tên loại.
const documentChecklist = async (traineeId) => {
	const pool = await getPool();
	await assertTrainee(pool, traineeId);
	const sets = await queryAll(pool.request().input('trainee_id', sql.VarChar(20), traineeId), [
		`SELECT ${DOC_STATE_SQL('t')} AS state FROM (SELECT @trainee_id AS id) t`,
		`
    SELECT d.id, d.doc_type, dt.name AS doc_type_name, d.status, d.review_note, d.created_at, d.reviewed_at,
           ru.full_name AS reviewed_by_name, f.file_name, f.file_url, f.mime_type, f.file_size
    FROM trainee_documents d
    JOIN training_files f ON f.id = d.file_id AND f.is_deleted = 'false'
    LEFT JOIN trainee_document_types dt ON dt.id = d.doc_type
    LEFT JOIN users ru ON ru.id = d.reviewed_by
    WHERE d.trainee_id = @trainee_id
    ORDER BY d.created_at DESC
		`,
	]);
	const [[head], docs] = sets;
	return {
		state: head?.state ?? 'missing',
		documents: docs.map((d) => ({
			...d,
			// Chỉ ghi tên loại cho file cũ (trước khi gộp 1 file PDF)
			doc_type_name: d.doc_type === PROFILE_DOC_TYPE ? null : d.doc_type_name,
		})),
	};
};

const REVIEWED_LABEL = { approved: 'duyệt', rejected: 'từ chối' };

// Cán bộ duyệt / từ chối file học viên tự nộp. Chỉ xử lý được file còn 'pending' — điều kiện
// nằm ngay trong câu UPDATE: 2 cán bộ cùng mở màn hình thì người bấm sau (màn hình cũ) không
// ghi đè được quyết định của người trước (409, không ghi gì).
const reviewDocument = async (docId, status, note, actorId) => {
	if (!['approved', 'rejected'].includes(status)) throw httpError(400, 'Trạng thái không hợp lệ.');
	const pool = await getPool();
	const r = await pool
		.request()
		.input('id', sql.VarChar(20), docId)
		.input('status', sql.VarChar(10), status)
		.input('note', sql.NVarChar(255), note || null)
		.input('actor_id', sql.VarChar(20), actorId)
		.query(
			`UPDATE trainee_documents SET status = @status, review_note = @note, reviewed_at = ${nowSql}, reviewed_by = @actor_id
			 WHERE id = @id AND status = 'pending'`,
		);
	if (!r.rowsAffected[0]) {
		const cur = (
			await pool
				.request()
				.input('id', sql.VarChar(20), docId)
				.query('SELECT status FROM trainee_documents WHERE id = @id')
		).recordset[0];
		if (!cur) throw httpError(404, 'Không tìm thấy hồ sơ.');
		const done = REVIEWED_LABEL[cur.status];
		throw httpError(
			409,
			done
				? `Hồ sơ này đã được ${done} trước đó (có thể do cán bộ khác) — tải lại trang để xem kết quả mới nhất.`
				: 'Hồ sơ này không còn ở trạng thái chờ duyệt — tải lại trang để xem kết quả mới nhất.',
		);
	}
	broadcast('update', { entity: 'trainee_document' });
	if (status === 'rejected') notifyDocumentRejected(docId, note);
};

// Giấy tờ bị từ chối ⇒ thư "Yêu cầu nộp lại giấy tờ" (rejectionLetters.js) tới email học viên
// (không có thì email đã xác minh lúc đăng ký). Giấy tờ thuộc đơn đăng ký khóa (cổng công khai)
// ⇒ in tên khóa + mã đăng ký, nộp lại ở trang Theo dõi đơn đăng ký; giấy tờ nộp ở cổng học viên
// ⇒ nộp lại ở Hồ sơ cá nhân. Chạy nền — gửi lỗi không làm hỏng lượt duyệt đã ghi.
const DOC_MAIL_SQL = `
  SELECT t.full_name, t.user_id, COALESCE(NULLIF(t.email, ''), cr.verified_email) AS email,
         dt.name AS doc_type_name, crf.kind, c.name AS course_name, cr.registration_code
  FROM trainee_documents d
  JOIN trainees t ON t.id = d.trainee_id
  LEFT JOIN trainee_document_types dt ON dt.id = d.doc_type
  LEFT JOIN course_registration_files crf ON crf.trainee_document_id = d.id
  LEFT JOIN course_enrollments e ON e.id = crf.enrollment_id
  LEFT JOIN courses c ON c.id = e.course_id
  LEFT JOIN course_registrations cr ON cr.enrollment_id = e.id
  WHERE d.id = @id
  ORDER BY crf.uploaded_at DESC NULLS LAST
  OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY`;

const notifyDocumentRejected = (docId, note) =>
	mailQueue.enqueue('giấy tờ bị từ chối', async () => {
		const pool = await getPool();
		const row = (await pool.request().input('id', sql.VarChar(20), docId).query(DOC_MAIL_SQL))
			.recordset[0];
		if (!row?.email) return;
		const code = row.registration_code ?? null;
		const docLabel = row.kind ? labelOf(row.kind) : row.doc_type_name || null;
		const viaRegistration = !!code;
		const portal = !viaRegistration && !!row.user_id;
		await mailService.send({
			event: 'COURSE_ENROLLMENT',
			to: row.email,
			subject: trainingCenter.subjectOf(`Yêu cầu nộp lại giấy tờ${code ? ` – mã ${code}` : ''}`),
			html: rejectionLetters.renderDocumentRejectedEmail({
				fullName: row.full_name,
				docLabel,
				courseName: viaRegistration ? row.course_name : null,
				code,
				reason: note,
				resubmitUrl: viaRegistration
					? trainingCenter.appUrl('/tra-cuu-don-dang-ky')
					: portal
						? trainingCenter.appUrl('/hoc-vien/ho-so')
						: null,
				resubmitText: portal ? 'Hồ sơ cá nhân' : 'Theo dõi đơn đăng ký',
				contact: await trainingCenter.contactOf(),
			}),
			attachments: [mailService.LOGO_ATTACHMENT],
		});
	});

// ─── Học viên tự nộp ở cổng /me ────────────────────────────────────────────
const traineeOfUser = async (pool, userId) => {
	const t = (
		await pool
			.request()
			.input('uid', sql.VarChar(20), userId)
			.query(
				'SELECT id FROM trainees WHERE user_id = @uid AND hidden_at IS NULL ORDER BY created_at DESC OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY',
			)
	).recordset[0];
	if (!t) throw httpError(404, 'Tài khoản của bạn chưa gắn với hồ sơ học viên.');
	return t.id;
};

const traineeIdOfUser = async (userId) => traineeOfUser(await getPool(), userId);

// Điểm danh / kết quả của tôi: nhận cả hồ sơ học viên của nhân viên nội viện
// (staff_user_id — xem traineeOfUser.js); ưu tiên hồ sơ gắn tài khoản học viên.
// Giấy tờ hồ sơ vẫn dùng traineeIdOfUser (chỉ tài khoản học viên).
const myTraineeId = async (userId) => {
	const pool = await getPool();
	const t = (
		await pool.request().input('uid', sql.VarChar(20), userId).query(`
      SELECT t.id FROM trainees t
      WHERE ${TRAINEE_OF_USER_SQL('t')}
      ORDER BY CASE WHEN t.user_id = @uid THEN 0 ELSE 1 END, t.created_at DESC OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY`)
	).recordset[0];
	if (!t) throw httpError(404, 'Bạn chưa có hồ sơ học viên — hãy đăng ký một khóa học.');
	return t.id;
};

// Hồ sơ học viên của chính mình — chỉ đọc (cổng /hoc-vien/ho-so). Không có hồ sơ
// (nhân viên chưa từng ghi danh) ⇒ null thay vì 404, để trang Hồ sơ ẩn khối này.
// Chỉ trả trường học viên cần đối chiếu; ghi chú nội bộ (notes) không trả.
const myProfile = async (userId) => {
	const pool = await getPool();
	return (
		(
			await pool.request().input('uid', sql.VarChar(20), userId).query(`
      SELECT t.id, t.full_name, t.dob, t.gender, t.birth_province, t.national_id,
             t.national_id_issued_date, t.national_id_issued_place, t.phone, t.email,
             t.address, t.permanent_address, t.qualification, t.graduated_school,
             t.graduated_year, t.graduated_date, t.degree_issued_date, t.workplace,
             t.position, t.avatar_url, tt.name AS trainee_type_name, d.name AS department_name
      FROM trainees t
      LEFT JOIN trainee_types tt ON tt.id = t.trainee_type_id
      LEFT JOIN departments d ON d.id = t.department_id
      WHERE ${TRAINEE_OF_USER_SQL('t')}
      ORDER BY CASE WHEN t.user_id = @uid THEN 0 ELSE 1 END, t.created_at DESC
      OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY`)
		).recordset[0] ?? null
	);
};

// Tài khoản không gắn hồ sơ học viên (nhân viên mở trang Khóa học) ⇒ null, không 404:
// trang gọi để biết có hiện thẻ giấy tờ hay không — 404 ở đây chỉ làm nhiễu log.
const myChecklist = async (userId) => {
	const pool = await getPool();
	let traineeId;
	try {
		traineeId = await traineeOfUser(pool, userId);
	} catch (err) {
		if (err.status === 404 || err.statusCode === 404) return null;
		throw err;
	}
	return documentChecklist(traineeId);
};

const addMyDocument = async (userId, file) => {
	await assertPdf(file);
	const pool = await getPool();
	const traineeId = await traineeOfUser(pool, userId);
	// File + dòng giấy tờ ghi chung 1 transaction (lỗi thì dọn cả file đã tải lên)
	const { id: newId, file_id: fileId } = await traineeService.addDocument(traineeId, file, userId, {
		status: 'pending',
	});
	// Từ đây hồ sơ ĐÃ lưu: các bước phụ phía sau lỗi cũng không được biến lượt nộp thành
	// "thất bại" — người nộp bấm thử lại sẽ tạo bản ghi trùng.
	try {
		// Tự kiểm chữ ký (docCheck/) — chỉ cảnh báo cán bộ duyệt, không chặn việc nộp
		if (await docCheckService.enqueueTraineeDocument({ fileId, traineeDocumentId: newId }))
			docCheckWorker.kick();
	} catch (err) {
		logger.warn(
			`[trainee_document] ${newId}: đã lưu nhưng chưa xếp hàng kiểm chữ ký — ${err?.message ?? err}`,
		);
	}
	return myChecklist(userId);
};

// Chỉ rút lại được file của mình đang chờ duyệt / bị từ chối
const removeMyDocument = async (userId, docId) => {
	const pool = await getPool();
	const traineeId = await traineeOfUser(pool, userId);
	const doc = (
		await pool
			.request()
			.input('id', sql.VarChar(20), docId)
			.input('trainee_id', sql.VarChar(20), traineeId)
			.query(
				"SELECT file_id FROM trainee_documents WHERE id = @id AND trainee_id = @trainee_id AND status <> 'approved'",
			)
	).recordset[0];
	if (!doc) throw httpError(404, 'Không tìm thấy hồ sơ đang chờ duyệt.');
	// Điều kiện trạng thái nằm ngay trong lệnh xóa: cán bộ duyệt xen giữa bước đọc ở trên
	// và bước này thì không xóa gì (và không đụng tới file). Xóa dòng + đánh dấu xóa file chung
	// 1 transaction (lỗi giữa chừng thì dòng vẫn còn, rút lại lần nữa được); file vật lý xóa
	// sau khi commit.
	const fileUrl = await withActorTransaction(userId, async (tx) => {
		const del = await tx
			.request()
			.input('id', sql.VarChar(20), docId)
			.input('trainee_id', sql.VarChar(20), traineeId)
			.query(
				"DELETE FROM trainee_documents WHERE id = @id AND trainee_id = @trainee_id AND status <> 'approved'",
			);
		if (!del.rowsAffected[0])
			throw httpError(409, 'Hồ sơ vừa được duyệt nên không rút lại được nữa.');
		return trainingFileService.softDelete(doc.file_id, userId, tx);
	});
	removeUploadedFile(fileUrl);
	broadcast('update', { entity: 'trainee_document' });
	return myChecklist(userId);
};

// ─── Điểm danh theo từng khóa ──────────────────────────────────────────────
const SESSION_KIND_SQL = `COALESCE(s.session_kind, CASE WHEN pl.lesson_kind = 'rotation' THEN 'practice' ELSE 'theory' END)`;

// Đơn xin phép ĐÃ DUYỆT (attendance_leave_requests) phủ buổi học s của lượt ghi danh e:
// đơn của tài khoản gắn hồ sơ học viên, trùng ngày, đúng khóa (đơn không ghi khóa thì
// áp mọi khóa), cả ngày hoặc ca giao giờ buổi học. 'absent' = nghỉ có phép, 'late' =
// muộn có phép; có cả 2 thì lấy 'absent'. Chỉ để hiển thị — không đổi attendance.status
// (chuyên cần / điều kiện thi vẫn tính như cũ).
const LEAVE_OF_SESSION_SQL = (s, e) => `(
      SELECT MIN(lr.type) FROM attendance_leave_requests lr
      JOIN trainees t_lr ON t_lr.id = ${e}.trainee_id
      WHERE lr.status = 'approved' AND lr.user_id IN (t_lr.user_id, t_lr.staff_user_id)
        AND ${s}.session_date BETWEEN lr.from_date AND lr.to_date
        AND (lr.course_id IS NULL OR lr.course_id = ${e}.course_id)
        AND (lr.shift_id IS NULL OR ${s}.start_time IS NULL OR EXISTS (
          SELECT 1 FROM work_shifts w WHERE w.id = lr.shift_id
            AND ${s}.start_time < w.end_time AND COALESCE(${s}.end_time, ${s}.start_time) > w.start_time)))`;

const attendance = async (traineeId) => {
	const pool = await getPool();
	await assertTrainee(pool, traineeId);
	const sets = await queryAll(pool.request().input('trainee_id', sql.VarChar(20), traineeId), [
		`
    SELECT e.id AS enrollment_id, c.id AS course_id, c.name AS course_name, c.training_type_id,
           tt.name AS training_type_name, c.start_date, c.end_date,
           tp.code AS program_code, tp.name AS program_name
    FROM course_enrollments e
    JOIN courses c ON c.id = e.course_id
    LEFT JOIN training_types tt ON tt.id = c.training_type_id
    LEFT JOIN training_programs tp ON tp.id = e.program_id
    WHERE e.trainee_id = @trainee_id AND e.status = 'approved'
    ORDER BY c.start_date DESC
		`,
		`
    -- Buổi đã diễn ra của chương trình đã ghi danh (kể cả buổi chưa điểm danh người này)
    SELECT e.id AS enrollment_id, s.id AS session_id, s.session_date, s.start_time, s.end_time,
           pl.title AS lesson_title, ${SESSION_KIND_SQL} AS kind, a.status, a.method, a.note,
           ${LEAVE_OF_SESSION_SQL('s', 'e')} AS leave_type
    FROM course_enrollments e
    JOIN class_sessions s ON s.course_id = e.course_id
    LEFT JOIN program_lessons pl ON pl.id = s.subject_id
    LEFT JOIN attendance a ON a.session_id = s.id AND a.enrollment_id = e.id
    WHERE e.trainee_id = @trainee_id AND e.status = 'approved'
      AND s.session_date <= CAST(${nowSql} AS DATE) AND ${SESSION_IN_PROGRAM_SQL('s', 'e')}
    ORDER BY s.session_date DESC, s.start_time DESC
		`,
		`
    -- GPHN: theo lượt khoa
    SELECT r.enrollment_id, r.id, r.seq, r.round_title, r.department_name, r.start_date, r.end_date,
           r.mentor_name, r.result, r.attempt_no
    FROM enrollment_rotations r
    JOIN course_enrollments e ON e.id = r.enrollment_id
    WHERE e.trainee_id = @trainee_id
    ORDER BY r.enrollment_id, r.seq, r.attempt_no
		`,
	]);
	const [courses, sessions, rotations] = sets;
	return courses.map((c) => {
		const own = sessions.filter((s) => s.enrollment_id === c.enrollment_id);
		const sum = (kind) => {
			const list = own.filter((s) => s.kind === kind);
			return {
				total: list.length,
				present: list.filter((s) => s.status === 'present').length,
				late: list.filter((s) => s.status === 'late').length,
				absent: list.filter((s) => s.status === 'absent').length,
				// Trong số vắng: có đơn nghỉ đã duyệt
				excused: list.filter((s) => s.status === 'absent' && s.leave_type === 'absent').length,
				unmarked: list.filter((s) => !s.status).length,
			};
		};
		return {
			...c,
			theory: sum('theory'),
			practice: sum('practice'),
			sessions: own,
			rotations: rotations.filter((x) => x.enrollment_id === c.enrollment_id),
		};
	});
};

// ─── Kết quả & điểm (mọi khóa, kèm lịch sử thi lại) ─────────────────────────
const grades = async (traineeId) => {
	const pool = await getPool();
	await assertTrainee(pool, traineeId);
	const sets = await queryAll(pool.request().input('trainee_id', sql.VarChar(20), traineeId), [
		`
    SELECT e.id AS enrollment_id, e.course_id, c.name AS course_name, c.training_type_id,
           tt.name AS training_type_name, c.start_date, c.end_date,
           cert.id AS certificate_id, cert.cert_no, cert.issue_date, cert.expiry_date, cert.status AS certificate_status,
           tp.code AS program_code, tp.name AS program_name
    FROM course_enrollments e
    JOIN courses c ON c.id = e.course_id
    LEFT JOIN training_types tt ON tt.id = c.training_type_id
    LEFT JOIN training_programs tp ON tp.id = e.program_id
    LEFT JOIN certificates cert ON cert.enrollment_id = e.id
    WHERE e.trainee_id = @trainee_id AND e.status = 'approved'
    ORDER BY c.start_date DESC
		`,
		`
    -- Điểm cũ TX/GK/CK hoặc theo bài (subject_id) — để xem lại dữ liệu trước giai đoạn 4
    SELECT g.enrollment_id, g.subject_id, pl.title AS subject_name, g.regular_score, g.midterm_score,
           g.final_score, g.score, g.result, g.classification
    FROM grades g
    JOIN course_enrollments e ON e.id = g.enrollment_id
    LEFT JOIN program_lessons pl ON pl.id = g.subject_id
    WHERE e.trainee_id = @trainee_id AND (g.subject_id IS NOT NULL OR g.regular_score IS NOT NULL
          OR g.midterm_score IS NOT NULL OR g.final_score IS NOT NULL)
		`,
		`
    SELECT h.enrollment_id, h.part, h.attempt_no, h.score, h.flag, h.source, h.changed_at
    FROM grade_history h
    JOIN course_enrollments e ON e.id = h.enrollment_id
    WHERE e.trainee_id = @trainee_id AND h.source IN ('manual', 'exam', 'import')
    ORDER BY h.changed_at
		`,
		`
    -- Đủ cột như bảng vòng ở tab Điểm danh (RotationTable) — thiếu thì Thời gian / Người hướng dẫn hiện "—"
    SELECT r.enrollment_id, r.id, r.seq, r.round_title, r.department_name, r.start_date, r.end_date,
           r.mentor_name, r.result, r.attempt_no
    FROM enrollment_rotations r JOIN course_enrollments e ON e.id = r.enrollment_id
    WHERE e.trainee_id = @trainee_id
    ORDER BY r.enrollment_id, r.seq, r.attempt_no
		`,
	]);
	const [courses, legacy, history, rotations] = sets;

	// Kết quả 2 phần tính cùng hàm với bảng điểm của khóa (gradeRules.evaluate)
	const out = [];
	for (const c of courses) {
		const book = await gradebookService.getGradebook(c.course_id);
		const row = book.rows.find((x) => x.enrollment_id === c.enrollment_id) || null;
		// Mỗi lần thi: lấy điểm cuối cùng ghi cho (phần, lần thi)
		const attempts = {};
		for (const h of history.filter((x) => x.enrollment_id === c.enrollment_id)) {
			attempts[`${h.part}:${h.attempt_no}`] = h;
		}
		out.push({
			...c,
			grade: row && {
				theory_score: row.theory_score,
				practice_score: row.practice_score,
				theory_flag: row.theory_flag,
				practice_flag: row.practice_flag,
				theory_attempt: row.theory_attempt,
				practice_attempt: row.practice_attempt,
				attendance: row.attendance,
				locked_at: row.locked_at,
				note: row.note,
				computed: row.computed,
			},
			attempts: Object.values(attempts),
			legacy: legacy.filter((g) => g.enrollment_id === c.enrollment_id),
			rotations: rotations.filter((x) => x.enrollment_id === c.enrollment_id),
		});
	}
	return out;
};

module.exports = {
	documentChecklist,
	reviewDocument,
	traineeIdOfUser,
	myTraineeId,
	myProfile,
	myChecklist,
	addMyDocument,
	removeMyDocument,
	attendance,
	grades,
};
