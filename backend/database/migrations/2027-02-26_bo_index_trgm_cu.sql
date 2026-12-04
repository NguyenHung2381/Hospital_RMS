/* ============================================================================
 * 2027-02-26_bo_index_trgm_cu
 * ----------------------------------------------------------------------------
 *   Bước thu gọn của 2027-02-20_tim_khong_dau (kế hoạch CSDL 2027–2030, giai đoạn 1):
 *   helper ilike() (config/db.pg.js) tìm bằng f_unaccent(cột), dùng index trigram trên
 *   f_unaccent(...). Index trigram trên cột gốc (baseline/03_toi_uu.sql) không truy vấn
 *   nào dùng nữa — chỉ tốn chỗ và chậm ghi. Bỏ 7 index tên / tiêu đề.
 *
 *   GIỮ ix_users_username_trgm: likeCi() (username / email / mã) vẫn LIKE trên cột gốc.
 *
 *   Hoàn tác: database/rollback/2027-02-26_bo_index_trgm_cu.sql tạo lại (quay về image
 *   trước bản tìm không dấu vẫn tìm ILIKE trên cột gốc).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

DROP INDEX IF EXISTS ix_users_full_name_trgm;
DROP INDEX IF EXISTS ix_persons_full_name_trgm;
DROP INDEX IF EXISTS ix_trainees_full_name_trgm;
DROP INDEX IF EXISTS ix_lecturers_full_name_trgm;
DROP INDEX IF EXISTS ix_topics_title_trgm;
DROP INDEX IF EXISTS ix_seminars_title_trgm;
DROP INDEX IF EXISTS ix_courses_name_trgm;
