/**
 * lecturerTeachingHoursService.js — Số tiết giảng của từng giảng viên theo từng khóa đào tạo
 * (màn Giảng viên, tab "Số tiết giảng dạy").
 *  - planned_hours: số tiết khi dạy đủ các buổi đã xếp. Tính RIÊNG phần LT / TH của bài như file
 *    "Kế hoạch giảng dạy" (teachingPlanService) để 2 nơi ra cùng số; trong mỗi phần theo quy tắc
 *    courseCmeService.lecturerHours và CME_LECTURER_CO_MAIN. Trợ giảng không được tính tiết.
 *  - taught_hours: phần của planned_hours ứng với các buổi đã diễn ra. Phần không gắn với buổi
 *    nào (bài chưa xếp buổi, phân công nhập số tiết) chỉ tính khi khóa đã kết thúc.
 * Khóa đã hủy không tính. Năm của khóa = năm bắt đầu (như trainingReportService).
 */
const { getPool, datePart, vnTodaySql } = require('../../../config/db');
const { COURSE_DISPLAY_STATUS } = require('../courses/courseService');
const { lecturerHours, coMainMode } = require('../courses/courseCmeService');

// Phần của bài mà buổi thuộc về — như kindOfSession (sessionLecturerImportService)
const KINDS = ['theory', 'practice'];
const inKind = (kind, value) =>
	`CASE WHEN ${kind === 'practice' ? "session_kind = 'practice'" : "COALESCE(session_kind, 'theory') <> 'practice'"} THEN ${value} END`;
const perKind = (toSql) => KINDS.map(toSql).join(', ');

// Như courseCmeService.LECTURER_FACTS nhưng mọi khóa, mọi loại khóa, cả giảng viên chưa có tài
// khoản; đếm buổi riêng LT / TH và riêng buổi đã diễn ra
const factsSql = (mode) => `
    WITH standing AS (
      SELECT cs.id AS session_id, cs.course_id, cs.subject_id, cs.session_kind, cs.session_date, cs.lecturer_id
      FROM class_sessions cs
      WHERE cs.subject_id IS NOT NULL AND cs.lecturer_id IS NOT NULL
      ${
				mode === 'first'
					? ''
					: `UNION ALL
      SELECT cs.id, cs.course_id, cs.subject_id, cs.session_kind, cs.session_date, sl.lecturer_id
      FROM class_sessions cs
      JOIN session_lecturers sl ON sl.session_id = cs.id AND sl.role = 'main'
      WHERE cs.subject_id IS NOT NULL AND cs.lecturer_id IS NOT NULL`
			}
    ), weighted AS (
      SELECT s.*, ${mode === 'split' ? '1.0 / COUNT(*) OVER (PARTITION BY s.session_id)' : '1'} AS w
      FROM standing s
    ), sess AS (
      SELECT course_id, subject_id, lecturer_id,
             ${perKind((k) => `SUM(${inKind(k, 'w')}) AS ${k}_n`)},
             ${perKind((k) => `SUM(${inKind(k, `CASE WHEN session_date <= ${vnTodaySql} THEN w END`)}) AS ${k}_past`)}
      FROM weighted GROUP BY course_id, subject_id, lecturer_id
    ), lesson_sess AS (
      SELECT course_id, subject_id, ${perKind((k) => `COUNT(DISTINCT ${inKind(k, 'session_id')}) AS ${k}_n`)}
      FROM weighted GROUP BY course_id, subject_id
    ), pairs AS (
      SELECT la.course_id, la.subject_id, la.lecturer_id, la.role, la.hours
      FROM lecturer_assignments la
      UNION ALL
      SELECT s.course_id, s.subject_id, s.lecturer_id, NULL, NULL
      FROM sess s
      WHERE NOT EXISTS (SELECT 1 FROM lecturer_assignments la
                        WHERE la.course_id = s.course_id AND la.subject_id = s.subject_id
                          AND la.lecturer_id = s.lecturer_id)
    )
    SELECT p.lecturer_id, lec.full_name AS lecturer_name, lec.is_external, u.staff_number,
           p.course_id, c.name AS course_name, c.start_date, c.end_date,
           ${datePart('YEAR', 'COALESCE(c.start_date, c.created_at)')} AS course_year,
           ${COURSE_DISPLAY_STATUS} AS course_status,
           p.subject_id AS lesson_id, p.role, p.hours AS assigned_hours,
           ${perKind(
							(k) => `pl.${k}_hours, s.${k}_n AS ${k}_sessions, s.${k}_past AS ${k}_past_sessions,
           ls.${k}_n AS ${k}_lesson_sessions`,
						)}
    FROM pairs p
    JOIN lecturers lec ON lec.id = p.lecturer_id
    LEFT JOIN users u ON u.id = lec.user_id
    JOIN courses c ON c.id = p.course_id
    LEFT JOIN program_lessons pl ON pl.id = p.subject_id
    LEFT JOIN sess s ON s.course_id = p.course_id AND s.subject_id = p.subject_id
                    AND s.lecturer_id = p.lecturer_id
    LEFT JOIN lesson_sess ls ON ls.course_id = p.course_id AND ls.subject_id = p.subject_id
    WHERE c.status <> 'cancelled'
    ORDER BY lec.full_name, p.lecturer_id, COALESCE(c.start_date, c.created_at), c.name, c.id`;

/** Các phần tính tiết của 1 dữ kiện: LT và TH riêng; có nhập số tiết phân công thì cả bài. */
const partsOf = (f) => {
	const parts = KINDS.map((k) => ({
		hours: Number(f[`${k}_hours`]) || 0,
		own: Number(f[`${k}_sessions`]) || 0,
		past: Number(f[`${k}_past_sessions`]) || 0,
		total: Number(f[`${k}_lesson_sessions`]) || 0,
	}));
	if (f.assigned_hours == null) return parts;
	const sum = (key) => parts.reduce((n, p) => n + p[key], 0);
	return [{ hours: sum('hours'), own: sum('own'), past: sum('past'), total: sum('total') }];
};

/** Dữ kiện (1 dòng / bài × giảng viên) → 1 dòng / giảng viên × khóa có tiết. Hàm thuần. */
const summarize = (facts) => {
	const byKey = new Map();
	for (const f of facts) {
		const ended = f.course_status === 'completed' ? 1 : 0;
		const key = `${f.lecturer_id}|${f.course_id}`;
		for (const { hours, own, past, total } of partsOf(f)) {
			const planned =
				lecturerHours([
					{
						lesson_id: f.lesson_id,
						user_id: f.lecturer_id,
						role: f.role,
						assigned_hours: f.assigned_hours,
						lesson_hours: hours,
						sessions: own,
						lesson_sessions: total,
					},
				])[0]?.hours ?? 0;
			if (!planned) continue;
			const row = byKey.get(key) ?? {
				lecturer_id: f.lecturer_id,
				lecturer_name: f.lecturer_name,
				staff_number: f.staff_number,
				is_external: f.is_external,
				course_id: f.course_id,
				course_name: f.course_name,
				course_year: Number(f.course_year),
				course_status: f.course_status,
				start_date: f.start_date,
				end_date: f.end_date,
				planned: 0,
				taught: 0,
			};
			byKey.set(key, row);
			// Cộng theo 1/100 tiết (số nguyên) như lecturerHours
			row.planned += Math.round(planned * 100);
			row.taught += Math.round(planned * 100 * (own > 0 ? past / own : ended));
		}
	}
	return [...byKey.values()].map(({ planned, taught, ...row }) => ({
		...row,
		planned_hours: planned / 100,
		taught_hours: taught / 100,
	}));
};

const teachingHours = async () => {
	const pool = await getPool();
	return summarize((await pool.request().query(factsSql(await coMainMode()))).recordset);
};

module.exports = { teachingHours, summarize };
