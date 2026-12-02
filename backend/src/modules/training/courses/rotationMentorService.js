/**
 * rotationMentorService.js — quy tắc chọn người hướng dẫn (NHD) cho vòng thực hành GPHN
 * (tách khỏi enrollmentRotationService.js):
 *   - maxMentorLoad / mentorEligibleOnly: cấu hình PRACTICE_MENTOR_MAX_TRAINEES (mặc định 5) và
 *     PRACTICE_MENTOR_ELIGIBLE_ONLY (mặc định bật — chỉ NHD trong danh sách đủ điều kiện).
 *   - mentorBusy + loadOf: số học viên khác NHD kèm CÙNG LÚC (đỉnh) trong khoảng ngày của vòng.
 *   - assertMentorAllowed: chặn (409) khi đổi sang NHD ngoài danh sách / đã kèm đủ học viên.
 *   - mentorOptions: gợi ý NHD kèm số học viên đang kèm + lý do không chọn được.
 */
const { getPool, sql, jsonRows } = require('../../../config/db');
const { httpError } = require('../../../utils/httpError');
const systemSettingService = require('../../settings/systemSettingService');
const staffLicenseService = require('../../staffLicenses/staffLicenseService');
const { peakLoad, dayStr } = require('./rotationPlanner');

const maxMentorLoad = async () => {
	const n = parseInt(
		String(await systemSettingService.getValue('PRACTICE_MENTOR_MAX_TRAINEES', '5')),
		10,
	);
	return Number.isFinite(n) && n > 0 ? n : 5;
};

// Chỉ chọn NHD trong danh sách đủ điều kiện (staff_practice_licenses.mentor_eligible) — mặc định bật
const mentorEligibleOnly = async () =>
	String(await systemSettingService.getValue('PRACTICE_MENTOR_ELIGIBLE_ONLY', 'true')) !== 'false';

/**
 * Vòng còn đang / sẽ học (chưa có kết quả) của các NHD, giao [s, e], trừ hồ sơ `exceptEnrollment`;
 * bỏ hồ sơ bị từ chối / nghỉ học. Dùng để tính số học viên NHD kèm cùng lúc (peakLoad).
 */
const mentorBusy = async (pool, mentorIds, s, e, exceptEnrollment) => {
	const ids = [...new Set(mentorIds.filter(Boolean))];
	if (!ids.length || !s || !e) return [];
	const r = await pool
		.request()
		.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids.map((id) => ({ id }))))
		.input('s', sql.Date, dayStr(s))
		.input('e', sql.Date, dayStr(e))
		.input('except', sql.VarChar(20), exceptEnrollment || '').query(`
      SELECT o.mentor_user_id, o.enrollment_id, o.start_date, o.end_date
      FROM enrollment_rotations o
      JOIN course_enrollments ce ON ce.id = o.enrollment_id
      WHERE o.mentor_user_id IN (SELECT j.id FROM ${jsonRows('@ids', 'j', [['id', 'VARCHAR(20)']])})
        AND o.result = 'pending' AND o.start_date <= @e AND o.end_date >= @s AND o.enrollment_id <> @except
        AND ce.status <> 'rejected' AND COALESCE(ce.progress_status, 'in_progress') <> 'dropped'`);
	return r.recordset.map((b) => ({
		...b,
		start_date: dayStr(b.start_date),
		end_date: dayStr(b.end_date),
	}));
};

// Đỉnh số học viên khác mà `mentorId` kèm cùng lúc trong [s, e] — từ kết quả mentorBusy.
const loadOf = (busy, mentorId, s, e) =>
	peakLoad(
		busy.filter((b) => b.mentor_user_id === mentorId),
		dayStr(s),
		dayStr(e),
	);

const fmtDay = (v) => {
	const d = dayStr(v);
	return d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '';
};

/**
 * Chặn chọn NHD (đổi sang người KHÁC người đang gán — "Làm mới" bản chụp không bị chặn):
 *  - cấu hình chỉ cho NHD đủ điều kiện mà người này chưa có trong danh sách ⇒ 409;
 *  - người này đã kèm đủ N học viên khác cùng lúc trong khoảng ngày của vòng ⇒ 409.
 * Ngày lấy theo giá trị mới (nếu đổi cùng lúc) rồi mới tới ngày đang lưu.
 */
const assertMentorAllowed = async (pool, rotationId, data) => {
	const cur = (
		await pool
			.request()
			.input('id', sql.VarChar(20), rotationId)
			.input('uid', sql.VarChar(20), data.mentor_user_id).query(`
        SELECT r.enrollment_id, r.mentor_user_id, r.start_date, r.end_date, u.full_name,
               COALESCE(sl.mentor_eligible, 'false') AS mentor_eligible
        FROM enrollment_rotations r
        LEFT JOIN users u ON u.id = @uid
        LEFT JOIN staff_practice_licenses sl ON sl.user_id = @uid
        WHERE r.id = @id`)
	).recordset[0];
	if (!cur) throw httpError(404, 'Không tìm thấy vòng thực hành.');
	if (cur.mentor_user_id === data.mentor_user_id) return;
	const name = cur.full_name || 'Người này';
	if (!cur.mentor_eligible && (await mentorEligibleOnly()))
		throw httpError(
			409,
			`${name} chưa có trong danh sách người hướng dẫn đủ điều kiện — đánh dấu ở màn Hồ sơ hành nghề (CCHN) hoặc nhập Phụ lục 1.`,
		);
	const s = data.start_date || cur.start_date;
	const e = data.end_date || cur.end_date;
	if (!s || !e) return;
	const [busy, maxLoad] = await Promise.all([
		mentorBusy(pool, [data.mentor_user_id], s, e, cur.enrollment_id),
		maxMentorLoad(),
	]);
	const load = loadOf(busy, data.mentor_user_id, s, e);
	if (load + 1 > maxLoad)
		throw httpError(
			409,
			`${name} đang hướng dẫn ${load} học viên cùng lúc trong ${fmtDay(s)}–${fmtDay(e)} (tối đa ${maxLoad}) — chọn người khác hoặc đổi ngày vòng.`,
		);
};

/**
 * Gợi ý NHD cho 1 vòng: tìm như /staff-licenses/mentors (gõ tên / MNV / số CCHN; chưa gõ
 * thì nhân sự của khoa vòng), kèm số học viên đang kèm cùng lúc trong khoảng ngày của vòng
 * và lý do không chọn được (ngoài danh sách đủ điều kiện / đã đủ học viên).
 */
const mentorOptions = async (rotationId, { search = '' } = {}) => {
	const pool = await getPool();
	const rot = (
		await pool
			.request()
			.input('id', sql.VarChar(20), rotationId)
			.query(
				'SELECT enrollment_id, department_id, start_date, end_date FROM enrollment_rotations WHERE id = @id',
			)
	).recordset[0];
	if (!rot) throw httpError(404, 'Không tìm thấy vòng thực hành.');
	const [eligibleOnly, maxLoad] = await Promise.all([mentorEligibleOnly(), maxMentorLoad()]);
	const q = String(search ?? '').trim();
	const people = await staffLicenseService.getMentors({
		search: q || undefined,
		department_id: q ? undefined : rot.department_id || undefined,
		limit: 15,
	});
	const busy = await mentorBusy(
		pool,
		people.map((p) => p.user_id),
		rot.start_date,
		rot.end_date,
		rot.enrollment_id,
	);
	const rows = people.map((p) => {
		const eligible = !!p.mentor_eligible;
		const load =
			rot.start_date && rot.end_date ? loadOf(busy, p.user_id, rot.start_date, rot.end_date) : null;
		const blocked =
			eligibleOnly && !eligible
				? 'Chưa có trong danh sách NHD đủ điều kiện'
				: load != null && load + 1 > maxLoad
					? `Đã kèm đủ ${maxLoad} học viên cùng lúc`
					: null;
		return { ...p, mentor_eligible: eligible, load, blocked };
	});
	// Người chọn được lên trước, rồi ít học viên trước; giữ thứ tự tìm kiếm khi hòa
	rows.sort((a, b) => Number(!!a.blocked) - Number(!!b.blocked) || (a.load ?? 0) - (b.load ?? 0));
	let eligibleTotal = null;
	if (eligibleOnly)
		eligibleTotal = (
			await pool
				.request()
				.query("SELECT COUNT(*) AS n FROM staff_practice_licenses WHERE mentor_eligible = 'true'")
		).recordset[0].n;
	return {
		rows,
		max_mentor_load: maxLoad,
		eligible_only: eligibleOnly,
		eligible_total: eligibleTotal,
	};
};

module.exports = {
	maxMentorLoad,
	mentorEligibleOnly,
	mentorBusy,
	loadOf,
	assertMentorAllowed,
	mentorOptions,
};
