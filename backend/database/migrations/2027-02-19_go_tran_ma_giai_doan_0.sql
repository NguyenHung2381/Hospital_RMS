/* ============================================================================
 * 2027-02-19_go_tran_ma_giai_doan_0
 * ----------------------------------------------------------------------------
 *   Giai đoạn 0 của kế hoạch CSDL 2027–2030: gỡ các trần mã sẽ
 *   chạm khi dữ liệu tăng, mã đang có giữ nguyên khuôn.
 *
 *   1. Số CME in trên giấy (seminar_participants.cme_certificate_no) là cột
 *      sinh right('0000' || seq, 4): số thứ 10.001 trong năm hiện "0001", trùng
 *      số đã cấp mà UNIQUE (cme_year, cme_seq) không bắt được. Đổi thành: dưới
 *      10.000 vẫn 4 số như cũ, từ 10.000 in đủ số.
 *
 *   2. Mã theo ngày XX + yyyymmdd + 4 số (idGenerator.dated) chỉ được 9.999 mã
 *      mỗi ngày TẠO — tạo lịch GPHN cả năm, nhập hàng loạt, máy chấm công đẩy
 *      dồn lượt chấm đều có thể vượt. Code nay cho mã dài thêm (5–6 số) khi dải
 *      4 số đã đầy ⇒ CHECK của cột id nhận 12–14 số. Giữ NOT VALID như ràng
 *      buộc cũ (dữ liệu cũ không bị kiểm lại). course_enrollments (DK) KHÔNG
 *      đổi: đối soát ngân hàng dò đúng "DK + 12 số" trong nội dung chuyển khoản.
 *
 *   3. Mã điểm danh lấy hậu tố 6 số từ SEQUENCE seq_attendance_suffix thay cho
 *      MAX+1 có khoá: không còn xếp hàng chờ khoá khi máy chấm công đẩy dữ liệu
 *      lúc vào ca. Mã cũ 4 số không trùng được mã mới (độ dài khác nhau).
 *
 *   4. Danh sách học viên sắp theo created_at DESC, id DESC, lọc hidden_at IS
 *      NULL (traineeListService.getAll) — chưa có index phù hợp.
 *
 *   Số chứng chỉ (certificates.cert_no, CC + năm + 4 số) cũng được dài thêm khi
 *   quá 9.999 số/năm — cột varchar(30), không có CHECK, không cần migration.
 *
 *   Tương thích ngược: code cũ đọc MAX của mã đúng 4 số nên bỏ qua mã 6 số, không
 *   sinh trùng; CHECK nới rộng vẫn nhận mã cũ.
 *
 * -- ci:cho-phep-pha-huy: chỉ nới cme_certificate_no varchar(4) → varchar(10) (cột sinh), mã cũ giữ nguyên, code cũ vẫn đọc được chuỗi
 * ==========================================================================*/

-- 1. Số CME ----------------------------------------------------------------
ALTER TABLE seminar_participants
	ALTER COLUMN cme_certificate_no TYPE varchar(10),
	ALTER COLUMN cme_certificate_no SET EXPRESSION AS (
		CASE
			WHEN cme_seq IS NULL THEN NULL
			WHEN cme_seq < 10000 THEN right('0000' || CAST(cme_seq AS varchar(10)), 4)
			ELSE CAST(cme_seq AS varchar(10))
		END
	);

-- 2. CHECK mã theo ngày: 12–14 số sau tiền tố --------------------------------
ALTER TABLE attendance DROP CONSTRAINT IF EXISTS chk_attendance_id;
ALTER TABLE attendance ADD CONSTRAINT chk_attendance_id
	CHECK (id ~ '^DD[0-9]{12,14}$') NOT VALID;

ALTER TABLE certificates DROP CONSTRAINT IF EXISTS chk_certificates_id;
ALTER TABLE certificates ADD CONSTRAINT chk_certificates_id
	CHECK (id ~ '^CH[0-9]{12,14}$') NOT VALID;

ALTER TABLE class_sessions DROP CONSTRAINT IF EXISTS chk_class_sessions_id;
ALTER TABLE class_sessions ADD CONSTRAINT chk_class_sessions_id
	CHECK (id ~ '^BH[0-9]{12,14}$') NOT VALID;

ALTER TABLE course_documents DROP CONSTRAINT IF EXISTS chk_course_documents_id;
ALTER TABLE course_documents ADD CONSTRAINT chk_course_documents_id
	CHECK (id ~ '^TL[0-9]{12,14}$') NOT VALID;

ALTER TABLE course_programs DROP CONSTRAINT IF EXISTS chk_course_programs_id;
ALTER TABLE course_programs ADD CONSTRAINT chk_course_programs_id
	CHECK (id ~ '^CP[0-9]{12,14}$') NOT VALID;

ALTER TABLE courses DROP CONSTRAINT IF EXISTS chk_courses_id;
ALTER TABLE courses ADD CONSTRAINT chk_courses_id
	CHECK (id ~ '^KH[0-9]{12,14}$') NOT VALID;

ALTER TABLE grades DROP CONSTRAINT IF EXISTS chk_grades_id;
ALTER TABLE grades ADD CONSTRAINT chk_grades_id
	CHECK (id ~ '^KQ[0-9]{12,14}$') NOT VALID;

ALTER TABLE lecturer_assignments DROP CONSTRAINT IF EXISTS chk_lecturer_assignments_id;
ALTER TABLE lecturer_assignments ADD CONSTRAINT chk_lecturer_assignments_id
	CHECK (id ~ '^PC[0-9]{12,14}$') NOT VALID;

ALTER TABLE tuition_payments DROP CONSTRAINT IF EXISTS chk_tuipay_id;
ALTER TABLE tuition_payments ADD CONSTRAINT chk_tuipay_id
	CHECK (id ~ '^NP[0-9]{12,14}$') NOT VALID;

-- 3. Hậu tố mã điểm danh -----------------------------------------------------
-- Quyền USAGE cho rms_app đến từ ALTER DEFAULT PRIVILEGES (infra/postgresql/01_tao_db_va_role.sql).
CREATE SEQUENCE IF NOT EXISTS seq_attendance_suffix AS integer
	START WITH 1 INCREMENT BY 1 MINVALUE 1 MAXVALUE 999999 CYCLE;

-- 4. Danh sách học viên --------------------------------------------------------
CREATE INDEX IF NOT EXISTS ix_trainees_created_visible ON trainees (created_at DESC, id DESC)
	WHERE hidden_at IS NULL;
