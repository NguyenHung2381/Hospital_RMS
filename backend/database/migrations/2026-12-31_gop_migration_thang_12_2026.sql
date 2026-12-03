/* ============================================================================
 * 2026-12-31_gop_migration_thang_12_2026
 * ----------------------------------------------------------------------------
 *   Gộp 17 migration tháng 12/2026 — production đã chạy hết (deploy 3690bfbc).
 *   Mỗi phần = 1 file cũ, nối nguyên văn, mở đầu bằng dòng "@migration <tên file cũ>"
 *   (src/database/migrator.js): DB đã chạy đủ các file cũ chỉ ghi nhận tên file này,
 *   không chạy lại gì; DB còn thiếu phần nào thì chạy đúng phần đó.
 *   5 phần ĐÃ BỎ nội dung (chỉ sửa dữ liệu có sẵn, trên DB mới không làm gì) —
 *   chỉ còn dòng @migration + SELECT 1 để DB cũ ghi nhận; nội dung cũ xem bằng
 *   git show 3690bfbc:backend/database/migrations/<tên file>.
 *   Không sửa phần nào đã có: production ghi checksum của cả file này khi gộp.
 * ==========================================================================*/

-- @migration 2026-12-14_bo_trigger_sinh_ma_khoa.sql
-- 2026-12-14_bo_trigger_sinh_ma_khoa (bản PostgreSQL của file cùng tên ở database/migrations/)
--
-- Bỏ trigger sinh mã DVxxx cho departments. Mã khoa giờ do backend sinh
-- (src/utils/idGenerator.js genDeptId, cùng định dạng), như mọi bảng khác.
-- Chạy lại nhiều lần an toàn.

DROP TRIGGER IF EXISTS trg_dept_gen_id ON departments;
DROP FUNCTION IF EXISTS rms_departments_gen_id();

-- @migration 2026-12-15_unique_nulls_not_distinct.sql
-- 2026-12-15_unique_nulls_not_distinct (chỉ PostgreSQL, không có bản SQL Server)
--
-- UNIQUE của SQL Server coi các NULL là trùng nhau (chỉ cho 1 dòng NULL), PG mặc định coi
-- là khác nhau. 6 khoá UNIQUE không lọc có cột được NULL dưới đây dựng lại với
-- NULLS NOT DISTINCT (PG ≥ 15) cho đúng như SQL Server — cũng là điều kiện để
-- `upsert` (INSERT … ON CONFLICT) bắt được dòng có cột khoá NULL, vd. điểm danh không theo ca
-- (staff_attendance.shift_id NULL). Baseline mới (scripts/pg/gen-baseline.js) đã sinh sẵn.
-- Dữ liệu đang có dòng trùng thì lệnh ADD báo lỗi, cả file rollback. Chạy lại nhiều lần an toàn.

ALTER TABLE council_members DROP CONSTRAINT IF EXISTS uq_cm_council_user;
ALTER TABLE council_members ADD CONSTRAINT uq_cm_council_user UNIQUE NULLS NOT DISTINCT (council_id, user_id);

ALTER TABLE shift_assignments DROP CONSTRAINT IF EXISTS uq_shift_assignments;
ALTER TABLE shift_assignments ADD CONSTRAINT uq_shift_assignments UNIQUE NULLS NOT DISTINCT (user_id, work_date, shift_id);

ALTER TABLE staff_attendance DROP CONSTRAINT IF EXISTS uq_staff_attendance_user_date_shift;
ALTER TABLE staff_attendance ADD CONSTRAINT uq_staff_attendance_user_date_shift UNIQUE NULLS NOT DISTINCT (user_id, work_date, shift_id);

DROP INDEX IF EXISTS uq_enroll_course_trainee_program;
CREATE UNIQUE INDEX uq_enroll_course_trainee_program ON course_enrollments (course_id, trainee_id, program_id) NULLS NOT DISTINCT;

DROP INDEX IF EXISTS uq_epq_paper_code_question;
CREATE UNIQUE INDEX uq_epq_paper_code_question ON exam_paper_questions (paper_id, code_no, question_id) NULLS NOT DISTINCT;

DROP INDEX IF EXISTS uq_lecass_course_subject_lecturer;
CREATE UNIQUE INDEX uq_lecass_course_subject_lecturer ON lecturer_assignments (course_id, subject_id, lecturer_id) NULLS NOT DISTINCT;

-- @migration 2026-12-16_danh_lai_ma_hoc_vien_legacy.sql
-- 2026-12-16_danh_lai_ma_hoc_vien_legacy
--
-- Script nhập dữ liệu MySQL cũ (đã gỡ ở commit 2c107e9) sinh mã học viên
-- 'HV' + 18 ký tự hex (vd. HV363248563236303831), sai chk_trainees_id
-- ('HV' + năm + 4 số). Ràng buộc tạo kèm NOT VALID nên các dòng này nằm yên được,
-- nhưng mọi UPDATE vào dòng đó đều bị chặn (lỗi 23514), vd. khi tự xếp vòng thực
-- hành ghi trainees.legacy_code.
--
-- File này cấp lại mã đúng chuẩn cho mọi học viên có mã sai: năm lấy theo
-- created_at, số chạy tiếp sau trainee_year_register (và sau mã lớn nhất đang có
-- của năm đó), xếp theo created_at, id. Cập nhật mọi nơi giữ mã học viên:
--   course_enrollments.trainee_id, trainee_documents.trainee_id (FK),
--   training_files.entity_id (entity_type = 'trainee_document'),
--   persons.origin_id (origin_table = 'trainees').
-- training_files.file_url giữ nguyên: tệp vẫn nằm ở thư mục cũ trên đĩa, link cũ vẫn mở được.
-- Xong thì VALIDATE chk_trainees_id để từ giờ không còn mã sai lọt vào.
-- Chạy lại an toàn: lần sau không còn dòng nào để đổi.

CREATE TEMP TABLE trainee_id_map ON COMMIT DROP AS
WITH bad AS (
	SELECT
		id AS old_id,
		CASE
			WHEN EXTRACT(YEAR FROM created_at) BETWEEN 2000 AND 2100 THEN EXTRACT(YEAR FROM created_at)::int
			ELSE EXTRACT(YEAR FROM CURRENT_DATE)::int
		END AS year,
		created_at
	FROM trainees
	WHERE id NOT SIMILAR TO 'HV[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'
),
base AS (
	SELECT
		y.year,
		GREATEST(
			COALESCE((SELECT r.last_seq FROM trainee_year_register r WHERE r.year = y.year), 0),
			COALESCE((
				SELECT MAX(SUBSTRING(t.id FROM 7 FOR 4)::int) FROM trainees t
				WHERE t.id SIMILAR TO 'HV[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'
				  AND SUBSTRING(t.id FROM 3 FOR 4)::int = y.year
			), 0)
		) AS last_seq
	FROM (SELECT DISTINCT year FROM bad) y
)
SELECT
	b.old_id,
	b.year,
	base.last_seq + ROW_NUMBER() OVER (PARTITION BY b.year ORDER BY b.created_at, b.old_id) AS seq,
	NULL::varchar(20) AS new_id
FROM bad b
JOIN base ON base.year = b.year;

UPDATE trainee_id_map SET new_id = 'HV' || year::text || LPAD(seq::text, 4, '0');

DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM trainee_id_map WHERE seq > 9999) THEN
		RAISE EXCEPTION 'Vượt quá 9999 học viên trong một năm, không cấp lại mã được';
	END IF;
END $$;

-- FK hai bảng con là NO ACTION: gỡ tạm, đổi mã cả cha lẫn con, rồi tạo lại như baseline.
ALTER TABLE course_enrollments DROP CONSTRAINT IF EXISTS fk_enroll_trainee;
ALTER TABLE trainee_documents DROP CONSTRAINT IF EXISTS fk_trndoc_trainee;

UPDATE trainees t SET id = m.new_id FROM trainee_id_map m WHERE t.id = m.old_id;
UPDATE course_enrollments e SET trainee_id = m.new_id FROM trainee_id_map m WHERE e.trainee_id = m.old_id;
UPDATE trainee_documents d SET trainee_id = m.new_id FROM trainee_id_map m WHERE d.trainee_id = m.old_id;
UPDATE training_files f SET entity_id = m.new_id
	FROM trainee_id_map m WHERE f.entity_type = 'trainee_document' AND f.entity_id = m.old_id;
UPDATE persons p SET origin_id = m.new_id
	FROM trainee_id_map m WHERE p.origin_table = 'trainees' AND p.origin_id = m.old_id;

ALTER TABLE course_enrollments ADD CONSTRAINT fk_enroll_trainee FOREIGN KEY (trainee_id) REFERENCES trainees (id) NOT VALID;
ALTER TABLE trainee_documents ADD CONSTRAINT fk_trndoc_trainee FOREIGN KEY (trainee_id) REFERENCES trainees (id) ON DELETE CASCADE NOT VALID;
-- Baseline có VALIDATE hai FK này; DB nào còn dòng mồ côi thì để NOT VALID như cũ
-- thay vì làm hỏng cả file.
DO $$
BEGIN
	ALTER TABLE course_enrollments VALIDATE CONSTRAINT fk_enroll_trainee;
EXCEPTION WHEN foreign_key_violation THEN
	RAISE NOTICE 'fk_enroll_trainee: còn dòng mồ côi, giữ NOT VALID';
END $$;
DO $$
BEGIN
	ALTER TABLE trainee_documents VALIDATE CONSTRAINT fk_trndoc_trainee;
EXCEPTION WHEN foreign_key_violation THEN
	RAISE NOTICE 'fk_trndoc_trainee: còn dòng mồ côi, giữ NOT VALID';
END $$;

-- Bộ đếm năm chạy tiếp sau số vừa cấp, genTraineeId không sinh trùng.
INSERT INTO trainee_year_register (year, last_seq, updated_by)
SELECT year, MAX(seq), 'MIGRATION' FROM trainee_id_map GROUP BY year
ON CONFLICT (year) DO UPDATE
	SET last_seq = GREATEST(trainee_year_register.last_seq, EXCLUDED.last_seq),
	    updated_at = LOCALTIMESTAMP,
	    updated_by = EXCLUDED.updated_by;

ALTER TABLE trainees VALIDATE CONSTRAINT chk_trainees_id;

-- @migration 2026-12-17_doi_ma_vai_tro_admin_thanh_superadmin.sql
-- ĐÃ BỎ: chỉ đổi mã vai trò "admin" toàn quyền đang có sang "superadmin". DB mới chưa có vai trò nào
-- lúc migrate (init-system tạo sau, đã dùng mã mới) ⇒ không còn việc gì.
SELECT 1;

-- @migration 2026-12-18_xoa_ghe_thay_the_de_tai_roi_hoi_dong.sql
-- ĐÃ BỎ: chỉ dọn ghế thay thế mồ côi còn sót trước bản vá; code mới tự xoá ghế khi đề tài rời hội đồng.
SELECT 1;

-- @migration 2026-12-19_toi_uu_index_khoa_ngoai_va_thong_bao.sql
/* ============================================================================
 * 2026-12-19_toi_uu_index_khoa_ngoai_va_thong_bao
 * ----------------------------------------------------------------------------
 *   Rà soát hiệu năng 2026-11 (pg_stat_user_tables + đọc code):
 *
 *   1. Khoá ngoại chưa có index ở các bảng sẽ lớn dần. Thiếu index thì mỗi lần
 *      xoá / đổi khoá ở bảng cha, PG quét toàn bộ bảng con để kiểm tra FK, và
 *      các câu lọc theo cột đó cũng quét toàn bảng. Đường đi cụ thể:
 *        - Xoá bài học (programLessonService.remove): DELETE grades / UPDATE
 *          class_sessions, exam_papers, lecturer_assignments WHERE subject_id = @id,
 *          rồi DELETE program_lessons kiểm tra FK trên chính các bảng đó.
 *        - Gộp hồ sơ (personMergeService): UPDATE persons ... WHERE merged_into_id = @l.
 *        - Xoá ca trực (shiftService): EXISTS shift_assignments WHERE shift_id = @id.
 *        - Lọc CME theo nhóm (cmeRecordService.getAll): r.category_id = @category_id.
 *      Partial index (WHERE cột IS NOT NULL) cho cột phần lớn NULL: nhỏ, ghi nhanh,
 *      vẫn dùng được cho `cột = @x` và cho kiểm tra FK.
 *
 *   2. Danh sách thông báo của 1 người (notificationService.getForUser): WHERE
 *      user_id ORDER BY created_at DESC LIMIT — chưa có index (user_id, created_at)
 *      nên PG đọc mọi thông báo của người đó rồi sắp xếp. Index mới đọc thẳng đúng
 *      1 trang. ix_notif_user_read (user_id, is_read) trở nên thừa (đếm chưa đọc
 *      dùng ix_notif_unread) — giữ lại, bỏ ở bản phát hành sau theo quy ước.
 *
 * Chạy trong 1 transaction. Idempotent: CREATE INDEX IF NOT EXISTS.
 * ==========================================================================*/

-- 1. Khoá ngoại trỏ tới bài học (program_lessons.id)
CREATE INDEX IF NOT EXISTS ix_grades_subject ON grades (subject_id) WHERE subject_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_class_sessions_subject ON class_sessions (subject_id) WHERE subject_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_exam_papers_subject ON exam_papers (subject_id) WHERE subject_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_lecass_subject ON lecturer_assignments (subject_id) WHERE subject_id IS NOT NULL;

-- Khoá ngoại khác ở bảng có đường xoá / lọc theo cột
CREATE INDEX IF NOT EXISTS ix_exam_papers_program ON exam_papers (program_id);
CREATE INDEX IF NOT EXISTS ix_exam_paper_graders_lecturer ON exam_paper_graders (lecturer_id);
CREATE INDEX IF NOT EXISTS ix_persons_merged_into ON persons (merged_into_id) WHERE merged_into_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_pmc_person_b ON person_merge_candidates (person_b_id);
CREATE INDEX IF NOT EXISTS ix_pml_candidate ON person_merge_log (candidate_id) WHERE candidate_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_shift_assignments_shift ON shift_assignments (shift_id) WHERE shift_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_cme_records_category ON cme_records (category_id);
CREATE INDEX IF NOT EXISTS ix_workflow_tasks_step ON workflow_tasks (step_id);
CREATE INDEX IF NOT EXISTS ix_seminars_organizer_dept ON seminars (organizer_department_id)
	WHERE organizer_department_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_seminar_required_depts_dept ON seminar_required_departments (department_id);

-- 2. Danh sách thông báo theo người nhận, mới nhất trước
CREATE INDEX IF NOT EXISTS ix_notif_user_created ON notifications (user_id, created_at DESC);

-- @migration 2026-12-20_ly_do_khoa_tai_khoan.sql
/* ============================================================================
 * 2026-12-20_ly_do_khoa_tai_khoan
 * ----------------------------------------------------------------------------
 *   Rà soát bảo mật run-4, lỗi L-08: cấp tài khoản thành viên đề tài
 *   (topicMemberService.grantAccounts) mở lại tài khoản "đang khóa và đã quá hạn"
 *   — nhưng khóa do job hết hạn và khóa tay của quản trị trông giống hệt nhau, nên
 *   chủ nhiệm đề tài (không có users:update) mở lại được tài khoản quản trị đã khóa.
 *
 *   Thêm users.deactivated_reason: lý do khóa gần nhất.
 *     'expired' — job accountMaintenanceJob khóa vì quá hạn (duy nhất giá trị mà luồng
 *                 cấp tài khoản được phép mở lại);
 *     NULL      — còn hoạt động, hoặc khóa vì lý do khác (khóa tay của quản trị…) —
 *                 chỉ quản trị mở lại được.
 *
 *   Backfill: chỉ tài khoản vai trò 'member' đang khóa và đã quá hạn — đúng tập job
 *   hết hạn khóa (job không bao giờ khóa vai trò khác). Có thể lẫn vài tài khoản
 *   quản trị khóa tay từ trước khi có cột này; không phân biệt được sau sự việc.
 *   Tài khoản vai trò khác giữ NULL ⇒ cần quản trị mở lại.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE users ADD COLUMN IF NOT EXISTS deactivated_reason varchar(20);

UPDATE users
SET deactivated_reason = 'expired'
WHERE deactivated_reason IS NULL
  AND is_active = false
  AND account_expires_at IS NOT NULL
  AND account_expires_at < CAST((now() AT TIME ZONE 'Asia/Ho_Chi_Minh') AS DATE)
  AND role_id IN (SELECT id FROM roles WHERE code = 'member');

-- @migration 2026-12-21_dat_lai_seq_person_id.sql
-- ĐÃ BỎ: chỉ kéo seq_person_id lên sau dữ liệu chuyển từ SQL Server; DB mới sequence đã đúng.
SELECT 1;

-- @migration 2026-12-22_ho_so_hoc_vien_1_file_pdf.sql
/* ============================================================================
 * 2026-12-22_ho_so_hoc_vien_1_file_pdf
 * ----------------------------------------------------------------------------
 *   Hồ sơ học viên gộp thành 1 file PDF đầy đủ thông tin — không còn chọn loại
 *   giấy tờ (CCCD, bằng cấp...) cho từng file. trainee_documents.doc_type vẫn
 *   NOT NULL + FK sang trainee_document_types ⇒ thêm loại cố định 'profile' mà
 *   mọi file mới dùng (traineeProfilePdf.PROFILE_DOC_TYPE).
 *
 *   Cột required_for_types của các loại cũ không còn được đọc: trạng thái hồ sơ
 *   giờ chỉ là đã nộp / chờ duyệt / chưa nộp (traineeDocumentSql.DOC_STATE_SQL).
 *   Các loại & file cũ giữ nguyên, file cũ vẫn tính là đã nộp.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

INSERT INTO trainee_document_types (id, name, description, required_for_types, display_order)
VALUES ('profile', 'Hồ sơ học viên (PDF)', 'Một file PDF gộp đủ thông tin học viên', NULL, 0)
ON CONFLICT (id) DO NOTHING;

-- @migration 2026-12-23_thang_diem_bai_kiem_tra_hoi_thao.sql
/* ============================================================================
 * 2026-12-23_thang_diem_bai_kiem_tra_hoi_thao
 * ----------------------------------------------------------------------------
 *   Bài kiểm tra cuối buổi của hội thảo / hội nghị: thêm "thang điểm tối đa"
 *   (vd 10 hoặc 100) do ban tổ chức đặt riêng.
 *
 *   seminars.test_score_scale numeric(7,2):
 *     NULL — như cũ: thang = tổng điểm các câu đã soạn, điểm đạt so thẳng với
 *            điểm thô (seminar_participants.test_score / test_correct).
 *     > 0  — điểm của người làm được quy đổi:
 *              điểm thô ÷ điểm tối đa của bài (test_max_score / test_total) × thang
 *            (làm tròn 2 chữ số) rồi mới so với test_pass_score — xem
 *            utils/seminarTest.scaledScore / SCALED_SCORE_SQL.
 *
 *   Không backfill: hội thảo cũ giữ NULL ⇒ chấm điểm, cấp CME, xuất Excel như trước.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE seminars ADD COLUMN IF NOT EXISTS test_score_scale numeric(7,2);

-- @migration 2026-12-24_cap_nhat_bai_hoc_noi_soi_tieu_hoa_tren.sql
-- ĐÃ BỎ: nhập 14 bài học cho chương trình ĐTLT có sẵn trên production; DB mới chưa có chương trình nào.
SELECT 1;

-- @migration 2026-12-25_chuyen_bai_hoc_tieu_hoa_tren_sang_dtlt68.sql
-- ĐÃ BỎ: sửa mã / chương trình của 14 bài nhập ở phần 2026-12-24; DB mới không có các bài đó.
SELECT 1;

-- @migration 2026-12-27_dang_ky_khoa_hoc_don_va_xac_minh.sql
/* ============================================================================
 * 2026-12-27_dang_ky_khoa_hoc_don_va_xac_minh
 * ----------------------------------------------------------------------------
 *   Form đăng ký khóa đào tạo liên tục (nội viện / ngoại viện) thay Google Form:
 *
 *   course_registrations — 1 dòng / lượt ghi danh tạo từ form đăng ký. Giữ nguyên
 *   văn dữ liệu người đăng ký đã khai (snapshot, chuỗi JSON) để in "Đơn đăng ký học
 *   khóa đào tạo y tế liên tục" và để phòng Đào tạo đối chiếu với hồ sơ học viên;
 *   kèm mã đăng ký, cam kết nội quy, email đã xác minh, thông tin xuất hóa đơn,
 *   các mốc đối chiếu (CCCD, văn bằng, tờ trình) và file hồ sơ nộp bổ sung
 *   (nội viện: đơn + tờ trình đã duyệt, 1 file PDF).
 *
 *   registration_email_otps — mã OTP xác minh email trước khi gửi đăng ký. Không
 *   lưu email gốc (chỉ băm); nội viện gửi tới email trong hồ sơ nhân sự
 *   (staff_user_id). Dòng hết hạn do job dọn dữ liệu xóa.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

CREATE TABLE IF NOT EXISTS course_registrations (
	enrollment_id varchar(20) NOT NULL,
	registration_code varchar(16) NOT NULL,
	source varchar(10) NOT NULL,
	channel varchar(10) DEFAULT 'public' NOT NULL,
	staff_user_id varchar(20),
	staff_number integer,
	department_id varchar(20),
	snapshot text NOT NULL,
	rules_version varchar(20),
	rules_accepted_at timestamp(3),
	declared_true_at timestamp(3),
	verified_email varchar(100),
	email_verified_at timestamp(3),
	invoice_org_name varchar(255),
	invoice_org_address varchar(255),
	invoice_tax_code varchar(20),
	invoice_budget_code varchar(20),
	invoice_email varchar(100),
	id_checked_at timestamp(3),
	id_checked_by varchar(20),
	degree_checked_at timestamp(3),
	degree_checked_by varchar(20),
	proposal_checked_at timestamp(3),
	proposal_checked_by varchar(20),
	dossier_file_id varchar(20),
	dossier_uploaded_at timestamp(3),
	created_at timestamp(6) DEFAULT LOCALTIMESTAMP NOT NULL,
	created_by varchar(20),
	updated_at timestamp(6),
	updated_by varchar(20),
	CONSTRAINT course_registrations_pkey PRIMARY KEY (enrollment_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_course_registrations_code ON course_registrations (registration_code);
CREATE INDEX IF NOT EXISTS ix_course_registrations_staff ON course_registrations (staff_user_id) WHERE staff_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_course_registrations_department ON course_registrations (department_id) WHERE department_id IS NOT NULL;

ALTER TABLE course_registrations DROP CONSTRAINT IF EXISTS chk_course_registrations_source;
ALTER TABLE course_registrations ADD CONSTRAINT chk_course_registrations_source CHECK (source = 'internal' OR source = 'external');
ALTER TABLE course_registrations DROP CONSTRAINT IF EXISTS chk_course_registrations_channel;
ALTER TABLE course_registrations ADD CONSTRAINT chk_course_registrations_channel CHECK (channel = 'public' OR channel = 'portal');

ALTER TABLE course_registrations DROP CONSTRAINT IF EXISTS fk_course_registrations_enrollment;
ALTER TABLE course_registrations ADD CONSTRAINT fk_course_registrations_enrollment
	FOREIGN KEY (enrollment_id) REFERENCES course_enrollments (id) ON DELETE CASCADE;
ALTER TABLE course_registrations DROP CONSTRAINT IF EXISTS fk_course_registrations_dossier;
ALTER TABLE course_registrations ADD CONSTRAINT fk_course_registrations_dossier
	FOREIGN KEY (dossier_file_id) REFERENCES training_files (id);

CREATE TABLE IF NOT EXISTS registration_email_otps (
	id varchar(32) NOT NULL,
	email_hash char(64) NOT NULL,
	staff_user_id varchar(20),
	code_hash char(64) NOT NULL,
	attempts integer DEFAULT 0 NOT NULL,
	expires_at timestamp(6) NOT NULL,
	created_at timestamp(6) DEFAULT (now() AT TIME ZONE 'UTC') NOT NULL,
	created_by varchar(20),
	updated_at timestamp(6),
	updated_by varchar(20),
	CONSTRAINT registration_email_otps_pkey PRIMARY KEY (id)
);

CREATE INDEX IF NOT EXISTS ix_registration_email_otps_expires ON registration_email_otps (expires_at);

-- @migration 2026-12-28_cme_khoa_hoc_theo_giay_chung_nhan.sql
/* ============================================================================
 * 2026-12-28_cme_khoa_hoc_theo_giay_chung_nhan
 * ----------------------------------------------------------------------------
 *   CME tự động của học viên khóa ĐTLT / CTCV (courseCmeService): mỗi giấy chứng
 *   nhận 1 dòng cme_records, thay cho 1 dòng / (khóa, người).
 *
 *   Vì sao: 1 học viên ghi danh được nhiều chương trình trong cùng khóa
 *   (uq_enroll_course_trainee_program), mỗi lượt ghi danh 1 giấy chứng nhận
 *   (Thông tư 32/2023/TT-BYT Điều 4.1.i — hoàn thành khóa nào cấp giấy khóa đó).
 *   Khóa cũ uq_cme_records_source (source_type, source_id = mã khóa, user_id) chỉ
 *   chứa được 1 dòng / người / khóa nên:
 *     - "Ghi lại CME" cả khóa lỗi "ON CONFLICT DO UPDATE command cannot affect row
 *       a second time" khi có người 2 giấy;
 *     - cấp giấy lần lượt thì giấy sau đè dòng CME của giấy trước;
 *     - thu hồi 1 giấy làm mất CME của giấy còn hiệu lực.
 *
 *   cme_records.enrollment_id varchar(20): lượt ghi danh (course_enrollments.id)
 *     của giấy — chỉ dòng source_type = 'course_trainee' có giá trị (CHECK). Lấy
 *     lượt ghi danh thay vì mã giấy: xóa giấy cấp nhầm rồi cấp lại sinh mã giấy
 *     mới, còn lượt ghi danh giữ nguyên. Không đặt khóa ngoại: xóa khóa học cascade
 *     xóa lượt ghi danh, CME đã cộng của học viên không được mất theo (như trước,
 *     cme_records không có khóa ngoại tới courses).
 *   uq_cme_records_source dựng lại trên (source_type, source_id, user_id,
 *     enrollment_id) NULLS NOT DISTINCT: dòng giảng viên (enrollment_id NULL) vẫn
 *     là 1 dòng / người / khóa và `upsert` (ON CONFLICT) bắt được. source_id vẫn là
 *     mã khóa (giao diện / báo cáo đọc cột này).
 *
 *   Chuyển dữ liệu cũ: dòng 'course_trainee' chưa có enrollment_id gắn vào lượt
 *   ghi danh của cùng khóa + cùng người (trainees.staff_user_id), ưu tiên:
 *     1. giấy có số trùng số ghi trong note ("Giấy chứng nhận số <cert_no>" — giấy
 *        ghi sau cùng, tức giấy mà dòng đang thể hiện);
 *     2. giấy cùng trạng thái với dòng (dòng 'rejected' ↔ giấy đã thu hồi);
 *     3. lượt ghi danh có giấy, giấy cấp sau cùng; cuối cùng theo mã ghi danh.
 *   Dòng không tìm được lượt ghi danh (đã xóa) giữ enrollment_id NULL — vẫn duy
 *   nhất theo khóa mới, sync không đụng tới.
 *   Người có ≥ 2 giấy trong 1 khóa trước đây chỉ còn 1 dòng: sau khi chạy file
 *   này bấm "Ghi lại CME" ở tab Kết quả của khóa đó để ghi dòng cho giấy còn lại.
 *
 *   Không tương thích ngược hoàn toàn: bản ứng dụng cũ (ON CONFLICT 3 cột) không
 *   còn index khớp ⇒ nếu quay lại image cũ, việc tự ghi CME khi cấp giấy / khóa
 *   điểm báo lỗi (certificateService / gradebookService chỉ ghi log, việc cấp giấy
 *   và khóa điểm vẫn chạy). Không giữ được index cũ vì nó chặn chính các dòng mới.
 *
 * Chạy trong 1 transaction. Idempotent: ADD COLUMN IF NOT EXISTS, chỉ cập nhật
 * dòng enrollment_id còn NULL, DROP ... IF EXISTS rồi tạo lại.
 * ==========================================================================*/

ALTER TABLE cme_records ADD COLUMN IF NOT EXISTS enrollment_id varchar(20);

UPDATE cme_records r
SET enrollment_id = m.enrollment_id
FROM (
	SELECT DISTINCT ON (r2.id) r2.id, e.id AS enrollment_id
	FROM cme_records r2
	JOIN course_enrollments e ON e.course_id = r2.source_id
	JOIN trainees t ON t.id = e.trainee_id AND t.staff_user_id = r2.user_id
	LEFT JOIN certificates cert ON cert.enrollment_id = e.id
	WHERE r2.source_type = 'course_trainee' AND r2.enrollment_id IS NULL
	ORDER BY r2.id,
		CASE WHEN cert.cert_no IS NOT NULL AND r2.note = CONCAT('Giấy chứng nhận số ', cert.cert_no) THEN 0 ELSE 1 END,
		CASE WHEN cert.id IS NULL THEN 2
			WHEN (cert.status = 'revoked') = (r2.approval_status = 'rejected') THEN 0
			ELSE 1 END,
		cert.issue_date DESC NULLS LAST,
		e.id
) m
WHERE r.id = m.id;

ALTER TABLE cme_records DROP CONSTRAINT IF EXISTS chk_cme_records_enrollment;
ALTER TABLE cme_records ADD CONSTRAINT chk_cme_records_enrollment
	CHECK (enrollment_id IS NULL OR source_type = 'course_trainee');

DROP INDEX IF EXISTS uq_cme_records_source;
CREATE UNIQUE INDEX uq_cme_records_source ON cme_records (source_type, source_id, user_id, enrollment_id)
	NULLS NOT DISTINCT WHERE (source_type IS NOT NULL);

-- @migration 2026-12-29_dang_ky_khoa_hoc_ho_so_bat_buoc.sql
/* ============================================================================
 * 2026-12-29_dang_ky_khoa_hoc_ho_so_bat_buoc
 * ----------------------------------------------------------------------------
 *   Hồ sơ bắt buộc khi đăng ký khóa đào tạo liên tục (form /dang-ky-khoa-hoc):
 *
 *   course_registration_files — file hồ sơ của 1 lượt đăng ký, mỗi loại 1 file
 *   (PK enrollment_id + kind). file_id luôn trỏ training_files:
 *     - nội viện: application_signed (đơn đã ký), proposal_approved (tờ trình đã
 *       duyệt) — file entity 'course_registration';
 *     - ngoại viện: national_id, degree, license, decision — chính file của
 *       trainee_documents (tab "Hồ sơ" học viên), trainee_document_id trỏ dòng đó;
 *     - dossier: 1 file PDF gộp nộp theo cách cũ (chỉ dữ liệu cũ, không nộp mới).
 *   Backfill course_registrations.dossier_file_id → kind 'dossier'. Hai cột
 *   dossier_file_id / dossier_uploaded_at ngừng dùng (giữ để rollback ứng dụng,
 *   xóa ở migration sau).
 *
 *   trainee_document_types: bảo đảm có 4 loại giấy tờ dùng cho ngoại viện.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

CREATE TABLE IF NOT EXISTS course_registration_files (
	enrollment_id varchar(20) NOT NULL,
	kind varchar(30) NOT NULL,
	file_id varchar(20) NOT NULL,
	trainee_document_id varchar(20),
	uploaded_at timestamp(3) DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh') NOT NULL,
	created_at timestamp(6) DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh') NOT NULL,
	created_by varchar(20),
	updated_at timestamp(6),
	updated_by varchar(20),
	CONSTRAINT course_registration_files_pkey PRIMARY KEY (enrollment_id, kind)
);

ALTER TABLE course_registration_files DROP CONSTRAINT IF EXISTS chk_crfile_kind;
ALTER TABLE course_registration_files ADD CONSTRAINT chk_crfile_kind CHECK (kind IN (
	'dossier', 'application_signed', 'proposal_approved', 'national_id', 'degree', 'license', 'decision'
));

ALTER TABLE course_registration_files DROP CONSTRAINT IF EXISTS fk_crfile_registration;
ALTER TABLE course_registration_files ADD CONSTRAINT fk_crfile_registration
	FOREIGN KEY (enrollment_id) REFERENCES course_registrations (enrollment_id) ON DELETE CASCADE;
ALTER TABLE course_registration_files DROP CONSTRAINT IF EXISTS fk_crfile_file;
ALTER TABLE course_registration_files ADD CONSTRAINT fk_crfile_file
	FOREIGN KEY (file_id) REFERENCES training_files (id);
ALTER TABLE course_registration_files DROP CONSTRAINT IF EXISTS fk_crfile_trainee_document;
ALTER TABLE course_registration_files ADD CONSTRAINT fk_crfile_trainee_document
	FOREIGN KEY (trainee_document_id) REFERENCES trainee_documents (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS ix_crfile_file ON course_registration_files (file_id);
CREATE INDEX IF NOT EXISTS ix_crfile_trainee_document ON course_registration_files (trainee_document_id)
	WHERE trainee_document_id IS NOT NULL;

-- 4 loại giấy tờ của ngoại viện (danh mục seed đã có; DB nâng cấp tay có thể thiếu)
INSERT INTO trainee_document_types (id, name, description, required_for_types, display_order) VALUES
	('national_id', 'CCCD / CMND', NULL, 'TRNTP-GPHN,TRNTP-DTLT,TRNTP-CTCV', 1),
	('degree', 'Bằng tốt nghiệp', NULL, 'TRNTP-GPHN,TRNTP-DTLT,TRNTP-CTCV', 3),
	('license', 'Chứng chỉ hành nghề', NULL, NULL, 5),
	('decision', 'Quyết định cử đi học', NULL, 'TRNTP-DTLT', 9)
ON CONFLICT (id) DO NOTHING;

-- Hồ sơ nộp bổ sung cũ (nội viện, 1 PDF gộp đơn + tờ trình) → kind 'dossier'
INSERT INTO course_registration_files (enrollment_id, kind, file_id, uploaded_at, created_at, created_by)
SELECT r.enrollment_id, 'dossier', r.dossier_file_id,
       COALESCE(r.dossier_uploaded_at, r.created_at::timestamp(3)),
       COALESCE(r.dossier_uploaded_at::timestamp(6), r.created_at),
       r.updated_by
FROM course_registrations r
WHERE r.dossier_file_id IS NOT NULL
ON CONFLICT (enrollment_id, kind) DO NOTHING;

COMMENT ON TABLE course_registration_files IS
	'File hồ sơ của 1 lượt đăng ký khóa ĐTLT, mỗi loại 1 file (registrationFileKinds.js)';
COMMENT ON COLUMN course_registrations.dossier_file_id IS
	'Ngừng dùng từ 2026-12-29 — đọc course_registration_files (kind = dossier)';
COMMENT ON COLUMN course_registrations.dossier_uploaded_at IS
	'Ngừng dùng từ 2026-12-29 — đọc course_registration_files.uploaded_at';

-- @migration 2026-12-30_giang_vien_bai_hoc_chuong_trinh.sql
/* ============================================================================
 * 2026-12-30_giang_vien_bai_hoc_chuong_trinh
 * ----------------------------------------------------------------------------
 *   Giảng viên giảng dạy từng bài học của 1 chương trình đào tạo (nhập từ Excel
 *   ở tab "Bài học" của chương trình — programLessonLecturerImportService).
 *
 *   program_lesson_lecturers — 1 dòng / (chương trình, bài học, giảng viên).
 *   Khóa theo cặp (program_id, lesson_id) chứ không theo lesson_programs.id:
 *   "Chương trình áp dụng" ở form bài học (setLessonPrograms) xóa hết lượt gắn
 *   rồi chèn lại nên mã lượt gắn đổi, còn cặp chương trình + bài thì giữ nguyên.
 *   Gỡ bài khỏi chương trình thì ứng dụng dọn các dòng của cặp đó
 *   (programLessonService.pruneLessonLecturers).
 *
 *   role: 'main' = giảng viên chính (mỗi bài trong 1 chương trình tối đa 1 —
 *   uq_pll_main) | 'assistant' = giảng viên phụ. Cùng quy ước với
 *   lecturer_assignments (phân công theo khóa học).
 *
 *   Xóa chương trình / bài học / giảng viên thì dòng ở đây xóa theo (CASCADE):
 *   đây là dự kiến giảng dạy của chương trình, không phải lịch sử phân công.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

CREATE TABLE IF NOT EXISTS program_lesson_lecturers (
	program_id varchar(20) NOT NULL,
	lesson_id varchar(20) NOT NULL,
	lecturer_id varchar(20) NOT NULL,
	role varchar(10) DEFAULT 'assistant' NOT NULL,
	created_at timestamp(6) DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh') NOT NULL,
	created_by varchar(20),
	updated_at timestamp(6),
	updated_by varchar(20),
	CONSTRAINT program_lesson_lecturers_pkey PRIMARY KEY (program_id, lesson_id, lecturer_id)
);

ALTER TABLE program_lesson_lecturers DROP CONSTRAINT IF EXISTS chk_pll_role;
ALTER TABLE program_lesson_lecturers ADD CONSTRAINT chk_pll_role CHECK (role IN ('main', 'assistant'));

ALTER TABLE program_lesson_lecturers DROP CONSTRAINT IF EXISTS fk_pll_program;
ALTER TABLE program_lesson_lecturers ADD CONSTRAINT fk_pll_program
	FOREIGN KEY (program_id) REFERENCES training_programs (id) ON DELETE CASCADE;
ALTER TABLE program_lesson_lecturers DROP CONSTRAINT IF EXISTS fk_pll_lesson;
ALTER TABLE program_lesson_lecturers ADD CONSTRAINT fk_pll_lesson
	FOREIGN KEY (lesson_id) REFERENCES program_lessons (id) ON DELETE CASCADE;
ALTER TABLE program_lesson_lecturers DROP CONSTRAINT IF EXISTS fk_pll_lecturer;
ALTER TABLE program_lesson_lecturers ADD CONSTRAINT fk_pll_lecturer
	FOREIGN KEY (lecturer_id) REFERENCES lecturers (id) ON DELETE CASCADE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_pll_main ON program_lesson_lecturers (program_id, lesson_id)
	WHERE role = 'main';
CREATE INDEX IF NOT EXISTS ix_pll_lesson ON program_lesson_lecturers (lesson_id);
CREATE INDEX IF NOT EXISTS ix_pll_lecturer ON program_lesson_lecturers (lecturer_id);

COMMENT ON TABLE program_lesson_lecturers IS
	'Giảng viên giảng dạy từng bài học của 1 chương trình đào tạo (chính / phụ)';

-- @migration 2026-12-31_ux_nguoi_tham_du_hoi_thao_theo_tai_khoan.sql
/* ============================================================================
 * 2026-12-31_ux_nguoi_tham_du_hoi_thao_theo_tai_khoan
 * ----------------------------------------------------------------------------
 *   Mỗi tài khoản chỉ có tối đa 1 dòng trong danh sách người tham dự của 1 hội
 *   thảo / tập huấn (L-06, audit run-5). Trước đây kiểm "đã đăng ký chưa" rồi mới
 *   INSERT ở 2 bước rời nhau, bảng không có ràng buộc ⇒ 2 yêu cầu tự đăng ký song
 *   song (/me/hospital-trainings/:id/register) tạo 2 dòng, cấp CME cho cả hai thì
 *   giờ CME của người đó bị cộng gấp đôi (cmeCycleService / cmeRequirementService
 *   cộng theo từng dòng).
 *
 *   Ứng dụng: bulkAdd (thêm nhân sự, thêm cả khoa, tự đăng ký, nhập Excel) dùng
 *   INSERT ... ON CONFLICT DO NOTHING ⇒ người đã có thì bỏ qua; thêm tay 1 người /
 *   gán tài khoản đã có trong danh sách ⇒ 409.
 *
 *   Dọn dữ liệu trùng sẵn có (cùng seminar_id + user_id) trước khi tạo index.
 *   Giữ 1 dòng theo thứ tự ưu tiên: đã có số CME → đã điểm danh → đã nộp bài
 *   kiểm tra → tạo sớm nhất → id. Các dòng còn lại:
 *     - CHƯA có số CME: xóa (cùng giá trị trường tùy chỉnh form_custom_values) —
 *       dòng giữ lại đã đại diện cho người đó.
 *     - ĐÃ có số CME: không xóa (số quyết định là sổ cấp CME, xóa sẽ thủng sổ),
 *       chỉ gỡ liên kết tài khoản (user_id = NULL) để không còn cộng giờ CME lần
 *       hai cho người đó, và ghi chú lại. Người có quyền cấp CME tự thu hồi số
 *       nếu cần.
 *
 * Chạy trong 1 transaction. Idempotent (chạy lại: không còn dòng trùng, index đã có).
 * ==========================================================================*/

CREATE TEMP TABLE tmp_sp_dup ON COMMIT DROP AS
SELECT id, cme_seq
FROM (
	SELECT id, cme_seq,
	       ROW_NUMBER() OVER (
	         PARTITION BY seminar_id, user_id
	         ORDER BY (cme_seq IS NOT NULL) DESC, (checked_in_at IS NOT NULL) DESC,
	                  (test_submitted_at IS NOT NULL) DESC, created_at, id
	       ) AS rn
	FROM seminar_participants
	WHERE user_id IS NOT NULL
) ranked
WHERE rn > 1;

DELETE FROM form_custom_values
WHERE form_key = 'seminar_participant'
  AND record_id IN (SELECT id FROM tmp_sp_dup WHERE cme_seq IS NULL);

DELETE FROM seminar_participants
WHERE id IN (SELECT id FROM tmp_sp_dup WHERE cme_seq IS NULL);

UPDATE seminar_participants
SET user_id = NULL,
    notes = LEFT(CONCAT_WS(' · ', NULLIF(BTRIM(notes), ''),
                 '[Trùng tài khoản trong danh sách — đã gỡ liên kết khi thêm ràng buộc 2026-12-31]'), 255)
WHERE id IN (SELECT id FROM tmp_sp_dup WHERE cme_seq IS NOT NULL);

CREATE UNIQUE INDEX IF NOT EXISTS ux_sp_seminar_user
	ON seminar_participants (seminar_id, user_id) WHERE (user_id IS NOT NULL);
