const {
	getPool,
	sql,
	queryAll,
	nowSql,
	crossApply,
	dateAdd,
	formatDate,
	nstr,
} = require('../../config/db');
const { remember } = require('../../utils/cache');
const { todayVN } = require('../../utils/vnDate');
const { COURSE_DISPLAY_STATUS } = require('../training/courses/courseService');
const { getSeminarStats } = require('./dashboardSeminarStats');
const { cmeIssuedSql, effectiveCountSql } = require('../seminars/seminarStatsService');
const { courseInYearSql } = require('../training/reports/trainingReportService');
const { ROLE, inputRoleId } = require('../access/roleCodes');

// TTL 90s: đủ ngắn để dashboard không lệch số liệu quá lâu sau khi có đề tài
// mới/duyệt, đủ dài để tránh chạy lại chuỗi query aggregate nặng này mỗi lần
// ai đó mở trang Dashboard.
// Năm của đề tài = năm của đợt nghiên cứu (research_rounds.year, như bộ lọc "Năm" của danh sách
// đề tài và trang Báo cáo) — MỌI số "đề tài trong năm" của các dashboard dùng hàm này, không dùng
// ngày tạo. yearParam NULL = mọi năm; đề tài chưa gắn đợt chỉ được tính khi xem mọi năm.
/** @param {string} yearParam */
const topicsOfYearSql = (yearParam) => `(
    SELECT t.id, t.title, t.status, t.department_id, t.category_id, t.level_id,
           t.article_type, t.round_id, t.council_id, t.created_at
    FROM topics t
    LEFT JOIN research_rounds r ON r.id = t.round_id
    WHERE ${yearParam} IS NULL OR r.year = ${yearParam})`;
// Tập đề tài của năm đang xem (thay bảng tạm #t cũ): mọi câu thống kê đọc từ đây.
const TOPICS = topicsOfYearSql('@year');

/** @param {number|null} [year] */
const getStats = async (year = null) =>
	remember(`dash:stats:${year ?? 'all'}`, 90, async () => {
		const pool = await getPool();

		const resultSets = await queryAll(
			pool
				.request()
				.input('year', sql.Int, year)
				.input('current_year', sql.Int, todayVN().getUTCFullYear()),
			[
				`
    -- Overview counts by status
    SELECT status, COUNT(*) AS cnt
    FROM ${TOPICS} t
    GROUP BY status
			`,
				`
    -- Topics by department: article_type + status + category breakdown (for full dept stats table)
    SELECT
      COALESCE(d.name, ${nstr('Chưa xác định')}) AS dept_name,
      COALESCE(d.specialty_group, ${nstr('Chưa xác định')}) AS specialty_group,
      t.article_type,
      t.status,
      COALESCE(c.name, ${nstr('Chưa xác định')}) AS category_name,
      COUNT(t.id) AS cnt
    FROM ${TOPICS} t
    LEFT JOIN departments d ON d.id = t.department_id
    LEFT JOIN categories c ON c.id = t.category_id
    GROUP BY d.name, d.specialty_group, t.article_type, t.status, c.name
			`,
				`
    -- Overall totals by article_type (đề tài NCKH vs bài báo/tập san)
    SELECT t.article_type, COUNT(t.id) AS cnt
    FROM ${TOPICS} t
    GROUP BY t.article_type
			`,
				`
    -- Topics by category
    SELECT c.name AS name, COUNT(t.id) AS cnt
    FROM ${TOPICS} t
    LEFT JOIN categories c ON c.id = t.category_id
    GROUP BY c.name
    ORDER BY cnt DESC
			`,
				`
    -- Topics by level
    SELECT l.name AS name, COUNT(t.id) AS cnt
    FROM ${TOPICS} t
    LEFT JOIN levels l ON l.id = t.level_id
    GROUP BY l.name
    ORDER BY cnt DESC
			`,
				`
    -- Topics by category per round year
    SELECT
      CAST(r.year AS VARCHAR(4)) AS year,
      COALESCE(c.name, ${nstr('Chưa phân loại')}) AS category_name,
      COUNT(*) AS cnt
    FROM ${TOPICS} t
    LEFT JOIN research_rounds r ON r.id = t.round_id
    LEFT JOIN categories c ON c.id = t.category_id
    WHERE r.year IS NOT NULL
    GROUP BY r.year, c.name
    ORDER BY year ASC
			`,
				`
    -- Recent approvals (last 20) — chỉ đề tài đã có quyết định, mới nhất trước.
    -- • status lấy theo topics: đây là nguồn sự thật hiển thị ở mọi màn khác
    --   (bảng đề tài, màn Phê duyệt, "Đề tài của tôi"). approvals.status có thể
    --   lệch (vd. sửa trạng thái đề tài trực tiếp không đụng bảng approvals).
    -- • approver/date lấy theo cột audit updated_* mà trg_approvals_audit ghi khi
    --   sp_approve_topic đổi trạng thái. created_by/created_at là người & thời
    --   điểm NỘP hồ sơ, không phải người/lúc phê duyệt.
    SELECT a.id, a.topic_id, t.title AS topic_title,
      t.status,
      a.comment,
      COALESCE(a.updated_at, a.created_at) AS created_at,
      u.full_name AS approver_name
    FROM approvals a
    INNER JOIN ${TOPICS} t ON t.id = a.topic_id
    LEFT JOIN users u ON u.id = COALESCE(a.updated_by, a.created_by)
    WHERE t.status IN ('approved', 'rejected', 'supplement')
    ORDER BY COALESCE(a.updated_at, a.created_at) DESC OFFSET 0 ROWS FETCH NEXT 20 ROWS ONLY
			`,
				`
    -- Council progress-review completion: expected = mỗi ghế hội đồng × mỗi đề tài của hội đồng đó
    SELECT
      (SELECT COUNT(*) FROM council_members cm INNER JOIN ${TOPICS} t ON t.council_id = cm.council_id) AS expected,
      (SELECT COUNT(*) FROM council_progress_reviews pr INNER JOIN ${TOPICS} t ON t.id = pr.topic_id WHERE pr.progress_percent IS NOT NULL) AS completed
			`,
				`
    -- Xếp loại tiến độ trong số các đánh giá đã hoàn thành
    SELECT pr.rating, COUNT(*) AS cnt
    FROM council_progress_reviews pr
    INNER JOIN ${TOPICS} t ON t.id = pr.topic_id
    WHERE pr.progress_percent IS NOT NULL AND pr.rating IS NOT NULL
    GROUP BY pr.rating
			`,
				`
    -- Council progress-review completion theo phòng ban: số đánh giá cần chấm
    SELECT
      COALESCE(d.name, ${nstr('Chưa xác định')}) AS dept_name,
      COUNT(*) AS expected
    FROM council_members cm
    INNER JOIN ${TOPICS} t ON t.council_id = cm.council_id
    LEFT JOIN departments d ON d.id = t.department_id
    GROUP BY d.name
			`,
				`
    -- Council progress-review completion theo phòng ban: số đánh giá đã chấm
    SELECT
      COALESCE(d.name, ${nstr('Chưa xác định')}) AS dept_name,
      COUNT(*) AS completed
    FROM council_progress_reviews pr
    INNER JOIN ${TOPICS} t ON t.id = pr.topic_id
    LEFT JOIN departments d ON d.id = t.department_id
    WHERE pr.progress_percent IS NOT NULL
    GROUP BY d.name
			`,
				`
    -- Tóm tắt nhanh riêng NCKH: đợt, hội đồng, đề tài trong năm (năm của đợt, năm hiện tại)
    SELECT
      (SELECT COUNT(*) FROM ${topicsOfYearSql('@current_year')} t) AS topics_this_year,
      (SELECT COUNT(*) FROM research_rounds WHERE status = 'active') AS rounds_active,
      (SELECT COUNT(*) FROM councils) AS councils_total,
      (SELECT COUNT(*) FROM councils
         WHERE defense_date >= CAST(${nowSql} AS DATE)) AS councils_upcoming
			`,
			],
		);

		const statusRows = resultSets[0];
		const byStatus = {
			submitted: 0,
			approved: 0,
			rejected: 0,
			supplement: 0,
			cancelled: 0,
		};
		let total = 0;
		for (const row of statusRows) {
			const key = row.status;
			byStatus[key] = (byStatus[key] ?? 0) + row.cnt;
			total += row.cnt;
		}

		const deptExpected = {};
		for (const row of resultSets[9]) deptExpected[row.dept_name] = row.expected;
		const deptCompleted = {};
		for (const row of resultSets[10]) deptCompleted[row.dept_name] = row.completed;

		return {
			overview: { total, by_status: byStatus },
			summary: resultSets[11][0],
			by_department: (() => {
				const deptMap = {};
				for (const row of resultSets[1]) {
					const dept = row.dept_name;
					if (!deptMap[dept])
						deptMap[dept] = {
							name: dept,
							specialty_group: row.specialty_group,
							total: 0,
							de_tai: 0,
							bai_bao: 0,
							approved: 0,
							by_status: {
								submitted: 0,
								approved: 0,
								rejected: 0,
								supplement: 0,
								cancelled: 0,
							},
							categories: {},
						};
					const d = deptMap[dept];
					d.total += row.cnt;
					d[row.article_type === 'bai_bao' ? 'bai_bao' : 'de_tai'] += row.cnt;
					if (d.by_status[row.status] !== undefined) d.by_status[row.status] += row.cnt;
					if (row.status === 'approved') d.approved += row.cnt;
					d.categories[row.category_name] = (d.categories[row.category_name] ?? 0) + row.cnt;
				}
				return Object.values(deptMap)
					.map((d) => ({
						...d,
						categories: Object.entries(d.categories).map(([name, count]) => ({
							name,
							count,
						})),
						approval_rate: d.total > 0 ? d.approved / d.total : 0,
						council_progress: {
							expected: deptExpected[d.name] ?? 0,
							completed: deptCompleted[d.name] ?? 0,
						},
					}))
					.sort((a, b) => b.total - a.total);
			})(),
			by_article_type: resultSets[2].map((r) => ({
				type: r.article_type === 'bai_bao' ? 'bai_bao' : 'de_tai',
				count: r.cnt,
			})),
			by_category: resultSets[3].map((r) => ({
				name: r.name || 'Chưa xác định',
				count: r.cnt,
			})),
			by_level: resultSets[4].map((r) => ({
				name: r.name || 'Chưa xác định',
				count: r.cnt,
			})),
			trend_by_category: (() => {
				const raw = resultSets[5];
				const yearMap = {};
				const catSet = new Set();
				for (const row of raw) {
					if (!yearMap[row.year]) yearMap[row.year] = { year: row.year };
					yearMap[row.year][row.category_name] = row.cnt;
					catSet.add(row.category_name);
				}
				return {
					rows: Object.values(yearMap).sort((a, b) => String(a.year).localeCompare(String(b.year))),
					categories: Array.from(catSet),
				};
			})(),
			recent_approvals: resultSets[6],
			council_progress: {
				expected: resultSets[7][0]?.expected ?? 0,
				completed: resultSets[7][0]?.completed ?? 0,
				by_rating: resultSets[8].map((r) => ({
					rating: r.rating,
					count: r.cnt,
				})),
			},
		};
	});

// courses.status chỉ còn giữ cờ 'cancelled' — trạng thái thật suy ra từ ngày tháng.
// Khóa "đang mở" = đang nhận đăng ký hoặc đang diễn ra.
const COURSES_OPEN_SQL = `(SELECT COUNT(*) FROM courses c
      WHERE ${COURSE_DISPLAY_STATUS} IN ('enrolling', 'in_progress'))`;

// Học viên đang đào tạo = có lượt ghi danh ĐÃ DUYỆT, đang học (progress_status), ở
// khóa đang diễn ra. Phải lọc status = 'approved': lượt chờ duyệt / bị hủy vẫn giữ
// progress_status mặc định 'in_progress'. Hồ sơ đã ẩn (hidden_at — xóa mềm, bị gộp)
// không tính, như danh sách học viên (traineeListService).
const TRAINEES_IN_PROGRESS_SQL = `(SELECT COUNT(DISTINCT e.trainee_id) FROM course_enrollments e
      JOIN trainees t ON t.id = e.trainee_id AND t.hidden_at IS NULL
      JOIN courses c ON c.id = e.course_id
      WHERE e.status = 'approved' AND e.progress_status = 'in_progress'
        AND ${COURSE_DISPLAY_STATUS} = 'in_progress')`;

// Số khóa tối đa mỗi tab trong thẻ "Khóa học" của dashboard Đào tạo.
const COURSES_PER_STATUS = 8;

// Dashboard riêng cho Đào tạo (course/trainee/lecturer/class_sessions) — tách
// khỏi getStats() vì đó chỉ phục vụ NCKH (topics/councils).
const getTrainingStats = async () =>
	remember('dash:training-stats', 90, async () => {
		const pool = await getPool();
		const sets = await queryAll(pool.request().input('year', sql.Int, todayVN().getUTCFullYear()), [
			`
    -- KPI tổng quan
    SELECT
      ${COURSES_OPEN_SQL} AS open_courses,
      (SELECT COUNT(*) FROM courses) AS total_courses,
      (SELECT COUNT(*) FROM trainees WHERE is_active = 'true' AND hidden_at IS NULL) AS total_trainees,
      (SELECT COUNT(*) FROM lecturers WHERE is_active = 'true') AS total_lecturers,
      (SELECT COUNT(*) FROM course_enrollments WHERE status = 'pending') AS pending_enrollments,
      (SELECT COUNT(*) FROM certificates WHERE status = 'active') AS certificates_issued,
      (SELECT COUNT(*) FROM certificates WHERE status = 'active'
         AND expiry_date >= CAST(${nowSql} AS DATE)
         AND expiry_date <= ${dateAdd('DAY', 30, `CAST(${nowSql} AS DATE)`)}) AS certificates_expiring,
      -- Học viên năm nay: học viên có ghi danh đã duyệt ở khóa của năm (năm bắt đầu khóa — như
      -- trang Báo cáo Đào tạo), không phải hồ sơ tạo trong năm
      (SELECT COUNT(DISTINCT e.trainee_id) FROM course_enrollments e
         JOIN trainees t ON t.id = e.trainee_id AND t.hidden_at IS NULL
         JOIN courses c ON c.id = e.course_id
         WHERE e.status = 'approved' AND ${courseInYearSql('c', '@year')}) AS trainees_this_year,
      (SELECT COUNT(*) FROM class_sessions
         WHERE session_date >= CAST(${nowSql} AS DATE)
           AND session_date <= ${dateAdd('DAY', 7, `CAST(${nowSql} AS DATE)`)}) AS sessions_next_7_days
			`,
			`
    -- Top lớp đầy chỗ nhất (lớp = chương trình trong khóa, sĩ số tối đa của chương trình)
    SELECT c.id, CONCAT(c.name, ' · ', tp.name, CASE WHEN cp.class_no > 1 THEN CONCAT(' · Lớp ', cp.class_no) ELSE '' END) AS name, tp.max_capacity AS capacity, a.n AS approved_count
    FROM course_programs cp
    JOIN courses c ON c.id = cp.course_id AND c.status <> 'cancelled'
    JOIN training_programs tp ON tp.id = cp.program_id
    ${crossApply(
			`SELECT COUNT(*) AS n FROM course_enrollments e
                 WHERE e.course_id = c.id AND e.program_id = cp.program_id AND e.status = 'approved'
                   AND (e.class_id = cp.id OR (e.class_id IS NULL AND cp.class_no = 1))`,
			'a',
		)}
    WHERE tp.max_capacity > 0
    ORDER BY a.n * 1.0 / tp.max_capacity DESC OFFSET 0 ROWS FETCH NEXT 10 ROWS ONLY
			`,
			`
    -- Học viên theo đối tượng
    SELECT COALESCE(tt.name, ${nstr('Chưa phân loại')}) AS name, COUNT(*) AS cnt
    FROM trainees t
    LEFT JOIN trainee_types tt ON tt.id = t.trainee_type_id
    WHERE t.is_active = 'true' AND t.hidden_at IS NULL
    GROUP BY tt.name
    ORDER BY cnt DESC
			`,
			`
    -- Xu hướng đăng ký theo tháng (12 tháng gần nhất). formatDate 'YYYY-MM' = CONVERT style 126
    -- trên SQL Server (không dùng FORMAT(): chạy qua CLR, lần đầu tốn 76–1071ms), to_char trên PG.
    SELECT ${formatDate('registered_at', 'YYYY-MM')} AS month, COUNT(*) AS cnt
    FROM course_enrollments
    WHERE registered_at >= ${dateAdd('MONTH', -11, `CAST(${nowSql} AS DATE)`)}
    GROUP BY ${formatDate('registered_at', 'YYYY-MM')}
    ORDER BY month
			`,
			`
    -- Khóa học theo trạng thái hiển thị (suy ra từ ngày tháng)
    SELECT status, COUNT(*) AS cnt
    FROM (SELECT ${COURSE_DISPLAY_STATUS} AS status FROM courses c) x
    GROUP BY status
    ORDER BY cnt DESC
			`,
			`
    -- Khóa đang diễn ra / đang mở đăng ký / sắp khai giảng: mỗi trạng thái tối đa
    -- ${COURSES_PER_STATUS} khóa, sắp theo mốc gần nhất (sắp kết thúc / sắp hết hạn
    -- đăng ký / sắp khai giảng). Ngày trống xếp cuối (SQL Server mặc định xếp NULL đầu).
    SELECT id, name, status, start_date, end_date, enrollment_end_date, is_rolling,
           training_type_name, approved_count, pending_count
    FROM (
      SELECT c.id, c.name, c.status, c.start_date, c.end_date, c.enrollment_end_date, c.is_rolling,
             tt.name AS training_type_name,
             (SELECT COUNT(*) FROM course_enrollments e WHERE e.course_id = c.id AND e.status = 'approved') AS approved_count,
             (SELECT COUNT(*) FROM course_enrollments e WHERE e.course_id = c.id AND e.status = 'pending') AS pending_count,
             ROW_NUMBER() OVER (
               PARTITION BY c.status
               ORDER BY
                 CASE WHEN (CASE c.status WHEN 'in_progress' THEN c.end_date
                                          WHEN 'enrolling' THEN c.enrollment_end_date
                                          ELSE c.start_date END) IS NULL THEN 1 ELSE 0 END,
                 CASE c.status WHEN 'in_progress' THEN c.end_date
                               WHEN 'enrolling' THEN c.enrollment_end_date
                               ELSE c.start_date END,
                 c.name
             ) AS rn
      FROM (SELECT c.id, c.name, c.start_date, c.end_date, c.enrollment_end_date, c.is_rolling,
                   c.training_type_id, ${COURSE_DISPLAY_STATUS} AS status
            FROM courses c) c
      LEFT JOIN training_types tt ON tt.id = c.training_type_id
      WHERE c.status IN ('in_progress', 'enrolling', 'upcoming')
    ) x
    WHERE rn <= ${COURSES_PER_STATUS}
    ORDER BY status, rn
			`,
		]);

		return {
			kpi: sets[0][0],
			courses_by_status: sets[4],
			active_courses: sets[5],
			top_full_courses: sets[1].map((c) => ({
				...c,
				fill_rate: c.capacity > 0 ? Math.round((c.approved_count / c.capacity) * 1000) / 10 : 0,
			})),
			trainees_by_type: sets[2],
			enrollment_trend: sets[3],
		};
	});

// Tài khoản nội viện (alias u) — bản sao notTraineeSql của userService; cần
// @trainee_role (inputRoleId).
const NOT_TRAINEE_USER = '(u.role_id IS NULL OR u.role_id <> @trainee_role)';

// Dashboard chung toàn hệ thống — số liệu gộp của cả 3 mảng (hệ thống/tài
// khoản, NCKH, Đào tạo, Hội thảo-CME). Chi tiết từng mảng nằm ở getStats()
// (NCKH) và getTrainingStats() (Đào tạo).
const getOverviewStats = async () =>
	remember('dash:overview-stats', 90, async () => {
		const pool = await getPool();
		const today = todayVN();
		const year = today.getUTCFullYear();
		// Ngày 1 của tháng cách đây 11 tháng (đầu chuỗi 12 tháng)
		const from = new Date(Date.UTC(year, today.getUTCMonth() - 11, 1));
		// Số tài khoản tính như trang Tài khoản (userService.getGlobalStats): bỏ tài khoản
		// học viên (vai trò Học viên, quản lý ở hồ sơ học viên). "Tạm khóa" = tài khoản
		// bị vô hiệu hóa (is_active = false), cùng nghĩa với thẻ "Tạm khóa" ở trang đó —
		// không phải khóa tạm vì đăng nhập sai (locked_until, tự hết sau vài phút).
		const request = await inputRoleId(
			pool.request().input('year', sql.Int, year).input('from', sql.Date, from),
			'trainee_role',
			ROLE.TRAINEE,
		);
		const resultSets = await queryAll(request, [
			`
    -- KPI tổng quan
    SELECT
      (SELECT COUNT(*) FROM users u WHERE ${NOT_TRAINEE_USER}) AS users_total,
      (SELECT COUNT(*) FROM users u WHERE u.is_active = 'true' AND ${NOT_TRAINEE_USER}) AS users_active,
      (SELECT COUNT(*) FROM users u WHERE u.is_active = 'false' AND ${NOT_TRAINEE_USER}) AS users_locked,
      (SELECT COUNT(*) FROM departments) AS departments_total,
      (SELECT COUNT(*) FROM topics) AS topics_total,
      (SELECT COUNT(*) FROM ${topicsOfYearSql('@year')} t) AS topics_this_year,
      (SELECT COUNT(*) FROM topics WHERE status = 'submitted') AS topics_pending,
      (SELECT COUNT(*) FROM topics WHERE status = 'approved') AS topics_approved,
      (SELECT COUNT(*) FROM research_rounds WHERE status = 'active') AS rounds_active,
      (SELECT COUNT(*) FROM councils) AS councils_total,
      (SELECT COUNT(*) FROM courses) AS courses_total,
      ${COURSES_OPEN_SQL} AS courses_open,
      ${TRAINEES_IN_PROGRESS_SQL} AS trainees_active,
      (SELECT COUNT(*) FROM lecturers WHERE is_active = 'true') AS lecturers_active,
      (SELECT COUNT(*) FROM course_enrollments WHERE status = 'pending') AS enrollments_pending,
      (SELECT COUNT(*) FROM certificates WHERE status = 'active') AS certificates_active,
      (SELECT COUNT(*) FROM seminars WHERE event_year = @year) AS seminars_this_year,
      -- Người dự / đã cấp CME: cùng cách đếm với dashboard Hội thảo và trang Báo cáo
      (SELECT COALESCE(SUM(${effectiveCountSql.participant}), 0) FROM seminars s
         WHERE s.event_year = @year) AS participants_this_year,
      (SELECT COUNT(*) FROM seminar_participants p
         WHERE p.cme_year = @year AND ${cmeIssuedSql('p')}) AS cme_issued_this_year,
      @year AS current_year
			`,
			`
    -- Hoạt động theo tháng (12 tháng gần nhất): đề tài mới, lượt đăng ký khóa học, hội thảo
    SELECT ${formatDate('created_at', 'YYYY-MM')} AS month, COUNT(*) AS cnt
    FROM topics WHERE created_at >= @from
    GROUP BY ${formatDate('created_at', 'YYYY-MM')}
			`,
			`
    SELECT ${formatDate('registered_at', 'YYYY-MM')} AS month, COUNT(*) AS cnt
    FROM course_enrollments WHERE registered_at >= @from
    GROUP BY ${formatDate('registered_at', 'YYYY-MM')}
			`,
			`
    SELECT ${formatDate('start_date', 'YYYY-MM')} AS month, COUNT(*) AS cnt
    FROM seminars WHERE start_date >= @from AND start_date <= ${nowSql}
    GROUP BY ${formatDate('start_date', 'YYYY-MM')}
			`,
			`
    -- Tài khoản đang hoạt động theo vai trò
    SELECT COALESCE(r.description, r.name, ${nstr('Chưa gán vai trò')}) AS name, COUNT(*) AS cnt
    FROM users u
    LEFT JOIN roles r ON r.id = u.role_id
    WHERE u.is_active = 'true' AND ${NOT_TRAINEE_USER}
    GROUP BY COALESCE(r.description, r.name, ${nstr('Chưa gán vai trò')})
    ORDER BY cnt DESC
			`,
			`
    -- Khoa/Phòng (đủ mọi đơn vị): tài khoản, NCKH, Đào tạo, Hội thảo-CME trong năm.
    -- Người tham dự hội thảo gắn khoa qua tài khoản; không có tài khoản thì khớp
    -- department_raw với tên khoa.
    SELECT d.name,
      (SELECT COUNT(*) FROM users u
         WHERE u.department_id = d.id AND u.is_active = 'true' AND ${NOT_TRAINEE_USER}) AS users_cnt,
      (SELECT COUNT(*) FROM topics t WHERE t.department_id = d.id) AS topics_cnt,
      (SELECT COUNT(*) FROM trainees tr
         WHERE tr.department_id = d.id AND tr.is_active = 'true' AND tr.hidden_at IS NULL) AS trainees_cnt,
      (SELECT COUNT(*) FROM certificates c
         INNER JOIN course_enrollments e ON e.id = c.enrollment_id
         INNER JOIN trainees tr ON tr.id = e.trainee_id
         WHERE tr.department_id = d.id AND c.status = 'active') AS certificates_cnt,
      COALESCE(sp.participants_cnt, 0) AS participants_cnt,
      COALESCE(sp.cme_cnt, 0) AS cme_cnt
    FROM departments d
    LEFT JOIN (
      SELECT COALESCE(u.department_id, dr.id) AS dept_id,
        SUM(CASE WHEN s.event_year = @year THEN 1 ELSE 0 END) AS participants_cnt,
        SUM(CASE WHEN p.cme_year = @year AND ${cmeIssuedSql('p')} THEN 1 ELSE 0 END) AS cme_cnt
      FROM seminar_participants p
      INNER JOIN seminars s ON s.id = p.seminar_id
      LEFT JOIN users u ON u.id = p.user_id
      LEFT JOIN departments dr ON u.department_id IS NULL AND dr.name = LTRIM(RTRIM(p.department_raw))
      WHERE s.event_year = @year OR p.cme_year = @year
      GROUP BY COALESCE(u.department_id, dr.id)
    ) sp ON sp.dept_id = d.id
    ORDER BY topics_cnt DESC, users_cnt DESC, d.name
			`,
		]);

		// Ghép 3 chuỗi theo tháng thành 1 dãy 12 tháng liên tục (tháng trống = 0).
		const toMap = (rows) => Object.fromEntries(rows.map((r) => [r.month, r.cnt]));
		const topicsByMonth = toMap(resultSets[1]);
		const enrollByMonth = toMap(resultSets[2]);
		const seminarsByMonth = toMap(resultSets[3]);
		// Nhãn tháng theo ngày VN (cùng mốc với @from), không theo giờ máy chủ
		const monthly = [];
		for (let i = 11; i >= 0; i--) {
			const d = new Date(Date.UTC(year, today.getUTCMonth() - i, 1));
			const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
			monthly.push({
				month: key,
				topics: topicsByMonth[key] ?? 0,
				enrollments: enrollByMonth[key] ?? 0,
				seminars: seminarsByMonth[key] ?? 0,
			});
		}

		return {
			kpi: resultSets[0][0],
			monthly_activity: monthly,
			users_by_role: resultSets[4],
			top_departments: resultSets[5],
		};
	});

module.exports = {
	getStats,
	getTrainingStats,
	getOverviewStats,
	getSeminarStats,
};
