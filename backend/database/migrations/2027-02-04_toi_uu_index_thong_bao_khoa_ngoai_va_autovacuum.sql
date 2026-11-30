/* ============================================================================
 * 2027-02-04_toi_uu_index_thong_bao_khoa_ngoai_va_autovacuum
 * ----------------------------------------------------------------------------
 *   Rà soát CSDL 2026-11-30 (catalog PG + đọc code, npm run db:health).
 *
 *   1. notifications — bảng ghi nhiều nhất (gửi cả viện ≈ 1.900 dòng / lượt) đang
 *      có 8 index, mỗi dòng chèn vào phải ghi cả 8. Bỏ 3 index không truy vấn nào dùng:
 *        - ix_notif_user_read (user_id, is_read): thừa từ 2026-12-19 — đếm / liệt kê
 *          chưa đọc dùng ix_notif_unread, danh sách dùng ix_notif_user_created.
 *        - ix_notifications_batch_id (batch_id): thừa từ 2027-01-19 — là tiền tố của
 *          ix_notif_batch_read (batch_id, is_read), dùng được cho mọi câu lọc batch_id
 *          và cho khoá ngoại fk_notif_batch.
 *        - ix_notif_dedup (user_id, type, ref_id, created_at): của sp_push_notification
 *          thời SQL Server (chống gửi trùng). Code JS không còn câu nào lọc theo
 *          type + ref_id; trên DB dev idx_scan = 0. Là index to nhất bảng (4 cột).
 *      Các câu đọc notifications (chỉ notificationService + notificationCleanupJob)
 *      vẫn có index: getForUser → ix_notif_user_created / ix_notif_unread,
 *      getUnreadCount + markAllRead → ix_notif_unread, adminGetAll + getBatchRecipients
 *      → ix_notif_batch_read, job dọn → ix_notif_created_at.
 *
 *   2. Khoá ngoại chưa có index ở bảng có đường xoá dòng cha hoặc lọc theo cột đó.
 *      Thiếu index thì mỗi lần xoá dòng cha (CASCADE / SET NULL), PG quét cả bảng con:
 *        - sign_request_fields.request_id: signRequestRepository đọc WHERE request_id,
 *          xoá yêu cầu ký CASCADE xuống đây.
 *        - sign_request_fields.signer_id: xoá người ký CASCADE.
 *        - attendance_punches.session_id: xoá buổi học (classSessionService.remove)
 *          SET NULL trên bảng lượt chấm — bảng tăng theo mỗi lần quẹt vân tay.
 *        - attendance_device_users.trainee_id: deviceSyncService lọc theo trainee_id;
 *          xoá / gộp học viên CASCADE (PK là (device_id, trainee_id), không dùng được).
 *        - tuition_bank_transactions.enrollment_id: xoá ghi danh SET NULL trên bảng
 *          giao dịch ngân hàng (mọi giao dịch về tài khoản thu, kể cả không khớp).
 *      Cột phần lớn NULL dùng partial index (WHERE ... IS NOT NULL): nhỏ, vẫn dùng được
 *      cho `cột = @x` và cho kiểm tra khoá ngoại. FK còn lại chưa có index được liệt kê
 *      kèm lý do trong scripts/lib/dbHealth.js (UNINDEXED_FK_OK) — test:pg báo lỗi khi
 *      có khoá ngoại mới không index mà không ghi lý do.
 *
 *   3. Autovacuum cho bảng chủ yếu chèn thêm. Mặc định PG chỉ VACUUM bảng chèn thêm
 *      khi số dòng mới vượt 20% bảng: bảng vài triệu dòng thì visibility map cũ hàng
 *      trăm nghìn dòng, index-only scan (đếm đã đọc theo ix_notif_batch_read, đếm
 *      theo ngày chấm công...) phải đọc lại heap. Hạ xuống 2–5%.
 *
 * Chạy trong 1 transaction. Idempotent (IF EXISTS / IF NOT EXISTS, SET ghi đè).
 * Các bảng ở mục 2 còn nhỏ: CREATE INDEX thường (khoá ghi vài trăm ms) là đủ.
 * ==========================================================================*/

-- 1. notifications: bỏ index không dùng
DROP INDEX IF EXISTS ix_notif_user_read;
DROP INDEX IF EXISTS ix_notifications_batch_id;
DROP INDEX IF EXISTS ix_notif_dedup;

-- 2. Index cho khoá ngoại
CREATE INDEX IF NOT EXISTS ix_signreqfield_request ON sign_request_fields (request_id);
CREATE INDEX IF NOT EXISTS ix_signreqfield_signer ON sign_request_fields (signer_id);
CREATE INDEX IF NOT EXISTS ix_attpunch_session ON attendance_punches (session_id)
	WHERE session_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_attdevuser_trainee ON attendance_device_users (trainee_id);
CREATE INDEX IF NOT EXISTS ix_tuibank_enrollment ON tuition_bank_transactions (enrollment_id)
	WHERE enrollment_id IS NOT NULL;

-- 3. Autovacuum cho bảng chủ yếu chèn thêm (giữ các mức đã đặt ở 03_toi_uu.sql)
ALTER TABLE notifications SET (autovacuum_vacuum_insert_scale_factor = 0.02);
ALTER TABLE staff_attendance SET (autovacuum_vacuum_scale_factor = 0.05, autovacuum_vacuum_insert_scale_factor = 0.05);
ALTER TABLE attendance_punches SET (autovacuum_vacuum_insert_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.02);
ALTER TABLE exam_answers SET (autovacuum_vacuum_insert_scale_factor = 0.05);
ALTER TABLE survey_answers SET (autovacuum_vacuum_insert_scale_factor = 0.05);
ALTER TABLE attendance SET (autovacuum_vacuum_insert_scale_factor = 0.05);

ANALYZE notifications;
ANALYZE sign_request_fields;
ANALYZE attendance_punches;
ANALYZE attendance_device_users;
ANALYZE tuition_bank_transactions;
