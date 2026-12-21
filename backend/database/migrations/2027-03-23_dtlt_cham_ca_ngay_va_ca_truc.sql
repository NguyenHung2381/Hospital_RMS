/* ============================================================================
 * 2027-03-23_dtlt_cham_ca_ngay_va_ca_truc
 * ----------------------------------------------------------------------------
 *   Đào tạo liên tục (TRNTP-DTLT) học nguyên ngày và có ngày trực như thực hành GPHN ⇒ chấm
 *   công theo ca (mẫu ca tuần, ca trực sau 19:00) CÙNG với điểm danh buổi học:
 *     attendance_mode   'session' ⇒ 'both'. Không dùng 'shift' như GPHN: chuyên cần và trạng thái
 *                       "đã học" của bài tính từ điểm danh buổi, kiểu 'shift' thì buổi học không
 *                       nhận lượt chấm vân tay.
 *     shift_pattern_id  chưa gán mẫu ⇒ dùng mẫu của GPHN. Buổi chưa đặt giờ (tạo từ kế hoạch
 *                       giảng dạy) cũng lấy giờ theo mẫu này; trước đây không có mẫu ⇒ mọi lượt
 *                       chấm ra "Không có buổi học".
 *
 *   Khóa ĐTLT đã kết thúc: ghim kiểu 'session' ở khóa — lúc học không chấm theo ca, đổi theo loại
 *   hình thì bảng "Theo ca" của khóa cũ thành vắng cả khóa.
 *
 *   Chỉ chạy khi loại hình còn 'session' (quản trị đã tự đổi kiểu thì giữ nguyên); khóa đã đặt kiểu
 *   / mẫu riêng không bị ảnh hưởng. Image cũ đọc được 'both' ⇒ không cần bản hoàn tác.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

UPDATE courses c
SET attendance_mode = 'session'
FROM training_types tt
WHERE tt.id = c.training_type_id AND tt.id = 'TRNTP-DTLT' AND tt.attendance_mode = 'session'
	AND c.attendance_mode IS NULL AND NOT c.is_rolling
	AND c.end_date < (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;

UPDATE training_types
SET attendance_mode = 'both',
	shift_pattern_id = COALESCE(
		shift_pattern_id,
		(SELECT g.shift_pattern_id FROM training_types g WHERE g.id = 'TRNTP-GPHN')
	)
WHERE id = 'TRNTP-DTLT' AND attendance_mode = 'session';
