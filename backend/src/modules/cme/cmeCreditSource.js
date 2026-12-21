/**
 * cmeCreditSource.js — nguồn DUY NHẤT của "giờ tín chỉ CME đã được tính" của nhân sự, dùng chung
 * cho trang ngưỡng (cmeRequirementService), báo cáo Excel / phiếu cá nhân (cmeReportService),
 * "CME của tôi" + hồ sơ học viên (cmeUserService) và chu kỳ 05 năm (cmeCycleService).
 * Trước đây mỗi nơi tự viết UNION 2 nguồn với bộ lọc hơi khác nhau (cme_credits IS NOT NULL /
 * > 0 / cộng bằng JS) — cùng người, cùng năm có thể ra số khác.
 *
 * Một dòng = một hoạt động được tính giờ, đã chuẩn hoá:
 *   source        'seminar' (seminar_participants) | 'record' (cme_records)
 *   user_id       tài khoản nhân sự (dòng tham dự không gắn tài khoản không thuộc về ai ⇒ bỏ)
 *   year          NĂM tính ngưỡng: cme_year (năm của sổ cấp số CME) / cme_records.year
 *   activity_date NGÀY tính chu kỳ: ngày cấp số CME / ngày hoạt động (có thể NULL ⇒ chu kỳ rơi
 *                 về cột year)
 *   credits       số giờ tín chỉ (> 0)
 *   group_id, category_name, title, role, from_date, to_date, cert_no — cho báo cáo chi tiết
 *
 * Điều kiện được tính (bộ lọc chuẩn):
 *   - hội nghị / tập huấn: đã có số CME trong sổ (cme_seq IS NOT NULL — CHECK chk_sp_cme_pair
 *     bảo đảm cme_year cũng có), có tài khoản, cme_credits > 0. Không xét cme_status: issued /
 *     signed chỉ là đã trao giấy hay chưa; số đã nằm trong sổ là đã cấp (TT 32/2023 Điều 9.4).
 *   - ghi nhận độc lập (cả dòng tự cộng từ khóa học): approval_status = 'approved', credits > 0.
 *   Dòng 0 giờ không làm đổi tổng; bỏ để danh sách hoạt động của báo cáo chỉ gồm hoạt động
 *   thực sự được tính giờ.
 *
 * Năm và ngày KHÁC NHAU CÓ CHỦ ĐÍCH (không gộp):
 *   - ngưỡng theo năm (cme_requirements.year) và báo cáo theo năm đọc cột `year`;
 *   - chu kỳ 05 năm (Luật KBCB 2023 Điều 27, TT 32 Điều 3) là khoảng NGÀY theo ngày cấp giấy
 *     phép từng người ⇒ đọc `activity_date`. Ví dụ số CME cấp ngày 16/12/2026 vào sổ năm 2027:
 *     tính cho ngưỡng năm 2027 nhưng thuộc chu kỳ kết thúc 31/12/2026.
 *
 * Ngưỡng năm: requiredCreditsSql — ngưỡng riêng của khoa/phòng, không có thì ngưỡng toàn viện
 * (department_id NULL); không có cả hai ⇒ NULL (không đánh giá).
 */

/** Mã nhóm hình thức của tín chỉ hội nghị (cme_credit_groups) */
const SEMINAR_GROUP_ID = 'CME_DAOTAO';

const CME_CREDIT_ROWS_SQL = `
    SELECT 'seminar' AS source, p.user_id, p.cme_year AS year, p.cme_issued_date AS activity_date,
           p.cme_credits AS credits, '${SEMINAR_GROUP_ID}' AS group_id, NULL AS category_name,
           s.title, p.participation_type AS role, s.start_date AS from_date, s.end_date AS to_date,
           p.cme_certificate_no AS cert_no
    FROM seminar_participants p
    LEFT JOIN seminars s ON s.id = p.seminar_id
    WHERE p.cme_seq IS NOT NULL AND p.user_id IS NOT NULL AND p.cme_credits > 0
    UNION ALL
    SELECT 'record', r.user_id, r.year, r.activity_date,
           r.credits, c.group_id, c.name,
           r.title, r.role, r.activity_date, r.end_date,
           NULL
    FROM cme_records r
    LEFT JOIN cme_credit_categories c ON c.id = r.category_id
    WHERE r.approval_status = 'approved' AND r.credits > 0`;

/**
 * Tổng giờ theo người: bảng con (user_id, earned) lọc theo điều kiện trên các cột chuẩn hoá
 * (alias x), vd. `x.year = @year`.
 * @param {string} [where]
 */
const earnedByUserSql = (where = '1=1') => `(
    SELECT x.user_id, SUM(x.credits) AS earned
    FROM (${CME_CREDIT_ROWS_SQL}) x
    WHERE ${where}
    GROUP BY x.user_id)`;

/**
 * Ngưỡng tín chỉ (scalar subquery): ngưỡng riêng của khoa, không có thì toàn viện.
 * @param {string} deptExpr  biểu thức mã khoa/phòng (vd. u.department_id)
 * @param {string} yearExpr  biểu thức năm (vd. @year)
 */
const requiredCreditsSql = (deptExpr, yearExpr) => `(
    SELECT q.required_credits FROM cme_requirements q
    WHERE q.year = ${yearExpr} AND (q.department_id = ${deptExpr} OR q.department_id IS NULL)
    -- Dữ liệu cũ có thể có 2 dòng cùng năm + khoa: luôn lấy dòng nhập sau cùng
    ORDER BY CASE WHEN q.department_id IS NOT NULL THEN 0 ELSE 1 END, q.created_at DESC, q.id
    OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY)`;

module.exports = {
	SEMINAR_GROUP_ID,
	CME_CREDIT_ROWS_SQL,
	earnedByUserSql,
	requiredCreditsSql,
};
