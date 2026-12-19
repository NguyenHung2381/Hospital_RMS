/* ============================================================================
 * 2027-03-22_bo_qr_diem_danh_khoa_hoc
 * ----------------------------------------------------------------------------
 *   Bỏ điểm danh bằng mã QR ở buổi học (12/2026): buổi học chỉ nhận lượt chấm máy vân tay
 *   (+ giảng viên điểm danh tay, nhập nhật ký trực tuyến). QR hội nghị giữ nguyên.
 *   Phương thức đào tạo còn lại duy nhất 'device' (utils/attendanceMethods.TRAINING_METHODS).
 *
 *   training_types.attendance_methods có 'qr':
 *     'qr,device' / 'qr' ⇒ NULL (= mọi phương thức = máy chấm công). Loại hình trước đây cho
 *     quét QR là có điểm danh tự động — nay điểm danh tự động chỉ còn bằng máy.
 *   system_settings.ATTENDANCE_METHOD_QR: công tắc không còn dùng ⇒ xoá.
 *   Dòng attendance.method = 'qr' cũ giữ nguyên làm lịch sử (chk_attendance_method vẫn nhận 'qr').
 *
 *   Không có bản hoàn tác: image cũ đọc NULL là "mọi phương thức", công tắc thiếu là "bật".
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

UPDATE training_types
SET attendance_methods = NULL
WHERE 'qr' = ANY(string_to_array(replace(attendance_methods, ' ', ''), ','));

DELETE FROM system_settings WHERE setting_key = 'ATTENDANCE_METHOD_QR';
