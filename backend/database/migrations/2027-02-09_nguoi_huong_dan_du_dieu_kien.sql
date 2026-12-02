/* ============================================================================
 * 2027-02-09_nguoi_huong_dan_du_dieu_kien
 * ----------------------------------------------------------------------------
 *   Danh sách người hướng dẫn thực hành (NHD) đủ điều kiện — yêu cầu "Chuyển phần mềm
 *   Thực hành 2026" của Trung tâm ĐT&CĐT:
 *
 *   - staff_practice_licenses.mentor_eligible: nhân sự có trong danh sách NHD đủ điều kiện
 *     (Phụ lục 1 — nhập Excel ở màn CCHN, hoặc đánh dấu tay). Khi cấu hình
 *     PRACTICE_MENTOR_ELIGIBLE_ONLY bật (mặc định), vòng thực hành GPHN chỉ chọn được NHD
 *     trong danh sách này; tự xếp lịch cũng chỉ lấy NHD trong danh sách.
 *   - staff_practice_licenses.experience_years: "Số năm kinh nghiệm" của Phụ lục 1.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE staff_practice_licenses ADD COLUMN IF NOT EXISTS mentor_eligible boolean DEFAULT false NOT NULL;
ALTER TABLE staff_practice_licenses ADD COLUMN IF NOT EXISTS experience_years smallint;

COMMENT ON COLUMN staff_practice_licenses.mentor_eligible IS
	'Có trong danh sách người hướng dẫn thực hành đủ điều kiện (Phụ lục 1)';
COMMENT ON COLUMN staff_practice_licenses.experience_years IS
	'Số năm kinh nghiệm (Phụ lục 1 danh sách người hướng dẫn thực hành)';
