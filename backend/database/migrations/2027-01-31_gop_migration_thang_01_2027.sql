/* ============================================================================
 * 2027-01-31_gop_migration_thang_01_2027
 * ----------------------------------------------------------------------------
 *   Gộp 30 migration tháng 01/2027 — production đã chạy hết (deploy 3690bfbc).
 *   Mỗi phần = 1 file cũ, nối nguyên văn, mở đầu bằng dòng "@migration <tên file cũ>"
 *   (src/database/migrator.js): DB đã chạy đủ các file cũ chỉ ghi nhận tên file này,
 *   không chạy lại gì; DB còn thiếu phần nào thì chạy đúng phần đó.
 *   Không sửa phần nào đã có: production ghi checksum của cả file này khi gộp.
 * ==========================================================================*/

-- @migration 2027-01-01_dang_ky_khoa_hoc_xac_nhan_dien_tu.sql
/* ============================================================================
 * 2027-01-01_dang_ky_khoa_hoc_xac_nhan_dien_tu
 * ----------------------------------------------------------------------------
 *   Bằng chứng xác nhận điện tử cho bản khai đăng ký khóa đào tạo liên tục
 *   (form /dang-ky-khoa-hoc). Trước đây chỉ lưu phiên bản nội quy + thời điểm
 *   tích 2 ô cam kết; giờ người đăng ký tích thêm "đồng ý xử lý dữ liệu cá nhân"
 *   và gõ lại họ tên để ký (registrationConsent.js):
 *
 *     signature_name     — họ tên người đăng ký gõ để ký
 *     data_consent_at    — thời điểm đồng ý xử lý dữ liệu cá nhân
 *     consent_ip         — IP gửi bản khai
 *     consent_user_agent — thiết bị / trình duyệt gửi bản khai
 *     consent_record     — JSON nguyên văn nội quy + các câu cam kết đúng lúc ký,
 *                          họ tên ký, thời điểm, IP, thiết bị, email đã xác minh
 *     consent_hash       — SHA-256 của consent_record (cũng gửi trong thư xác nhận
 *                          cho người đăng ký để đối chiếu độc lập)
 *
 *   Bản khai cũ để NULL (không có bằng chứng mới, không bịa dữ liệu).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE course_registrations ADD COLUMN IF NOT EXISTS signature_name varchar(150);
ALTER TABLE course_registrations ADD COLUMN IF NOT EXISTS data_consent_at timestamp(3);
ALTER TABLE course_registrations ADD COLUMN IF NOT EXISTS consent_ip varchar(45);
ALTER TABLE course_registrations ADD COLUMN IF NOT EXISTS consent_user_agent varchar(300);
ALTER TABLE course_registrations ADD COLUMN IF NOT EXISTS consent_record text;
ALTER TABLE course_registrations ADD COLUMN IF NOT EXISTS consent_hash char(64);

-- @migration 2027-01-02_dang_ky_khoa_hoc_sua_ban_khai.sql
/* ============================================================================
 * 2027-01-02_dang_ky_khoa_hoc_sua_ban_khai
 * ----------------------------------------------------------------------------
 *   Người đăng ký khóa đào tạo liên tục tự sửa bản khai khi lượt ghi danh còn chờ
 *   duyệt (trang Tra cứu: mã đăng ký + CCCD). Mỗi lần sửa phải ghi lý do và ký lại
 *   (registrationAmendService.js). course_registrations.snapshot luôn là bản MỚI NHẤT;
 *   bản gốc lúc gửi vẫn nằm nguyên trong consent_record của course_registrations.
 *
 *   course_registration_amendments — 1 dòng / 1 lần sửa:
 *     seq              — lần sửa thứ mấy của bản khai (1, 2, ...)
 *     changes          — JSON [{ key, before, after }] các trường đã đổi
 *     identity_changed — có đổi họ tên / ngày sinh / giới tính / số CCCD không
 *     reason           — lý do người đăng ký ghi
 *     signature_name, consent_ip, consent_user_agent — họ tên gõ để ký, IP, thiết bị
 *     consent_record   — JSON nguyên văn lần sửa (thay đổi, lý do, cam kết, prev_hash)
 *     consent_hash     — SHA-256 của consent_record; prev_hash = mã của bản trước
 *                        (bản gốc hoặc lần sửa trước) ⇒ chuỗi mã không chèn / xóa được
 *
 *   course_registrations.amendment_count / amended_at — đếm nhanh cho danh sách ghi danh.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

CREATE TABLE IF NOT EXISTS course_registration_amendments (
	enrollment_id varchar(20) NOT NULL,
	seq smallint NOT NULL,
	changes text NOT NULL,
	identity_changed boolean DEFAULT false NOT NULL,
	reason varchar(500) NOT NULL,
	signature_name varchar(150) NOT NULL,
	consent_ip varchar(45),
	consent_user_agent varchar(300),
	consent_record text NOT NULL,
	consent_hash char(64) NOT NULL,
	prev_hash char(64),
	created_at timestamp(3) DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh') NOT NULL,
	CONSTRAINT course_registration_amendments_pkey PRIMARY KEY (enrollment_id, seq),
	CONSTRAINT fk_cr_amendments_registration FOREIGN KEY (enrollment_id)
		REFERENCES course_registrations (enrollment_id) ON DELETE CASCADE
);

ALTER TABLE course_registrations ADD COLUMN IF NOT EXISTS amendment_count smallint DEFAULT 0 NOT NULL;
ALTER TABLE course_registrations ADD COLUMN IF NOT EXISTS amended_at timestamp(3);

-- @migration 2027-01-03_kiem_tra_ho_so_dang_ky_tu_dong.sql
/* ============================================================================
 * 2027-01-03_kiem_tra_ho_so_dang_ky_tu_dong
 * ----------------------------------------------------------------------------
 *   Tự kiểm tra file hồ sơ đăng ký khóa ĐTLT có đúng loại không (CCCD, bằng tốt nghiệp,
 *   chứng chỉ hành nghề, quyết định cử đi học, tờ trình) — đọc lớp chữ PDF, mã QR, OCR
 *   (src/modules/training/registration/docCheck/). Chỉ để CẢNH BÁO người duyệt, không tự từ chối.
 *
 *   registration_file_checks — 1 dòng / 1 file (training_files.id). Thay file ⇒ file mới, dòng mới.
 *     status        pending → running → done | error | skipped (máy chủ không có OCR)
 *     verdict       ok (đúng loại) | mismatch (có vẻ sai loại) | unclear (không đọc được)
 *     detected_kind loại đoán được (có thể khác kind)
 *     warnings      JSON mảng mã cảnh báo (blank, cccd_missing_back, name_not_found, ...)
 *     signals       JSON cờ kỹ thuật (cách đọc, có QR / MRZ, khớp họ tên / số CCCD, điểm...)
 *                   — KHÔNG lưu chữ đọc được hay nội dung QR (dữ liệu cá nhân).
 *     sha256        băm nội dung file — phát hiện 1 file nộp cho nhiều loại
 *
 *   Xếp hàng sẵn các file hồ sơ hiện có để có kết quả cho đơn cũ.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

CREATE TABLE IF NOT EXISTS registration_file_checks (
	file_id varchar(20) NOT NULL,
	enrollment_id varchar(20) NOT NULL,
	kind varchar(30) NOT NULL,
	status varchar(10) DEFAULT 'pending' NOT NULL,
	verdict varchar(10),
	detected_kind varchar(30),
	confidence smallint,
	warnings text,
	signals text,
	sha256 char(64),
	attempts smallint DEFAULT 0 NOT NULL,
	error varchar(300),
	created_at timestamp(3) DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh') NOT NULL,
	started_at timestamp(3),
	checked_at timestamp(3),
	CONSTRAINT registration_file_checks_pkey PRIMARY KEY (file_id),
	CONSTRAINT fk_rfcheck_file FOREIGN KEY (file_id) REFERENCES training_files (id) ON DELETE CASCADE,
	CONSTRAINT fk_rfcheck_registration FOREIGN KEY (enrollment_id)
		REFERENCES course_registrations (enrollment_id) ON DELETE CASCADE,
	CONSTRAINT chk_rfcheck_status CHECK (status IN ('pending', 'running', 'done', 'error', 'skipped')),
	CONSTRAINT chk_rfcheck_verdict CHECK (verdict IS NULL OR verdict IN ('ok', 'mismatch', 'unclear'))
);

-- Hàng đợi: chỉ các dòng chưa xong
CREATE INDEX IF NOT EXISTS ix_rfcheck_queue ON registration_file_checks (created_at)
	WHERE status IN ('pending', 'running');
-- Tìm file trùng nội dung trong cùng 1 đơn
CREATE INDEX IF NOT EXISTS ix_rfcheck_enrollment ON registration_file_checks (enrollment_id, sha256);

-- File hồ sơ hiện có (loại kiểm được, file chưa xóa) ⇒ xếp hàng kiểm
INSERT INTO registration_file_checks (file_id, enrollment_id, kind)
SELECT crf.file_id, crf.enrollment_id, crf.kind
FROM course_registration_files crf
JOIN training_files f ON f.id = crf.file_id AND f.is_deleted = 'false'
WHERE crf.kind IN ('national_id', 'degree', 'license', 'decision', 'proposal_approved')
ON CONFLICT (file_id) DO NOTHING;

COMMENT ON TABLE registration_file_checks IS
	'Kết quả tự kiểm tra loại file hồ sơ đăng ký khóa ĐTLT (docCheck/) — chỉ cảnh báo người duyệt';

-- @migration 2027-01-04_tro_giang_theo_buoi_hoc.sql
/* ============================================================================
 * 2027-01-04_tro_giang_theo_buoi_hoc
 * ----------------------------------------------------------------------------
 *   Đồng giảng: 1 buổi học có 1 giảng viên chính (class_sessions.lecturer_id, giữ
 *   nguyên) + 0..n trợ giảng (bảng này). Điểm danh vẫn 1 lần / buổi.
 *
 *   session_lecturers — 1 dòng / (buổi, trợ giảng). role để dành mở rộng, hiện chỉ
 *   'assistant'. Ứng dụng không cho trợ giảng trùng giảng viên chính của buổi.
 *
 *   Xóa buổi học ⇒ dòng trợ giảng xóa theo (CASCADE). Giảng viên KHÔNG cascade (như
 *   fk_sess_lecturer): giảng viên đã dạy chỉ bị vô hiệu hóa (lecturerService.remove).
 *
 *   Dùng ở: classSessionService (đọc / ghi), lecturerAssignmentService (phân công GV
 *   phụ theo bài suy ra từ buổi), courseCmeService (giờ giảng), sessionLecturerImport
 *   (nhập kế hoạch giảng dạy từ Excel).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

CREATE TABLE IF NOT EXISTS session_lecturers (
	session_id varchar(20) NOT NULL,
	lecturer_id varchar(20) NOT NULL,
	role varchar(10) DEFAULT 'assistant' NOT NULL,
	created_at timestamp(6) DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh') NOT NULL,
	created_by varchar(20),
	CONSTRAINT session_lecturers_pkey PRIMARY KEY (session_id, lecturer_id)
);

ALTER TABLE session_lecturers DROP CONSTRAINT IF EXISTS chk_sesslec_role;
ALTER TABLE session_lecturers ADD CONSTRAINT chk_sesslec_role CHECK (role IN ('assistant'));

ALTER TABLE session_lecturers DROP CONSTRAINT IF EXISTS fk_sesslec_session;
ALTER TABLE session_lecturers ADD CONSTRAINT fk_sesslec_session
	FOREIGN KEY (session_id) REFERENCES class_sessions (id) ON DELETE CASCADE;
ALTER TABLE session_lecturers DROP CONSTRAINT IF EXISTS fk_sesslec_lecturer;
ALTER TABLE session_lecturers ADD CONSTRAINT fk_sesslec_lecturer
	FOREIGN KEY (lecturer_id) REFERENCES lecturers (id);

CREATE INDEX IF NOT EXISTS ix_sesslec_lecturer ON session_lecturers (lecturer_id);

COMMENT ON TABLE session_lecturers IS
	'Trợ giảng (đồng giảng) của từng buổi học; giảng viên chính ở class_sessions.lecturer_id';

-- @migration 2027-01-05_may_cham_cong.sql
/* ============================================================================
 * 2027-01-05_may_cham_cong
 * ----------------------------------------------------------------------------
 *   Máy chấm công vân tay (giao thức ADMS / "iclock" — máy tự mở kết nối lên server,
 *   server không cần vào được mạng của máy). modules/attendanceDevices/.
 *
 *   attendance_devices          — máy, nhận diện bằng số serial (SN). Máy lạ tự gửi tới
 *                                 được ghi 'pending', chỉ nhận dữ liệu khi quản trị duyệt.
 *   attendance_punches          — lượt chấm thô từ máy + kết quả ghép vào buổi học.
 *                                 UNIQUE (máy, PIN, giờ chấm): máy gửi lại không nhân đôi.
 *   attendance_device_commands  — hàng đợi lệnh server gửi xuống máy (máy hỏi qua
 *                                 /iclock/getrequest, báo kết quả qua /iclock/devicecmd).
 *   attendance_device_users     — học viên server đã gửi xuống từng máy (để so khớp
 *                                 "cần có" ↔ "đang có", dọn khi khóa học kết thúc).
 *   trainee_fingerprints        — mẫu vân tay (đồng bộ giữa các máy). template_enc mã hóa
 *                                 AES-GCM (utils/secretBox) — dữ liệu sinh trắc học, không
 *                                 API nào trả ra; xóa khi học viên được dọn khỏi mọi máy.
 *
 *   Giờ lưu theo UTC (như attendance.checked_in_at) — FE hiển thị bằng formatDateTimeVN.
 *   attendance.method thêm 'device'.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

CREATE TABLE IF NOT EXISTS attendance_devices (
	id integer GENERATED BY DEFAULT AS IDENTITY NOT NULL,
	serial_no varchar(40) NOT NULL,
	name varchar(150) COLLATE "vi-VN-x-icu",
	location varchar(255),
	status varchar(10) DEFAULT 'pending' NOT NULL,
	name_ascii boolean DEFAULT false NOT NULL,
	push_version varchar(20),
	firmware varchar(100),
	fp_algorithm varchar(20),
	device_info text,
	last_seen_at timestamp(3),
	last_ip varchar(45),
	attlog_stamp varchar(20),
	operlog_stamp varchar(20),
	user_count integer,
	fp_count integer,
	created_at timestamp(3) DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh') NOT NULL,
	created_by varchar(20),
	updated_at timestamp(3),
	updated_by varchar(20),
	CONSTRAINT attendance_devices_pkey PRIMARY KEY (id)
);

ALTER TABLE attendance_devices DROP CONSTRAINT IF EXISTS uq_attdev_serial;
ALTER TABLE attendance_devices ADD CONSTRAINT uq_attdev_serial UNIQUE (serial_no);
ALTER TABLE attendance_devices DROP CONSTRAINT IF EXISTS chk_attdev_status;
ALTER TABLE attendance_devices ADD CONSTRAINT chk_attdev_status
	CHECK (status IN ('pending', 'active', 'disabled'));

CREATE TABLE IF NOT EXISTS attendance_punches (
	id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
	device_id integer NOT NULL,
	pin varchar(24) NOT NULL,
	punched_at timestamp(0) NOT NULL,
	verify_mode smallint,
	in_out smallint,
	trainee_id varchar(20),
	session_id varchar(20),
	match_status varchar(12) DEFAULT 'pending' NOT NULL,
	matched_at timestamp(3),
	received_at timestamp(3) DEFAULT (now() AT TIME ZONE 'UTC') NOT NULL,
	CONSTRAINT attendance_punches_pkey PRIMARY KEY (id)
);

ALTER TABLE attendance_punches DROP CONSTRAINT IF EXISTS uq_attpunch_device_pin_time;
ALTER TABLE attendance_punches ADD CONSTRAINT uq_attpunch_device_pin_time
	UNIQUE (device_id, pin, punched_at);
ALTER TABLE attendance_punches DROP CONSTRAINT IF EXISTS chk_attpunch_match_status;
ALTER TABLE attendance_punches ADD CONSTRAINT chk_attpunch_match_status
	CHECK (match_status IN ('pending', 'matched', 'no_trainee', 'no_session', 'kept_manual', 'locked'));
ALTER TABLE attendance_punches DROP CONSTRAINT IF EXISTS fk_attpunch_device;
ALTER TABLE attendance_punches ADD CONSTRAINT fk_attpunch_device
	FOREIGN KEY (device_id) REFERENCES attendance_devices (id) ON DELETE CASCADE;
-- Buổi học bị xóa thì lượt chấm giữ lại (về chưa ghép), không xóa theo
ALTER TABLE attendance_punches DROP CONSTRAINT IF EXISTS fk_attpunch_session;
ALTER TABLE attendance_punches ADD CONSTRAINT fk_attpunch_session
	FOREIGN KEY (session_id) REFERENCES class_sessions (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS ix_attpunch_time ON attendance_punches (punched_at);
CREATE INDEX IF NOT EXISTS ix_attpunch_unmatched ON attendance_punches (match_status, punched_at)
	WHERE match_status IN ('pending', 'no_trainee', 'no_session');
CREATE INDEX IF NOT EXISTS ix_attpunch_trainee ON attendance_punches (trainee_id);

CREATE TABLE IF NOT EXISTS attendance_device_commands (
	id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
	device_id integer NOT NULL,
	kind varchar(20) NOT NULL,
	trainee_id varchar(20),
	command text NOT NULL,
	status varchar(10) DEFAULT 'pending' NOT NULL,
	return_code integer,
	attempts smallint DEFAULT 0 NOT NULL,
	sent_at timestamp(3),
	done_at timestamp(3),
	created_at timestamp(3) DEFAULT (now() AT TIME ZONE 'UTC') NOT NULL,
	created_by varchar(20),
	CONSTRAINT attendance_device_commands_pkey PRIMARY KEY (id)
);

ALTER TABLE attendance_device_commands DROP CONSTRAINT IF EXISTS chk_attcmd_status;
ALTER TABLE attendance_device_commands ADD CONSTRAINT chk_attcmd_status
	CHECK (status IN ('pending', 'sent', 'done', 'failed', 'cancelled'));
ALTER TABLE attendance_device_commands DROP CONSTRAINT IF EXISTS chk_attcmd_kind;
ALTER TABLE attendance_device_commands ADD CONSTRAINT chk_attcmd_kind
	CHECK (kind IN ('user_upsert', 'user_delete', 'fp_upsert', 'query_attlog', 'info', 'other'));
ALTER TABLE attendance_device_commands DROP CONSTRAINT IF EXISTS fk_attcmd_device;
ALTER TABLE attendance_device_commands ADD CONSTRAINT fk_attcmd_device
	FOREIGN KEY (device_id) REFERENCES attendance_devices (id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS ix_attcmd_device_status ON attendance_device_commands (device_id, status, id);

CREATE TABLE IF NOT EXISTS attendance_device_users (
	device_id integer NOT NULL,
	trainee_id varchar(20) NOT NULL,
	pin varchar(24) NOT NULL,
	name_sent varchar(50),
	fp_hashes text,
	synced_at timestamp(3),
	CONSTRAINT attendance_device_users_pkey PRIMARY KEY (device_id, trainee_id)
);

ALTER TABLE attendance_device_users DROP CONSTRAINT IF EXISTS fk_attdevuser_device;
ALTER TABLE attendance_device_users ADD CONSTRAINT fk_attdevuser_device
	FOREIGN KEY (device_id) REFERENCES attendance_devices (id) ON DELETE CASCADE;
ALTER TABLE attendance_device_users DROP CONSTRAINT IF EXISTS fk_attdevuser_trainee;
ALTER TABLE attendance_device_users ADD CONSTRAINT fk_attdevuser_trainee
	FOREIGN KEY (trainee_id) REFERENCES trainees (id) ON DELETE CASCADE;

CREATE TABLE IF NOT EXISTS trainee_fingerprints (
	trainee_id varchar(20) NOT NULL,
	finger_index smallint NOT NULL,
	template_enc text NOT NULL,
	template_hash varchar(64) NOT NULL,
	size integer,
	valid smallint DEFAULT 1 NOT NULL,
	algo_version varchar(20),
	source_device_id integer,
	created_at timestamp(3) DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh') NOT NULL,
	created_by varchar(20),
	updated_at timestamp(3),
	updated_by varchar(20),
	CONSTRAINT trainee_fingerprints_pkey PRIMARY KEY (trainee_id, finger_index)
);

ALTER TABLE trainee_fingerprints DROP CONSTRAINT IF EXISTS fk_traineefp_trainee;
ALTER TABLE trainee_fingerprints ADD CONSTRAINT fk_traineefp_trainee
	FOREIGN KEY (trainee_id) REFERENCES trainees (id) ON DELETE CASCADE;
ALTER TABLE trainee_fingerprints DROP CONSTRAINT IF EXISTS fk_traineefp_device;
ALTER TABLE trainee_fingerprints ADD CONSTRAINT fk_traineefp_device
	FOREIGN KEY (source_device_id) REFERENCES attendance_devices (id) ON DELETE SET NULL;
ALTER TABLE trainee_fingerprints DROP CONSTRAINT IF EXISTS chk_traineefp_finger;
ALTER TABLE trainee_fingerprints ADD CONSTRAINT chk_traineefp_finger
	CHECK (finger_index BETWEEN 0 AND 9);

-- Điểm danh bằng máy chấm công
ALTER TABLE attendance DROP CONSTRAINT IF EXISTS chk_attendance_method;
ALTER TABLE attendance ADD CONSTRAINT chk_attendance_method
	CHECK (method IN ('qr', 'manual', 'device'));

COMMENT ON TABLE attendance_devices IS
	'Máy chấm công vân tay (ADMS/iclock) — nhận diện theo số serial; pending = chờ quản trị duyệt';
COMMENT ON TABLE attendance_punches IS
	'Lượt chấm thô từ máy chấm công (giờ UTC) + kết quả ghép vào buổi học';
COMMENT ON TABLE attendance_device_commands IS
	'Hàng đợi lệnh gửi xuống máy chấm công (máy tự hỏi qua /iclock/getrequest)';
COMMENT ON TABLE attendance_device_users IS
	'Học viên server đã gửi xuống từng máy chấm công';
COMMENT ON TABLE trainee_fingerprints IS
	'Mẫu vân tay học viên (mã hóa AES-GCM, utils/secretBox) để đồng bộ giữa các máy chấm công';

-- @migration 2027-01-06_may_cham_cong_day_tay.sql
/* ============================================================================
 * 2027-01-06_may_cham_cong_day_tay
 * ----------------------------------------------------------------------------
 *   Đẩy tay học viên xuống máy chấm công (trang Tất cả học viên): học viên chưa thuộc
 *   khóa nào đang học (vd. khóa còn xa ngày khai giảng, cần đăng ký vân tay sớm) vẫn
 *   được giữ trên máy tới until_date. attendanceDevices/desiredTrainees.js gộp bảng
 *   này vào danh sách "cần có"; quá until_date mà không còn khóa đang học thì bị dọn
 *   khỏi máy như bình thường.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

CREATE TABLE IF NOT EXISTS attendance_device_manual (
	trainee_id varchar(20) NOT NULL,
	until_date date NOT NULL,
	created_at timestamp(3) DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh') NOT NULL,
	created_by varchar(20),
	updated_at timestamp(3),
	updated_by varchar(20),
	CONSTRAINT attendance_device_manual_pkey PRIMARY KEY (trainee_id)
);

ALTER TABLE attendance_device_manual DROP CONSTRAINT IF EXISTS fk_attdevmanual_trainee;
ALTER TABLE attendance_device_manual ADD CONSTRAINT fk_attdevmanual_trainee
	FOREIGN KEY (trainee_id) REFERENCES trainees (id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS ix_attdevmanual_until ON attendance_device_manual (until_date);

COMMENT ON TABLE attendance_device_manual IS
	'Học viên được đẩy tay xuống máy chấm công — giữ trên máy tới until_date dù chưa có khóa đang học';

-- @migration 2027-01-07_chk_user_id_cho_phep_ma_hoc_vien.sql
/* ============================================================================
 * 2027-01-07_chk_user_id_cho_phep_ma_hoc_vien
 * ----------------------------------------------------------------------------
 *   Cấp tài khoản học viên (traineeAccountService.grantAccounts) báo lỗi
 *   'new row for relation "users" violates check constraint "chk_user_id"'.
 *
 *   Baseline sinh từ SQL Server giữ ràng buộc cũ CHECK (id LIKE 'NV%') — chỉ cho mã
 *   nhân viên 'NV<khoa>NNNN'. Tài khoản học viên cấp riêng mang mã 'HV' + 6 số
 *   (traineeAccountService.genTraineeUserIdInTx) nên mọi lần cấp đều bị chặn.
 *
 *   Nới ràng buộc: cho phép 'NV%' (nhân viên) hoặc 'HV%' (tài khoản học viên).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE users DROP CONSTRAINT IF EXISTS chk_user_id;
ALTER TABLE users ADD CONSTRAINT chk_user_id CHECK (id LIKE 'NV%' OR id LIKE 'HV%');

-- @migration 2027-01-08_hoc_phi_hoc_vien.sql
/* ============================================================================
 * 2027-01-08_hoc_phi_hoc_vien
 * ----------------------------------------------------------------------------
 *   Học viên nộp học phí trên cổng /hoc-vien/hoc-phi (modules/training/tuition/).
 *
 *   Luồng: chuyển khoản theo mã VietQR (số tài khoản ở Cấu hình hệ thống, nội dung
 *   chuyển khoản riêng từng lượt ghi danh) → học viên tải ảnh / PDF chứng từ ⇒ khoản
 *   nộp 'pending' → phòng Đào tạo (quyền courses:approve) đối chiếu sao kê rồi xác
 *   nhận ⇒ 'confirmed' + hệ thống cấp số biên lai (phiếu thu PDF nội bộ), hoặc từ
 *   chối ⇒ 'rejected' kèm lý do. Cán bộ cũng ghi nhận được khoản nộp tại quầy
 *   (xác nhận luôn). Một lượt ghi danh nộp được nhiều lần.
 *
 *   enrollment_fees    — số phải nộp của 1 lượt ghi danh: base_amount chép từ học phí
 *                        chương trình (training_programs.tuition_fee) lúc có thao tác
 *                        đầu tiên (miễn giảm / nộp tiền) — đổi học phí chương trình sau
 *                        đó không làm đổi khoản đã chốt. Chưa có dòng ⇒ tính theo học
 *                        phí chương trình hiện tại. discount_amount = miễn / giảm.
 *   tuition_payments   — từng lần nộp. receipt_no 'PT<năm>-<5 số>' cấp lúc xác nhận.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

CREATE TABLE IF NOT EXISTS enrollment_fees (
	enrollment_id varchar(20) NOT NULL,
	base_amount numeric(18,0) DEFAULT 0 NOT NULL,
	discount_amount numeric(18,0) DEFAULT 0 NOT NULL,
	discount_reason varchar(500) COLLATE "vi-VN-x-icu",
	created_at timestamp(3) DEFAULT LOCALTIMESTAMP NOT NULL,
	created_by varchar(20),
	updated_at timestamp(3),
	updated_by varchar(20),
	CONSTRAINT enrollment_fees_pkey PRIMARY KEY (enrollment_id)
);

ALTER TABLE enrollment_fees DROP CONSTRAINT IF EXISTS fk_enrfee_enrollment;
ALTER TABLE enrollment_fees ADD CONSTRAINT fk_enrfee_enrollment
	FOREIGN KEY (enrollment_id) REFERENCES course_enrollments (id) ON DELETE CASCADE;
ALTER TABLE enrollment_fees DROP CONSTRAINT IF EXISTS chk_enrfee_amounts;
ALTER TABLE enrollment_fees ADD CONSTRAINT chk_enrfee_amounts
	CHECK (base_amount >= 0 AND discount_amount >= 0 AND discount_amount <= base_amount);

CREATE TABLE IF NOT EXISTS tuition_payments (
	id varchar(20) NOT NULL,
	enrollment_id varchar(20) NOT NULL,
	amount numeric(18,0) NOT NULL,
	method varchar(10) DEFAULT 'transfer' NOT NULL,
	status varchar(10) DEFAULT 'pending' NOT NULL,
	paid_date date NOT NULL,
	transfer_ref varchar(100),
	note varchar(500) COLLATE "vi-VN-x-icu",
	proof_file_id varchar(20),
	review_note varchar(500) COLLATE "vi-VN-x-icu",
	reviewed_by varchar(20),
	reviewed_at timestamp(3),
	receipt_no varchar(20),
	created_at timestamp(3) DEFAULT LOCALTIMESTAMP NOT NULL,
	created_by varchar(20),
	updated_at timestamp(3),
	updated_by varchar(20),
	CONSTRAINT tuition_payments_pkey PRIMARY KEY (id)
);

ALTER TABLE tuition_payments DROP CONSTRAINT IF EXISTS chk_tuipay_id;
ALTER TABLE tuition_payments ADD CONSTRAINT chk_tuipay_id
	CHECK (id SIMILAR TO 'NP[0-9]{12}');
ALTER TABLE tuition_payments DROP CONSTRAINT IF EXISTS chk_tuipay_amount;
ALTER TABLE tuition_payments ADD CONSTRAINT chk_tuipay_amount CHECK (amount > 0);
ALTER TABLE tuition_payments DROP CONSTRAINT IF EXISTS chk_tuipay_method;
ALTER TABLE tuition_payments ADD CONSTRAINT chk_tuipay_method
	CHECK (method IN ('transfer', 'cash'));
ALTER TABLE tuition_payments DROP CONSTRAINT IF EXISTS chk_tuipay_status;
ALTER TABLE tuition_payments ADD CONSTRAINT chk_tuipay_status
	CHECK (status IN ('pending', 'confirmed', 'rejected'));
-- Đã xác nhận thì phải có số biên lai; chưa xác nhận thì chưa có
ALTER TABLE tuition_payments DROP CONSTRAINT IF EXISTS chk_tuipay_receipt;
ALTER TABLE tuition_payments ADD CONSTRAINT chk_tuipay_receipt
	CHECK ((status = 'confirmed') = (receipt_no IS NOT NULL));
ALTER TABLE tuition_payments DROP CONSTRAINT IF EXISTS uq_tuipay_receipt;
ALTER TABLE tuition_payments ADD CONSTRAINT uq_tuipay_receipt UNIQUE (receipt_no);
ALTER TABLE tuition_payments DROP CONSTRAINT IF EXISTS fk_tuipay_enrollment;
ALTER TABLE tuition_payments ADD CONSTRAINT fk_tuipay_enrollment
	FOREIGN KEY (enrollment_id) REFERENCES course_enrollments (id) ON DELETE CASCADE;
ALTER TABLE tuition_payments DROP CONSTRAINT IF EXISTS fk_tuipay_proof;
ALTER TABLE tuition_payments ADD CONSTRAINT fk_tuipay_proof
	FOREIGN KEY (proof_file_id) REFERENCES training_files (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS ix_tuipay_enrollment ON tuition_payments (enrollment_id);
-- Danh sách chờ xác nhận (việc cần làm của phòng Đào tạo)
CREATE INDEX IF NOT EXISTS ix_tuipay_pending ON tuition_payments (created_at) WHERE status = 'pending';

-- @migration 2027-01-09_kiem_tra_chu_ky_ho_so.sql
/* ============================================================================
 * 2027-01-09_kiem_tra_chu_ky_ho_so
 * ----------------------------------------------------------------------------
 *   Kiểm tra chữ ký trên giấy tờ upload (docCheck/signature/) — nối vào hàng đợi
 *   registration_file_checks (2027-01-03) cho 2 luồng. Chỉ CẢNH BÁO người duyệt.
 *
 *   registration_file_checks (giữ tên bảng):
 *     source              registration (file hồ sơ đăng ký khóa ĐTLT, như cũ)
 *                         | trainee_document (học viên tự nộp ở /me/trainee-documents)
 *     enrollment_id       nay được NULL — chỉ bắt buộc khi source = registration
 *     trainee_document_id trainee_documents.id — chỉ bắt buộc khi source = trainee_document
 *                         (đúng 1 trong 2 khác NULL theo source: chk_rfcheck_source_ref)
 *     sig_verdict         kết luận chữ ký (signature/signatureRules.js):
 *                         ok | warn | missing | unclear | n/a — NULL = chưa kiểm chữ ký
 *                         (công tắc TRAINING_DOC_SIGNATURE_CHECK tắt lúc kiểm)
 *     sig_details         JSON: tóm tắt chữ ký số (verdict, người ký cn / o, CA cấp, thời điểm
 *                         ký, mã cảnh báo), dấu / chữ ký tay theo trang, mã cảnh báo.
 *                         KHÔNG lưu chữ đọc được.
 *
 *   Xếp hàng sẵn file hồ sơ học viên (bản PDF gộp) đang chờ duyệt — chỉ được xử lý khi bật
 *   công tắc kiểm chữ ký.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE registration_file_checks
	ADD COLUMN IF NOT EXISTS source varchar(20) DEFAULT 'registration' NOT NULL,
	ADD COLUMN IF NOT EXISTS trainee_document_id varchar(20),
	ADD COLUMN IF NOT EXISTS sig_verdict varchar(10),
	ADD COLUMN IF NOT EXISTS sig_details text;

ALTER TABLE registration_file_checks ALTER COLUMN enrollment_id DROP NOT NULL;

ALTER TABLE registration_file_checks DROP CONSTRAINT IF EXISTS fk_rfcheck_trainee_document;
ALTER TABLE registration_file_checks ADD CONSTRAINT fk_rfcheck_trainee_document
	FOREIGN KEY (trainee_document_id) REFERENCES trainee_documents (id) ON DELETE CASCADE;

ALTER TABLE registration_file_checks DROP CONSTRAINT IF EXISTS chk_rfcheck_source;
ALTER TABLE registration_file_checks ADD CONSTRAINT chk_rfcheck_source
	CHECK (source IN ('registration', 'trainee_document'));

ALTER TABLE registration_file_checks DROP CONSTRAINT IF EXISTS chk_rfcheck_source_ref;
ALTER TABLE registration_file_checks ADD CONSTRAINT chk_rfcheck_source_ref CHECK (
	(source = 'registration' AND enrollment_id IS NOT NULL AND trainee_document_id IS NULL)
	OR (source = 'trainee_document' AND trainee_document_id IS NOT NULL AND enrollment_id IS NULL)
);

ALTER TABLE registration_file_checks DROP CONSTRAINT IF EXISTS chk_rfcheck_sig_verdict;
ALTER TABLE registration_file_checks ADD CONSTRAINT chk_rfcheck_sig_verdict
	CHECK (sig_verdict IS NULL OR sig_verdict IN ('ok', 'warn', 'missing', 'unclear', 'n/a'));

-- Gắn kết quả vào danh sách hồ sơ của 1 học viên (traineeRecordService.documentChecklist)
CREATE INDEX IF NOT EXISTS ix_rfcheck_trainee_document ON registration_file_checks (trainee_document_id)
	WHERE trainee_document_id IS NOT NULL;
-- ix_rfcheck_enrollment (enrollment_id, sha256) giữ nguyên: dòng trainee_document có enrollment_id NULL.

-- Hồ sơ học viên tự nộp đang chờ duyệt (file chưa xóa, chưa có dòng kiểm) ⇒ xếp hàng
INSERT INTO registration_file_checks (file_id, source, trainee_document_id, kind)
SELECT d.file_id, 'trainee_document', d.id, 'trainee_document'
FROM trainee_documents d
JOIN training_files f ON f.id = d.file_id AND f.is_deleted = 'false'
WHERE d.status = 'pending' AND d.doc_type = 'profile'
ON CONFLICT (file_id) DO NOTHING;

COMMENT ON TABLE registration_file_checks IS
	'Kết quả tự kiểm tra file hồ sơ đăng ký khóa ĐTLT + hồ sơ học viên (loại giấy tờ, chữ ký) — docCheck/, chỉ cảnh báo người duyệt';

-- @migration 2027-01-10_may_cham_cong_chong_gia_serial.sql
/* ============================================================================
 * 2027-01-10_may_cham_cong_chong_gia_serial
 * ----------------------------------------------------------------------------
 *   Rà bảo mật 2026-11-26 (S-01): máy chấm công chỉ nhận diện bằng số serial (in trên
 *   tem máy). attendanceDevices/iclockGuard.js phát hiện 1 serial gọi xen kẽ từ 2 IP
 *   (có máy giả) ⇒ tạm khoá máy; giữ lệnh vài phút sau khi máy đổi IP.
 *     prev_ip / ip_changed_at   IP trước lần đổi gần nhất và thời điểm đổi (UTC)
 *     suspended_at / suspend_reason   lúc và lý do tạm khoá (UTC)
 *     status 'suspended'        tạm khoá: không giao lệnh, không nhận lượt chấm (máy giữ
 *                               dữ liệu, gửi lại sau khi quản trị mở lại)
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE attendance_devices ADD COLUMN IF NOT EXISTS prev_ip varchar(45);
ALTER TABLE attendance_devices ADD COLUMN IF NOT EXISTS ip_changed_at timestamp(3);
ALTER TABLE attendance_devices ADD COLUMN IF NOT EXISTS suspended_at timestamp(3);
ALTER TABLE attendance_devices ADD COLUMN IF NOT EXISTS suspend_reason varchar(255);

ALTER TABLE attendance_devices DROP CONSTRAINT IF EXISTS chk_attdev_status;
ALTER TABLE attendance_devices ADD CONSTRAINT chk_attdev_status
	CHECK (status IN ('pending', 'active', 'disabled', 'suspended'));

COMMENT ON COLUMN attendance_devices.prev_ip IS 'IP trước lần đổi IP gần nhất (phát hiện 1 serial gọi từ 2 nơi)';
COMMENT ON COLUMN attendance_devices.ip_changed_at IS 'Thời điểm đổi IP gần nhất (UTC)';
COMMENT ON COLUMN attendance_devices.suspended_at IS 'Thời điểm tạm khoá do nghi giả số serial (UTC)';
COMMENT ON COLUMN attendance_devices.suspend_reason IS 'Lý do tạm khoá';

-- @migration 2027-01-11_nhieu_de_kiem_tra_hoi_thao.sql
/* ============================================================================
 * 2027-01-11_nhieu_de_kiem_tra_hoi_thao
 * ----------------------------------------------------------------------------
 *   Một hội thảo / hội nghị có NHIỀU đề kiểm tra (vd bài trước buổi + bài cuối buổi,
 *   hoặc một đề cho mỗi phiên). Trước đây mỗi hội nghị chỉ có 1 bài, cấu hình nằm
 *   thẳng trên seminars.test_* và bài làm trên seminar_participants.test_*.
 *
 *   seminar_tests            — 1 dòng / đề. Các cột test_* GIỮ ĐÚNG TÊN cột cũ của
 *                              seminars để utils/seminarSchedule.testWindow/testState và
 *                              utils/seminarTest dùng lại nguyên vẹn (truyền dòng đề kèm
 *                              ngày của hội nghị).
 *     title                    tên đề hiển thị trên vé ("Bài kiểm tra cuối buổi"...)
 *     sort_order               thứ tự hiển thị
 *     counts_for_cme           TRUE: người tự đăng ký phải nộp (và đạt điểm đạt nếu đặt)
 *                              đề này mới được cấp CME. FALSE: đề tham khảo (vd bài trước
 *                              buổi) — không ảnh hưởng điều kiện CME.
 *   seminar_test_submissions — bài làm của 1 người cho 1 đề (PK test_id + participant_id).
 *                              Cột test_* giữ tên cột cũ của seminar_participants.
 *
 *   Chuyển dữ liệu: hội nghị đã soạn câu hỏi ⇒ 1 đề "Bài kiểm tra cuối buổi" (mã đề suy
 *   ra từ mã hội nghị, chạy lại không nhân đôi); bài làm đã bắt đầu / đã nộp chép sang.
 *   KHÔNG xoá cột cũ trên seminars / seminar_participants (code đã thôi đọc) — xoá ở
 *   migration sau khi bản này chạy ổn trên production.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

CREATE TABLE IF NOT EXISTS seminar_tests (
	id varchar(20) NOT NULL,
	seminar_id varchar(20) NOT NULL,
	title varchar(255) COLLATE "vi-VN-x-icu" NOT NULL,
	sort_order integer DEFAULT 0 NOT NULL,
	counts_for_cme boolean DEFAULT true NOT NULL,
	test_questions text,
	test_open boolean DEFAULT false NOT NULL,
	test_date date,
	test_start_time varchar(5),
	test_end_date date,
	test_end_time varchar(5),
	test_duration_minutes integer,
	test_pass_score numeric(7,2),
	test_score_scale numeric(7,2),
	test_shuffle_questions boolean DEFAULT false NOT NULL,
	test_shuffle_options boolean DEFAULT false NOT NULL,
	created_at timestamp(6) DEFAULT LOCALTIMESTAMP NOT NULL,
	created_by varchar(20),
	updated_at timestamp(6),
	updated_by varchar(20),
	CONSTRAINT seminar_tests_pkey PRIMARY KEY (id)
);

ALTER TABLE seminar_tests DROP CONSTRAINT IF EXISTS fk_seminar_tests_seminar;
ALTER TABLE seminar_tests ADD CONSTRAINT fk_seminar_tests_seminar
	FOREIGN KEY (seminar_id) REFERENCES seminars (id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS ix_seminar_tests_seminar ON seminar_tests (seminar_id, sort_order);

CREATE TABLE IF NOT EXISTS seminar_test_submissions (
	test_id varchar(20) NOT NULL,
	participant_id varchar(24) NOT NULL,
	test_answers text,
	test_correct integer,
	test_total integer,
	test_score numeric(7,2),
	test_max_score numeric(7,2),
	test_started_at timestamp(3),
	test_submitted_at timestamp(3),
	CONSTRAINT seminar_test_submissions_pkey PRIMARY KEY (test_id, participant_id)
);

ALTER TABLE seminar_test_submissions DROP CONSTRAINT IF EXISTS fk_sts_test;
ALTER TABLE seminar_test_submissions ADD CONSTRAINT fk_sts_test
	FOREIGN KEY (test_id) REFERENCES seminar_tests (id) ON DELETE CASCADE;
ALTER TABLE seminar_test_submissions DROP CONSTRAINT IF EXISTS fk_sts_participant;
ALTER TABLE seminar_test_submissions ADD CONSTRAINT fk_sts_participant
	FOREIGN KEY (participant_id) REFERENCES seminar_participants (id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS ix_sts_participant ON seminar_test_submissions (participant_id);

-- ── Chuyển bài kiểm tra cũ (1 bài / hội nghị) ──────────────────────────────
INSERT INTO seminar_tests (
	id, seminar_id, title, sort_order, counts_for_cme, test_questions, test_open,
	test_date, test_start_time, test_end_date, test_end_time, test_duration_minutes,
	test_pass_score, test_score_scale, test_shuffle_questions, test_shuffle_options,
	created_at, created_by, updated_at, updated_by
)
SELECT
	'SMT' || upper(substr(md5(s.id), 1, 17)), s.id, 'Bài kiểm tra cuối buổi', 1, true,
	s.test_questions, s.test_open, s.test_date, s.test_start_time, s.test_end_date,
	s.test_end_time, s.test_duration_minutes, s.test_pass_score, s.test_score_scale,
	s.test_shuffle_questions, s.test_shuffle_options,
	s.created_at, s.created_by, s.updated_at, s.updated_by
FROM seminars s
WHERE s.test_questions IS NOT NULL
	AND NOT EXISTS (SELECT 1 FROM seminar_tests t WHERE t.seminar_id = s.id);

INSERT INTO seminar_test_submissions (
	test_id, participant_id, test_answers, test_correct, test_total, test_score,
	test_max_score, test_started_at, test_submitted_at
)
SELECT
	t.id, p.id, p.test_answers, p.test_correct, p.test_total, p.test_score,
	p.test_max_score, p.test_started_at, p.test_submitted_at
FROM seminar_participants p
JOIN seminar_tests t ON t.id = 'SMT' || upper(substr(md5(p.seminar_id), 1, 17))
WHERE p.test_started_at IS NOT NULL OR p.test_submitted_at IS NOT NULL
ON CONFLICT (test_id, participant_id) DO NOTHING;

COMMENT ON TABLE seminar_tests IS 'Đề kiểm tra của hội thảo/hội nghị (nhiều đề / hội nghị)';
COMMENT ON COLUMN seminar_tests.counts_for_cme IS 'Người tự đăng ký phải nộp (và đạt) đề này mới được cấp CME';
COMMENT ON TABLE seminar_test_submissions IS 'Bài làm của 1 người tham dự cho 1 đề kiểm tra';

-- @migration 2027-01-12_diem_danh_ca_tu_may_cham_cong.sql
/* ============================================================================
 * 2027-01-12_diem_danh_ca_tu_may_cham_cong
 * ----------------------------------------------------------------------------
 *   Lượt chấm vân tay của học viên ghi luôn vào điểm danh theo ca (staff_attendance):
 *   giờ vào = lượt sớm nhất, giờ ra = lượt muộn nhất của lần ca
 *   (modules/attendance/deviceShiftService.js, utils/attendanceShift.assignPunches).
 *     check_in_device_id / check_out_device_id   máy ghi giờ vào / giờ ra;
 *                                                NULL = bấm điểm danh trên web (có IP, GPS)
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE staff_attendance ADD COLUMN IF NOT EXISTS check_in_device_id integer;
ALTER TABLE staff_attendance ADD COLUMN IF NOT EXISTS check_out_device_id integer;

ALTER TABLE staff_attendance DROP CONSTRAINT IF EXISTS fk_staff_att_in_device;
ALTER TABLE staff_attendance ADD CONSTRAINT fk_staff_att_in_device
	FOREIGN KEY (check_in_device_id) REFERENCES attendance_devices (id) ON DELETE SET NULL;
ALTER TABLE staff_attendance DROP CONSTRAINT IF EXISTS fk_staff_att_out_device;
ALTER TABLE staff_attendance ADD CONSTRAINT fk_staff_att_out_device
	FOREIGN KEY (check_out_device_id) REFERENCES attendance_devices (id) ON DELETE SET NULL;

COMMENT ON COLUMN staff_attendance.check_in_device_id IS 'Máy chấm công ghi giờ vào (NULL = điểm danh trên web)';
COMMENT ON COLUMN staff_attendance.check_out_device_id IS 'Máy chấm công ghi giờ ra (NULL = điểm danh trên web)';

-- @migration 2027-01-13_qr_chung_bai_kiem_tra_hoi_thao.sql
/* ============================================================================
 * 2027-01-13_qr_chung_bai_kiem_tra_hoi_thao
 * ----------------------------------------------------------------------------
 *   QR chung cho từng đề kiểm tra hội nghị (chiếu lên màn hình hội trường): người
 *   dự quét → nhập họ tên → làm bài, không cần vé QR cá nhân
 *   (modules/seminars/seminarTestQrService.js).
 *
 *   seminar_tests
 *     qr_token             mã ngẫu nhiên 32 hex trong link /hoi-nghi/kiem-tra/<qr_token>
 *     qr_enabled           TRUE: link QR chung nhận người vào làm bài (BTC bật / tắt)
 *     qr_counts_for_cme    TRUE: bài nộp qua QR chung được tính vào điều kiện cấp CME
 *                          như bài nộp trên vé. Mặc định FALSE — QR chung chỉ hỏi họ
 *                          tên nên ai biết tên cũng làm thay được.
 *   seminar_test_submissions
 *     via                  'ticket' = làm trên vé QR cá nhân · 'qr' = làm qua QR chung
 *   seminar_test_qr_sessions — lượt vào qua QR chung: 1 dòng / người / đề. `code` là mã
 *     ngẫu nhiên trình duyệt giữ để làm tiếp bài (không lộ vé cá nhân của người khớp tên).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE seminar_tests ADD COLUMN IF NOT EXISTS qr_token varchar(32);
ALTER TABLE seminar_tests ADD COLUMN IF NOT EXISTS qr_enabled boolean DEFAULT false NOT NULL;
ALTER TABLE seminar_tests ADD COLUMN IF NOT EXISTS qr_counts_for_cme boolean DEFAULT false NOT NULL;

UPDATE seminar_tests
SET qr_token = md5(id || ':' || random()::text || ':' || clock_timestamp()::text)
WHERE qr_token IS NULL;
ALTER TABLE seminar_tests ALTER COLUMN qr_token SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_seminar_tests_qr_token ON seminar_tests (qr_token);

ALTER TABLE seminar_test_submissions ADD COLUMN IF NOT EXISTS via varchar(10) DEFAULT 'ticket' NOT NULL;
ALTER TABLE seminar_test_submissions DROP CONSTRAINT IF EXISTS chk_sts_via;
ALTER TABLE seminar_test_submissions ADD CONSTRAINT chk_sts_via CHECK (via IN ('ticket', 'qr'));

CREATE TABLE IF NOT EXISTS seminar_test_qr_sessions (
	code varchar(32) NOT NULL,
	test_id varchar(20) NOT NULL,
	participant_id varchar(24) NOT NULL,
	created_at timestamp(3) DEFAULT LOCALTIMESTAMP NOT NULL,
	CONSTRAINT seminar_test_qr_sessions_pkey PRIMARY KEY (code)
);
ALTER TABLE seminar_test_qr_sessions DROP CONSTRAINT IF EXISTS fk_stqs_test;
ALTER TABLE seminar_test_qr_sessions ADD CONSTRAINT fk_stqs_test
	FOREIGN KEY (test_id) REFERENCES seminar_tests (id) ON DELETE CASCADE;
ALTER TABLE seminar_test_qr_sessions DROP CONSTRAINT IF EXISTS fk_stqs_participant;
ALTER TABLE seminar_test_qr_sessions ADD CONSTRAINT fk_stqs_participant
	FOREIGN KEY (participant_id) REFERENCES seminar_participants (id) ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS ux_stqs_test_participant ON seminar_test_qr_sessions (test_id, participant_id);
CREATE INDEX IF NOT EXISTS ix_stqs_participant ON seminar_test_qr_sessions (participant_id);

COMMENT ON COLUMN seminar_tests.qr_token IS 'Mã trong link QR chung /hoi-nghi/kiem-tra/<qr_token>';
COMMENT ON COLUMN seminar_tests.qr_enabled IS 'Link QR chung (nhập họ tên) nhận người vào làm bài';
COMMENT ON COLUMN seminar_tests.qr_counts_for_cme IS 'Bài nộp qua QR chung tính vào điều kiện cấp CME';
COMMENT ON COLUMN seminar_test_submissions.via IS 'ticket = làm trên vé QR cá nhân, qr = làm qua QR chung';

-- @migration 2027-01-14_ky_so_vin_hsm.sql
/* ============================================================================
 * 2027-01-14_ky_so_vin_hsm
 * ----------------------------------------------------------------------------
 *   Ký số từ xa qua VIN-HSM (modules/signing/). Khóa ký nằm trong HSM của nhà
 *   cung cấp; mỗi tài khoản dịch vụ (API key + secret) gắn với 1 chứng thư số.
 *
 *   signing_accounts — tài khoản ký
 *     kind                 organization (chứng thư của bệnh viện, dùng chung)
 *                          | personal (chứng thư của 1 người, user_id bắt buộc)
 *     region               vùng máy chủ VIN-HSM: host = sign-<region>.vin-hsm.com (vd hn10)
 *     api_key              API key nhà cung cấp cấp
 *     secret_enc           secret đã mã hóa AES-256-GCM (utils/secretBox.js) — KHÔNG lưu rõ
 *     cert_*               thông tin chứng thư đọc từ VIN-HSM ở lần kiểm tra gần nhất
 *     use_for_certificates tài khoản tổ chức dùng ký giấy chứng nhận CME (tối đa 1 tài khoản)
 *     personal: mỗi người tối đa 1 tài khoản
 *
 *   signing_logs — nhật ký mỗi lần gọi ký (thành công lẫn lỗi). Không lưu nội dung
 *   file, chỉ SHA-256 trước/sau để đối chiếu.
 *     doc_type   seminar_certificate | course_certificate | practice_document
 *                | registration_document | topic_approval | test
 *     doc_ref    mã đối tượng (mã hội nghị, mã đề tài, mã đăng ký...)
 *     status     ok | error
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

CREATE TABLE IF NOT EXISTS signing_accounts (
	id integer GENERATED BY DEFAULT AS IDENTITY NOT NULL,
	label varchar(200) COLLATE "vi-VN-x-icu" NOT NULL,
	kind varchar(15) NOT NULL,
	user_id varchar(20),
	provider varchar(20) DEFAULT 'vin_hsm' NOT NULL,
	region varchar(20) NOT NULL,
	api_key varchar(200) NOT NULL,
	secret_enc text NOT NULL,
	cert_subject varchar(500),
	cert_issuer varchar(500),
	cert_serial varchar(100),
	cert_valid_from timestamp(0),
	cert_valid_to timestamp(0),
	checked_at timestamp(3),
	last_error varchar(500),
	use_for_certificates boolean DEFAULT false NOT NULL,
	is_active boolean DEFAULT true NOT NULL,
	created_at timestamp(3) DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh') NOT NULL,
	created_by varchar(20),
	updated_at timestamp(3),
	updated_by varchar(20),
	CONSTRAINT signing_accounts_pkey PRIMARY KEY (id)
);

ALTER TABLE signing_accounts DROP CONSTRAINT IF EXISTS chk_signacc_kind;
ALTER TABLE signing_accounts ADD CONSTRAINT chk_signacc_kind CHECK (
	(kind = 'organization' AND user_id IS NULL)
	OR (kind = 'personal' AND user_id IS NOT NULL)
);

ALTER TABLE signing_accounts DROP CONSTRAINT IF EXISTS chk_signacc_cert_use;
ALTER TABLE signing_accounts ADD CONSTRAINT chk_signacc_cert_use
	CHECK (NOT use_for_certificates OR kind = 'organization');

ALTER TABLE signing_accounts DROP CONSTRAINT IF EXISTS chk_signacc_region;
ALTER TABLE signing_accounts ADD CONSTRAINT chk_signacc_region CHECK (region ~ '^[a-z0-9]{1,20}$');

ALTER TABLE signing_accounts DROP CONSTRAINT IF EXISTS fk_signacc_user;
ALTER TABLE signing_accounts ADD CONSTRAINT fk_signacc_user
	FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_signacc_personal_user ON signing_accounts (user_id)
	WHERE kind = 'personal';
CREATE UNIQUE INDEX IF NOT EXISTS uq_signacc_cert_default ON signing_accounts (use_for_certificates)
	WHERE use_for_certificates;

CREATE TABLE IF NOT EXISTS signing_logs (
	id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
	account_id integer,
	actor_id varchar(20),
	doc_type varchar(30) NOT NULL,
	doc_ref varchar(60),
	endpoint varchar(100) NOT NULL,
	input_sha256 char(64),
	output_sha256 char(64),
	cert_serial varchar(100),
	status varchar(10) NOT NULL,
	error_code integer,
	error_message varchar(500),
	duration_ms integer,
	created_at timestamp(3) DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh') NOT NULL,
	CONSTRAINT signing_logs_pkey PRIMARY KEY (id)
);

ALTER TABLE signing_logs DROP CONSTRAINT IF EXISTS chk_signlog_status;
ALTER TABLE signing_logs ADD CONSTRAINT chk_signlog_status CHECK (status IN ('ok', 'error'));

-- Xóa tài khoản không xóa nhật ký (còn tra được ai đã ký bằng chứng thư nào)
ALTER TABLE signing_logs DROP CONSTRAINT IF EXISTS fk_signlog_account;
ALTER TABLE signing_logs ADD CONSTRAINT fk_signlog_account
	FOREIGN KEY (account_id) REFERENCES signing_accounts (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS ix_signlog_created ON signing_logs (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS ix_signlog_doc ON signing_logs (doc_type, doc_ref);
CREATE INDEX IF NOT EXISTS ix_signlog_account ON signing_logs (account_id) WHERE account_id IS NOT NULL;

-- @migration 2027-01-15_anh_chu_ky_tay.sql
/* ============================================================================
 * 2027-01-15_anh_chu_ky_tay
 * ----------------------------------------------------------------------------
 *   Ảnh chữ ký tay hiện trong khung chữ ký số (VIN-HSM typesignature 2/3).
 *
 *   signing_accounts
 *     signature_image      PNG nền trong suốt đã chuẩn hóa (signing/signatureImage.js), base64.
 *                          Server tự vẽ lại ảnh (bỏ nền trắng, cắt sát nét, thu nhỏ) — không lưu
 *                          file gốc người dùng tải lên. Chỉ chủ tài khoản đọc được qua API.
 *     signature_show_text  true = kèm dòng người ký / ngày ký dưới ảnh (typesignature 3),
 *                          false = chỉ ảnh chữ ký (typesignature 2)
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE signing_accounts
	ADD COLUMN IF NOT EXISTS signature_image text,
	ADD COLUMN IF NOT EXISTS signature_show_text boolean DEFAULT false NOT NULL;

-- PNG base64 tối đa ~400KB (ảnh đã thu nhỏ còn vài chục KB)
ALTER TABLE signing_accounts DROP CONSTRAINT IF EXISTS chk_signacc_sigimg_len;
ALTER TABLE signing_accounts ADD CONSTRAINT chk_signacc_sigimg_len
	CHECK (signature_image IS NULL OR length(signature_image) <= 550000);

-- @migration 2027-01-16_chuc_vu_duoi_chu_ky.sql
/* ============================================================================
 * 2027-01-16_chuc_vu_duoi_chu_ky
 * ----------------------------------------------------------------------------
 *   Dòng chức vụ in BÊN DƯỚI ảnh chữ ký tay trong khung chữ ký số.
 *
 *   signing_accounts
 *     signature_caption    chữ in dưới ảnh chữ ký (vd "Trưởng phòng Quản lý NCKH"). NULL = lấy
 *                          chức vụ trong hồ sơ người dùng (positions.name / users.position_detail).
 *     signature_show_text  (đã có, 2027-01-15) nay nghĩa là "in chức vụ dưới chữ ký". Hệ thống tự
 *                          vẽ chữ vào ảnh và gửi VIN-HSM kiểu "chỉ ảnh" — không còn dùng dòng
 *                          "Ký bởi / Ký ngày" của VIN-HSM (luôn nằm ở mép trên khung).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE signing_accounts
	ADD COLUMN IF NOT EXISTS signature_caption varchar(150) COLLATE "vi-VN-x-icu";

-- @migration 2027-01-17_ho_ten_hien_thi_chu_ky.sql
/* ============================================================================
 * 2027-01-17_ho_ten_hien_thi_chu_ky
 * ----------------------------------------------------------------------------
 *   Họ tên in dưới khung chữ ký số (kèm học hàm / học vị, vd "TS.BS. Nguyễn Văn A").
 *
 *   signing_accounts
 *     signature_display_name  NULL = dùng users.full_name. Dùng cho dòng tên dưới khung chữ ký
 *                             trên phiếu do hệ thống dựng (phê duyệt đề tài, ký thử) và dòng
 *                             "Ký bởi" của VIN-HSM khi không có ảnh chữ ký.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE signing_accounts
	ADD COLUMN IF NOT EXISTS signature_display_name varchar(150) COLLATE "vi-VN-x-icu";

-- @migration 2027-01-18_ho_so_trinh_ky.sql
/* ============================================================================
 * 2027-01-18_ho_so_trinh_ky
 * ----------------------------------------------------------------------------
 *   Luồng trình ký văn bản (modules/signing/requests/): người tạo gửi 1 hồ sơ gồm 1..n văn
 *   bản PDF cho nhiều người ký theo các BƯỚC nối tiếp; trong 1 bước nhiều người ký song song
 *   (mode all = tất cả phải ký, any = 1 người ký là đủ). Mỗi lần ký = ký số VIN-HSM bằng chứng
 *   thư cá nhân lên MỌI văn bản của hồ sơ (ký nối tiếp — chữ ký trước vẫn hợp lệ).
 *   Từ chối ⇒ dừng cả hồ sơ, trả người tạo. File lưu ở uploads/sign-requests/<id>/ (mỗi lần ký
 *   1 phiên bản mới, không ghi đè) — chỉ tải qua API có kiểm quyền, không qua link /uploads.
 *
 *   sign_requests            hồ sơ: status in_progress | completed | rejected | cancelled,
 *                            current_step = bước đang chờ ký
 *   sign_request_documents   văn bản: current_version / current_path = bản mới nhất
 *   sign_request_versions    lịch sử từng bản (v1 = bản gốc người tạo tải lên)
 *   sign_request_steps       bước: step_no 1..n, mode all | any
 *   sign_request_signers     người ký trong bước: status waiting (chưa tới bước) | pending
 *                            (đang chờ ký) | signed | rejected | skipped (bước "any" đã có
 *                            người ký)
 *   sign_request_fields      vị trí khung chữ ký đặt sẵn cho (văn bản, người ký): pt, gốc
 *                            dưới-trái trang. Không có ⇒ người ký tự đặt khi ký.
 *   sign_request_events      nhật ký hồ sơ (tạo, ký, từ chối, hủy, hoàn tất)
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

CREATE TABLE IF NOT EXISTS sign_requests (
	id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
	title varchar(300) COLLATE "vi-VN-x-icu" NOT NULL,
	message text,
	status varchar(15) DEFAULT 'in_progress' NOT NULL,
	current_step integer DEFAULT 1 NOT NULL,
	due_date date,
	completed_at timestamp(3),
	created_at timestamp(3) DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh') NOT NULL,
	created_by varchar(20) NOT NULL,
	updated_at timestamp(3),
	updated_by varchar(20),
	CONSTRAINT sign_requests_pkey PRIMARY KEY (id)
);
ALTER TABLE sign_requests DROP CONSTRAINT IF EXISTS chk_signreq_status;
ALTER TABLE sign_requests ADD CONSTRAINT chk_signreq_status
	CHECK (status IN ('in_progress', 'completed', 'rejected', 'cancelled'));
ALTER TABLE sign_requests DROP CONSTRAINT IF EXISTS fk_signreq_creator;
ALTER TABLE sign_requests ADD CONSTRAINT fk_signreq_creator
	FOREIGN KEY (created_by) REFERENCES users (id);
CREATE INDEX IF NOT EXISTS ix_signreq_creator ON sign_requests (created_by, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_signreq_status ON sign_requests (status, created_at DESC);

CREATE TABLE IF NOT EXISTS sign_request_documents (
	id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
	request_id bigint NOT NULL,
	sort_order integer DEFAULT 0 NOT NULL,
	file_name varchar(255) COLLATE "vi-VN-x-icu" NOT NULL,
	page_count integer,
	current_version integer DEFAULT 1 NOT NULL,
	current_path varchar(500) NOT NULL,
	current_sha256 char(64) NOT NULL,
	created_at timestamp(3) DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh') NOT NULL,
	CONSTRAINT sign_request_documents_pkey PRIMARY KEY (id)
);
ALTER TABLE sign_request_documents DROP CONSTRAINT IF EXISTS fk_signreqdoc_request;
ALTER TABLE sign_request_documents ADD CONSTRAINT fk_signreqdoc_request
	FOREIGN KEY (request_id) REFERENCES sign_requests (id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS ix_signreqdoc_request ON sign_request_documents (request_id, sort_order);

CREATE TABLE IF NOT EXISTS sign_request_versions (
	id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
	document_id bigint NOT NULL,
	version integer NOT NULL,
	path varchar(500) NOT NULL,
	sha256 char(64) NOT NULL,
	size_bytes integer NOT NULL,
	signer_user_id varchar(20),
	created_at timestamp(3) DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh') NOT NULL,
	CONSTRAINT sign_request_versions_pkey PRIMARY KEY (id)
);
ALTER TABLE sign_request_versions DROP CONSTRAINT IF EXISTS fk_signreqver_document;
ALTER TABLE sign_request_versions ADD CONSTRAINT fk_signreqver_document
	FOREIGN KEY (document_id) REFERENCES sign_request_documents (id) ON DELETE CASCADE;
ALTER TABLE sign_request_versions DROP CONSTRAINT IF EXISTS uq_signreqver_doc_version;
ALTER TABLE sign_request_versions ADD CONSTRAINT uq_signreqver_doc_version UNIQUE (document_id, version);

CREATE TABLE IF NOT EXISTS sign_request_steps (
	id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
	request_id bigint NOT NULL,
	step_no integer NOT NULL,
	mode varchar(5) DEFAULT 'all' NOT NULL,
	CONSTRAINT sign_request_steps_pkey PRIMARY KEY (id)
);
ALTER TABLE sign_request_steps DROP CONSTRAINT IF EXISTS fk_signreqstep_request;
ALTER TABLE sign_request_steps ADD CONSTRAINT fk_signreqstep_request
	FOREIGN KEY (request_id) REFERENCES sign_requests (id) ON DELETE CASCADE;
ALTER TABLE sign_request_steps DROP CONSTRAINT IF EXISTS uq_signreqstep_no;
ALTER TABLE sign_request_steps ADD CONSTRAINT uq_signreqstep_no UNIQUE (request_id, step_no);
ALTER TABLE sign_request_steps DROP CONSTRAINT IF EXISTS chk_signreqstep_mode;
ALTER TABLE sign_request_steps ADD CONSTRAINT chk_signreqstep_mode CHECK (mode IN ('all', 'any'));

CREATE TABLE IF NOT EXISTS sign_request_signers (
	id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
	request_id bigint NOT NULL,
	step_no integer NOT NULL,
	user_id varchar(20) NOT NULL,
	status varchar(10) DEFAULT 'waiting' NOT NULL,
	acted_at timestamp(3),
	note varchar(1000) COLLATE "vi-VN-x-icu",
	CONSTRAINT sign_request_signers_pkey PRIMARY KEY (id)
);
ALTER TABLE sign_request_signers DROP CONSTRAINT IF EXISTS fk_signreqsigner_request;
ALTER TABLE sign_request_signers ADD CONSTRAINT fk_signreqsigner_request
	FOREIGN KEY (request_id) REFERENCES sign_requests (id) ON DELETE CASCADE;
ALTER TABLE sign_request_signers DROP CONSTRAINT IF EXISTS fk_signreqsigner_user;
ALTER TABLE sign_request_signers ADD CONSTRAINT fk_signreqsigner_user
	FOREIGN KEY (user_id) REFERENCES users (id);
ALTER TABLE sign_request_signers DROP CONSTRAINT IF EXISTS chk_signreqsigner_status;
ALTER TABLE sign_request_signers ADD CONSTRAINT chk_signreqsigner_status
	CHECK (status IN ('waiting', 'pending', 'signed', 'rejected', 'skipped'));
-- Một người chỉ xuất hiện 1 lần trong 1 hồ sơ
ALTER TABLE sign_request_signers DROP CONSTRAINT IF EXISTS uq_signreqsigner_user;
ALTER TABLE sign_request_signers ADD CONSTRAINT uq_signreqsigner_user UNIQUE (request_id, user_id);
-- Hộp thư "Cần tôi ký"
CREATE INDEX IF NOT EXISTS ix_signreqsigner_user_status ON sign_request_signers (user_id, status);

CREATE TABLE IF NOT EXISTS sign_request_fields (
	id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
	request_id bigint NOT NULL,
	document_id bigint NOT NULL,
	signer_id bigint NOT NULL,
	page integer NOT NULL,
	x numeric(9, 2) NOT NULL,
	y numeric(9, 2) NOT NULL,
	width numeric(9, 2) NOT NULL,
	height numeric(9, 2) NOT NULL,
	CONSTRAINT sign_request_fields_pkey PRIMARY KEY (id)
);
ALTER TABLE sign_request_fields DROP CONSTRAINT IF EXISTS fk_signreqfield_request;
ALTER TABLE sign_request_fields ADD CONSTRAINT fk_signreqfield_request
	FOREIGN KEY (request_id) REFERENCES sign_requests (id) ON DELETE CASCADE;
ALTER TABLE sign_request_fields DROP CONSTRAINT IF EXISTS fk_signreqfield_document;
ALTER TABLE sign_request_fields ADD CONSTRAINT fk_signreqfield_document
	FOREIGN KEY (document_id) REFERENCES sign_request_documents (id) ON DELETE CASCADE;
ALTER TABLE sign_request_fields DROP CONSTRAINT IF EXISTS fk_signreqfield_signer;
ALTER TABLE sign_request_fields ADD CONSTRAINT fk_signreqfield_signer
	FOREIGN KEY (signer_id) REFERENCES sign_request_signers (id) ON DELETE CASCADE;
-- Mỗi người 1 khung trên 1 văn bản
ALTER TABLE sign_request_fields DROP CONSTRAINT IF EXISTS uq_signreqfield_doc_signer;
ALTER TABLE sign_request_fields ADD CONSTRAINT uq_signreqfield_doc_signer UNIQUE (document_id, signer_id);

CREATE TABLE IF NOT EXISTS sign_request_events (
	id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
	request_id bigint NOT NULL,
	actor_id varchar(20),
	action varchar(20) NOT NULL,
	note varchar(1000) COLLATE "vi-VN-x-icu",
	created_at timestamp(3) DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh') NOT NULL,
	CONSTRAINT sign_request_events_pkey PRIMARY KEY (id)
);
ALTER TABLE sign_request_events DROP CONSTRAINT IF EXISTS fk_signreqevent_request;
ALTER TABLE sign_request_events ADD CONSTRAINT fk_signreqevent_request
	FOREIGN KEY (request_id) REFERENCES sign_requests (id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS ix_signreqevent_request ON sign_request_events (request_id, created_at);

-- @migration 2027-01-19_tong_hop_luot_gui_thong_bao.sql
/* ============================================================================
 * 2027-01-19_tong_hop_luot_gui_thong_bao
 * ----------------------------------------------------------------------------
 *   Trang Quản lý thông báo (notificationService.adminGetAll) gom notifications theo
 *   COALESCE(batch_id, id) rồi mới sắp xếp + cắt trang, kèm 1 câu COUNT(DISTINCT ...):
 *   mỗi lần mở trang quét và sắp xếp TOÀN BỘ bảng lớn nhất hệ thống. Đo 2026-11-27 với
 *   300.000 thông báo (300 lượt × 1.000 người): ~500 ms / lần mở, sắp xếp tràn ra đĩa
 *   24 MB, tăng tuyến tính theo số thông báo.
 *
 *   notification_batches: 1 dòng / lượt gửi (nội dung chung của lượt). Trang quản trị
 *   đọc 1 trang lượt gửi theo ix_notif_batches_created, đếm người nhận / đã đọc cho
 *   đúng các lượt đó qua ix_notif_batch_read — chi phí theo kích thước trang, không theo
 *   kích thước bảng.
 *
 *   notifications.batch_id: dòng cũ (trước khi có batch_id) lấy chính id của nó — đúng
 *   khoá gộp cũ COALESCE(batch_id, id), nên batch_key client đang giữ không đổi. Sau đó
 *   NOT NULL + khoá ngoại ON DELETE CASCADE: xoá 1 lượt gửi = xoá dòng ở bảng tóm tắt.
 *   Chỉ insertNotifications ghi vào notifications (luôn tạo lượt gửi trước).
 *
 *   ix_notifications_batch_id (batch_id) thừa vì đã có ix_notif_batch_read (batch_id,
 *   is_read) — giữ lại, bỏ ở bản phát hành sau theo quy ước.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

CREATE TABLE IF NOT EXISTS notification_batches (
	id varchar(30) NOT NULL,
	type varchar(50) NOT NULL,
	title varchar(255) COLLATE "vi-VN-x-icu" NOT NULL,
	message text,
	ref_id varchar(30),
	ref_type varchar(20),
	created_at timestamp(6) DEFAULT LOCALTIMESTAMP NOT NULL,
	CONSTRAINT notification_batches_pkey PRIMARY KEY (id)
);
ALTER TABLE notification_batches DROP CONSTRAINT IF EXISTS chk_notif_batch_id;
ALTER TABLE notification_batches ADD CONSTRAINT chk_notif_batch_id CHECK (id LIKE 'NTF%');

-- Dòng cũ chưa có batch_id: khoá gộp = id
UPDATE notifications SET batch_id = id WHERE batch_id IS NULL;

-- Lượt gửi đã có (giống các cột MIN(...) adminGetAll từng tính)
INSERT INTO notification_batches (id, type, title, message, ref_id, ref_type, created_at)
SELECT batch_id, MIN(type), MIN(title), MIN(message), MIN(ref_id), MIN(ref_type), MIN(created_at)
FROM notifications
GROUP BY batch_id
ON CONFLICT (id) DO NOTHING;

ALTER TABLE notifications ALTER COLUMN batch_id SET NOT NULL;
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS fk_notif_batch;
ALTER TABLE notifications ADD CONSTRAINT fk_notif_batch FOREIGN KEY (batch_id)
	REFERENCES notification_batches (id) ON DELETE CASCADE;

-- Trang quản trị: mới nhất trước
CREATE INDEX IF NOT EXISTS ix_notif_batches_created ON notification_batches (created_at DESC);
-- Đếm người nhận / đã đọc của 1 lượt gửi (index-only), kiêm index cho khoá ngoại
CREATE INDEX IF NOT EXISTS ix_notif_batch_read ON notifications (batch_id, is_read);

ANALYZE notification_batches;

-- @migration 2027-01-20_muc_dich_may_cham_cong.sql
/* ============================================================================
 * 2027-01-20_muc_dich_may_cham_cong
 * ----------------------------------------------------------------------------
 *   Mục đích của từng máy chấm công (modules/attendanceDevices/devicePurpose.js):
 *     training  chấm công học viên: nhận danh sách học viên + vân tay, lượt chấm ghép vào
 *               buổi học và điểm danh theo ca (như trước đây — mặc định cho máy đã có)
 *     seminar   dành cho hội nghị: không nhận học viên, lượt chấm KHÔNG tính vào buổi học / ca
 *     both      cả hai
 *   attendance_punches.match_status thêm 'not_training' = lượt chấm ở máy không dùng cho
 *   đào tạo (giữ lại để xem, không ghép). Đổi máy về đào tạo thì lượt gần đây được ghép lại.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE attendance_devices ADD COLUMN IF NOT EXISTS purpose varchar(10) DEFAULT 'training' NOT NULL;

ALTER TABLE attendance_devices DROP CONSTRAINT IF EXISTS chk_attdev_purpose;
ALTER TABLE attendance_devices ADD CONSTRAINT chk_attdev_purpose
	CHECK (purpose IN ('training', 'seminar', 'both'));

COMMENT ON COLUMN attendance_devices.purpose IS
	'Mục đích máy: training = chấm công học viên, seminar = hội nghị (không nhận học viên, không ghép buổi học / ca), both = cả hai';

ALTER TABLE attendance_punches DROP CONSTRAINT IF EXISTS chk_attpunch_match_status;
ALTER TABLE attendance_punches ADD CONSTRAINT chk_attpunch_match_status
	CHECK (match_status IN ('pending', 'matched', 'no_trainee', 'no_session', 'kept_manual', 'locked', 'not_training'));

-- @migration 2027-01-21_doi_soat_ngan_hang_hoc_phi.sql
/* ============================================================================
 * 2027-01-21_doi_soat_ngan_hang_hoc_phi
 * ----------------------------------------------------------------------------
 *   Tự đối soát học phí qua API ngân hàng (modules/training/tuition/bank/).
 *
 *   Ngân hàng (hoặc dịch vụ trung gian) báo giao dịch tiền VÀO tài khoản nhận học phí
 *   qua webhook /api/v1/bank-webhooks/:provider. Mỗi giao dịch ghi 1 dòng ở đây rồi
 *   dò nội dung chuyển khoản "HP <mã ghi danh>" (tuitionService.transferContent):
 *     matched    khớp lượt ghi danh, đủ điều kiện ⇒ đã tạo / xác nhận khoản nộp
 *                (tuition_payments, cấp phiếu thu) — payment_id trỏ tới khoản đó
 *     unmatched  chưa tự khớp được (reason cho biết vì sao) ⇒ phòng Đào tạo xử lý tay:
 *                gán cho 1 lượt ghi danh hoặc bỏ qua
 *     ignored    đã xem, không phải tiền học phí (hoặc đã xử lý ngoài hệ thống)
 *
 *   (provider, external_id) duy nhất ⇒ ngân hàng gửi lại cùng giao dịch không bị ghi 2 lần.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

CREATE TABLE IF NOT EXISTS tuition_bank_transactions (
	id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
	provider varchar(30) NOT NULL,
	external_id varchar(100) NOT NULL,
	account_no varchar(30),
	amount numeric(18,0) NOT NULL,
	content varchar(500) COLLATE "vi-VN-x-icu",
	txn_time timestamp(3),
	status varchar(10) DEFAULT 'unmatched' NOT NULL,
	reason varchar(20),
	enrollment_id varchar(20),
	payment_id varchar(20),
	note varchar(500) COLLATE "vi-VN-x-icu",
	raw jsonb,
	received_at timestamp(3) DEFAULT LOCALTIMESTAMP NOT NULL,
	handled_by varchar(20),
	handled_at timestamp(3),
	CONSTRAINT tuition_bank_transactions_pkey PRIMARY KEY (id)
);

ALTER TABLE tuition_bank_transactions DROP CONSTRAINT IF EXISTS uq_tuibank_external;
ALTER TABLE tuition_bank_transactions ADD CONSTRAINT uq_tuibank_external UNIQUE (provider, external_id);
ALTER TABLE tuition_bank_transactions DROP CONSTRAINT IF EXISTS chk_tuibank_amount;
ALTER TABLE tuition_bank_transactions ADD CONSTRAINT chk_tuibank_amount CHECK (amount > 0);
ALTER TABLE tuition_bank_transactions DROP CONSTRAINT IF EXISTS chk_tuibank_status;
ALTER TABLE tuition_bank_transactions ADD CONSTRAINT chk_tuibank_status
	CHECK (status IN ('unmatched', 'matched', 'ignored'));
-- Đã khớp thì phải trỏ tới khoản nộp
ALTER TABLE tuition_bank_transactions DROP CONSTRAINT IF EXISTS chk_tuibank_matched;
ALTER TABLE tuition_bank_transactions ADD CONSTRAINT chk_tuibank_matched
	CHECK (status <> 'matched' OR payment_id IS NOT NULL);
ALTER TABLE tuition_bank_transactions DROP CONSTRAINT IF EXISTS fk_tuibank_enrollment;
ALTER TABLE tuition_bank_transactions ADD CONSTRAINT fk_tuibank_enrollment
	FOREIGN KEY (enrollment_id) REFERENCES course_enrollments (id) ON DELETE SET NULL;
ALTER TABLE tuition_bank_transactions DROP CONSTRAINT IF EXISTS fk_tuibank_payment;
ALTER TABLE tuition_bank_transactions ADD CONSTRAINT fk_tuibank_payment
	FOREIGN KEY (payment_id) REFERENCES tuition_payments (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS ix_tuibank_received ON tuition_bank_transactions (received_at DESC);
-- Hàng chờ xử lý tay (việc cần làm của phòng Đào tạo)
CREATE INDEX IF NOT EXISTS ix_tuibank_unmatched ON tuition_bank_transactions (received_at)
	WHERE status = 'unmatched';
-- Một khoản nộp chỉ gắn với tối đa 1 giao dịch ngân hàng
CREATE UNIQUE INDEX IF NOT EXISTS uq_tuibank_payment ON tuition_bank_transactions (payment_id)
	WHERE payment_id IS NOT NULL;

COMMENT ON TABLE tuition_bank_transactions IS
	'Giao dịch tiền vào tài khoản nhận học phí do ngân hàng báo qua webhook — tự đối soát theo nội dung "HP <mã ghi danh>"';
COMMENT ON COLUMN tuition_bank_transactions.reason IS
	'Vì sao chưa tự khớp: no_code, ambiguous, not_found, not_approved, no_fee, overpay, auto_off, wrong_account, error';

-- @migration 2027-01-22_kieu_cham_cong_theo_loai_hinh.sql
/* ============================================================================
 * 2027-01-22_kieu_cham_cong_theo_loai_hinh
 * ----------------------------------------------------------------------------
 *   Kiểu chấm công theo loại hình đào tạo, khóa học được ghi đè (utils/attendanceMode.js):
 *     session  theo buổi học: học viên quét QR / chấm vân tay ghép vào buổi; không có ca
 *     shift    theo ca: giờ vào / ra theo mẫu ca tuần; buổi học không nhận QR / vân tay
 *              (giảng viên vẫn điểm danh tay được)
 *     both     cả hai (như trước đây — mặc định)
 *     none     không chấm công (e-learning, trực tuyến)
 *   Kiểu của 1 khóa = courses.attendance_mode, NULL ⇒ theo loại hình (training_types),
 *   loại hình chưa có ⇒ 'both'.
 *   Mẫu ca tuần của 1 khóa = courses.shift_pattern_id ⇒ training_types.shift_pattern_id ⇒
 *   mẫu mặc định toàn viện (shift_patterns.is_default).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE training_types ADD COLUMN IF NOT EXISTS attendance_mode varchar(10) DEFAULT 'both' NOT NULL;
ALTER TABLE training_types ADD COLUMN IF NOT EXISTS shift_pattern_id integer;
ALTER TABLE courses ADD COLUMN IF NOT EXISTS attendance_mode varchar(10);

ALTER TABLE training_types DROP CONSTRAINT IF EXISTS chk_training_types_attendance_mode;
ALTER TABLE training_types ADD CONSTRAINT chk_training_types_attendance_mode
	CHECK (attendance_mode IN ('session', 'shift', 'both', 'none'));
ALTER TABLE courses DROP CONSTRAINT IF EXISTS chk_courses_attendance_mode;
ALTER TABLE courses ADD CONSTRAINT chk_courses_attendance_mode
	CHECK (attendance_mode IS NULL OR attendance_mode IN ('session', 'shift', 'both', 'none'));

-- Xóa mẫu ca ⇒ loại hình về mẫu mặc định toàn viện
ALTER TABLE training_types DROP CONSTRAINT IF EXISTS fk_training_types_shift_pattern;
ALTER TABLE training_types ADD CONSTRAINT fk_training_types_shift_pattern
	FOREIGN KEY (shift_pattern_id) REFERENCES shift_patterns (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS ix_training_types_shift_pattern ON training_types (shift_pattern_id)
	WHERE shift_pattern_id IS NOT NULL;

COMMENT ON COLUMN training_types.attendance_mode IS
	'Kiểu chấm công mặc định của loại hình: session = theo buổi học, shift = theo ca, both = cả hai, none = không chấm công';
COMMENT ON COLUMN training_types.shift_pattern_id IS
	'Mẫu ca tuần mặc định của loại hình (khóa chưa gán mẫu riêng); NULL = mẫu mặc định toàn viện';
COMMENT ON COLUMN courses.attendance_mode IS
	'Kiểu chấm công riêng của khóa; NULL = theo loại hình đào tạo';

-- @migration 2027-01-23_phuong_thuc_diem_danh.sql
/* ============================================================================
 * 2027-01-23_phuong_thuc_diem_danh
 * ----------------------------------------------------------------------------
 *   Phương thức điểm danh được phép theo loại hình đào tạo (utils/attendanceMethods.js):
 *     qr      học viên quét mã QR của buổi học
 *     app     học viên bấm vào / ra ca trên ứng dụng (kèm IP + GPS)
 *     device  máy chấm công vân tay (buổi học và ca)
 *   Điểm danh tay của giảng viên / quản lý luôn được phép (đường sửa sai).
 *   training_types.attendance_methods = danh sách phân cách dấu phẩy;
 *     NULL  = mọi phương thức đang bật ở Cấu hình hệ thống (như trước đây — mặc định)
 *     ''    = chỉ điểm danh tay
 *   Công tắc toàn hệ thống + phương thức theo loại hội nghị nằm ở system_settings
 *   (ATTENDANCE_METHOD_*, SEMINAR_CHECKIN_*), không cần cột.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE training_types ADD COLUMN IF NOT EXISTS attendance_methods varchar(50);

ALTER TABLE training_types DROP CONSTRAINT IF EXISTS chk_training_types_attendance_methods;
ALTER TABLE training_types ADD CONSTRAINT chk_training_types_attendance_methods
	CHECK (attendance_methods IS NULL
		OR attendance_methods ~ '^((qr|app|device)(,(qr|app|device))*)?$');

COMMENT ON COLUMN training_types.attendance_methods IS
	'Phương thức điểm danh được phép (qr, app, device — phân cách dấu phẩy); NULL = mọi phương thức đang bật trên hệ thống, rỗng = chỉ điểm danh tay';

-- @migration 2027-01-24_cham_van_tay_hoi_nghi.sql
/* ============================================================================
 * 2027-01-24_cham_van_tay_hoi_nghi
 * ----------------------------------------------------------------------------
 *   Điểm danh hội nghị bằng máy chấm công vân tay (attendanceDevices/seminarPunchMatcher.js):
 *   lượt chấm ở máy dành cho hội nghị (purpose seminar / both) được ghép vào người tham dự
 *   hội nghị đang diễn ra hôm đó:
 *     PIN = mã nhân viên  ⇒ seminar_participants.staff_number / users.staff_number
 *     PIN = mã học viên   ⇒ HV + 8 số ⇒ trainees.user_id = seminar_participants.user_id
 *   attendance_punches.seminar_id / seminar_participant_id = kết quả ghép (độc lập với
 *   match_status — kết quả ghép buổi học của máy dùng chung).
 *   seminar_participants.checkin_method = cách điểm danh: qr / ticket / device.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE attendance_punches ADD COLUMN IF NOT EXISTS seminar_id varchar(20);
ALTER TABLE attendance_punches ADD COLUMN IF NOT EXISTS seminar_participant_id varchar(24);

-- Xóa hội nghị / người tham dự thì lượt chấm giữ lại (về chưa ghép)
ALTER TABLE attendance_punches DROP CONSTRAINT IF EXISTS fk_attpunch_seminar;
ALTER TABLE attendance_punches ADD CONSTRAINT fk_attpunch_seminar
	FOREIGN KEY (seminar_id) REFERENCES seminars (id) ON DELETE SET NULL;
ALTER TABLE attendance_punches DROP CONSTRAINT IF EXISTS fk_attpunch_seminar_participant;
ALTER TABLE attendance_punches ADD CONSTRAINT fk_attpunch_seminar_participant
	FOREIGN KEY (seminar_participant_id) REFERENCES seminar_participants (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS ix_attpunch_seminar ON attendance_punches (seminar_id)
	WHERE seminar_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_attpunch_seminar_participant ON attendance_punches (seminar_participant_id)
	WHERE seminar_participant_id IS NOT NULL;

ALTER TABLE seminar_participants ADD COLUMN IF NOT EXISTS checkin_method varchar(10);
ALTER TABLE seminar_participants DROP CONSTRAINT IF EXISTS chk_semp_checkin_method;
ALTER TABLE seminar_participants ADD CONSTRAINT chk_semp_checkin_method
	CHECK (checkin_method IS NULL OR checkin_method IN ('qr', 'ticket', 'device'));

-- Dòng đã điểm danh trước đây: QR ghi mã thiết bị, quét vé thì không
UPDATE seminar_participants
SET checkin_method = CASE WHEN checkin_device_id IS NOT NULL THEN 'qr' ELSE 'ticket' END
WHERE checked_in_at IS NOT NULL AND checkin_method IS NULL;

COMMENT ON COLUMN attendance_punches.seminar_id IS
	'Hội nghị mà lượt chấm (máy dành cho hội nghị) được ghép vào; NULL = chưa / không ghép';
COMMENT ON COLUMN attendance_punches.seminar_participant_id IS
	'Người tham dự hội nghị được điểm danh bằng lượt chấm này';
COMMENT ON COLUMN seminar_participants.checkin_method IS
	'Cách điểm danh: qr = tự quét QR hội trường, ticket = ban tổ chức quét vé, device = máy chấm công vân tay';
COMMENT ON COLUMN attendance_devices.purpose IS
	'Mục đích máy: training = chấm công học viên, seminar = hội nghị (lượt chấm ghép vào người tham dự theo mã nhân viên / mã học viên, không ghép buổi học / ca), both = cả hai';

-- @migration 2027-01-25_ten_nguoi_dung_tren_may.sql
/* ============================================================================
 * 2027-01-25_ten_nguoi_dung_tren_may
 * ----------------------------------------------------------------------------
 *   Tên người dùng khai trên máy chấm công (máy gửi lên qua OPERLOG / USERINFO:
 *   "USER PIN=..\tName=.."). Chỉ để hiển thị cho mã trên máy KHÔNG khớp được cán bộ / học
 *   viên (vd nhập người tham dự hội nghị từ máy — seminars/seminarDeviceImportService.js).
 *   Máy gửi lại khi kết nối lần đầu, khi thêm / sửa người ở máy, hoặc khi quản trị bấm
 *   "Lấy vân tay có sẵn trên máy" (lệnh CHECK).
 *   Tên do người đứng máy gõ — không phải dữ liệu định danh đã xác minh.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

CREATE TABLE IF NOT EXISTS attendance_device_people (
	device_id integer NOT NULL,
	pin varchar(24) NOT NULL,
	name varchar(100),
	updated_at timestamp(3) DEFAULT (now() AT TIME ZONE 'UTC') NOT NULL,
	CONSTRAINT attendance_device_people_pkey PRIMARY KEY (device_id, pin)
);

ALTER TABLE attendance_device_people DROP CONSTRAINT IF EXISTS fk_attdevpeople_device;
ALTER TABLE attendance_device_people ADD CONSTRAINT fk_attdevpeople_device
	FOREIGN KEY (device_id) REFERENCES attendance_devices (id) ON DELETE CASCADE;
-- Tra tên theo mã trên mọi máy
CREATE INDEX IF NOT EXISTS ix_attdevpeople_pin ON attendance_device_people (pin);

COMMENT ON TABLE attendance_device_people IS
	'Tên người dùng khai trên máy chấm công theo mã trên máy (PIN) — máy gửi lên qua OPERLOG / USERINFO';

-- @migration 2027-01-26_ghep_ma_tren_may.sql
/* ============================================================================
 * 2027-01-26_ghep_ma_tren_may
 * ----------------------------------------------------------------------------
 *   Ghép mã người dùng có sẵn trên máy chấm công (PIN không theo dạng mã học viên HV + 8 số —
 *   vd người đã đăng ký vân tay trên máy từ trước khi nối với hệ thống) với học viên trên hệ
 *   thống (attendanceDevices/devicePinLinkService.js):
 *     - lượt chấm của mã đó ở máy đó tính cho học viên (punchMatcher / seminarPunchMatcher),
 *       kể cả lượt cũ chưa khớp (ghép lại lúc tạo);
 *     - copy_fp: vân tay của mã cũ được lưu thành vân tay của học viên, chép xuống máy này theo
 *       mã học viên và sang các máy khác như vân tay thường; delete_old thì xoá mã cũ khỏi máy
 *       sau khi chép xong (khỏi 1 ngón tay nằm ở 2 người trên cùng máy).
 *   status: waiting  = chờ máy gửi vân tay của mã cũ (lệnh CHECK)
 *           copying  = đã nhận vân tay, đang chép xuống mã học viên trên máy này
 *           deleting = đã chép xong, đang xoá mã cũ khỏi máy
 *           done     = xong (hoặc chỉ ghép lượt chấm — copy_fp = false)
 *   fingers: JSON { "<ngón>": "<hash mẫu>" } các ngón nhận từ mã cũ — gỡ ghép thì xoá đúng các
 *   mẫu này khỏi trainee_fingerprints.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

CREATE TABLE IF NOT EXISTS attendance_device_pin_links (
	device_id integer NOT NULL,
	pin varchar(24) NOT NULL,
	trainee_id varchar(20) NOT NULL,
	copy_fp boolean DEFAULT true NOT NULL,
	delete_old boolean DEFAULT false NOT NULL,
	status varchar(10) DEFAULT 'waiting' NOT NULL,
	fingers text,
	old_deleted_at timestamp(3),
	created_at timestamp(3) DEFAULT (now() AT TIME ZONE 'UTC') NOT NULL,
	created_by varchar(20),
	updated_at timestamp(3),
	CONSTRAINT attendance_device_pin_links_pkey PRIMARY KEY (device_id, pin)
);

ALTER TABLE attendance_device_pin_links DROP CONSTRAINT IF EXISTS fk_attpinlink_device;
ALTER TABLE attendance_device_pin_links ADD CONSTRAINT fk_attpinlink_device
	FOREIGN KEY (device_id) REFERENCES attendance_devices (id) ON DELETE CASCADE;
ALTER TABLE attendance_device_pin_links DROP CONSTRAINT IF EXISTS fk_attpinlink_trainee;
ALTER TABLE attendance_device_pin_links ADD CONSTRAINT fk_attpinlink_trainee
	FOREIGN KEY (trainee_id) REFERENCES trainees (id) ON DELETE CASCADE;
ALTER TABLE attendance_device_pin_links DROP CONSTRAINT IF EXISTS chk_attpinlink_status;
ALTER TABLE attendance_device_pin_links ADD CONSTRAINT chk_attpinlink_status
	CHECK (status IN ('waiting', 'copying', 'deleting', 'done'));

CREATE INDEX IF NOT EXISTS ix_attpinlink_trainee ON attendance_device_pin_links (trainee_id);

COMMENT ON TABLE attendance_device_pin_links IS
	'Mã người dùng có sẵn trên máy chấm công được ghép với học viên (lượt chấm + chép vân tay sang mã học viên)';

-- @migration 2027-01-27_gop_hoc_vien_trung.sql
/* ============================================================================
 * 2027-01-27_gop_hoc_vien_trung
 * ----------------------------------------------------------------------------
 *   Gộp học viên trùng (training/trainees/traineeMergeService.js): một người bị tạo
 *   nhiều hồ sơ (nhập Excel + tự đăng ký, gõ lại tay...). Gộp = chuyển ghi danh, hồ sơ
 *   PDF, vân tay, lượt chấm, tài khoản... sang hồ sơ GIỮ LẠI; hồ sơ bị gộp được ẩn
 *   (hidden_at, is_active = false) và trỏ merged_into_id sang hồ sơ giữ lại — không xoá
 *   dòng nào, link cũ tới hồ sơ bị gộp vẫn biết chuyển về đâu.
 *     - trainee_merge_log: ảnh chụp hồ sơ bị gộp + hồ sơ giữ lại trước khi gộp + các dòng
 *       đã chuyển (đủ để hoàn tác thủ công).
 *     - trainee_duplicate_dismissals: cặp đã đánh dấu "không phải cùng một người" — không
 *       hiện lại trong danh sách nghi trùng. Lưu a_id < b_id.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE trainees ADD COLUMN IF NOT EXISTS merged_into_id varchar(20);
CREATE INDEX IF NOT EXISTS ix_trainees_merged_into ON trainees (merged_into_id) WHERE (merged_into_id IS NOT NULL);
COMMENT ON COLUMN trainees.merged_into_id IS 'Hồ sơ đã được gộp vào học viên này (hồ sơ bị gộp luôn ẩn)';

CREATE TABLE IF NOT EXISTS trainee_merge_log (
	id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
	kept_id varchar(20) NOT NULL,
	merged_id varchar(20) NOT NULL,
	merged_snapshot jsonb NOT NULL,
	kept_before jsonb NOT NULL,
	moved_json jsonb NOT NULL,
	merged_by varchar(20),
	merged_at timestamp(3) DEFAULT LOCALTIMESTAMP NOT NULL,
	CONSTRAINT trainee_merge_log_pkey PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS ix_trainee_merge_log_kept ON trainee_merge_log (kept_id);
CREATE INDEX IF NOT EXISTS ix_trainee_merge_log_merged ON trainee_merge_log (merged_id);
COMMENT ON TABLE trainee_merge_log IS 'Nhật ký gộp học viên trùng — ảnh chụp trước khi gộp để hoàn tác thủ công';

CREATE TABLE IF NOT EXISTS trainee_duplicate_dismissals (
	a_id varchar(20) NOT NULL,
	b_id varchar(20) NOT NULL,
	created_by varchar(20),
	created_at timestamp(3) DEFAULT LOCALTIMESTAMP NOT NULL,
	CONSTRAINT trainee_duplicate_dismissals_pkey PRIMARY KEY (a_id, b_id),
	CONSTRAINT chk_trndupdismiss_order CHECK (a_id < b_id)
);
COMMENT ON TABLE trainee_duplicate_dismissals IS 'Cặp học viên nghi trùng đã được xác nhận là hai người khác nhau';

-- @migration 2027-01-29_tai_lieu_theo_chuong_trinh.sql
/* ============================================================================
 * 2027-01-29_tai_lieu_theo_chuong_trinh — FILE GỘP thay cho 2027-01-28_tai_lieu_theo_chuong_trinh.sql
 * ----------------------------------------------------------------------------
 *   Bản 2027-01-28 có DROP TABLE lesson_documents (phá tương thích ngược: rollback về bản
 *   trước thì code cũ không còn bảng để đọc). Chưa production nào chạy bản đó, nên thay bằng
 *   bản không bỏ bảng; DB nào đã chạy bản cũ (máy dev) thì coi như đã chạy file này, không
 *   chạy lại gì.
 *
 *   Việc còn lại cho bản phát hành SAU (khi code đang chạy không còn đọc lesson_documents):
 *   migration mới "DROP TABLE IF EXISTS lesson_documents" (tài liệu đã chuyển sang
 *   program_documents; dòng nào là của bài học chưa gắn chương trình thì xử lý tay trước),
 *   kèm dòng "-- ci:cho-phep-pha-huy: <lý do>", và bỏ dòng lesson_documents trong
 *   scripts/sync-upload-paths.js.
 * ==========================================================================*/

-- (phần cũ: 2027-01-28_tai_lieu_theo_chuong_trinh.sql)
/* ============================================================================
 * 2027-01-28_tai_lieu_theo_chuong_trinh
 * ----------------------------------------------------------------------------
 *   Tài liệu học tập gán theo CHƯƠNG TRÌNH đào tạo thay vì theo từng bài học:
 *     - bảng mới program_documents (cùng cột với lesson_documents cũ, khóa theo program_id);
 *     - khóa học không tự tải tài liệu nữa mà lấy tài liệu của các chương trình nó áp dụng
 *       (course_programs) — xem programDocumentService.js;
 *     - chuyển tài liệu bài học cũ sang mọi chương trình đang dùng bài học đó (1 bài học gắn
 *       N chương trình → N dòng cùng trỏ 1 file; xóa ở 1 chương trình chỉ xóa file khi không
 *       còn dòng nào khác trỏ tới). Bảng lesson_documents GIỮ NGUYÊN để bản trước (còn đọc
 *       bảng này) vẫn chạy được khi rollback — bỏ bảng ở một migration của bản phát hành sau.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

CREATE TABLE IF NOT EXISTS program_documents (
	id varchar(20) NOT NULL,
	program_id varchar(20) NOT NULL,
	title varchar(255) COLLATE "vi-VN-x-icu" NOT NULL,
	source_type varchar(10) DEFAULT 'file' NOT NULL,
	file_id varchar(20),
	external_url varchar(500),
	is_public boolean DEFAULT true NOT NULL,
	download_count integer DEFAULT 0 NOT NULL,
	created_at timestamp(3) DEFAULT LOCALTIMESTAMP NOT NULL,
	created_by varchar(20),
	updated_at timestamp(6),
	updated_by varchar(20),
	CONSTRAINT program_documents_pkey PRIMARY KEY (id)
);

CREATE INDEX IF NOT EXISTS ix_program_documents_program ON program_documents (program_id);
CREATE INDEX IF NOT EXISTS ix_program_documents_file ON program_documents (file_id);

ALTER TABLE program_documents DROP CONSTRAINT IF EXISTS fk_progdoc_program;
ALTER TABLE program_documents ADD CONSTRAINT fk_progdoc_program
	FOREIGN KEY (program_id) REFERENCES training_programs (id) ON DELETE CASCADE;
ALTER TABLE program_documents DROP CONSTRAINT IF EXISTS fk_progdoc_file;
ALTER TABLE program_documents ADD CONSTRAINT fk_progdoc_file
	FOREIGN KEY (file_id) REFERENCES training_files (id);
ALTER TABLE program_documents DROP CONSTRAINT IF EXISTS chk_progdoc_source_type;
ALTER TABLE program_documents ADD CONSTRAINT chk_progdoc_source_type
	CHECK (source_type = 'link' OR source_type = 'file');
ALTER TABLE program_documents DROP CONSTRAINT IF EXISTS chk_progdoc_source_pair;
ALTER TABLE program_documents ADD CONSTRAINT chk_progdoc_source_pair
	CHECK (source_type = 'file' AND file_id IS NOT NULL AND external_url IS NULL
	    OR source_type = 'link' AND external_url IS NOT NULL AND file_id IS NULL);

DO $$
BEGIN
	IF to_regclass('public.lesson_documents') IS NULL THEN
		RETURN;
	END IF;

	INSERT INTO program_documents (id, program_id, title, source_type, file_id, external_url,
	                               is_public, download_count, created_at, created_by)
	SELECT CONCAT('PD', UPPER(LEFT(REPLACE(CAST(gen_random_uuid() AS VARCHAR(36)), '-', ''), 18))),
	       lp.program_id, d.title, d.source_type, d.file_id, d.external_url,
	       d.is_public, d.download_count, d.created_at, d.created_by
	FROM lesson_documents d
	JOIN lesson_programs lp ON lp.lesson_id = d.lesson_id
	WHERE NOT EXISTS (
		SELECT 1 FROM program_documents pd
		WHERE pd.program_id = lp.program_id
		  AND pd.title = d.title
		  AND pd.file_id IS NOT DISTINCT FROM d.file_id
		  AND pd.external_url IS NOT DISTINCT FROM d.external_url);
END $$;

-- @migration 2027-01-30_hoan_tac_gop_hoc_vien.sql
/* ============================================================================
 * 2027-01-30_hoan_tac_gop_hoc_vien
 * ----------------------------------------------------------------------------
 *   Hoàn tác gộp học viên (training/trainees/traineeMergeUndoService.js): một lần gộp =
 *   các dòng trainee_merge_log cùng kept_id + merged_at (cùng transaction). Hoàn tác mở lại
 *   hồ sơ bị gộp, trả hồ sơ giữ lại về thông tin trước khi gộp và chuyển ngược các dòng
 *   đã ghi trong moved_json; đánh dấu undone_at / undone_by — giữ dòng nhật ký để tra lại.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE trainee_merge_log ADD COLUMN IF NOT EXISTS undone_at timestamp(3);
ALTER TABLE trainee_merge_log ADD COLUMN IF NOT EXISTS undone_by varchar(20);
COMMENT ON COLUMN trainee_merge_log.undone_at IS 'Đã hoàn tác lần gộp này lúc (NULL = còn hiệu lực)';

CREATE INDEX IF NOT EXISTS ix_trainee_merge_log_at ON trainee_merge_log (merged_at DESC);

-- @migration 2027-01-31_khop_dang_ky_va_diem_danh_tay_hoi_nghi.sql
/* ============================================================================
 * 2027-01-31_khop_dang_ky_va_diem_danh_tay_hoi_nghi
 * ----------------------------------------------------------------------------
 *   seminar_participants
 *     joined_via_test   TRUE: dòng do hệ thống tự thêm khi người làm bài qua QR chung của
 *                       đề kiểm tra (seminarTestQrService) mà không khớp ai trong danh sách
 *                       đăng ký ⇒ màn quản lý hiện "Chưa đăng ký" thay vì "Đã đăng ký".
 *                       Trước đây chỉ đánh dấu bằng ghi chú (notes) — sửa ghi chú là mất dấu.
 *     checkin_method    thêm 'manual' = ban tổ chức bấm "Điểm danh" trên màn quản lý (đường
 *                       sửa sai, luôn được phép — utils/attendanceMethods).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE seminar_participants ADD COLUMN IF NOT EXISTS joined_via_test boolean DEFAULT false NOT NULL;
UPDATE seminar_participants SET joined_via_test = true
WHERE NOT joined_via_test AND notes = 'Tự thêm khi làm bài kiểm tra qua mã QR chung';
COMMENT ON COLUMN seminar_participants.joined_via_test IS
	'Tự thêm khi làm bài kiểm tra qua QR chung (không khớp ai trong danh sách đăng ký)';

ALTER TABLE seminar_participants DROP CONSTRAINT IF EXISTS chk_semp_checkin_method;
ALTER TABLE seminar_participants ADD CONSTRAINT chk_semp_checkin_method
	CHECK (checkin_method IS NULL OR checkin_method IN ('qr', 'ticket', 'device', 'manual'));
COMMENT ON COLUMN seminar_participants.checkin_method IS
	'Cách điểm danh: qr = tự quét QR hội trường, ticket = quét vé, device = máy chấm công, manual = ban tổ chức bấm điểm danh';
