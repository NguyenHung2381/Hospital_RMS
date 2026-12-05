/* ============================================================================
 * 2027-03-08_an_danh_ho_so_dang_ky
 * ----------------------------------------------------------------------------
 *   Hồ sơ đăng ký khóa đào tạo KHÔNG được nhận học (bị từ chối, hoặc khóa đã kết thúc mà
 *   đơn vẫn chờ) được xóa giấy tờ và ẩn danh bản khai sau số tháng cấu hình ở Cấu hình hệ
 *   thống (TRAINING_REGISTRATION_RETENTION_MONTHS — registrationRetentionJob), hoặc ngay
 *   khi Phòng Đào tạo thực hiện yêu cầu xóa / rút lại sự đồng ý của người đăng ký
 *   (registrationAnonymizeService). Lượt ghi danh và mã đăng ký vẫn giữ để thống kê.
 *
 *   course_registrations.anonymized_at  thời điểm đã ẩn danh (NULL = còn nguyên bản khai)
 *
 * Chỉ thêm cột ⇒ không cần bản hoàn tác. Idempotent.
 * ==========================================================================*/

ALTER TABLE course_registrations ADD COLUMN IF NOT EXISTS anonymized_at timestamptz(3);

COMMENT ON COLUMN course_registrations.anonymized_at IS
	'Đã xóa giấy tờ và ẩn danh bản khai (hết hạn lưu hoặc theo yêu cầu người đăng ký); NULL = còn nguyên';
