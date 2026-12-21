const {
	getPool,
	sql,
	jsonValues,
	updateReturning,
	vnTodaySql,
	nowSql,
	withTransaction,
	lockResource,
	queryBatch,
} = require('../../../config/db');
const { broadcast } = require('../../events/eventService');
const mailService = require('../../notifications/mailService');
const mailQueue = require('../../notifications/mailQueue');
const notificationService = require('../../notifications/notificationService');
const { httpError } = require('../../../utils/httpError');
const logger = require('../../../config/logger');
const systemSettingService = require('../../settings/systemSettingService');
const holidaySync = require('../../settings/holidaySync');
const { suggestClassDates } = require('../../../utils/classDates');
const { genCourseProgramId } = require('../../../utils/idGenerator');
const { constraintName } = require('../../../utils/dbErrors');
const { removeUploadedFile } = require('../../../utils/uploadPaths');
const classZaloGroupService = require('./classZaloGroupService');
const enrollmentEventService = require('./enrollmentEventService');
// require muộn — admissionEmail.js dùng CLASS_JOIN_SQL / APPLIES_SQL của file này (vòng require).
// Giữ thân hàm dạng khối: `() => require(...)` thì check.js deps không coi là require muộn.
const admissionEmail = () => {
	return require('./admissionEmail');
};
// Cấp tài khoản cho người vừa vào lớp, trước khi dựng thư trúng tuyển (thư ghi thông tin
// đăng nhập). Require muộn cùng lý do trên (traineeAccountService dùng CLASS_JOIN_SQL).
const grantForEnrollments = (ids, actorId) =>
	require('../trainees/traineeAccountService').grantForEnrollments(ids, actorId);

// Khóa ĐTLT / CTCV: mỗi chương trình của khóa là 1 LỚP (dòng course_programs) —
// xem migration 2026-11-26_course_classes.
//   - Đủ sĩ số tối thiểu (training_programs.min_capacity) ⇒ BÁO cán bộ; cán bộ
//     bấm "Mở lớp" (course_programs.opened_at). Lớp chưa mở thì chưa xếp lịch.
//     Không có hạn đăng ký: lớp cứ chờ tới khi đủ.
//   - Sĩ số tối đa (max_capacity, không đặt = không giới hạn): lớp đầy thì
//     NỘI VIỆN (trainees.staff_user_id) duyệt thêm = vào DANH SÁCH CHỜ ĐỢT SAU
//     ('waitlisted'); NGOẠI VIỆN bị chặn "Lớp đã đủ sĩ số" (cả form đăng ký công khai).
//     Lớp có người rút ⇒ người chờ CỦA CHÍNH KHÓA được gọi vào. Không tự chuyển sang
//     khóa khác: đợt mới cùng chương trình gợi ý danh sách "Người chờ từ đợt trước",
//     cán bộ chọn rồi bấm chuyển (waitlistTransferService).
//   - Cán bộ bấm "Mở thêm lớp" (addClass) lúc nào cũng được (vd tách 1 chương trình thành
//     nhiều lớp học lịch khác nhau): thêm 1 dòng course_programs cùng chương trình, class_no
//     kế tiếp, kéo người chờ của khóa (nếu có) vào; còn lại cán bộ tự chuyển học viên sang
//     (moveToClass).
//     Học viên gắn lớp qua course_enrollments.class_id, buổi học qua class_sessions.class_id
//     (NULL = lớp 1 / buổi chung) — migration 2027-02-03_mo_them_lop_trong_khoa.
const { CLASS_TYPES } = require('./classTypes');
const { vnDateKey } = require('../../../utils/dbTime');
const VN_TODAY = vnTodaySql;

const appliesTo = (c) => !!c && CLASS_TYPES.includes(c.training_type_id) && !c.is_rolling;
const APPLIES_SQL = (c) =>
	`(${c}.training_type_id IN (${CLASS_TYPES.map((t) => `'${t}'`).join(', ')}) AND ${c}.is_rolling = 'false')`;
// Lớp đã khai giảng chưa: theo ngày của lớp, lớp chưa đặt ngày thì theo ngày khóa — trừ lớp
// mở thêm (class_no > 1): chưa đặt ngày là chưa khai giảng, dù khóa đã bắt đầu.
const NOT_STARTED_SQL = (cp, c) => {
	const start = `COALESCE(${cp}.start_date, CASE WHEN ${cp}.class_no = 1 THEN ${c}.start_date END)`;
	return `(${start} IS NULL OR ${start} > ${VN_TODAY})`;
};
// Hồ sơ `e` thuộc lớp `cp` (1 dòng course_programs): class_id trỏ đúng lớp, hoặc chưa gắn
// lớp (NULL) = lớp 1 của chương trình.
// Viết bằng CASE để không ra NULL (dùng được với NOT).
const IN_CLASS_SQL = (e, cp) =>
	`(CASE WHEN ${e}.class_id IS NULL THEN ${cp}.class_no = 1 ELSE ${e}.class_id = ${cp}.id END)`;
// Lớp `cp` của hồ sơ `e` (JOIN course_programs): đúng 1 dòng cho mỗi hồ sơ có chương trình.
const CLASS_JOIN_SQL = (cp, e) =>
	`${cp}.course_id = ${e}.course_id AND ${cp}.program_id = ${e}.program_id AND ${IN_CLASS_SQL(e, cp)}`;
// Số lớp (1, 2…) của hồ sơ `e` đã duyệt — chỉ khi chương trình có từ 2 lớp trong khóa (mở
// thêm lớp); chỉ 1 lớp / chưa duyệt ⇒ NULL, giao diện không ghi "Lớp 1" thừa.
const CLASS_NO_SQL = (e) => `(SELECT cp_n.class_no FROM course_programs cp_n
    WHERE ${CLASS_JOIN_SQL('cp_n', e)} AND ${e}.status = 'approved'
      AND EXISTS (SELECT 1 FROM course_programs cp_m
                  WHERE cp_m.course_id = ${e}.course_id AND cp_m.program_id = ${e}.program_id AND cp_m.class_no > 1))`;
/** class_id ghi vào hồ sơ khi xếp vào lớp k: lớp 1 ghi NULL. */
const classIdOf = (k) => (k.class_no > 1 ? k.class_id : null);
/** Tên lớp: "ĐD01" / "ĐD01 · Lớp 2" (chương trình chỉ có 1 lớp thì không ghi số). */
const classLabel = (k) =>
	`${k.program_code ?? k.program_name}${k.class_count > 1 ? ` · Lớp ${k.class_no}` : ''}`;

// Vị trí trong danh sách chờ của chương trình (1 = đầu hàng), tính trên mọi khóa.
const WAITLIST_POSITION_SQL = (e) => `(SELECT COUNT(*) FROM course_enrollments w
    JOIN courses wc ON wc.id = w.course_id
    WHERE w.status = 'waitlisted' AND w.program_id = ${e}.program_id AND ${APPLIES_SQL('wc')}
      AND (w.decided_at < ${e}.decided_at OR (w.decided_at = ${e}.decided_at AND w.id <= ${e}.id)))`;

// Sĩ số từng lớp (chương trình) của khóa — dùng cho tab Học viên lẫn các kiểm tra bên dưới.
// class_waiting: cả danh sách chờ của chương trình (mọi khóa).
// class_course_waiting: người chờ của chương trình trong CHÍNH khóa (mở thêm lớp sẽ nhận).
const CLASS_COLUMNS = `cp.id AS class_id, cp.class_no,
       (SELECT COUNT(*) FROM course_programs cn
         WHERE cn.course_id = cp.course_id AND cn.program_id = cp.program_id) AS class_count,
       COALESCE(tp.min_capacity, 1) AS class_min,
       tp.max_capacity AS class_max,
       cp.opened_at AS class_opened_at,
       cp.start_date AS class_start, cp.end_date AS class_end,
       (SELECT COUNT(*) FROM course_enrollments ce
         WHERE ce.course_id = c.id AND ce.program_id = cp.program_id AND ce.status = 'approved'
           AND ${IN_CLASS_SQL('ce', 'cp')}) AS class_approved,
       (SELECT COUNT(*) FROM course_enrollments w JOIN courses wc ON wc.id = w.course_id
         WHERE w.program_id = cp.program_id AND w.status = 'waitlisted' AND ${APPLIES_SQL('wc')}) AS class_waiting,
       (SELECT COUNT(*) FROM course_enrollments w
         WHERE w.course_id = c.id AND w.program_id = cp.program_id AND w.status = 'waitlisted') AS class_course_waiting,
       CASE WHEN ${APPLIES_SQL('c')} THEN 1 ELSE 0 END AS class_rule`;

// Như CLASS_COLUMNS nhưng gộp mọi lớp của chương trình — dùng với dòng lớp 1 (cp.class_no = 1)
// ở cổng đăng ký: sĩ số tối đa = tổng các lớp, đã duyệt = cả chương trình trong khóa.
const PROGRAM_CLASS_COLUMNS = `COALESCE(tp.min_capacity, 1) AS class_min,
       tp.max_capacity * (SELECT COUNT(*) FROM course_programs cn
         WHERE cn.course_id = cp.course_id AND cn.program_id = cp.program_id) AS class_max,
       cp.opened_at AS class_opened_at,
       cp.start_date AS class_start, cp.end_date AS class_end,
       (SELECT COUNT(*) FROM course_enrollments ce
         WHERE ce.course_id = c.id AND ce.program_id = cp.program_id AND ce.status = 'approved') AS class_approved,
       (SELECT COUNT(*) FROM course_enrollments w JOIN courses wc ON wc.id = w.course_id
         WHERE w.program_id = cp.program_id AND w.status = 'waitlisted' AND ${APPLIES_SQL('wc')}) AS class_waiting,
       CASE WHEN ${APPLIES_SQL('c')} THEN 1 ELSE 0 END AS class_rule`;

/** Chỗ còn trống của lớp (Infinity = không giới hạn). */
const roomOf = (k) =>
	k.class_max == null ? Infinity : Math.max(0, k.class_max - k.class_approved);

const classesOf = async (courseId, q = null) => {
	const req = q ? q() : (await getPool()).request();
	const r = await req.input('course_id', sql.VarChar(20), courseId).query(`
    SELECT cp.program_id, tp.code AS program_code, tp.name AS program_name, c.name AS course_name, c.created_by,
           CASE WHEN ${NOT_STARTED_SQL('cp', 'c')} THEN 0 ELSE 1 END AS started,
           ${CLASS_COLUMNS}
    FROM courses c
    JOIN course_programs cp ON cp.course_id = c.id
    JOIN training_programs tp ON tp.id = cp.program_id
    WHERE c.id = @course_id AND c.status <> 'cancelled'
    ORDER BY cp.program_id, cp.class_no`);
	return r.recordset;
};
/** 1 lớp của khóa: theo classId (course_programs.id), không có thì lớp 1 của chương trình. */
const pickClass = (classes, programId, classId = null) =>
	classes.find((k) =>
		classId ? k.class_id === classId : k.program_id === programId && k.class_no === 1,
	);
const classOf = async (courseId, programId, classId = null) =>
	pickClass(await classesOf(courseId), programId, classId);
/** Các lớp của 1 chương trình trong khóa, lớp 1 trước. */
const classesOfProgram = async (courseId, programId, q = null) =>
	(await classesOf(courseId, q)).filter((k) => k.program_id === programId);
/** Lớp còn chỗ đầu tiên (lớp 1 trước) — để duyệt / ghi danh. */
const firstRoom = (classes) => classes.find((k) => roomOf(k) > 0);

const mailTrainees = (enrollmentIds, title, message) =>
	(async () => {
		if (!enrollmentIds.length) return;
		const pool = await getPool();
		const rows = (
			await pool.request().input('ids', sql.NVarChar(sql.MAX), JSON.stringify(enrollmentIds))
				.query(`
        SELECT t.full_name, t.email, c.name AS course_name, tp.name AS program_name
        FROM course_enrollments e JOIN trainees t ON t.id = e.trainee_id JOIN courses c ON c.id = e.course_id
        LEFT JOIN training_programs tp ON tp.id = e.program_id
        WHERE e.id IN ${jsonValues('@ids')} AND t.email IS NOT NULL AND t.email <> ''`)
		).recordset;
		for (const r of rows) {
			const subject = title(r);
			mailQueue.enqueue('lớp đào tạo', () =>
				mailService.send({
					event: 'COURSE_ENROLLMENT',
					to: r.email,
					subject,
					html: mailService.renderNotificationEmail({
						fullName: r.full_name,
						title: subject,
						message,
					}),
				}),
			);
		}
	})().catch((err) => logger.error('[course-class] mail failed:', err.message));

/** Nội viện = hồ sơ học viên gắn tài khoản nhân viên của viện (quyết định 12a). */
const isInternalTrainee = async (traineeId) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('id', sql.VarChar(20), traineeId)
		.query('SELECT staff_user_id FROM trainees WHERE id = @id');
	return !!r.recordset[0]?.staff_user_id;
};

const FULL_MESSAGE = (classes) => {
	const k = classes[0];
	const name = k.program_code ?? k.program_name;
	return classes.length > 1
		? `Cả ${classes.length} lớp ${name} đã đủ sĩ số tối đa (${k.class_max} học viên/lớp).`
		: `Lớp ${name} đã đủ sĩ số tối đa (${k.class_max} học viên).`;
};

/**
 * Xếp 1 hồ sơ khi duyệt: vào lớp còn chỗ đầu tiên của chương trình ({ status: 'approved',
 * classId } — classId NULL = lớp 1); mọi lớp đầy ⇒ nội viện vào danh sách chờ
 * ('waitlisted'), ngoại viện bị chặn (409). Khóa không áp dụng ⇒ null (giữ cách cũ).
 */
const placeOnApprove = async (course, programId, traineeId) => {
	if (!appliesTo(course) || !programId) return null;
	const classes = await classesOfProgram(course.id, programId);
	if (!classes.length) return null;
	const k = firstRoom(classes);
	if (k) return { status: 'approved', classId: classIdOf(k) };
	if (await isInternalTrainee(traineeId)) return { status: 'waitlisted', classId: null };
	throw httpError(
		409,
		`${FULL_MESSAGE(classes)} Học viên ngoại viện không vào danh sách chờ — hãy từ chối, nâng sĩ số hoặc mở thêm lớp.`,
	);
};
/** Như placeOnApprove, chỉ lấy trạng thái. */
const statusOnApprove = async (course, programId, traineeId) =>
	(await placeOnApprove(course, programId, traineeId))?.status ?? null;

/** Đăng ký mới (công khai / ghi danh hộ) vào lớp đầy: ngoại viện bị chặn ngay (12b). */
const assertRoomForTrainee = async (course, programId, traineeId) => {
	if (!appliesTo(course) || !programId) return;
	const classes = await classesOfProgram(course.id, programId);
	if (!classes.length || firstRoom(classes) || (await isInternalTrainee(traineeId))) return;
	throw httpError(
		409,
		`${FULL_MESSAGE(classes)} Vui lòng chọn đợt khác hoặc liên hệ phòng Đào tạo.`,
	);
};

/**
 * Vừa thêm `added` học viên đã duyệt vào lớp k (đã đọc sẵn) ⇒ lớp chưa mở vừa vượt qua sĩ số
 * tối thiểu thì báo cán bộ tạo khóa vào bấm "Mở lớp".
 */
const notifyClassReady = async (courseId, k, added) => {
	if (!k?.class_rule || k.class_opened_at || !k.created_by) return;
	if (!(k.class_approved >= k.class_min && k.class_approved - added < k.class_min)) return;
	await notificationService.push('course_class', `Lớp ${classLabel(k)} đủ sĩ số`, [k.created_by], {
		message: `${k.course_name}: ${k.class_count > 1 ? `lớp ${k.class_no} của ` : ''}chương trình ${k.program_name} đã đủ ${k.class_min} học viên tối thiểu — vào tab Học viên bấm "Mở lớp".`,
		refId: courseId,
		refType: 'course',
	});
};

/** Như notifyClassReady, tự đọc lớp (classId, không có thì lớp 1 của chương trình). */
const notifyIfReady = async (courseId, programId, added = 1, classId = null) => {
	if (!programId) return;
	await notifyClassReady(courseId, await classOf(courseId, programId, classId), added);
};

/**
 * Như notifyIfReady cho nhiều lớp vừa nhận người (added: [[programId, số người, classId]]):
 * đọc các lớp của khóa 1 lần. Lỗi được chuyển cho onError (lỗi 1 lớp không chặn lớp sau) —
 * gọi sau giao dịch, lỗi báo tin không được làm thao tác (đã ghi) trông như thất bại.
 */
const notifyManyIfReady = async (courseId, added, onError) => {
	if (!added.length) return;
	const classes = await classesOf(courseId).catch(onError);
	if (!classes) return;
	for (const [programId, n, classId] of added)
		if (programId)
			await notifyClassReady(courseId, pickClass(classes, programId, classId), n).catch(onError);
};

// Khóa chung cho mọi thao tác kéo người chờ vào lớp (fillFromWaitlist, waitlistTransferService.transfer),
// giữ tới hết transaction. Trước đây gọi thẳng khóa của SQL Server, quá hạn thì lặng lẽ chạy tiếp không có khóa — giờ báo 503.
const WAITLIST_LOCK = 'course-class-waitlist';
const lockWaitlist = async (tx) => {
	if (!(await lockResource(tx, WAITLIST_LOCK, 15000)))
		throw httpError(503, 'Đang có thao tác xếp lớp khác, vui lòng thử lại', {
			code: 'WAITLIST_LOCK_TIMEOUT',
		});
};

/**
 * Lớp (chưa khai giảng) còn chỗ ⇒ gọi người chờ CỦA CHÍNH KHÓA vào, ai chờ lâu vào
 * trước. Người chờ ở khóa khác không tự chuyển (12c) — xem waitlistTransferService.
 * programId: chỉ xét 1 chương trình (null = mọi lớp của khóa).
 */
const fillFromWaitlist = async (courseId, actorId, { programId = null } = {}) => {
	const moved = [];
	const added = []; // [program_id, số người, class_id] — để báo lớp vừa đủ sĩ số
	await withTransaction(async (tx) => {
		const q = () => new sql.Request(tx);
		// 1 khóa chung: 2 khóa cùng kéo 1 hồ sơ thì chỉ 1 khóa nhận, không vượt sĩ số.
		await lockWaitlist(tx);
		const classes = (await classesOf(courseId, q)).filter(
			(k) => k.class_rule && !k.started && (!programId || k.program_id === programId),
		);
		for (const k of classes) {
			const room = roomOf(k);
			if (!room) continue;
			const r = await q()
				.input('course_id', sql.VarChar(20), courseId)
				.input('program_id', sql.VarChar(20), k.program_id)
				.input('room', sql.Int, Number.isFinite(room) ? room : 100000)
				.input('class_id', sql.VarChar(20), classIdOf(k))
				.input('actor_id', sql.VarChar(20), actorId)
				.query(
					updateReturning(
						`UPDATE course_enrollments SET status = 'approved', class_id = @class_id, updated_at = ${nowSql}, updated_by = @actor_id`,
						`id IN (
            SELECT e.id FROM course_enrollments e
            WHERE e.course_id = @course_id AND e.program_id = @program_id AND e.status = 'waitlisted'
            ORDER BY e.decided_at, e.registered_at, e.id
            OFFSET 0 ROWS FETCH NEXT @room ROWS ONLY)`,
						[['new.id', 'id', 'VARCHAR(20)']],
					),
				);
			const ids = r.recordset.map((x) => x.id);
			if (ids.length) added.push([k.program_id, ids.length, k.class_id]);
			moved.push(...ids);
		}
	});
	if (moved.length) {
		broadcast('update', { entity: 'course' });
		broadcast('update', { entity: 'course_enrollment' });
		await enrollmentEventService.record(moved, 'decide', {
			from: 'waitlisted',
			to: 'approved',
			note: 'Lớp có chỗ — tự chuyển từ danh sách chờ vào lớp',
			actorId,
		});
		await grantForEnrollments(moved, actorId);
		// Vào lớp đã mở ⇒ thư trúng tuyển luôn; lớp chưa mở ⇒ thư báo xếp lớp như cũ.
		admissionEmail().sendAdmissionEmails(moved, {
			otherwise: (ids) =>
				mailTrainees(
					ids,
					(r) => `Bạn đã được xếp vào lớp ${r.program_name ?? ''} — ${r.course_name}`,
					'Lớp đã có chỗ — bạn được chuyển từ danh sách chờ vào lớp. Lịch học sẽ được thông báo khi cán bộ xếp lịch.',
				),
		});
		// Sau giao dịch: lỗi báo tin không được làm thao tác (đã ghi) trông như thất bại
		await notifyManyIfReady(courseId, added, (err) =>
			logger.error('[course-class] notify failed:', err.message),
		);
	}
	return moved;
};

/** Sau khi tạo / sửa khóa (vd. nâng sĩ số): lớp còn chỗ thì nhận người chờ của chính khóa. */
const refreshCourse = async (course, actorId) => {
	if (!appliesTo(course) || course.status === 'cancelled') return;
	await fillFromWaitlist(course.id, actorId);
};

const todayVN = () => vnDateKey();
const fmtVN = (d) =>
	d
		? String(d instanceof Date ? d.toISOString() : d)
				.slice(0, 10)
				.split('-')
				.reverse()
				.join('/')
		: '';

/**
 * Gợi ý ngày học của lớp (utils/classDates): thời lượng chương trình + tổng tiết các
 * bài, ngày chuẩn bị và ngày lễ lấy ở Cấu hình hệ thống (tab Đào tạo).
 */
const suggestDates = async (courseId, programId) => {
	const pool = await getPool();
	const p = (
		await pool
			.request()
			.input('course_id', sql.VarChar(20), courseId)
			.input('program_id', sql.VarChar(20), programId).query(`
      SELECT tp.duration_value, tp.duration_unit,
             COALESCE((SELECT SUM(COALESCE(pl.theory_hours, 0) + COALESCE(pl.practice_hours, 0))
                       FROM lesson_programs lp JOIN program_lessons pl ON pl.id = lp.lesson_id AND pl.is_active = 'true'
                       WHERE lp.program_id = tp.id),
                      COALESCE(tp.theory_hours, 0) + COALESCE(tp.practice_hours, 0)) AS total_hours
      FROM course_programs cp JOIN training_programs tp ON tp.id = cp.program_id
      WHERE cp.course_id = @course_id AND cp.program_id = @program_id`)
	).recordset[0];
	if (!p) throw httpError(404, 'Không tìm thấy lớp của chương trình này trong khóa.');
	// Ngày lễ: cùng cấu hình (nhập tay + tự tính theo luật, mặc định BẬT — utils/vnHolidays.js)
	// với mọi chỗ tính ngày làm việc khác (holidaySync.currentSettings)
	const holidays = await holidaySync.currentSettings();
	return suggestClassDates({
		today: todayVN(),
		prepDays: Number(await systemSettingService.getValue('TRAINING_CLASS_PREP_DAYS', '7')),
		durationValue: p.duration_value == null ? null : Number(p.duration_value),
		durationUnit: p.duration_unit,
		totalHours: p.total_hours,
		holidays: holidays.text,
		autoHolidays: holidays.auto,
	});
};

// Ngày khóa = sớm nhất → muộn nhất của các lớp đã đặt ngày (lớp chưa đặt thì giữ ngày khóa).
const syncCourseDates = (req) =>
	req.query(`
    UPDATE courses SET start_date = x.s, end_date = x.e, updated_at = ${nowSql}
    FROM (SELECT course_id, MIN(start_date) AS s, MAX(end_date) AS e FROM course_programs
          WHERE course_id = @course_id GROUP BY course_id) x
    WHERE x.course_id = courses.id AND x.s IS NOT NULL`);

const datesInput = (req, { start_date = null, end_date = null }) => {
	if (start_date && end_date && end_date < start_date)
		throw httpError(400, 'Ngày kết thúc phải sau ngày bắt đầu.');
	return req
		.input('start_date', sql.Date, start_date || null)
		.input('end_date', sql.Date, end_date || null);
};

/** Lớp có quy tắc sĩ số của khóa (classId, không có thì lớp 1 của chương trình) — hoặc 404. */
const requireClass = async (courseId, programId, classId) => {
	const k = await classOf(courseId, programId, classId);
	if (!k?.class_rule || (programId && k.program_id !== programId))
		throw httpError(404, 'Không tìm thấy lớp của chương trình này trong khóa.');
	return k;
};

// Học viên đã duyệt của lớp @class_id (course_programs.id) — câu dùng chung khi gửi email.
const CLASS_TRAINEES_SQL = `SELECT e.id FROM course_enrollments e JOIN course_programs cp ON cp.id = @class_id
      WHERE e.course_id = cp.course_id AND e.program_id = cp.program_id AND e.status = 'approved'
        AND ${IN_CLASS_SQL('e', 'cp')}`;

/** Đặt / sửa ngày học của lớp, rồi tính lại ngày khóa. */
const setClassDates = async (courseId, programId, dates, actorId, classId = null) => {
	const k = await requireClass(courseId, programId, classId);
	const pool = await getPool();
	const req = datesInput(pool.request(), dates)
		.input('class_id', sql.VarChar(20), k.class_id)
		.input('actor_id', sql.VarChar(20), actorId);
	await req.query(`
      UPDATE course_programs SET start_date = @start_date, end_date = @end_date, updated_at = ${nowSql}, updated_by = @actor_id
      WHERE id = @class_id`);
	await syncCourseDates(pool.request().input('course_id', sql.VarChar(20), courseId));
	broadcast('update', { entity: 'course' });
	return { start_date: dates.start_date || null, end_date: dates.end_date || null };
};

/** Cán bộ bấm "Mở lớp": lớp phải đủ sĩ số tối thiểu; kèm ngày học (gợi ý sẵn ở giao diện). */
const openClass = async (courseId, programId, actorId, dates = {}, classId = null) => {
	const k = await requireClass(courseId, programId, classId);
	if (k.class_opened_at) throw httpError(400, 'Lớp đã mở rồi.');
	if (k.class_approved < k.class_min)
		throw httpError(
			400,
			`Lớp chưa đủ sĩ số tối thiểu (${k.class_approved}/${k.class_min} học viên đã duyệt).`,
		);
	const pool = await getPool();
	const r = await queryBatch(
		datesInput(pool.request(), dates)
			.input('class_id', sql.VarChar(20), k.class_id)
			.input('actor_id', sql.VarChar(20), actorId),
		[
			`UPDATE course_programs
      SET opened_at = ${nowSql}, opened_by = @actor_id, updated_at = ${nowSql}, updated_by = @actor_id,
          start_date = COALESCE(@start_date, start_date), end_date = COALESCE(@end_date, end_date)
      WHERE id = @class_id AND opened_at IS NULL`,
			CLASS_TRAINEES_SQL,
		],
	);
	await syncCourseDates(pool.request().input('course_id', sql.VarChar(20), courseId));
	broadcast('update', { entity: 'course' });
	const when = dates.start_date
		? ` Thời gian học: ${fmtVN(dates.start_date)}${dates.end_date ? ` → ${fmtVN(dates.end_date)}` : ''}.`
		: '';
	// Học viên đã duyệt của lớp nhận thư "Thông báo trúng tuyển" (ngày khai giảng, nhóm Zalo, học
	// phí…); thư ngắn "Lớp đã mở" chỉ còn là đường dự phòng khi không dựng được thư.
	admissionEmail().sendAdmissionEmails(
		r.recordset.map((x) => x.id),
		{
			otherwise: (ids) =>
				mailTrainees(
					ids,
					(t) => `Lớp ${t.program_name ?? ''} — ${t.course_name} đã mở`,
					`Lớp học của bạn đã đủ sĩ số và được mở.${when} Lịch từng buổi sẽ được thông báo khi cán bộ xếp lịch.`,
				),
		},
	);
	return { opened: true, trainees: r.recordset.length };
};

/**
 * Hủy mở lớp (bấm nhầm, hoặc lớp không tổ chức được nữa): lớp quay về trạng thái
 * chờ mở, học viên giữ nguyên. Lớp đã có buổi học trong lịch thì phải xóa các buổi
 * đó trước — chỉ tính buổi CHỈ nhờ lớp này mà xếp được (bài học còn thuộc 1 lớp khác
 * đã mở của khóa thì vẫn giữ được, xem assertClassOpen).
 */
const cancelOpenClass = async (courseId, programId, actorId, classId = null) => {
	const k = await requireClass(courseId, programId, classId);
	if (!k.class_opened_at) throw httpError(400, 'Lớp chưa mở.');
	const pool = await getPool();
	const params = (req) =>
		req
			.input('course_id', sql.VarChar(20), courseId)
			.input('program_id', sql.VarChar(20), k.program_id)
			.input('class_id', sql.VarChar(20), k.class_id);
	// Lớp khác của khóa (kể cả lớp khác cùng chương trình) vẫn đang mở, có bài học
	// s.subject_id (lesson NULL = lớp bất kỳ).
	const otherOpen = (lesson) => `EXISTS (SELECT 1 FROM course_programs o
        WHERE o.course_id = @course_id AND o.id <> @class_id AND o.opened_at IS NOT NULL
          ${lesson ? `AND EXISTS (SELECT 1 FROM lesson_programs lo WHERE lo.program_id = o.program_id AND lo.lesson_id = ${lesson})` : ''})`;
	const sessions = (
		await params(pool.request()).query(`
      SELECT COUNT(*) AS n FROM class_sessions s
      WHERE s.course_id = @course_id AND (
        -- buổi riêng của lớp này
        s.class_id = @class_id
        OR (s.class_id IS NULL AND (
          -- bài thuộc chương trình này, không lớp nào khác đã mở có bài đó
          (EXISTS (SELECT 1 FROM lesson_programs lp WHERE lp.program_id = @program_id AND lp.lesson_id = s.subject_id)
           AND NOT ${otherOpen('s.subject_id')})
          -- buổi không gắn bài / bài không thuộc chương trình nào của khóa: cần ít nhất 1 lớp mở
          OR (NOT EXISTS (SELECT 1 FROM lesson_programs lp JOIN course_programs cp
                            ON cp.program_id = lp.program_id AND cp.course_id = @course_id
                          WHERE lp.lesson_id = s.subject_id)
              AND NOT ${otherOpen(null)})
        ))
      )`)
	).recordset[0].n;
	if (sessions)
		throw httpError(
			400,
			`Lớp đã có ${sessions} buổi học trong lịch — xóa các buổi đó ở tab Lịch học trước khi hủy mở lớp.`,
		);
	const r = await queryBatch(params(pool.request()).input('actor_id', sql.VarChar(20), actorId), [
		`UPDATE course_programs
      SET opened_at = NULL, opened_by = NULL, updated_at = ${nowSql}, updated_by = @actor_id
      WHERE id = @class_id AND opened_at IS NOT NULL`,
		CLASS_TRAINEES_SQL,
	]);
	broadcast('update', { entity: 'course' });
	mailTrainees(
		r.recordset.map((x) => x.id),
		(t) => `Lớp ${t.program_name ?? ''} — ${t.course_name} tạm hoãn mở`,
		'Lớp học của bạn tạm thời chưa mở như thông báo trước. Bạn vẫn giữ chỗ trong lớp; thời gian học mới sẽ được thông báo khi lớp mở lại.',
	);
	return { cancelled: true, trainees: r.recordset.length };
};

/**
 * Chặn xếp lịch cho lớp chưa mở. Bài học (subjectId) thuộc nhiều chương trình của
 * khóa thì chỉ cần 1 lớp đã mở; không chọn bài thì cần ít nhất 1 lớp của khóa đã mở.
 * classId: buổi riêng của 1 lớp (class_sessions.class_id) ⇒ chính lớp đó phải đã mở và
 * bài (nếu chọn) phải thuộc chương trình của lớp.
 */
const assertClassOpen = async (courseId, subjectId, classId = null) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('course_id', sql.VarChar(20), courseId)
		.input('subject_id', sql.VarChar(20), subjectId || null).query(`
      SELECT tp.code AS program_code, tp.name AS program_name, cp.program_id, ${CLASS_COLUMNS},
             CASE WHEN EXISTS (SELECT 1 FROM lesson_programs lp
                               WHERE lp.lesson_id = @subject_id AND lp.program_id = cp.program_id) THEN 1 ELSE 0 END AS has_lesson
      FROM courses c
      JOIN course_programs cp ON cp.course_id = c.id
      JOIN training_programs tp ON tp.id = cp.program_id
      WHERE c.id = @course_id
      ORDER BY cp.program_id, cp.class_no`);
	const all = r.recordset;
	if (classId) {
		const k = all.find((x) => x.class_id === classId);
		if (!k) throw httpError(400, 'Lớp đã chọn không thuộc khóa này.');
		if (subjectId && !k.has_lesson)
			throw httpError(400, `Bài học không thuộc chương trình của lớp ${classLabel(k)}.`);
		if (k.class_rule && !k.class_opened_at)
			throw httpError(
				400,
				`Lớp ${classLabel(k)} chưa mở (${k.class_approved}/${k.class_min}). Đủ sĩ số tối thiểu thì bấm "Mở lớp" ở tab Học viên rồi mới xếp lịch.`,
			);
		return;
	}
	if (!all.length || !all[0].class_rule) return;
	const relevant = all.some((k) => k.has_lesson) ? all.filter((k) => k.has_lesson) : all;
	if (relevant.some((k) => k.class_opened_at)) return;
	const list = relevant
		.slice(0, 3)
		.map((k) => `${classLabel(k)} ${k.class_approved}/${k.class_min}`)
		.join('; ');
	throw httpError(
		400,
		`Lớp chưa mở (${list}${relevant.length > 3 ? '; …' : ''}). Đủ sĩ số tối thiểu thì bấm "Mở lớp" ở tab Học viên rồi mới xếp lịch.`,
	);
};

/**
 * Thêm 1 dòng course_programs (gắn chương trình / mở thêm lớp) trong giao dịch tx — mã sinh tuần
 * tự (genCourseProgramId) nên mỗi lần 1 dòng. classNo bỏ trống ⇒ để CSDL dùng mặc định (lớp 1).
 */
const insertCourseProgram = async (tx, { courseId, programId, actorId, classNo = null }) => {
	const id = await genCourseProgramId(tx);
	const req = new sql.Request(tx)
		.input('new_id', sql.VarChar(20), id)
		.input('course_id', sql.VarChar(20), courseId)
		.input('program_id', sql.VarChar(20), programId)
		.input('actor_id', sql.VarChar(20), actorId);
	if (classNo != null) req.input('class_no', sql.SmallInt, classNo);
	const [col, val] = classNo != null ? ['class_no, ', '@class_no, '] : ['', ''];
	await req.query(`
        INSERT INTO course_programs (id, course_id, program_id, ${col}status, created_by)
        VALUES (@new_id, @course_id, @program_id, ${val}'active', @actor_id)`);
	return id;
};

/**
 * "Mở thêm lớp": thêm 1 lớp cho chương trình trong khóa (course_programs, class_no kế
 * tiếp) — lúc nào cũng được, không cần các lớp cũ đã đầy (tách lớp để học lịch khác nhau).
 * Người chờ của khóa (nếu có) được kéo vào lớp mới (trong giới hạn sĩ số, ai chờ lâu vào
 * trước); học viên đã duyệt thì cán bộ tự chuyển sang (moveToClass). Lớp mới chưa mở: đủ
 * tối thiểu thì cán bộ bấm "Mở lớp" như lớp 1.
 */
const addClass = async (courseId, programId, actorId) => {
	const classes = await classesOfProgram(courseId, programId);
	const first = classes[0];
	if (!first?.class_rule)
		throw httpError(404, 'Không tìm thấy lớp của chương trình này trong khóa.');
	const classNo = Math.max(...classes.map((k) => k.class_no)) + 1;
	const newId = await withTransaction(async (tx) => {
		await lockWaitlist(tx);
		return insertCourseProgram(tx, { courseId, programId, actorId, classNo });
	}).catch((err) => {
		if (constraintName(err) === 'uq_crsprog_course_program_class')
			throw httpError(409, 'Lớp vừa được mở thêm bởi người khác — tải lại trang để xem.');
		throw err;
	});
	broadcast('update', { entity: 'course' });
	const moved = await fillFromWaitlist(courseId, actorId, { programId });
	return { class_id: newId, class_no: classNo, moved: moved.length };
};

/**
 * Chuyển học viên đã duyệt sang 1 lớp khác cùng chương trình trong khóa (cân lại sĩ số
 * giữa các lớp). Lớp đích phải còn chỗ.
 */
const moveToClass = async (courseId, enrollmentIds, classId, actorId) => {
	let target;
	let movedIds = [];
	await withTransaction(async (tx) => {
		const q = () => new sql.Request(tx);
		await lockWaitlist(tx);
		target = (await classesOf(courseId, q)).find((k) => k.class_id === classId);
		if (!target?.class_rule) throw httpError(404, 'Không tìm thấy lớp trong khóa.');
		const rows = (
			await q()
				.input('course_id', sql.VarChar(20), courseId)
				.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(enrollmentIds))
				.input('class_id', sql.VarChar(20), classId).query(`
          SELECT e.id FROM course_enrollments e JOIN course_programs cp ON cp.id = @class_id
          WHERE e.course_id = @course_id AND e.id IN ${jsonValues('@ids')} AND e.status = 'approved'
            AND e.program_id = cp.program_id AND NOT ${IN_CLASS_SQL('e', 'cp')}`)
		).recordset.map((x) => x.id);
		if (!rows.length)
			throw httpError(
				400,
				`Không có học viên đã duyệt nào của chương trình này cần chuyển sang lớp ${classLabel(target)}.`,
			);
		if (rows.length > roomOf(target))
			throw httpError(
				409,
				`Lớp ${classLabel(target)} chỉ còn ${roomOf(target)} chỗ — không chuyển được ${rows.length} học viên.`,
			);
		await q()
			.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(rows))
			.input('class_id', sql.VarChar(20), classIdOf(target))
			.input('actor_id', sql.VarChar(20), actorId).query(`
        UPDATE course_enrollments SET class_id = @class_id, updated_at = ${nowSql}, updated_by = @actor_id
        WHERE id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })}`);
		movedIds = rows;
	});
	broadcast('update', { entity: 'course' });
	broadcast('update', { entity: 'course_enrollment' });
	await enrollmentEventService.record(movedIds, 'class', {
		to: `Lớp ${target.class_no}`,
		actorId,
	});
	await notifyIfReady(courseId, target.program_id, movedIds.length, target.class_id);
	// Lớp cũ vừa trống chỗ ⇒ người chờ của khóa được gọi vào.
	await fillFromWaitlist(courseId, actorId, { programId: target.program_id });
	return { moved: movedIds.length, class_no: target.class_no };
};

/**
 * Xóa lớp mở thêm (lớp 1 thì không): lớp chưa mở và không còn buổi học riêng. Học viên
 * của lớp quay về danh sách chờ (giữ thứ tự chờ cũ) rồi được gọi vào lớp khác còn chỗ.
 */
const removeClass = async (courseId, classId, actorId) => {
	const k = await requireClass(courseId, null, classId);
	if (k.class_no === 1) throw httpError(400, 'Không xóa được lớp đầu tiên của chương trình.');
	if (k.class_opened_at) throw httpError(400, 'Lớp đã mở — hủy mở lớp trước khi xóa lớp.');
	const pool = await getPool();
	const sessions = (
		await pool
			.request()
			.input('class_id', sql.VarChar(20), classId)
			.query('SELECT COUNT(*) AS n FROM class_sessions WHERE class_id = @class_id')
	).recordset[0].n;
	if (sessions)
		throw httpError(
			400,
			`Lớp có ${sessions} buổi học riêng trong lịch — xóa các buổi đó ở tab Lịch học trước.`,
		);
	let back = 0;
	let qrUrls = [];
	await withTransaction(async (tx) => {
		await lockWaitlist(tx);
		const q = () =>
			new sql.Request(tx)
				.input('class_id', sql.VarChar(20), classId)
				.input('actor_id', sql.VarChar(20), actorId);
		const r = await q().query(`
      UPDATE course_enrollments SET status = 'waitlisted', class_id = NULL,
             updated_at = ${nowSql}, updated_by = @actor_id
      WHERE class_id = @class_id AND status = 'approved'`);
		back = r.rowsAffected[0] ?? 0;
		await q().query('UPDATE course_enrollments SET class_id = NULL WHERE class_id = @class_id');
		// Ảnh QR nhóm Zalo của lớp đi theo lớp
		qrUrls = await classZaloGroupService.releaseClassQrFiles(tx, [classId], actorId);
		await q().query('DELETE FROM course_programs WHERE id = @class_id');
		// Ngày khóa lấy theo các lớp ⇒ bỏ lớp thì tính lại (không giữ ngày của lớp vừa xóa)
		await syncCourseDates(new sql.Request(tx).input('course_id', sql.VarChar(20), courseId));
	});
	qrUrls.forEach(removeUploadedFile);
	broadcast('update', { entity: 'course' });
	broadcast('update', { entity: 'course_enrollment' });
	const moved = back ? await fillFromWaitlist(courseId, actorId, { programId: k.program_id }) : [];
	return { removed: true, waitlisted: back, moved: moved.length };
};

module.exports = {
	CLASS_TYPES,
	appliesTo,
	APPLIES_SQL,
	CLASS_COLUMNS,
	PROGRAM_CLASS_COLUMNS,
	IN_CLASS_SQL,
	CLASS_JOIN_SQL,
	CLASS_NO_SQL,
	WAITLIST_POSITION_SQL,
	roomOf,
	classIdOf,
	statusOnApprove,
	placeOnApprove,
	addClass,
	removeClass,
	moveToClass,
	notifyIfReady,
	notifyManyIfReady,
	fillFromWaitlist,
	WAITLIST_LOCK,
	lockWaitlist,
	classesOf,
	classesOfProgram,
	insertCourseProgram,
	mailTrainees,
	assertRoomForTrainee,
	refreshCourse,
	openClass,
	cancelOpenClass,
	suggestDates,
	setClassDates,
	assertClassOpen,
};
