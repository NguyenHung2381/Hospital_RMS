/**
 * admissionEmail.js — thư "Thông báo trúng tuyển khóa đào tạo" theo mẫu Word của Trung tâm Đào tạo
 * & CĐT: thông tin khai giảng (giờ / ngày / địa điểm), thủ tục (nhóm Zalo lớp, học phí, giấy tờ
 * nộp ngày khai giảng) và người liên hệ.
 *
 * Gửi khi nào: học viên đã được duyệt VÀ lớp của học viên đã mở (ready). Khóa ĐTLT / CTCV có lớp
 * (programClassService) chỉ có ngày khai giảng khi cán bộ bấm "Mở lớp" ⇒
 *   - bấm Mở lớp (openClass): gửi cho mọi học viên đã duyệt của lớp;
 *   - duyệt / kéo từ danh sách chờ / chuyển đợt vào lớp ĐÃ mở: gửi ngay cho người đó;
 *   - duyệt vào lớp chưa mở: chỉ báo "đã duyệt", thư này đợi tới lúc mở lớp.
 * Khóa không có cơ chế mở lớp (GPHN, loại hình khác): gửi ngay khi duyệt.
 *
 * Nguồn dữ liệu của từng chỗ trống trong mẫu:
 *   - Giờ, ngày khai giảng, phòng: buổi học đầu tiên của lớp học viên (class_sessions, gồm buổi
 *     chung class_id NULL); chưa xếp lịch thì ngày bắt đầu của lớp / khóa, phòng = địa điểm lớp.
 *   - Thời gian học: ngày bắt đầu – kết thúc của hồ sơ (GPHN) / lớp / khóa.
 *   - Link Zalo: nhóm Zalo của lớp (course_programs.zalo_group_url — classZaloGroupService).
 *   - Học phí: số phải nộp của lượt ghi danh (enrollment_fees, chưa chốt thì học phí chương
 *     trình − miễn giảm, như tuitionService). Không có học phí ⇒ bỏ dòng học phí.
 *   - Hạn nộp học phí: ngày khai giảng (hệ thống chưa có hạn nộp riêng).
 *   - Địa chỉ trung tâm, người liên hệ: Cấu hình hệ thống (TRAINING_ADMISSION_ADDRESS /
 *     TRAINING_ADMISSION_CONTACT), chưa khai thì theo mẫu.
 *   - Giấy tờ nộp ngày khai giảng: nội viện (trainees.staff_user_id) ký hợp đồng học tập,
 *     ngoại viện nộp ảnh 3x4.
 * Thiếu dữ liệu nào thì câu đó thay bằng lời báo "Trung tâm sẽ thông báo sau", không để chỗ trống.
 */
const { getPool, sql, jsonValues } = require('../../../config/db');
const logger = require('../../../config/logger');
const systemSettingService = require('../../settings/systemSettingService');
const mailService = require('../../notifications/mailService');
const mailQueue = require('../../notifications/mailQueue');
const programClassService = require('./programClassService');
const { fmtDateUTC } = require('../../../utils/vnDate');

const SUBJECT_PREFIX = '[TRUNG TÂM ĐÀO TẠO & CĐT - BVHNĐK NGHỆ AN]';
const DEFAULT_ADDRESS =
	'Trung tâm Đào tạo & CĐT – BVHNĐK Nghệ An (Đại lộ Lê Nin, P. Vinh Phú, TP. Vinh)';
const DEFAULT_CONTACT = 'Nguyễn Tố Mai (Chuyên viên TT ĐT&CĐT) – ĐT/Zalo: 0944573759';
const LATER = 'Trung tâm sẽ thông báo sau';

// Lớp của hồ sơ: theo chương trình (CLASS_JOIN_SQL); hồ sơ cũ chưa có chương trình thì lấy lớp
// duy nhất của khóa (khóa nhiều chương trình ⇒ không đoán, coi như chưa có lớp).
// ready = 1: đã duyệt và (khóa không theo lớp / không xác định được lớp / lớp đã mở).
const ADMISSION_SQL = (where) => `
  SELECT e.id, t.full_name, t.email, t.staff_user_id, c.name AS course_name,
         CASE WHEN e.status = 'approved'
               AND (NOT ${programClassService.APPLIES_SQL('c')} OR cp.id IS NULL OR cp.opened_at IS NOT NULL)
              THEN 1 ELSE 0 END AS ready,
         COALESCE(e.start_date, cp.start_date,
                  CASE WHEN cp.id IS NULL OR cp.class_no = 1 THEN c.start_date END) AS start_date,
         COALESCE(e.end_date, cp.end_date,
                  CASE WHEN cp.id IS NULL OR cp.class_no = 1 THEN c.end_date END) AS end_date,
         cp.location, cp.zalo_group_url,
         COALESCE(f.base_amount, tp.tuition_fee) AS base_amount,
         COALESCE(f.discount_amount, 0) AS discount_amount,
         s.session_date, s.start_time, s.room
  FROM course_enrollments e
  JOIN trainees t ON t.id = e.trainee_id
  JOIN courses c ON c.id = e.course_id
  LEFT JOIN course_programs cp
    ON (e.program_id IS NOT NULL AND ${programClassService.CLASS_JOIN_SQL('cp', 'e')})
    OR (e.program_id IS NULL AND cp.course_id = e.course_id
        AND NOT EXISTS (SELECT 1 FROM course_programs o WHERE o.course_id = e.course_id AND o.id <> cp.id))
  LEFT JOIN training_programs tp ON tp.id = e.program_id
  LEFT JOIN enrollment_fees f ON f.enrollment_id = e.id
  LEFT JOIN LATERAL (
    SELECT cs.session_date, cs.start_time, cs.room
    FROM class_sessions cs
    WHERE cs.course_id = e.course_id AND (cs.class_id IS NULL OR cs.class_id = cp.id)
    ORDER BY cs.session_date, cs.start_time NULLS LAST
    LIMIT 1
  ) s ON true
  WHERE ${where}
`;

/** Dữ liệu điền mẫu của 1 lượt ghi danh; null nếu không có. */
const loadAdmission = async (enrollmentId) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('id', sql.VarChar(20), enrollmentId)
		.query(ADMISSION_SQL('e.id = @id'));
	return r.recordset[0] ?? null;
};

/** Như loadAdmission cho nhiều lượt ghi danh (thứ tự tùy ý). */
const loadAdmissions = async (enrollmentIds) => {
	if (!enrollmentIds.length) return [];
	const pool = await getPool();
	const r = await pool
		.request()
		.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(enrollmentIds))
		.query(ADMISSION_SQL(`e.id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })}`));
	return r.recordset;
};

const clean = (v) => {
	const s = String(v ?? '').trim();
	return s || null;
};

// 'dd/mm – dd/mm/yyyy' khi cùng năm (như mẫu), khác năm thì ghi đủ năm cả hai đầu.
const periodText = (start, end) => {
	const a = fmtDateUTC(start);
	const b = fmtDateUTC(end);
	if (!a || !b) return a || b || '';
	return a.slice(6) === b.slice(6) ? `${a.slice(0, 5)} – ${b}` : `${a} – ${b}`;
};

const moneyText = (n) => Number(n).toLocaleString('vi-VN');

/**
 * Chuyển dữ liệu thô thành các câu điền vào mẫu (thuần — test được không cần DB).
 * @param {any} row kết quả loadAdmission
 * @param {{ address?: string | null, contact?: string | null }} [settings]
 */
const buildAdmission = (row, settings = {}) => {
	const openDate = row.session_date || row.start_date || null;
	const openTime = row.session_date ? clean(row.start_time) : null;
	const openDay = fmtDateUTC(openDate);
	const period = periodText(row.start_date, row.end_date);
	const due = Number(row.base_amount ?? 0) - Number(row.discount_amount ?? 0);
	const room = clean(row.room) || clean(row.location);
	const address = clean(settings.address) || DEFAULT_ADDRESS;
	return {
		fullName: clean(row.full_name) || 'học viên',
		courseName: clean(row.course_name) || '',
		openWhen: openDay ? `${openTime ? `${openTime}, ` : ''}ngày ${openDay}` : null,
		period: period || null,
		place: room ? `${room}, ${address}` : address,
		zaloUrl: clean(row.zalo_group_url),
		fee: due > 0 ? moneyText(due) : null,
		feeDue: openDay || null,
		internal: !!row.staff_user_id,
		contact: clean(settings.contact) || DEFAULT_CONTACT,
	};
};

const subjectOf = (d) =>
	`${SUBJECT_PREFIX} THÔNG BÁO TRÚNG TUYỂN KHÓA ĐÀO TẠO ${d.courseName.toLocaleUpperCase('vi-VN')}`;

// ─── HTML (bảng + style inline như các thư khác của mailService) ─────────────────────────
const esc = (s) => mailService.escapeHtml(s);
const P = 'margin:0 0 12px;font-size:15px;line-height:1.6;';
const H = 'margin:20px 0 8px;font-size:15px;line-height:1.6;font-weight:bold;color:#087c3b;';
const UL = 'margin:0 0 4px;padding-left:22px;font-size:15px;line-height:1.6;';
const LI = 'margin:0 0 6px;';
const NOTE = 'color:#6b7280;';

const li = (html) => `<li style="${LI}">${html}</li>`;

const renderAdmissionEmail = (d, note = null) => {
	const when = d.openWhen
		? `${esc(d.openWhen)}${d.period ? ` <em style="${NOTE}">(Thời gian học: ${esc(d.period)})</em>` : ''}.`
		: `${LATER}.`;
	const zalo = d.zaloUrl
		? `<a href="${esc(d.zaloUrl)}" target="_blank" style="color:#087c3b;word-break:break-all;">${esc(d.zaloUrl)}</a>`
		: `${LATER}`;
	const fee = d.fee
		? li(
				`<strong>Học phí (${esc(d.fee)} VNĐ):</strong> Hoàn thành trước ngày ${d.feeDue ? esc(d.feeDue) : 'khai giảng'}. ` +
					'Sau khi chuyển khoản, vui lòng <strong>gửi biên lai vào nhóm Zalo</strong> để đối soát và nhận hóa đơn điện tử trên nhóm.',
			)
		: '';
	const paper = d.internal
		? `<em>Học viên nội viện:</em> Ký <strong>Hợp đồng học tập trực tiếp</strong>.`
		: `<em>Học viên ngoại viện:</em> Nộp <strong>01</strong> ảnh 3x4 (ghi rõ họ tên, ngày sinh mặt sau) để làm thẻ học viên.`;
	return mailService.renderShell(
		'Thông báo trúng tuyển khóa đào tạo',
		`<tr><td style="padding:0 32px 28px;">
			<p style="${P}"><strong>Kính gửi Anh/Chị ${esc(d.fullName)},</strong></p>
			<p style="${P}">Trung tâm Đào tạo và Chỉ đạo tuyến – BVHNĐK Nghệ An chúc mừng Anh/Chị đã trúng tuyển khóa đào tạo <strong>${esc(d.courseName)}</strong>.</p>
			<p style="${H}">1. Thông tin khai giảng:</p>
			<ul style="${UL}">
				${li(`<strong>Thời gian:</strong> ${when}`)}
				${li(`<strong>Địa điểm:</strong> ${esc(d.place)}.`)}
			</ul>
			<p style="${H}">2. Thủ tục cần thực hiện:</p>
			<ul style="${UL}">
				${li(`<strong>Tham gia nhóm Zalo lớp:</strong> ${zalo} <em style="${NOTE}">(để lấy số tài khoản đóng học phí, thông tin khóa học)</em>.`)}
				${fee}
				${li(`<strong>Ngày khai giảng:</strong><ul style="margin:6px 0 0;padding-left:20px;"><li style="${LI}">${paper}</li></ul>`)}
			</ul>
			${note ? `<p style="${P}margin-top:16px;"><strong>Ghi chú:</strong> <span style="white-space:pre-line;">${esc(note)}</span></p>` : ''}
			<p style="${P}margin-top:16px;"><strong>Liên hệ hỗ trợ:</strong> ${esc(d.contact)}</p>
			<p style="margin:0;font-size:15px;line-height:1.6;">Trân trọng!</p>
		</td></tr>`,
	);
};

const loadSettings = async () => {
	const [address, contact] = await Promise.all([
		systemSettingService.getValue('TRAINING_ADMISSION_ADDRESS', ''),
		systemSettingService.getValue('TRAINING_ADMISSION_CONTACT', ''),
	]);
	return { address, contact };
};

const mailOf = (row, settings, note = null) => {
	const d = buildAdmission(row, settings);
	return {
		to: row.email,
		subject: subjectOf(d),
		html: renderAdmissionEmail(d, clean(note)),
		ready: !!Number(row.ready),
	};
};

/**
 * Thư trúng tuyển của 1 lượt ghi danh: { to, subject, html, ready } — null nếu học viên không có
 * email. ready = false: lớp chưa mở (hoặc chưa duyệt) — người gọi chưa nên gửi.
 * @param {string} enrollmentId
 * @param {string | null} [note] ghi chú của người duyệt (thêm thành dòng "Ghi chú")
 */
const composeAdmissionEmail = async (enrollmentId, note = null) => {
	const row = await loadAdmission(enrollmentId);
	if (!row?.email) return null;
	return mailOf(row, await loadSettings(), note);
};

/** Xếp 1 thư trúng tuyển vào hàng đợi gửi nền. */
const enqueueMail = (mail) =>
	mailQueue.enqueue('thư trúng tuyển', () =>
		mailService.send({
			event: 'COURSE_ENROLLMENT',
			to: mail.to,
			subject: mail.subject,
			html: mail.html,
			attachments: [mailService.LOGO_ATTACHMENT],
		}),
	);

/**
 * Gửi thư trúng tuyển cho các lượt ghi danh vừa được xếp vào lớp (mở lớp, kéo từ danh sách chờ,
 * chuyển đợt): người đã sẵn sàng (đã duyệt, lớp đã mở) nhận thư; còn lại chuyển cho `otherwise`
 * (thư báo ngắn cũ của nơi gọi). Chạy nền — lỗi chỉ ghi log, không làm hỏng thao tác đã ghi.
 * @param {string[]} enrollmentIds
 * @param {{ otherwise?: (ids: string[]) => any }} [opts]
 */
const sendAdmissionEmails = (enrollmentIds, { otherwise } = {}) =>
	(async () => {
		if (!enrollmentIds.length) return;
		let rows;
		try {
			rows = await loadAdmissions(enrollmentIds);
		} catch (err) {
			// Không dựng được thư ⇒ vẫn gửi thư báo ngắn, học viên không mất tin
			logger.error('[mail] đọc dữ liệu thư trúng tuyển lỗi:', err);
			if (otherwise) otherwise(enrollmentIds);
			return;
		}
		const readyIds = new Set(rows.filter((r) => Number(r.ready)).map((r) => r.id));
		const rest = enrollmentIds.filter((id) => !readyIds.has(id));
		if (rest.length && otherwise) otherwise(rest);
		const settings = await loadSettings();
		for (const row of rows)
			if (readyIds.has(row.id) && clean(row.email)) enqueueMail(mailOf(row, settings));
	})().catch((err) => logger.error('[mail] thư trúng tuyển:', err));

module.exports = {
	composeAdmissionEmail,
	sendAdmissionEmails,
	enqueueMail,
	buildAdmission,
	renderAdmissionEmail,
	subjectOf,
	DEFAULT_ADDRESS,
	DEFAULT_CONTACT,
};
