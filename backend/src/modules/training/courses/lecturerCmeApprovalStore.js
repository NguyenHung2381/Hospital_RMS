/**
 * lecturerCmeApprovalStore.js — số CME giảng viên đã duyệt theo khóa (course_lecturer_cme_approvals).
 * Duyệt ở hộp thoại sau khi xếp lịch (lecturerCmeApprovalService) hoặc ở màn Ghi nhận độc lập
 * (cmeRecordService.review) đều ghi vào đây ⇒ "Ghi lại CME" không làm mất số người duyệt đã chốt.
 * Tách khỏi service để courseCmeService và cmeRecordService dùng được mà không vòng require.
 */
const { nowSql } = require('../../../config/db');

// Áp số đã duyệt vào dòng cme_records giảng viên của khóa @course_id: số tiết thực dạy đúng bằng số
// lúc duyệt ⇒ đã duyệt với số tín chỉ đó; khác ⇒ chờ duyệt lại. Từ chối ở màn Ghi nhận độc lập đã
// xóa bản duyệt, nên còn bản duyệt nghĩa là duyệt sau lần từ chối.
const APPLY_SQL = `
  UPDATE cme_records
  SET approval_status = CASE WHEN a.hours = cme_records.quantity THEN 'approved' ELSE 'pending' END,
      credits = CASE WHEN a.hours = cme_records.quantity THEN a.credits ELSE cme_records.credits END,
      reviewed_by = CASE WHEN a.hours = cme_records.quantity THEN a.approved_by END,
      reviewed_at = CASE WHEN a.hours = cme_records.quantity THEN a.approved_at END,
      reject_reason = NULL, updated_at = ${nowSql}, updated_by = @actor_id
  FROM course_lecturer_cme_approvals a
  WHERE cme_records.source_type = 'course_lecturer' AND cme_records.source_id = @course_id
    AND a.course_id = cme_records.source_id AND a.user_id = cme_records.user_id
  RETURNING cme_records.user_id, cme_records.approval_status`;

/** `req`: request trong transaction, đã có @course_id, @actor_id. */
const applyApprovals = async (req) => (await req.query(APPLY_SQL)).recordset ?? [];

/** Người quản lý CME vừa duyệt / từ chối dòng @id ⇒ ghi / xóa bản duyệt. Dòng nguồn khác: không làm gì. */
const rememberReview = (req, approve) =>
	req.query(
		approve
			? `INSERT INTO course_lecturer_cme_approvals (course_id, user_id, hours, credits, approved_by, approved_at)
         SELECT source_id, user_id, quantity, credits, reviewed_by, reviewed_at FROM cme_records
         WHERE id = @id AND source_type = 'course_lecturer'
         ON CONFLICT (course_id, user_id) DO UPDATE SET hours = EXCLUDED.hours, credits = EXCLUDED.credits,
           approved_by = EXCLUDED.approved_by, approved_at = EXCLUDED.approved_at`
			: `DELETE FROM course_lecturer_cme_approvals a USING cme_records r
         WHERE r.id = @id AND r.source_type = 'course_lecturer'
           AND a.course_id = r.source_id AND a.user_id = r.user_id`,
	);

// Hủy khóa trước khi khóa điểm: CME mới chỉ duyệt theo lịch ⇒ từ chối và bỏ bản duyệt. Đã khóa điểm
// thì giữ (đã dạy thật). `req`: tạo request trong transaction, có @course_id + @actor_id.
const NOT_LOCKED_SQL = `NOT EXISTS (SELECT 1 FROM grades g JOIN course_enrollments e ON e.id = g.enrollment_id
    WHERE e.course_id = @course_id AND g.locked_at IS NOT NULL)`;
const withdrawForCancelled = async (req) => {
	await req().query(`
  UPDATE cme_records SET approval_status = 'rejected', reject_reason = 'Khóa học đã hủy',
         reviewed_by = @actor_id, reviewed_at = ${nowSql}, updated_at = ${nowSql}, updated_by = @actor_id
  WHERE source_type = 'course_lecturer' AND source_id = @course_id AND approval_status <> 'rejected'
    AND ${NOT_LOCKED_SQL}`);
	await req().query(
		`DELETE FROM course_lecturer_cme_approvals WHERE course_id = @course_id AND ${NOT_LOCKED_SQL}`,
	);
};

module.exports = { applyApprovals, rememberReview, withdrawForCancelled };
