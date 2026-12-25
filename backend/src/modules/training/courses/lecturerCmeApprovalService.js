/**
 * lecturerCmeApprovalService.js — duyệt CME giảng viên ngay khi xếp lịch học (hộp thoại ở tab
 * Bài học & lịch học). Số dự kiến tính như lúc khóa điểm (courseCmeService) nhưng gồm cả buổi chưa
 * diễn ra, nên dạy đủ lịch thì khóa điểm ra đúng số đã duyệt.
 * Duyệt là cộng ngay vào tổng CME (quyết định 2026-12-24). Khóa điểm tính lại theo số tiết thực dạy:
 * khác số đã duyệt thì dòng CME thôi tính, chờ duyệt lại (TT 32/2023 Điều 6.2.c — theo minh chứng).
 */
const {
	getPool,
	sql,
	withTransaction,
	jsonValues,
	jsonRows,
	nowSql,
} = require('../../../config/db');
const { httpError } = require('../../../utils/httpError');
const { broadcast } = require('../../events/eventService');
const cme = require('./courseCmeService');

const PEOPLE_SQL = `
  SELECT u.id AS user_id, u.full_name, u.staff_number,
         a.hours AS approved_hours, a.credits AS approved_credits, a.approved_at, ab.full_name AS approved_by_name
  FROM users u
  LEFT JOIN course_lecturer_cme_approvals a ON a.course_id = @course_id AND a.user_id = u.id
  LEFT JOIN users ab ON ab.id = a.approved_by
  WHERE a.user_id IS NOT NULL OR u.id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })}
  ORDER BY u.full_name, u.id`;

// Giảng viên chính có buổi trong khóa nhưng chưa có tài khoản ⇒ không ghi được CME
const NO_ACCOUNT_SQL = `
  SELECT DISTINCT l.full_name FROM class_sessions cs
  LEFT JOIN session_lecturers sl ON sl.session_id = cs.id AND sl.role = 'main'
  JOIN lecturers l ON l.id IN (cs.lecturer_id, sl.lecturer_id)
  WHERE cs.course_id = @course_id AND l.user_id IS NULL ORDER BY l.full_name`;

/**
 * { applies, rows, no_account } — applies = false: loại khóa không tự cộng CME, khóa đã hủy hoặc đang
 * tắt công tắc. Dòng hours = 0: đã duyệt nhưng không còn tiết nào trong lịch.
 */
const getPlan = async (courseId) => {
	const pool = await getPool();
	const req = () => pool.request().input('course_id', sql.VarChar(20), courseId);
	const applies =
		(await cme.isOn('CME_AUTO_LECTURER')) &&
		(await cme.courseCmeApplies(courseId)) &&
		!(
			await req().query(`SELECT 1 AS x FROM courses WHERE id = @course_id AND status = 'cancelled'`)
		).recordset[0];
	if (!applies) return { applies, rows: [], no_account: [] };
	const [mode, factor] = [await cme.coMainMode(), await cme.lecturerCreditFactor()];
	const facts = (await req().query(cme.LECTURER_FACTS(mode, { planned: true }))).recordset;
	const hours = new Map(cme.lecturerHours(facts).map((x) => [x.user_id, x.hours]));
	const ids = JSON.stringify([...hours.keys()]);
	const people = (await req().input('ids', sql.NVarChar(sql.MAX), ids).query(PEOPLE_SQL)).recordset;
	const noAccount = (await req().query(NO_ACCOUNT_SQL)).recordset;
	return {
		applies,
		rows: people.map((p) => {
			const planned = hours.get(p.user_id) ?? 0;
			const approved = p.approved_hours != null;
			return {
				user_id: p.user_id,
				full_name: p.full_name,
				staff_number: p.staff_number,
				hours: planned,
				credits: Math.round(planned * factor * 100) / 100,
				status: !approved ? 'new' : Number(p.approved_hours) === planned ? 'approved' : 'changed',
				approved_hours: approved ? Number(p.approved_hours) : null,
				approved_credits: approved ? Number(p.approved_credits) : null,
				approved_by_name: p.approved_by_name,
				approved_at: p.approved_at,
			};
		}),
		no_account: noAccount.map((x) => x.full_name),
	};
};

const ITEMS = jsonRows('@items', 'j', [
	['user_id', 'VARCHAR(20)'],
	['hours', 'DECIMAL(8, 2)'],
	['credits', 'DECIMAL(6, 2)'],
]);

/**
 * Duyệt số CME của các giảng viên đã chọn và cộng ngay; người không còn tiết trong lịch thì bỏ CME đã
 * cộng. Trả lại plan mới.
 * @param {string} courseId
 * @param {Array<{ user_id: string, hours: number, credits: number }>} items hours = số tiết người
 *   duyệt đang thấy — lịch đổi giữa chừng thì 409, không duyệt nhầm số cũ
 * @param {string} actorId
 */
const approve = async (courseId, items, actorId) => {
	const plan = await getPlan(courseId);
	const planned = new Map(plan.rows.map((r) => [r.user_id, r]));
	const picked = new Map();
	for (const x of items) {
		const row = planned.get(x?.user_id);
		if (!row || row.hours !== Number(x.hours))
			throw httpError(409, 'Lịch học vừa thay đổi — đóng rồi mở lại hộp duyệt CME để xem số mới');
		if (row.user_id === actorId)
			throw httpError(403, 'Không tự duyệt CME cho chính mình — nhờ người quản lý CME khác duyệt');
		const credits = Math.round(Number(x.credits) * 100) / 100;
		if (row.hours > 0 && !(credits > 0 && credits < 10000))
			throw httpError(400, `Số tín chỉ của ${row.full_name} phải lớn hơn 0`);
		picked.set(row.user_id, { user_id: row.user_id, hours: row.hours, credits });
	}
	const approved = [...picked.values()].filter((x) => x.hours > 0);
	const removed = [...picked.values()].filter((x) => !x.hours).map((x) => x.user_id);
	const locked = await cme.gradesLocked(courseId);
	await withTransaction(async (tx) => {
		const req = () =>
			new sql.Request(tx)
				.input('course_id', sql.VarChar(20), courseId)
				.input('actor_id', sql.VarChar(20), actorId);
		if (removed.length) {
			const gone = (table, course) =>
				req()
					.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(removed))
					.query(
						`DELETE FROM ${table} WHERE ${course} = @course_id AND user_id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })}`,
					);
			await gone('course_lecturer_cme_approvals', 'course_id');
			await gone('cme_records', "source_type = 'course_lecturer' AND source_id");
		}
		if (!approved.length) return;
		await req().input('items', sql.NVarChar(sql.MAX), JSON.stringify(approved)).query(`
      INSERT INTO course_lecturer_cme_approvals (course_id, user_id, hours, credits, approved_by)
      SELECT @course_id, j.user_id, j.hours, j.credits, @actor_id FROM ${ITEMS}
      ON CONFLICT (course_id, user_id) DO UPDATE SET hours = EXCLUDED.hours, credits = EXCLUDED.credits,
        approved_by = EXCLUDED.approved_by, approved_at = ${nowSql}`);
		if (!locked) await cme.writePlanned(req, approved);
	});
	// Đã khóa điểm: ghi theo số tiết thực dạy, không theo lịch
	if (locked) await cme.writeLecturers(courseId, actorId, { canApprove: true });
	broadcast('update', { entity: 'cme_record' });
	return getPlan(courseId);
};

module.exports = { getPlan, approve };
