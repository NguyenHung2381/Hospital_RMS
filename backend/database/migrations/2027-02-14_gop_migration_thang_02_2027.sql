/* ============================================================================
 * 2027-02-14_gop_migration_thang_02_2027
 * ----------------------------------------------------------------------------
 *   Gộp 15 migration tháng 02/2027 (tới 2027-02-14) — production đã chạy hết (deploy 3690bfbc).
 *   Mỗi phần = 1 file cũ, nối nguyên văn, mở đầu bằng dòng "@migration <tên file cũ>"
 *   (src/database/migrator.js): DB đã chạy đủ các file cũ chỉ ghi nhận tên file này,
 *   không chạy lại gì; DB còn thiếu phần nào thì chạy đúng phần đó.
 *   1 phần ĐÃ BỎ nội dung (chỉ sửa dữ liệu có sẵn, trên DB mới không làm gì) —
 *   chỉ còn dòng @migration + SELECT 1 để DB cũ ghi nhận; nội dung cũ xem bằng
 *   git show 3690bfbc:backend/database/migrations/<tên file>.
 *   Không sửa phần nào đã có: production ghi checksum của cả file này khi gộp.
 * ==========================================================================*/

-- @migration 2027-02-01_cham_cong_dtlt_theo_buoi_gphn_theo_ca.sql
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

-- @migration 2027-02-02_nguoi_dung_tren_may_va_xoa_du_lieu_may.sql
/* ============================================================================
 * 2027-02-02_nguoi_dung_tren_may_va_xoa_du_lieu_may
 * ----------------------------------------------------------------------------
 *   Màn "Người dùng trên máy" + xoá dữ liệu trên máy chấm công (deviceDataService.js):
 *
 *   attendance_device_people  (tên người dùng máy gửi lên — 2027-01-25)
 *     finger_indexes  các ngón (0–9) máy đã gửi mẫu vân tay của mã này — CHỈ chỉ số ngón,
 *                     không lưu mẫu (mẫu vân tay học viên vẫn ở trainee_fingerprints)
 *     privilege       quyền trên máy (Pri: 0 = người dùng, 14 = quản trị máy)
 *
 *   attendance_device_blocks  học viên đã bị xoá tay khỏi 1 máy ⇒ đồng bộ (deviceSyncService)
 *                             KHÔNG đẩy lại xuống máy đó cho tới khi quản trị bấm "Đẩy lại"
 *                             (hoặc đẩy tay ở trang Tất cả học viên).
 *
 *   attendance_devices
 *     att_count        số lượt chấm máy đang giữ trong bộ nhớ (INFO của /getrequest)
 *     log_cleared_at   lần cuối máy báo đã xoá lượt chấm trong bộ nhớ (lệnh CLEAR LOG)
 *     data_cleared_at  lần cuối máy báo đã xoá sạch dữ liệu (lệnh CLEAR DATA)
 *
 *   attendance_device_commands.kind thêm clear_log, clear_data.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE attendance_device_people ADD COLUMN IF NOT EXISTS finger_indexes smallint[] DEFAULT '{}' NOT NULL;
ALTER TABLE attendance_device_people ADD COLUMN IF NOT EXISTS privilege smallint;
COMMENT ON COLUMN attendance_device_people.finger_indexes IS
	'Các ngón (0–9) máy đã gửi mẫu vân tay của mã này — chỉ chỉ số ngón, không lưu mẫu';
COMMENT ON COLUMN attendance_device_people.privilege IS
	'Quyền trên máy (Pri): 0 = người dùng, 14 = quản trị máy; NULL = máy chưa gửi';

CREATE TABLE IF NOT EXISTS attendance_device_blocks (
	device_id integer NOT NULL,
	trainee_id varchar(20) NOT NULL,
	created_at timestamp(3) DEFAULT (now() AT TIME ZONE 'UTC') NOT NULL,
	created_by varchar(20),
	CONSTRAINT attendance_device_blocks_pkey PRIMARY KEY (device_id, trainee_id)
);
ALTER TABLE attendance_device_blocks DROP CONSTRAINT IF EXISTS fk_attdevblocks_device;
ALTER TABLE attendance_device_blocks ADD CONSTRAINT fk_attdevblocks_device
	FOREIGN KEY (device_id) REFERENCES attendance_devices (id) ON DELETE CASCADE;
ALTER TABLE attendance_device_blocks DROP CONSTRAINT IF EXISTS fk_attdevblocks_trainee;
ALTER TABLE attendance_device_blocks ADD CONSTRAINT fk_attdevblocks_trainee
	FOREIGN KEY (trainee_id) REFERENCES trainees (id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS ix_attdevblocks_trainee ON attendance_device_blocks (trainee_id);
COMMENT ON TABLE attendance_device_blocks IS
	'Học viên bị xoá tay khỏi máy chấm công — đồng bộ không đẩy lại xuống máy đó tới khi bấm "Đẩy lại"';

ALTER TABLE attendance_devices ADD COLUMN IF NOT EXISTS att_count integer;
ALTER TABLE attendance_devices ADD COLUMN IF NOT EXISTS log_cleared_at timestamp(3);
ALTER TABLE attendance_devices ADD COLUMN IF NOT EXISTS data_cleared_at timestamp(3);
COMMENT ON COLUMN attendance_devices.att_count IS 'Số lượt chấm máy đang giữ trong bộ nhớ (máy tự báo)';
COMMENT ON COLUMN attendance_devices.log_cleared_at IS 'Lần cuối máy báo đã xoá lượt chấm trong bộ nhớ (UTC)';
COMMENT ON COLUMN attendance_devices.data_cleared_at IS 'Lần cuối máy báo đã xoá sạch dữ liệu (UTC)';

ALTER TABLE attendance_device_commands DROP CONSTRAINT IF EXISTS chk_attcmd_kind;
ALTER TABLE attendance_device_commands ADD CONSTRAINT chk_attcmd_kind
	CHECK (kind IN ('user_upsert', 'user_delete', 'fp_upsert', 'query_attlog', 'info', 'other',
	                'clear_log', 'clear_data'));

-- @migration 2027-02-03_mo_them_lop_trong_khoa.sql
/* ============================================================================
 * 2027-02-03_mo_them_lop_trong_khoa
 * ----------------------------------------------------------------------------
 *   Khóa ĐTLT / CTCV: một chương trình trong khóa (đợt) có thể có NHIỀU LỚP — lớp đầy mà
 *   còn người chờ thì cán bộ bấm "Mở thêm lớp" (programClassService.addClass).
 *
 *   course_programs
 *     class_no   số thứ tự lớp của chương trình trong khóa (1, 2, …). Mỗi dòng là 1 lớp;
 *                ràng buộc duy nhất đổi từ (course_id, program_id) sang
 *                (course_id, program_id, class_no). Lớp 1 luôn còn (chỉ xóa được lớp thêm).
 *
 *   course_enrollments
 *     class_id   lớp (course_programs.id) học viên được xếp vào. NULL = lớp 1 của chương
 *                trình — dữ liệu cũ và mọi đường ghi chưa biết lớp vẫn đúng như trước.
 *
 *   class_sessions
 *     class_id   buổi riêng của 1 lớp. NULL = buổi chung mọi lớp của chương trình (như trước).
 *
 * Tương thích ngược: chỉ thêm cột, bỏ 1 ràng buộc duy nhất. Code bản trước vẫn chạy được
 * khi chưa khóa nào mở thêm lớp.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE course_programs ADD COLUMN IF NOT EXISTS class_no smallint DEFAULT 1 NOT NULL;
COMMENT ON COLUMN course_programs.class_no IS
	'Số thứ tự lớp của chương trình trong khóa (1 = lớp đầu, >1 = lớp mở thêm)';
ALTER TABLE course_programs DROP CONSTRAINT IF EXISTS chk_course_programs_class_no;
ALTER TABLE course_programs ADD CONSTRAINT chk_course_programs_class_no CHECK (class_no >= 1);
ALTER TABLE course_programs DROP CONSTRAINT IF EXISTS uq_crsprog_course_program;
ALTER TABLE course_programs DROP CONSTRAINT IF EXISTS uq_crsprog_course_program_class;
ALTER TABLE course_programs ADD CONSTRAINT uq_crsprog_course_program_class
	UNIQUE (course_id, program_id, class_no);

ALTER TABLE course_enrollments ADD COLUMN IF NOT EXISTS class_id varchar(20);
COMMENT ON COLUMN course_enrollments.class_id IS
	'Lớp (course_programs.id) của học viên; NULL = lớp 1 của chương trình';
ALTER TABLE course_enrollments DROP CONSTRAINT IF EXISTS fk_enroll_class;
ALTER TABLE course_enrollments ADD CONSTRAINT fk_enroll_class
	FOREIGN KEY (class_id) REFERENCES course_programs (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS ix_course_enrollments_class ON course_enrollments (class_id)
	WHERE class_id IS NOT NULL;

ALTER TABLE class_sessions ADD COLUMN IF NOT EXISTS class_id varchar(20);
COMMENT ON COLUMN class_sessions.class_id IS
	'Buổi riêng của 1 lớp (course_programs.id); NULL = buổi chung mọi lớp';
ALTER TABLE class_sessions DROP CONSTRAINT IF EXISTS fk_sess_class;
ALTER TABLE class_sessions ADD CONSTRAINT fk_sess_class
	FOREIGN KEY (class_id) REFERENCES course_programs (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS ix_class_sessions_class ON class_sessions (class_id)
	WHERE class_id IS NOT NULL;

-- @migration 2027-02-04_toi_uu_index_thong_bao_khoa_ngoai_va_autovacuum.sql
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

-- @migration 2027-02-05_ma_yeu_cau_ho_so_trinh_ky.sql
/* ============================================================================
 * 2027-02-05_ma_yeu_cau_ho_so_trinh_ky
 * ----------------------------------------------------------------------------
 *   Gửi hồ sơ trình ký an toàn khi gửi lại (signRequestService.create): form sinh 1 mã
 *   yêu cầu (idempotency key) mỗi lần mở màn hình tạo hồ sơ và gửi kèm. Lần gửi trước
 *   đã lưu mà giao diện không nhận được phản hồi (mất mạng, lỗi sau khi ghi) ⇒ người
 *   dùng bấm Gửi lại với CÙNG mã ⇒ máy chủ trả hồ sơ đã tạo, không sinh hồ sơ thứ hai
 *   và người ký không nhận thêm thông báo.
 *
 *   sign_requests
 *     idempotency_key   mã yêu cầu do form sinh (NULL = hồ sơ cũ / client không gửi).
 *                       Duy nhất theo người tạo.
 *
 * Tương thích ngược: chỉ thêm cột cho phép NULL + chỉ mục duy nhất có điều kiện.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE sign_requests ADD COLUMN IF NOT EXISTS idempotency_key varchar(64);
COMMENT ON COLUMN sign_requests.idempotency_key IS
	'Mã yêu cầu form gửi kèm khi tạo hồ sơ — gửi lại cùng mã thì trả hồ sơ đã tạo';
CREATE UNIQUE INDEX IF NOT EXISTS uq_signreq_idempotency
	ON sign_requests (created_by, idempotency_key)
	WHERE idempotency_key IS NOT NULL;

-- @migration 2027-02-06_duyet_khach_qr_chung_hoi_nghi.sql
/* ============================================================================
 * 2027-02-06_duyet_khach_qr_chung_hoi_nghi
 * ----------------------------------------------------------------------------
 *   seminar_participants
 *     guest_approved_at   Ban tổ chức đã duyệt người "khách" — dòng hệ thống tự thêm khi làm
 *     guest_approved_by   bài qua QR chung mà không khớp ai trong danh sách đăng ký
 *                         (joined_via_test). Khách chưa được duyệt thì KHÔNG đủ điều kiện cấp
 *                         CME dù đã điểm danh và đạt bài (seminarCmeService.CME_ELIGIBLE_SQL).
 *                         Dòng không phải khách để NULL, không dùng tới.
 *
 * Khách đã có từ trước vẫn chưa được duyệt (BTC duyệt lại); số CME đã cấp giữ nguyên.
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE seminar_participants ADD COLUMN IF NOT EXISTS guest_approved_at timestamp(3);
ALTER TABLE seminar_participants ADD COLUMN IF NOT EXISTS guest_approved_by varchar(20);
COMMENT ON COLUMN seminar_participants.guest_approved_at IS
	'Giờ (UTC) ban tổ chức duyệt khách tự thêm qua QR chung (joined_via_test) — chưa duyệt thì chưa được cấp CME';
COMMENT ON COLUMN seminar_participants.guest_approved_by IS 'Người duyệt khách (users.id)';

-- @migration 2027-02-07_gan_phien_ban_phien_vao_refresh_token.sql
/* ============================================================================
 * 2027-02-07_gan_phien_ban_phien_vao_refresh_token
 * ----------------------------------------------------------------------------
 *   Đóng khe race giữa "làm mới phiên" và "thu hồi phiên" (đăng xuất mọi thiết
 *   bị, đổi mật khẩu, đặt lại mật khẩu bằng OTP, admin đặt lại mật khẩu, phát
 *   hiện refresh token bị dùng lại).
 *
 *   Trước đây refreshAccessToken nhận token (UPDATE), đọc users, rồi INSERT dòng
 *   refresh token mới — mỗi câu tự commit. Các nhánh thu hồi DELETE refresh_tokens
 *   rồi mới tăng users.token_version. Một lần làm mới đang chạy dở có thể INSERT
 *   SAU câu DELETE ⇒ phiên bị đánh cắp sống sót qua lần thu hồi.
 *
 *   refresh_tokens
 *     tv   users.token_version tại lúc dòng được phát hành. Khi làm mới, dòng có
 *          tv khác users.token_version hiện tại bị từ chối (và cả họ token bị
 *          thu hồi). Mọi nhánh thu hồi đều tăng token_version sau khi DELETE, nên
 *          dòng do lần làm mới chạy dở chèn vào mang tv cũ và không dùng được.
 *
 *   Mặc định -1: users.token_version bắt đầu từ 0 và chỉ tăng ⇒ -1 không bao giờ
 *   khớp. Dòng có sẵn (và dòng do bản code cũ còn chạy chèn vào trong lúc triển
 *   khai) đều bị coi là lệch ⇒ NGƯỜI DÙNG ĐANG ĐĂNG NHẬP PHẢI ĐĂNG NHẬP LẠI MỘT LẦN
 *   khi access token hiện tại hết hạn (tối đa JWT_EXPIRES_IN, mặc định 15 phút).
 *
 * Thêm cột có giá trị mặc định hằng: PostgreSQL 11+ chỉ ghi metadata, không viết
 * lại bảng.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS tv integer NOT NULL DEFAULT -1;
COMMENT ON COLUMN refresh_tokens.tv IS
	'users.token_version lúc phát hành — lệch với giá trị hiện tại thì refresh bị từ chối (-1 = dòng cũ, luôn lệch)';

-- @migration 2027-02-07_unique_workflow_instances_theo_doi_tuong.sql
/* ============================================================================
 * 2027-02-07_unique_workflow_instances_theo_doi_tuong
 * ----------------------------------------------------------------------------
 *   workflow_instances — mỗi (definition_id, entity_id) chỉ 1 quy trình.
 *
 *   workflowEngineService.getOrCreateInstance trước đây "SELECT rồi INSERT" không khoá:
 *   2 người bấm duyệt lần đầu cùng lúc tạo được 2 quy trình (mỗi cái 1 nhiệm vụ chờ) cho
 *   cùng đề tài ⇒ đề tài có thể được quyết định 2 lần qua 2 nhánh. Code mới dùng
 *   INSERT … ON CONFLICT DO NOTHING, cần UNIQUE này để có tác dụng.
 *
 *   Dữ liệu trùng (nếu có) giữ quy trình MỚI NHẤT — đúng bản engine vẫn đọc (ORDER BY
 *   created_at DESC); bản cũ hơn chưa bao giờ được đọc lại, xoá kèm nhiệm vụ (CASCADE).
 *   Index thường ix_workflow_instances_entity cùng cột ⇒ thay bằng UNIQUE.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

DELETE FROM workflow_instances w
USING (
	SELECT id,
	       ROW_NUMBER() OVER (PARTITION BY definition_id, entity_id
	                          ORDER BY created_at DESC, id DESC) AS rn
	FROM workflow_instances
) d
WHERE w.id = d.id AND d.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS uq_workflow_instances_definition_entity
	ON workflow_instances (definition_id, entity_id);

DROP INDEX IF EXISTS ix_workflow_instances_entity;

-- @migration 2027-02-08_hoc_phi_go_khoan_bi_tu_choi.sql
/* ============================================================================
 * 2027-02-08_hoc_phi_go_khoan_bi_tu_choi
 * ----------------------------------------------------------------------------
 *   tuition_payments.hidden_at — học viên gỡ khoản nộp ĐÃ BỊ TỪ CHỐI khỏi danh sách của
 *   mình (H095).
 *
 *   Trước đây cancelMine xóa cứng cả khoản bị từ chối: mất lịch sử duyệt (lý do từ chối,
 *   người duyệt, chứng từ). Nay khoản bị từ chối chỉ được ẩn ở cổng học viên; phòng Đào tạo
 *   vẫn thấy. Khoản còn chờ duyệt vẫn rút lại (xóa) như cũ.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE tuition_payments ADD COLUMN IF NOT EXISTS hidden_at timestamp(3);

COMMENT ON COLUMN tuition_payments.hidden_at IS
	'Học viên đã gỡ khoản bị từ chối khỏi danh sách của mình (chỉ áp cho status = rejected)';

-- @migration 2027-02-08_unique_tai_khoan_giang_vien.sql
/* ============================================================================
 * 2027-02-08_unique_tai_khoan_giang_vien
 * ----------------------------------------------------------------------------
 *   lecturers.user_id — mỗi tài khoản chỉ gắn 1 hồ sơ giảng viên (H096).
 *
 *   lecturers.user_id là thứ trao quyền dạy / chấm (/me/teaching, PAPER_GRADER_SQL,
 *   phạm vi khóa 'assigned'): nhiều hồ sơ giảng viên cùng user_id thì tài khoản đó gộp
 *   phân công của tất cả. Code mới (lecturerService.create / update) đã từ chối liên kết
 *   trùng; index này chặn nốt hai yêu cầu cùng lúc.
 *
 *   Dữ liệu đang trùng:
 *     - Hồ sơ ĐÃ NGỪNG HOẠT ĐỘNG trùng tài khoản với hồ sơ khác: gỡ liên kết (user_id = NULL).
 *       Hồ sơ ngừng hoạt động vốn không còn quyền gì (mọi kiểm tra quyền đòi is_active), nên
 *       chỉ mất cái tên tài khoản hiển thị. Nếu cả nhóm đều ngừng hoạt động, giữ liên kết ở
 *       hồ sơ tạo sớm nhất.
 *     - Còn từ 2 hồ sơ ĐANG HOẠT ĐỘNG cùng tài khoản: KHÔNG tự chọn (gỡ nhầm là mất quyền
 *       chấm của người đang dạy) — dừng migration, liệt kê các hồ sơ để cán bộ gộp / gỡ
 *       liên kết tay ở màn Giảng viên rồi chạy lại.
 *
 *   Index thường ix_lecturers_user cùng cột ⇒ thay bằng UNIQUE partial.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

-- 1) Gỡ liên kết các hồ sơ ngừng hoạt động bị trùng tài khoản
UPDATE lecturers l
SET user_id = NULL, updated_at = LOCALTIMESTAMP
FROM (
	SELECT id,
	       ROW_NUMBER() OVER (PARTITION BY user_id
	                          ORDER BY is_active DESC, created_at, id) AS rn
	FROM lecturers
	WHERE user_id IS NOT NULL
) d
WHERE l.id = d.id AND d.rn > 1 AND l.is_active = false;

-- 2) Còn trùng (≥ 2 hồ sơ đang hoạt động) ⇒ báo lỗi rõ ràng
DO $$
DECLARE
	dup text;
BEGIN
	SELECT string_agg(format('tài khoản %s: giảng viên %s', user_id, ids), '; ')
	INTO dup
	FROM (
		SELECT user_id, string_agg(id, ', ' ORDER BY id) AS ids
		FROM lecturers
		WHERE user_id IS NOT NULL
		GROUP BY user_id
		HAVING COUNT(*) > 1
	) g;
	IF dup IS NOT NULL THEN
		RAISE EXCEPTION 'Có tài khoản gắn nhiều hồ sơ giảng viên đang hoạt động — gỡ liên kết hoặc ngừng hoạt động hồ sơ thừa rồi chạy lại migration: %', dup;
	END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_lecturers_user_id
	ON lecturers (user_id) WHERE user_id IS NOT NULL;

DROP INDEX IF EXISTS ix_lecturers_user;

-- @migration 2027-02-09_nguoi_huong_dan_du_dieu_kien.sql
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

-- @migration 2027-02-10_ghep_ma_dung_lai_sau_khi_xoa.sql
/* ============================================================================
 * 2027-02-10_ghep_ma_dung_lai_sau_khi_xoa
 * ----------------------------------------------------------------------------
 *   Mã người dùng trên máy chấm công được dùng lại sau khi mã cũ đã ghép bị xoá khỏi máy
 *   (devicePinLinkService — delete_old / xoá ở màn Người dùng trên máy): máy cấp lại mã trống
 *   cho người đăng ký mới. Trước đây khoá chính (device_id, pin) giữ dòng ghép cũ mãi ⇒
 *     - lượt chấm của người mới tính cho học viên đã ghép trước đó,
 *     - vân tay của người mới bị bỏ, màn ghép báo "đã ghép xong" không ghép lại được.
 *   Nay mỗi mã có thể có nhiều lần ghép, chỉ 1 lần ĐANG DÙNG (old_deleted_at IS NULL); lần đã
 *   xoá mã cũ giữ làm lịch sử: chỉ tính lượt chấm TRƯỚC lúc xoá (pinLinkSql.coveringLinkId).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE attendance_device_pin_links ADD COLUMN IF NOT EXISTS id bigint GENERATED BY DEFAULT AS IDENTITY;

DO $$
BEGIN
	-- Khoá chính cũ (device_id, pin) ⇒ (id)
	IF EXISTS (
		SELECT 1 FROM pg_constraint
		WHERE conrelid = 'attendance_device_pin_links'::regclass
		  AND conname = 'attendance_device_pin_links_pkey'
		  AND cardinality(conkey) = 2
	) THEN
		ALTER TABLE attendance_device_pin_links DROP CONSTRAINT attendance_device_pin_links_pkey;
	END IF;
	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint
		WHERE conrelid = 'attendance_device_pin_links'::regclass AND contype = 'p'
	) THEN
		ALTER TABLE attendance_device_pin_links
			ADD CONSTRAINT attendance_device_pin_links_pkey PRIMARY KEY (id);
	END IF;
END $$;

-- 1 lần ghép đang dùng mỗi mã mỗi máy
CREATE UNIQUE INDEX IF NOT EXISTS ux_attpinlink_active
	ON attendance_device_pin_links (device_id, pin) WHERE old_deleted_at IS NULL;
-- Tìm lần ghép tính cho 1 lượt chấm (mọi lần ghép của mã)
CREATE INDEX IF NOT EXISTS ix_attpinlink_device_pin
	ON attendance_device_pin_links (device_id, pin, old_deleted_at);

COMMENT ON COLUMN attendance_device_pin_links.old_deleted_at IS
	'Lúc mã cũ bị xoá khỏi máy (UTC). Có giá trị ⇒ lần ghép đã xong, chỉ tính lượt chấm trước lúc này; máy có thể cấp lại mã cho người mới (lần ghép mới)';

-- @migration 2027-02-12_sinh_hoat_khoa_hoc.sql
/* ============================================================================
 * 2027-02-12_sinh_hoat_khoa_hoc
 * ----------------------------------------------------------------------------
 *   seminars.event_type  thêm 'sci_activity' = Sinh hoạt khoa học (buổi sinh hoạt khoa học
 *                        của khoa / bệnh viện) — 1 hình thức trong mục Hội thảo & hội nghị.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

-- ci:da-kiem-du-lieu: CHECK mới chỉ nới rộng tập giá trị cũ (thêm sci_activity), mọi dòng đang hợp lệ vẫn hợp lệ
ALTER TABLE seminars DROP CONSTRAINT IF EXISTS chk_seminars_event_type;
ALTER TABLE seminars ADD CONSTRAINT chk_seminars_event_type
	CHECK (event_type IN ('other', 'training', 'sci_conference', 'intl_seminar', 'sci_seminar', 'conference', 'sci_activity'));

-- @migration 2027-02-13_nhom_zalo_chuong_trinh.sql
/* ============================================================================
 * 2027-02-13_nhom_zalo_chuong_trinh
 * ----------------------------------------------------------------------------
 *   Nhóm lớp Zalo theo từng LỚP của chương trình trong khóa (khóa ĐTLT / CTCV): mỗi dòng
 *   course_programs (1 chương trình của khóa, mở thêm lớp thì mỗi lớp 1 dòng) có nhóm Zalo
 *   riêng — cán bộ dán link nhóm và (nếu có) tải ảnh QR ở thanh lớp của tab Học viên. Học viên
 *   đã được duyệt thấy nhóm của lớp mình ở trang khóa học (cổng học viên) — xem
 *   classZaloGroupService.js.
 *     - zalo_group_url: link mời vào nhóm (http/https), NULL = chưa có nhóm;
 *     - zalo_qr_file_id: ảnh QR (training_files, thư mục training/class_zalo_qr/<mã khóa>).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE course_programs ADD COLUMN IF NOT EXISTS zalo_group_url varchar(500);
ALTER TABLE course_programs ADD COLUMN IF NOT EXISTS zalo_qr_file_id varchar(20);

-- ci:da-kiem-du-lieu: zalo_qr_file_id là cột vừa thêm ở trên, mọi dòng đang có đều NULL nên FK không có dòng vi phạm
ALTER TABLE course_programs DROP CONSTRAINT IF EXISTS fk_crsprog_zalo_qr_file;
ALTER TABLE course_programs ADD CONSTRAINT fk_crsprog_zalo_qr_file
	FOREIGN KEY (zalo_qr_file_id) REFERENCES training_files (id);

COMMENT ON COLUMN course_programs.zalo_group_url IS
	'Link nhóm lớp Zalo của lớp (http/https); NULL = chưa có nhóm';
COMMENT ON COLUMN course_programs.zalo_qr_file_id IS
	'Ảnh QR nhóm Zalo của lớp (training_files); NULL = chỉ có link hoặc chưa có nhóm';

-- @migration 2027-02-14_nhap_bai_hoc_dtlt_con_thieu.sql
-- ĐÃ BỎ: nhập bài học cho 13 chương trình ĐTLT có sẵn trên production; DB mới chưa có chương trình nào.
SELECT 1;
