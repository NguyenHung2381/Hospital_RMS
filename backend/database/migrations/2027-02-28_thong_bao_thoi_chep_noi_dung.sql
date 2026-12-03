/* ============================================================================
 * 2027-02-28_thong_bao_thoi_chep_noi_dung
 * ----------------------------------------------------------------------------
 *   Bước 2/3 gỡ chép tiêu đề + nội dung thông báo vào từng dòng người nhận (backend/README.md,
 *   mục Tăng trưởng dữ liệu): nội dung nằm ở notification_batches (1 dòng / lượt gửi);
 *   notificationService.getForUser đọc qua JOIN từ bản trước. Bản này: insertNotifications
 *   thôi ghi notifications.title / message ⇒ bỏ NOT NULL của title.
 *   Bước 3 (bản sau, khi bản này đã chạy ổn): DROP COLUMN title, message.
 *
 *   Image cũ vẫn chạy (ghi đủ cột, đọc từ notification_batches). Hoàn tác (database/rollback/
 *   cùng tên) chép lại tiêu đề / nội dung từ notification_batches rồi đặt lại NOT NULL — cho
 *   image trước bước 1 (còn đọc notifications.title).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

ALTER TABLE notifications ALTER COLUMN title DROP NOT NULL;

COMMENT ON COLUMN notifications.title IS 'Bỏ — đọc notification_batches.title (migration 2027-02-28)';
COMMENT ON COLUMN notifications.message IS 'Bỏ — đọc notification_batches.message (migration 2027-02-28)';
