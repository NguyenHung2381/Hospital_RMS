/* ============================================================================
 * 2027-02-01_cham_cong_dtlt_theo_buoi_gphn_theo_ca
 * ----------------------------------------------------------------------------
 *   Kiểu chấm công mặc định của 2 loại hình đào tạo (utils/attendanceMode.js):
 *     TRNTP-DTLT  Đào tạo liên tục     session: giờ vào / ra gắn với thời gian thực hiện
 *                                      khóa học, từng buổi học — không có ca
 *     TRNTP-GPHN  Giấy phép hành nghề  shift: theo lịch làm việc — mẫu ca tuần
 *                                      "Lịch làm việc GPHN" (Thứ 2–6, ca Hành chính;
 *                                      Thứ 7, CN nghỉ), khoa phân ca riêng thì theo phân ca
 *   Chưa có ca Hành chính (mã HC) thì tạo 08:00–16:00; có rồi thì giữ nguyên giờ đã cấu hình.
 *   Khóa đã đặt kiểu chấm công / mẫu ca riêng (courses.attendance_mode, shift_pattern_id)
 *   không bị ảnh hưởng.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

INSERT INTO work_shifts (name, code, color, start_time, end_time, checkin_before_min, checkout_after_min, grace_min)
SELECT 'Hành chính', 'HC', 'blue', '08:00', '16:00', 120, 120, 15
WHERE NOT EXISTS (SELECT 1 FROM work_shifts WHERE code = 'HC');

INSERT INTO shift_patterns (name, days)
SELECT 'Lịch làm việc GPHN', jsonb_build_object(
		'1', jsonb_build_array(s.id), '2', jsonb_build_array(s.id), '3', jsonb_build_array(s.id),
		'4', jsonb_build_array(s.id), '5', jsonb_build_array(s.id),
		'6', '[]'::jsonb, '7', '[]'::jsonb)
FROM (SELECT id FROM work_shifts WHERE code = 'HC' ORDER BY id LIMIT 1) s
WHERE NOT EXISTS (SELECT 1 FROM shift_patterns WHERE name = 'Lịch làm việc GPHN');

UPDATE training_types SET attendance_mode = 'session', shift_pattern_id = NULL
WHERE id = 'TRNTP-DTLT';

UPDATE training_types
SET attendance_mode = 'shift',
	shift_pattern_id = (SELECT id FROM shift_patterns WHERE name = 'Lịch làm việc GPHN' ORDER BY id LIMIT 1)
WHERE id = 'TRNTP-GPHN';
