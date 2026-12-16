/* ============================================================================
 * 2027-03-15_bien_so_xe_ho_so_thuc_hanh
 * ----------------------------------------------------------------------------
 *   Giấy giới thiệu gửi xe (giấy tờ thực hành GPHN, practiceDocumentService) in biển số
 *   xe học viên đăng ký gửi tại nhà xe bệnh viện — cột "Biển xe đăng ký (BKS)" của sổ.
 *
 *   course_enrollments.vehicle_plate   biển số xe (NULL = chưa có / không gửi xe)
 *
 *   Chỉ thêm cột ⇒ không cần bản hoàn tác (image cũ bỏ qua cột mới).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

ALTER TABLE course_enrollments ADD COLUMN IF NOT EXISTS vehicle_plate varchar(20);

COMMENT ON COLUMN course_enrollments.vehicle_plate IS
	'Biển số xe học viên gửi tại nhà xe bệnh viện (in lên Giấy giới thiệu gửi xe)';
