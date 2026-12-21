/**
 * practiceCodeService.js — Mã thực hành GPHN = Mã học viên + "." + hậu tố loại (736.ĐD,
 * 724.BS, 714.KTV), như cột "Mã thực hành" của sổ thực hành.
 *
 *   - Hậu tố: training_programs.practice_code_suffix; trống thì suy từ mã chương trình
 *     (GPHN_BS_1 → BS, GPHN_KTVXN_2 → KTV, GPHN_DTH_1 → ĐD — sổ đổi DTH sang ĐD từ mã 720).
 *   - Số: Mã học viên của chính người đó (trainees.legacy_code, hoặc số trong mã thực hành
 *     cũ của họ / của bản ghi học viên trùng CCCD) nếu số + hậu tố chưa có ai dùng; không
 *     thì số lớn nhất đang có (Mã học viên lẫn mã thực hành) + 1.
 *   - Cấp lúc DUYỆT hồ sơ của khóa GPHN (assignOnApprove) và lúc xếp lịch nếu hồ sơ vẫn
 *     chưa có mã. Khóa advisory 'practice_code' giữ tới hết transaction ⇒ 2 người duyệt
 *     cùng lúc không lấy trùng số (trước đây chỉ dựa vào UQ_enroll_practice_code báo lỗi).
 */
const { sql, queryAll, tryCastInt, lockResource } = require('../../../config/db');
const { httpError } = require('../../../utils/httpError');
const { GPHN_TYPE } = require('./courseKind');

const LOCK = 'practice_code';

/** Hậu tố mặc định theo mã chương trình (null = không phải chương trình GPHN). */
const defaultSuffix = (programCode) => {
	const base = /^GPHN_([A-Z]+)_/.exec(programCode ?? '')?.[1];
	if (!base) return null;
	if (base.startsWith('KTV')) return 'KTV';
	if (base === 'DTH') return 'ĐD';
	return base;
};

/** p: { practice_code_suffix, program_code } */
const suffixOf = (p) =>
	String(p.practice_code_suffix ?? '').trim() || defaultSuffix(p.program_code);

const numberOf = (code) => {
	const n = parseInt(String(code ?? ''), 10);
	return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * Mã mới cho 1 hồ sơ (chưa ghi). Gọi trong transaction: giữ khóa tới commit.
 * e: { trainee_id, program_code, practice_code_suffix }. Trả { code, number } —
 * number != null ⇒ ghi vào trainees.legacy_code nếu học viên chưa có.
 */
const nextPracticeCode = async (tx, e) => {
	const suffix = suffixOf(e);
	if (!suffix) return { code: null, number: null };
	if (!(await lockResource(tx, LOCK, 10000)))
		throw httpError(503, 'Đang cấp mã thực hành cho hồ sơ khác, vui lòng thử lại.');
	const [codes, max, own] = await queryAll(
		tx.request().input('trainee_id', sql.VarChar(20), e.trainee_id),
		[
			'SELECT practice_code FROM course_enrollments WHERE practice_code IS NOT NULL',
			`SELECT MAX(${tryCastInt('legacy_code')}) AS max_legacy FROM trainees`,
			// Số của chính người này: legacy_code, rồi số trong mã thực hành cũ — của học viên
			// và của bản ghi học viên trùng CCCD (người từng được nhập 2 lần)
			`
      SELECT ${tryCastInt('o.legacy_code')} AS n, e2.practice_code, CASE WHEN o.id = t.id THEN 0 ELSE 1 END AS other
      FROM trainees t
      JOIN trainees o ON o.id = t.id OR (t.national_id IS NOT NULL AND o.national_id = t.national_id)
      LEFT JOIN course_enrollments e2 ON e2.trainee_id = o.id AND e2.practice_code IS NOT NULL
      WHERE t.id = @trainee_id
      ORDER BY other, o.id`,
		],
	);
	const used = new Set(codes.map((x) => x.practice_code));
	const mine = [];
	for (const r of own)
		for (const n of [r.n, numberOf(r.practice_code)]) if (n && !mine.includes(n)) mine.push(n);
	const reuse = mine.find((n) => !used.has(`${n}.${suffix}`));
	if (reuse) return { code: `${reuse}.${suffix}`, number: reuse };
	const top = Math.max(0, max[0]?.max_legacy ?? 0, ...[...used].map(numberOf).filter(Boolean));
	return { code: `${top + 1}.${suffix}`, number: top + 1 };
};

/** Ghi mã (chỉ khi hồ sơ còn trống) + Mã học viên (chỉ khi học viên còn trống). */
const writeCode = async (tx, enrollmentId, traineeId, { code, number }, actorId) => {
	if (!code) return;
	await tx
		.request()
		.input('id', sql.VarChar(20), enrollmentId)
		.input('code', sql.NVarChar(30), code)
		.input('actor_id', sql.VarChar(20), actorId ?? null)
		.query(
			'UPDATE course_enrollments SET practice_code = @code, updated_by = COALESCE(@actor_id, updated_by) WHERE id = @id AND practice_code IS NULL',
		);
	if (number != null)
		await tx
			.request()
			.input('trainee_id', sql.VarChar(20), traineeId)
			.input('number', sql.NVarChar(50), String(number))
			.query(
				'UPDATE trainees SET legacy_code = @number WHERE id = @trainee_id AND legacy_code IS NULL',
			);
};

/**
 * Duyệt hồ sơ của khóa GPHN ⇒ cấp mã thực hành ngay (để in Đơn đề nghị, giấy tờ, sổ).
 * Hồ sơ đã có mã / không có chương trình / khóa không phải GPHN: bỏ qua. Trả mã đã cấp.
 */
const assignOnApprove = async (tx, enrollmentId, actorId) => {
	const e = (
		await tx.request().input('id', sql.VarChar(20), enrollmentId).query(`
      SELECT e.trainee_id, e.practice_code, c.training_type_id,
             tp.code AS program_code, tp.practice_code_suffix
      FROM course_enrollments e
      JOIN courses c ON c.id = e.course_id
      JOIN training_programs tp ON tp.id = e.program_id
      WHERE e.id = @id`)
	).recordset[0];
	if (!e || e.practice_code || e.training_type_id !== GPHN_TYPE) return null;
	const next = await nextPracticeCode(tx, e);
	await writeCode(tx, enrollmentId, e.trainee_id, next, actorId);
	return next.code;
};

module.exports = { defaultSuffix, suffixOf, nextPracticeCode, assignOnApprove, GPHN_TYPE };
