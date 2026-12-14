// Đơn xin phép ĐÃ DUYỆT (attendance_leave_requests) phủ buổi học s của lượt ghi danh e:
// đơn của tài khoản gắn hồ sơ học viên, trùng ngày, đúng khóa (đơn không ghi khóa thì
// áp mọi khóa), cả ngày hoặc ca giao giờ buổi học. 'absent' = nghỉ có phép, 'late' =
// muộn có phép; có cả 2 thì lấy 'absent'. Chỉ để hiển thị — không đổi attendance.status
// (chuyên cần / điều kiện thi vẫn tính như cũ).
const LEAVE_OF_SESSION_SQL = (s, e) => `(
      SELECT MIN(lr.type) FROM attendance_leave_requests lr
      JOIN trainees t_lr ON t_lr.id = ${e}.trainee_id
      WHERE lr.status = 'approved' AND lr.user_id IN (t_lr.user_id, t_lr.staff_user_id)
        AND ${s}.session_date BETWEEN lr.from_date AND lr.to_date
        AND (lr.course_id IS NULL OR lr.course_id = ${e}.course_id)
        AND (lr.shift_id IS NULL OR ${s}.start_time IS NULL OR EXISTS (
          SELECT 1 FROM work_shifts w WHERE w.id = lr.shift_id
            AND ${s}.start_time < w.end_time AND COALESCE(${s}.end_time, ${s}.start_time) > w.start_time)))`;

module.exports = { LEAVE_OF_SESSION_SQL };
