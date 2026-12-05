// Thao tác hàng loạt trên học viên đã chọn ở tab Học viên của khóa:
//   - bulkProgress   đổi tiến độ (Đang học / Hoàn thành / Nghỉ học) cho người đã duyệt
//   - notify         gửi email thông báo do cán bộ soạn
//   - remindDossier  nhắc người đăng ký qua form nộp bổ sung hồ sơ còn thiếu
// Mọi lượt đều chỉ nhận lượt ghi danh THUỘC khóa trên đường dẫn (route đã kiểm phạm vi khóa).
const { getPool, sql, jsonValues } = require('../../../config/db');
const { httpError } = require('../../../utils/httpError');
const { vnDateKey } = require('../../../utils/dbTime');
const mailService = require('../../notifications/mailService');
const mailQueue = require('../../notifications/mailQueue');
const systemSettingService = require('../../settings/systemSettingService');
const enrollmentEventService = require('./enrollmentEventService');
const enrollmentProgramService = require('./enrollmentProgramService');
const { labelOf } = require('../registration/registrationFileKinds');

const MAX_IDS = 500;
const PROGRESS = ['in_progress', 'completed', 'dropped'];
// Không nhắc lại cùng 1 người trong khoảng này (bấm nhầm 2 lần, 2 cán bộ cùng nhắc)
const REMIND_COOLDOWN_HOURS = 20;

const cleanIds = (ids) => {
	if (!Array.isArray(ids) || !ids.length) throw httpError(400, 'Chưa chọn học viên.');
	if (ids.length > MAX_IDS) throw httpError(400, `Chọn tối đa ${MAX_IDS} học viên mỗi lần.`);
	return [...new Set(ids.map(String))];
};

/** Lượt ghi danh của khóa trong danh sách id, kèm học viên / khóa / chương trình. */
const loadRows = async (courseId, ids) => {
	const pool = await getPool();
	return (
		await pool
			.request()
			.input('course_id', sql.VarChar(20), courseId)
			.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids)).query(`
      SELECT e.id, e.status, e.progress_status, t.full_name, t.email,
             c.name AS course_name, tp.code AS program_code, tp.name AS program_name
      FROM course_enrollments e
      JOIN trainees t ON t.id = e.trainee_id
      JOIN courses c ON c.id = e.course_id
      LEFT JOIN training_programs tp ON tp.id = e.program_id
      WHERE e.course_id = @course_id AND e.id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })}`)
	).recordset;
};

const courseLine = (r) =>
	`Khóa: ${r.course_name}${r.program_name ? ` — ${r.program_code ? `${r.program_code} ` : ''}${r.program_name}` : ''}`;

const assertMailOn = async () => {
	if (!(await mailService.isEnabled('COURSE_ENROLLMENT')))
		throw httpError(
			409,
			'Email đăng ký khóa học đang tắt (Cấu hình hệ thống → Email) — chưa gửi được.',
		);
};

/**
 * @param {string} courseId
 * @param {string[]} ids
 * @param {{ progress_status?: string, progress_date?: string|null, progress_reason?: string|null }} body
 * @param {string} actorId
 */
const bulkProgress = async (courseId, ids, body, actorId) => {
	const wanted = cleanIds(ids);
	const status = body.progress_status;
	if (!PROGRESS.includes(status)) throw httpError(400, 'Tiến độ không hợp lệ.');
	const reason = String(body.progress_reason ?? '')
		.trim()
		.slice(0, 500);
	if (status === 'dropped' && !reason) throw httpError(400, 'Nhập lý do nghỉ học.');
	const date = status === 'in_progress' ? '' : body.progress_date || vnDateKey();

	const rows = await loadRows(courseId, wanted);
	const failed = [];
	let updated = 0;
	let skipped = wanted.length - rows.length;
	for (const r of rows) {
		if (r.status !== 'approved' || r.progress_status === status) {
			skipped++;
			continue;
		}
		try {
			await enrollmentProgramService.updateEnrollment(
				r.id,
				{
					progress_status: status,
					progress_date: date,
					progress_reason: status === 'dropped' ? reason : '',
				},
				actorId,
			);
			updated++;
		} catch (err) {
			failed.push({ id: r.id, name: r.full_name, error: err.message });
		}
	}
	return { updated, skipped, failed };
};

/**
 * @param {string} courseId
 * @param {string[]} ids
 * @param {{ subject?: string, message?: string }} body
 * @param {string} actorId
 */
const notify = async (courseId, ids, body, actorId) => {
	const wanted = cleanIds(ids);
	const subject = String(body.subject ?? '').trim();
	const message = String(body.message ?? '').trim();
	if (!subject) throw httpError(400, 'Nhập tiêu đề thông báo.');
	if (subject.length > 150) throw httpError(400, 'Tiêu đề tối đa 150 ký tự.');
	if (!message) throw httpError(400, 'Nhập nội dung thông báo.');
	if (message.length > 3000) throw httpError(400, 'Nội dung tối đa 3000 ký tự.');
	await assertMailOn();

	const rows = await loadRows(courseId, wanted);
	const withEmail = rows.filter((r) => r.email && String(r.email).trim());
	for (const r of withEmail)
		mailQueue.enqueue('thông báo lớp đào tạo', () =>
			mailService.send({
				event: 'COURSE_ENROLLMENT',
				to: r.email,
				subject,
				html: mailService.renderNotificationEmail({
					fullName: r.full_name,
					title: subject,
					message: `${message}\n\n${courseLine(r)}`,
				}),
			}),
		);
	await enrollmentEventService.record(
		withEmail.map((r) => r.id),
		'notify',
		{ note: subject, actorId },
	);
	return {
		sent: withEmail.length,
		no_email: rows.filter((r) => !withEmail.includes(r)).map((r) => r.full_name),
	};
};

/** Lượt ghi danh đã được nhắc nộp hồ sơ trong REMIND_COOLDOWN_HOURS giờ qua. */
const recentlyReminded = async (ids) => {
	if (!ids.length) return new Set();
	const pool = await getPool();
	const rows = (
		await pool
			.request()
			.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids))
			.input('hours', sql.Int, REMIND_COOLDOWN_HOURS).query(`
      SELECT DISTINCT enrollment_id FROM course_enrollment_events
      WHERE kind = 'remind' AND created_at > now() - (@hours * interval '1 hour')
        AND enrollment_id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })}`)
	).recordset;
	return new Set(rows.map((r) => r.enrollment_id));
};

/**
 * Nhắc nộp bổ sung hồ sơ: chỉ lượt đang chờ (chờ duyệt / chờ xếp lớp) có bản khai còn thiếu
 * hồ sơ bắt buộc. Thư nêu tên giấy tờ còn thiếu + mã đăng ký của chính người nhận.
 * @param {string} courseId
 * @param {string[]} ids
 * @param {string} actorId
 */
const remindDossier = async (courseId, ids, actorId) => {
	const wanted = new Set(cleanIds(ids));
	await assertMailOn();
	// require muộn: courseEnrollmentService require nhiều service khác
	const { listEnrollments } = require('./courseEnrollmentService');
	const all = (await listEnrollments(courseId, { sensitive: true })).filter((e) =>
		wanted.has(e.id),
	);
	const eligible = all.filter(
		(e) =>
			(e.status === 'pending' || e.status === 'waitlisted') &&
			e.registration &&
			!e.registration.has_dossier,
	);
	const recent = await recentlyReminded(eligible.map((e) => e.id));
	const targets = eligible.filter((e) => !recent.has(e.id) && e.trainee_email);
	const base = String((await systemSettingService.getValue('PUBLIC_BASE_URL')) || '').replace(
		/\/+$/,
		'',
	);
	const rows = new Map(
		(
			await loadRows(
				courseId,
				targets.map((e) => e.id),
			)
		).map((r) => [r.id, r]),
	);

	for (const e of targets) {
		const r = rows.get(e.id);
		if (!r) continue;
		const missing = e.registration.files_missing.map(labelOf).join(', ');
		const subject = `Nhắc nộp bổ sung hồ sơ đăng ký — mã ${e.registration.code}`;
		const message = [
			`Đăng ký của bạn còn thiếu hồ sơ bắt buộc: ${missing}.`,
			courseLine(r),
			`Vui lòng vào trang Theo dõi đơn đăng ký${base ? ` (${base}/tra-cuu-don-dang-ky)` : ''}, nhập mã đăng ký ${e.registration.code} và số CCCD đã khai để nộp bổ sung.`,
			'Phòng Đào tạo chỉ xét duyệt khi hồ sơ đầy đủ.',
		].join('\n\n');
		mailQueue.enqueue('nhắc nộp hồ sơ đăng ký', () =>
			mailService.send({
				event: 'COURSE_ENROLLMENT',
				to: e.trainee_email,
				subject,
				html: mailService.renderNotificationEmail({
					fullName: e.trainee_name,
					title: subject,
					message,
				}),
			}),
		);
	}
	const sentIds = targets.filter((e) => rows.has(e.id)).map((e) => e.id);
	// Ghi riêng từng người: nội dung (giấy tờ còn thiếu) khác nhau
	for (const e of targets.filter((x) => rows.has(x.id)))
		await enrollmentEventService.record(e.id, 'remind', {
			note: `Còn thiếu: ${e.registration.files_missing.map(labelOf).join(', ')}`,
			actorId,
		});
	return {
		sent: sentIds.length,
		recent: eligible.filter((e) => recent.has(e.id)).length,
		no_email: eligible
			.filter((e) => !recent.has(e.id) && !e.trainee_email)
			.map((e) => e.trainee_name),
		not_needed: all.length - eligible.length + (wanted.size - all.length),
	};
};

module.exports = { bulkProgress, notify, remindDossier, MAX_IDS, REMIND_COOLDOWN_HOURS };
