/**
 * programCompliance.js — kiểm tra trước khi mở lớp / khai giảng khóa đào tạo liên tục theo
 * Thông tư 32/2023/TT-BYT Điều 4 khoản 1:
 *   a, d  chương trình đã thẩm định, ban hành và công khai;
 *   b, h  kế hoạch lớp đã công khai trước khi tổ chức;
 *   Điều 9 khoản 5 — đã gửi thông báo cơ sở (Phụ lục IV) có chương trình này;
 *   Điều 4 khoản 1 điểm c — tổ chức trực tiếp hoặc trực tiếp kết hợp trực tuyến (không thuần
 *   trực tuyến);
 *   phạm vi chuyên môn — lĩnh vực của chương trình nằm trong lĩnh vực cơ sở được phê duyệt.
 * Mặc định chỉ cảnh báo; cài đặt PROGRAM_REQUIRE_ISSUED = true thì chương trình chưa ban hành
 * bị chặn mở lớp. Chỉ áp cho khóa ĐTLT / CTCV (CLASS_TYPES).
 */
const { getPool, sql } = require('../../../config/db');
const { httpError } = require('../../../utils/httpError');
const { CLASS_TYPES } = require('../courses/classTypes');
const { facilityInfo } = require('../../cme/cmeFacility');
const { isFeatureEnabled } = require('../../settings/featureFlags');
const { dateKey } = require('../../../utils/vnDate');

/**
 * Cảnh báo từ dữ liệu (hàm thuần — test được).
 * @param {Record<string, any>} r  dòng ghép khóa + chương trình
 * @param {{ approvedFields: string[], programDossier?: boolean }} f  programDossier: false = công
 *   tắc Hồ sơ chương trình TT 32 đang tắt ⇒ bỏ cảnh báo chưa ban hành / chưa công khai
 * @returns {{ code: string, message: string }[]}
 */
const warningsOf = (r, f) => {
	const out = [];
	if (f.programDossier === false) {
		// Không theo dõi hồ sơ chương trình ⇒ không cảnh báo trạng thái ban hành
	} else if (r.dossier_status !== 'issued')
		out.push({
			code: 'program_not_issued',
			message: `Chương trình "${r.program_name}" chưa được thẩm định và ban hành (hồ sơ chương trình — Phụ lục III).`,
		});
	else if (!r.published_at)
		out.push({
			code: 'program_not_published',
			message: `Chương trình "${r.program_name}" đã ban hành nhưng chưa công khai trên trang công khai.`,
		});
	if (!r.notice_sent)
		out.push({
			code: 'notice_not_sent',
			message: 'Chưa có thông báo cơ sở (Phụ lục IV) đã gửi cho chương trình này.',
		});
	const start = dateKey(r.start_date);
	const planAt = dateKey(r.plan_published_at);
	if (!planAt)
		out.push({ code: 'plan_not_published', message: 'Kế hoạch lớp chưa được công khai.' });
	else if (start && planAt >= start)
		out.push({
			code: 'plan_published_late',
			message: 'Kế hoạch lớp phải công khai trước ngày tổ chức.',
		});
	if (!r.delivery_mode)
		out.push({
			code: 'delivery_mode_missing',
			message: 'Chưa chọn hình thức tổ chức (trực tiếp / trực tiếp kết hợp trực tuyến).',
		});
	if (
		f.approvedFields.length &&
		r.professional_field_id &&
		!f.approvedFields.includes(r.professional_field_id)
	)
		out.push({
			code: 'field_out_of_scope',
			message: `Lĩnh vực "${r.field_name ?? r.professional_field_id}" của chương trình không thuộc phạm vi chuyên môn cơ sở được phê duyệt.`,
		});
	return out;
};

/**
 * Cảnh báo cho 1 chương trình trong 1 khóa; khóa không thuộc CLASS_TYPES ⇒ [].
 * @param {string} courseId
 * @param {string} programId
 */
const courseProgramWarnings = async (courseId, programId) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('course_id', sql.VarChar(20), courseId)
		.input('program_id', sql.VarChar(20), programId).query(`
    SELECT c.training_type_id, c.delivery_mode, c.plan_published_at,
           COALESCE(cp.start_date, c.start_date) AS start_date,
           tp.name AS program_name, tp.dossier_status, tp.published_at, tp.professional_field_id,
           pf.name AS field_name,
           EXISTS (SELECT 1 FROM cme_notice_programs np JOIN cme_facility_notices n ON n.id = np.notice_id
                   WHERE np.program_id = tp.id AND n.sent_at IS NOT NULL) AS notice_sent
    FROM courses c
    JOIN training_programs tp ON tp.id = @program_id
    LEFT JOIN course_programs cp ON cp.course_id = c.id AND cp.program_id = tp.id AND cp.class_no = 1
    LEFT JOIN professional_fields pf ON pf.id = tp.professional_field_id
    WHERE c.id = @course_id`);
	const row = r.recordset[0];
	if (!row || !CLASS_TYPES.includes(row.training_type_id)) return { warnings: [], row: null };
	const f = {
		...(await facilityInfo()),
		programDossier: await isFeatureEnabled('PROGRAM_DOSSIER'),
	};
	return { warnings: warningsOf(row, f), row };
};

/**
 * Trước khi mở lớp: chặn nếu PROGRAM_REQUIRE_ISSUED và chương trình chưa ban hành; luôn chặn
 * khi khóa chọn hình thức thuần trực tuyến (không có trong CHECK, phòng dữ liệu cũ). Trả danh
 * sách cảnh báo để giao diện hiện.
 */
const assertCanOpen = async (courseId, programId) => {
	const { warnings, row } = await courseProgramWarnings(courseId, programId);
	if (!row) return [];
	const f = await facilityInfo();
	// Công tắc Hồ sơ chương trình tắt ⇒ không ai ban hành được chương trình, không chặn mở lớp
	if (
		f.requireIssuedProgram &&
		row.dossier_status !== 'issued' &&
		(await isFeatureEnabled('PROGRAM_DOSSIER'))
	)
		throw httpError(
			409,
			`Chưa mở được lớp: chương trình "${row.program_name}" chưa được ban hành. Hoàn thiện hồ sơ chương trình (thẩm định, quyết định ban hành) trước — Cài đặt → Tín chỉ CME đang bật "Chặn mở lớp từ chương trình chưa ban hành".`,
		);
	return warnings;
};

/** Cảnh báo mọi chương trình của khóa (tab Tổng quan khóa học). */
const courseWarnings = async (courseId) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('course_id', sql.VarChar(20), courseId)
		.query('SELECT DISTINCT program_id FROM course_programs WHERE course_id = @course_id');
	const out = [];
	for (const { program_id } of r.recordset) {
		const { warnings, row } = await courseProgramWarnings(courseId, program_id);
		if (row && warnings.length) out.push({ program_id, program_name: row.program_name, warnings });
	}
	return out;
};

module.exports = { assertCanOpen, courseWarnings, courseProgramWarnings, _test: { warningsOf } };
