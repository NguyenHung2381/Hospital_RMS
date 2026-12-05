/* ============================================================================
 * 2027-03-07_cme_thong_tu_32
 * ----------------------------------------------------------------------------
 *   Đáp ứng Thông tư 32/2023/TT-BYT (cập nhật kiến thức y khoa liên tục) — rà soát
 *   docs/ra-soat-cme-thong-tu-32-2026-12-05.md, mục G1–G15.
 *
 *   seminar_cme_revocations      (G3) số CME hội thảo đã thu hồi: giữ lại số, người, lý do —
 *                                sổ không còn "lỗ trống không rõ". Số đã thu hồi không cấp lại.
 *   seminars.session_count       (G2) số buổi (1 buổi = 4 giờ, Phụ lục I) để tự quy đổi:
 *   seminar_participants         đại biểu 1,5 × buổi dự, chủ trì 2 × buổi chủ trì,
 *     .cme_sessions               báo cáo viên 2 × số báo cáo. cme_sessions NULL = cả hội nghị.
 *     .cme_report_count
 *   staff_practice_licenses
 *     .practitioner_title         (G4) 1 trong 8 chức danh phải cập nhật kiến thức (khoản 1
 *                                Điều 22 Luật KBCB). Đoán sẵn từ cột title / qualification.
 *   staff_license_fields         (G10) lĩnh vực chuyên môn trong phạm vi hành nghề của người.
 *   seminars.professional_field_id (G10) lĩnh vực của chủ đề hội nghị.
 *   training_programs.*          (G5, G6, G11, G15) hồ sơ chương trình: phiên bản, trạng thái
 *                                (draft → appraising → issued → suspended), nguồn (tự xây dựng /
 *                                cơ sở khác + văn bản đồng ý), thẩm định, quyết định ban hành,
 *                                mục tiêu, đánh giá, điều kiện hoàn thành, tiêu chuẩn giảng viên,
 *                                khảo sát nhu cầu, ngày công khai (G8).
 *   program_committee_members    (G5) tổ soạn thảo và hội đồng thẩm định (≥ 5, độc lập).
 *   cme_facility_notices         (G7) thông báo cơ sở theo Phụ lục IV: nơi nhận, ngày gửi,
 *   cme_notice_programs          bằng chứng; gắn các chương trình được thông báo.
 *   courses.delivery_mode        (G9) trực tiếp / trực tiếp kết hợp trực tuyến.
 *   courses.plan_published_at    (G8) mốc công khai kế hoạch lớp.
 *   attendance.method 'online'   (G9) điểm danh từ nhật ký tham dự trực tuyến.
 *   cme_records.cert_no/...      (G12) giấy chứng nhận theo mẫu Phụ lục II cho hoạt động
 *                                ở nước ngoài (khoản 2 Điều 8), dãy số riêng cme_cert_register.
 *
 *   Chương trình cũ chưa có hồ sơ ⇒ trạng thái 'draft'; việc chặn mở lớp từ chương trình chưa
 *   ban hành bật bằng cài đặt PROGRAM_REQUIRE_ISSUED (mặc định chỉ cảnh báo).
 *
 *   Chỉ thêm cột / bảng / nới CHECK ⇒ không cần bản hoàn tác (image cũ bỏ qua cột mới).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

-- ─── G3: số CME hội thảo đã thu hồi ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS seminar_cme_revocations (
	id                 bigint GENERATED ALWAYS AS IDENTITY,
	participant_id     varchar(24),
	seminar_id         varchar(20),
	cme_year           integer NOT NULL,
	cme_seq            integer NOT NULL,
	full_name          varchar(255) COLLATE "vi-VN-x-icu",
	dob                date,
	organization       varchar(255),
	participation_type varchar(20),
	cme_credits        numeric(4,1),
	cme_issued_date    date,
	reason             varchar(500),
	revoked_at         timestamptz(3) NOT NULL DEFAULT now(),
	revoked_by         varchar(20),
	CONSTRAINT seminar_cme_revocations_pkey PRIMARY KEY (id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_seminar_cme_revocations_no
	ON seminar_cme_revocations (cme_year, cme_seq);
CREATE INDEX IF NOT EXISTS ix_seminar_cme_revocations_seminar
	ON seminar_cme_revocations (seminar_id);
COMMENT ON TABLE seminar_cme_revocations IS
	'Số CME hội thảo đã thu hồi (TT 32 Điều 9 khoản 4) — số không cấp lại';

-- ─── G2: quy đổi giờ hội thảo theo vai trò ──────────────────────────────────
ALTER TABLE seminars ADD COLUMN IF NOT EXISTS session_count numeric(3,1);
ALTER TABLE seminar_participants
	ADD COLUMN IF NOT EXISTS cme_sessions numeric(3,1),
	ADD COLUMN IF NOT EXISTS cme_report_count smallint;
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_seminars_session_count') THEN
		ALTER TABLE seminars ADD CONSTRAINT chk_seminars_session_count
			CHECK (session_count IS NULL OR session_count > 0);
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_semp_cme_sessions') THEN
		ALTER TABLE seminar_participants ADD CONSTRAINT chk_semp_cme_sessions
			CHECK ((cme_sessions IS NULL OR cme_sessions > 0)
			       AND (cme_report_count IS NULL OR cme_report_count >= 0));
	END IF;
END $$;
COMMENT ON COLUMN seminars.session_count IS 'Số buổi (1 buổi = 4 giờ kể cả giải lao, Phụ lục I TT 32)';
COMMENT ON COLUMN seminar_participants.cme_sessions IS 'Số buổi dự / chủ trì (NULL = cả hội nghị)';
COMMENT ON COLUMN seminar_participants.cme_report_count IS 'Số báo cáo đã trình bày (báo cáo viên)';

-- ─── G4, G10: chức danh và lĩnh vực hành nghề ──────────────────────────────
ALTER TABLE staff_practice_licenses ADD COLUMN IF NOT EXISTS practitioner_title varchar(20);
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_spl_practitioner_title') THEN
		ALTER TABLE staff_practice_licenses ADD CONSTRAINT chk_spl_practitioner_title
			CHECK (practitioner_title IS NULL OR practitioner_title IN (
				'bac_si', 'y_si', 'dieu_duong', 'ho_sinh', 'ky_thuat_y',
				'dinh_duong', 'cap_cuu_ngoai_vien', 'tam_ly_lam_sang', 'not_required'));
	END IF;
END $$;
COMMENT ON COLUMN staff_practice_licenses.practitioner_title IS
	'Chức danh hành nghề phải cập nhật kiến thức y khoa (khoản 1 Điều 22 Luật KBCB 2023); not_required = có giấy phép nhưng không thuộc diện (vd dược sĩ)';

-- Đoán chức danh từ chữ đã nhập (chỉ dòng chưa có) — người quản lý sửa lại nếu sai
UPDATE staff_practice_licenses sl
SET practitioner_title = g.t
FROM (
	-- Chỉ đọc chức danh / văn bằng: chuyên khoa và phạm vi hành nghề ("chẩn đoán hình ảnh", "gây
	-- mê hồi sức", "ký sinh trùng"...) là của cả bác sĩ lẫn kỹ thuật viên nên không dùng để đoán.
	-- Bác sĩ xét trước; \m \M = ranh giới từ ("y si" không khớp trong "ky sinh").
	SELECT id,
	       CASE
	         WHEN txt ~ '(duoc si|duoc ta)' THEN 'not_required'
	         WHEN txt ~ '\mbac si\M|\mbs\M' THEN 'bac_si'
	         WHEN txt ~ '\my si\M' THEN 'y_si'
	         WHEN txt ~ '\mdieu duong\M' THEN 'dieu_duong'
	         WHEN txt ~ '\mho sinh\M' THEN 'ho_sinh'
	         WHEN txt ~ '(ky thuat y|ky thuat vien|\mktv\M)' THEN 'ky_thuat_y'
	         WHEN txt ~ '\mdinh duong\M' THEN 'dinh_duong'
	         WHEN txt ~ '\mcap cuu vien\M' THEN 'cap_cuu_ngoai_vien'
	         WHEN txt ~ '\mtam ly\M' THEN 'tam_ly_lam_sang'
	       END AS t
	FROM (
		SELECT id, lower(unaccent(concat_ws(' ', title, qualification))) AS txt
		FROM staff_practice_licenses
		WHERE practitioner_title IS NULL
	) x
) g
WHERE sl.id = g.id AND g.t IS NOT NULL;

CREATE TABLE IF NOT EXISTS staff_license_fields (
	user_id    varchar(20) NOT NULL,
	field_id   varchar(20) NOT NULL,
	created_at timestamptz(3) NOT NULL DEFAULT now(),
	created_by varchar(20),
	CONSTRAINT staff_license_fields_pkey PRIMARY KEY (user_id, field_id),
	CONSTRAINT fk_slf_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
	CONSTRAINT fk_slf_field FOREIGN KEY (field_id) REFERENCES professional_fields (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ix_slf_field ON staff_license_fields (field_id);
COMMENT ON TABLE staff_license_fields IS
	'Lĩnh vực chuyên môn thuộc phạm vi hành nghề của nhân sự — đối chiếu nội dung CME (Điều 22 Luật KBCB)';

ALTER TABLE seminars ADD COLUMN IF NOT EXISTS professional_field_id varchar(20);
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_seminars_professional_field') THEN
		ALTER TABLE seminars ADD CONSTRAINT fk_seminars_professional_field
			FOREIGN KEY (professional_field_id) REFERENCES professional_fields (id) ON DELETE SET NULL;
	END IF;
END $$;

-- ─── G5, G6, G8, G11, G15: hồ sơ chương trình ──────────────────────────────
ALTER TABLE training_programs
	ADD COLUMN IF NOT EXISTS dossier_status varchar(12) DEFAULT 'draft' NOT NULL,
	ADD COLUMN IF NOT EXISTS version varchar(30),
	ADD COLUMN IF NOT EXISTS objectives text,
	ADD COLUMN IF NOT EXISTS assessment_method text,
	ADD COLUMN IF NOT EXISTS completion_criteria text,
	ADD COLUMN IF NOT EXISTS lecturer_requirements text,
	ADD COLUMN IF NOT EXISTS lecturer_min_degree varchar(50),
	ADD COLUMN IF NOT EXISTS source_type varchar(10) DEFAULT 'internal' NOT NULL,
	ADD COLUMN IF NOT EXISTS source_org varchar(255),
	ADD COLUMN IF NOT EXISTS consent_doc_no varchar(100),
	ADD COLUMN IF NOT EXISTS consent_date date,
	ADD COLUMN IF NOT EXISTS consent_file_id varchar(20),
	ADD COLUMN IF NOT EXISTS appraisal_date date,
	ADD COLUMN IF NOT EXISTS appraisal_conclusion varchar(500),
	-- Kết luận hội đồng: true = đạt (đủ điều kiện ban hành), false = không đạt
	ADD COLUMN IF NOT EXISTS appraisal_passed boolean,
	ADD COLUMN IF NOT EXISTS appraisal_minutes_file_id varchar(20),
	ADD COLUMN IF NOT EXISTS issue_decision_no varchar(100),
	ADD COLUMN IF NOT EXISTS issue_decision_date date,
	ADD COLUMN IF NOT EXISTS issue_decision_file_id varchar(20),
	ADD COLUMN IF NOT EXISTS needs_survey_id varchar(20),
	ADD COLUMN IF NOT EXISTS needs_summary text,
	ADD COLUMN IF NOT EXISTS published_at timestamptz(3),
	ADD COLUMN IF NOT EXISTS published_by varchar(20);
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_tp_dossier_status') THEN
		ALTER TABLE training_programs ADD CONSTRAINT chk_tp_dossier_status
			CHECK (dossier_status IN ('draft', 'appraising', 'issued', 'suspended'));
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_tp_source_type') THEN
		ALTER TABLE training_programs ADD CONSTRAINT chk_tp_source_type
			CHECK (source_type IN ('internal', 'external'));
	END IF;
	-- Đã ban hành ⇒ phải có số + ngày quyết định; chương trình của cơ sở khác ⇒ có văn bản đồng ý
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_tp_issued_decision') THEN
		ALTER TABLE training_programs ADD CONSTRAINT chk_tp_issued_decision
			CHECK (dossier_status NOT IN ('issued', 'suspended')
			       OR (issue_decision_no IS NOT NULL AND issue_decision_date IS NOT NULL
			           AND (source_type = 'internal' OR consent_doc_no IS NOT NULL)));
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_tp_needs_survey') THEN
		ALTER TABLE training_programs ADD CONSTRAINT fk_tp_needs_survey
			FOREIGN KEY (needs_survey_id) REFERENCES surveys (id) ON DELETE SET NULL;
	END IF;
END $$;
COMMENT ON COLUMN training_programs.dossier_status IS
	'Hồ sơ chương trình (Phụ lục III TT 32): draft, appraising (đang thẩm định), issued (đã ban hành), suspended';
COMMENT ON COLUMN training_programs.published_at IS 'Mốc công khai chương trình + tài liệu trên trang công khai (điểm d khoản 1 Điều 4)';

CREATE TABLE IF NOT EXISTS program_committee_members (
	id             bigint GENERATED ALWAYS AS IDENTITY,
	program_id     varchar(20) NOT NULL,
	committee      varchar(10) NOT NULL,
	role           varchar(15) NOT NULL,
	user_id        varchar(20),
	full_name      varchar(150) COLLATE "vi-VN-x-icu" NOT NULL,
	position       varchar(150),
	qualification  varchar(150),
	review_file_id varchar(20),
	display_order  integer DEFAULT 0 NOT NULL,
	created_at     timestamptz(3) NOT NULL DEFAULT now(),
	created_by     varchar(20),
	CONSTRAINT program_committee_members_pkey PRIMARY KEY (id),
	CONSTRAINT fk_pcm_program FOREIGN KEY (program_id) REFERENCES training_programs (id) ON DELETE CASCADE,
	CONSTRAINT chk_pcm_committee CHECK (committee IN ('drafting', 'appraisal')),
	CONSTRAINT chk_pcm_role CHECK (role IN ('head', 'deputy', 'member', 'chair', 'reviewer', 'secretary'))
);
CREATE INDEX IF NOT EXISTS ix_pcm_program ON program_committee_members (program_id, committee);
COMMENT ON TABLE program_committee_members IS
	'Tổ soạn thảo / hội đồng thẩm định chương trình (Phụ lục III TT 32, phần III bước 2–4)';

-- Tài liệu đưa lên trang công khai (Điều 4 khoản 1 điểm d) — chọn riêng từng tài liệu.
-- is_public có sẵn nghĩa là "học viên đã duyệt của khóa xem được", mặc định true ⇒ không dùng
-- cho trang công khai ẩn danh.
ALTER TABLE program_documents ADD COLUMN IF NOT EXISTS public_web boolean DEFAULT false NOT NULL;
COMMENT ON COLUMN program_documents.public_web IS
	'Đăng lên trang công khai /cong-khai-dao-tao khi chương trình đã ban hành và công khai';

-- ─── G7: thông báo cơ sở theo Phụ lục IV ────────────────────────────────────
CREATE TABLE IF NOT EXISTS cme_facility_notices (
	id                bigint GENERATED ALWAYS AS IDENTITY,
	notice_no         varchar(100),
	notice_date       date NOT NULL,
	recipients        varchar(10) NOT NULL,
	facility_name     varchar(255),
	facility_address  varchar(500),
	facility_phone    varchar(50),
	head_name         varchar(150),
	lecturers_summary text,
	capability        text,
	management        text,
	signed_file_id    varchar(20),
	sent_at           date,
	evidence_file_id  varchar(20),
	note              varchar(500),
	created_at        timestamptz(3) NOT NULL DEFAULT now(),
	created_by        varchar(20),
	updated_at        timestamptz(6),
	updated_by        varchar(20),
	CONSTRAINT cme_facility_notices_pkey PRIMARY KEY (id),
	CONSTRAINT chk_cfn_recipients CHECK (recipients IN ('moh', 'moh_doh'))
);
COMMENT ON TABLE cme_facility_notices IS
	'Thông báo cơ sở cập nhật kiến thức y khoa liên tục (Phụ lục IV, khoản 5 Điều 9 TT 32)';
COMMENT ON COLUMN cme_facility_notices.recipients IS
	'moh = Bộ Y tế (Cục KHCN&ĐT); moh_doh = Bộ Y tế và Sở Y tế';

CREATE TABLE IF NOT EXISTS cme_notice_programs (
	notice_id  bigint NOT NULL,
	program_id varchar(20) NOT NULL,
	CONSTRAINT cme_notice_programs_pkey PRIMARY KEY (notice_id, program_id),
	CONSTRAINT fk_cnp_notice FOREIGN KEY (notice_id) REFERENCES cme_facility_notices (id) ON DELETE CASCADE,
	CONSTRAINT fk_cnp_program FOREIGN KEY (program_id) REFERENCES training_programs (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ix_cnp_program ON cme_notice_programs (program_id);

-- ─── G8, G9: công khai kế hoạch, hình thức tổ chức, điểm danh trực tuyến ───
ALTER TABLE courses
	ADD COLUMN IF NOT EXISTS delivery_mode varchar(10),
	ADD COLUMN IF NOT EXISTS plan_published_at timestamptz(3),
	ADD COLUMN IF NOT EXISTS plan_published_by varchar(20);
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_courses_delivery_mode') THEN
		ALTER TABLE courses ADD CONSTRAINT chk_courses_delivery_mode
			CHECK (delivery_mode IS NULL OR delivery_mode IN ('in_person', 'blended'));
	END IF;
END $$;
COMMENT ON COLUMN courses.delivery_mode IS
	'Hình thức tổ chức khóa ngắn hạn: in_person = trực tiếp, blended = trực tiếp kết hợp trực tuyến (TT 32 Điều 4)';

-- ci:da-kiem-du-lieu: CHECK mới chỉ nới rộng tập giá trị cũ (thêm online), mọi dòng đang hợp lệ vẫn hợp lệ
ALTER TABLE attendance DROP CONSTRAINT IF EXISTS chk_attendance_method;
ALTER TABLE attendance ADD CONSTRAINT chk_attendance_method
	CHECK (method IN ('qr', 'manual', 'device', 'online'));

-- ─── G12: giấy Phụ lục II cho bản ghi CME thủ công ─────────────────────────
ALTER TABLE cme_records
	ADD COLUMN IF NOT EXISTS cert_no varchar(30),
	ADD COLUMN IF NOT EXISTS cert_issued_date date,
	ADD COLUMN IF NOT EXISTS cert_issued_by varchar(20),
	-- Thu hồi giấy: giữ số (không cấp lại số đã dùng), ghi người + lý do (Điều 9 khoản 4)
	ADD COLUMN IF NOT EXISTS cert_revoked_at timestamptz(6),
	ADD COLUMN IF NOT EXISTS cert_revoked_by varchar(20),
	ADD COLUMN IF NOT EXISTS cert_revoke_reason varchar(500),
	ADD COLUMN IF NOT EXISTS organizer varchar(255);
CREATE UNIQUE INDEX IF NOT EXISTS uq_cme_records_cert_no
	ON cme_records (cert_no) WHERE cert_no IS NOT NULL;

-- Dòng CME đã in giấy (còn hiệu lực) không được sửa nội dung in trên giấy / xóa / đổi trạng thái
-- duyệt: phải thu hồi giấy trước (giữ số, ghi lý do). Mã lỗi RMS02 (utils/dbErrors.isCmeCertLocked).
CREATE OR REPLACE FUNCTION rms_guard_cme_record_cert() RETURNS trigger
	LANGUAGE plpgsql AS $$
BEGIN
	IF OLD.cert_no IS NULL OR OLD.cert_revoked_at IS NOT NULL THEN
		RETURN COALESCE(NEW, OLD);
	END IF;
	IF TG_OP = 'DELETE'
		OR NEW.cert_no IS DISTINCT FROM OLD.cert_no
		OR NEW.cert_issued_date IS DISTINCT FROM OLD.cert_issued_date
		OR NEW.user_id IS DISTINCT FROM OLD.user_id
		OR NEW.title IS DISTINCT FROM OLD.title
		OR NEW.category_id IS DISTINCT FROM OLD.category_id
		OR NEW.activity_date IS DISTINCT FROM OLD.activity_date
		OR NEW.end_date IS DISTINCT FROM OLD.end_date
		OR NEW.credits IS DISTINCT FROM OLD.credits
		OR NEW.quantity IS DISTINCT FROM OLD.quantity
		OR NEW.organizer IS DISTINCT FROM OLD.organizer
		OR NEW.approval_status IS DISTINCT FROM OLD.approval_status THEN
		RAISE EXCEPTION 'Ghi nhận CME đã cấp giấy chứng nhận số %', OLD.cert_no
			USING ERRCODE = 'RMS02';
	END IF;
	RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_cme_records_cert_guard ON cme_records;
CREATE TRIGGER trg_cme_records_cert_guard
	BEFORE UPDATE OR DELETE ON cme_records
	FOR EACH ROW EXECUTE FUNCTION rms_guard_cme_record_cert();

CREATE TABLE IF NOT EXISTS cme_cert_register (
	year       integer NOT NULL,
	last_seq   integer DEFAULT 0 NOT NULL,
	updated_at timestamptz(6) NOT NULL DEFAULT now(),
	updated_by varchar(20),
	CONSTRAINT cme_cert_register_pkey PRIMARY KEY (year)
);
COMMENT ON TABLE cme_cert_register IS 'Dãy số giấy chứng nhận CME cấp từ bản ghi thủ công (GCN<năm><số>)';

-- Giấy GCN đã thu hồi — bản lưu độc lập với cme_records: dòng CME sau khi thu hồi sửa / xóa /
-- cấp giấy mới (số mới) được mà số cũ vẫn còn trong sổ toàn viện (Điều 9 khoản 4).
CREATE TABLE IF NOT EXISTS cme_record_cert_revocations (
	id               bigint GENERATED ALWAYS AS IDENTITY,
	record_id        varchar(20),
	user_id          varchar(20),
	cert_no          varchar(30) NOT NULL,
	cert_issued_date date,
	title            varchar(500) COLLATE "vi-VN-x-icu",
	credits          numeric(6,2),
	reason           varchar(500),
	revoked_at       timestamptz(3) NOT NULL DEFAULT now(),
	revoked_by       varchar(20),
	CONSTRAINT cme_record_cert_revocations_pkey PRIMARY KEY (id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_cme_record_cert_revocations_no
	ON cme_record_cert_revocations (cert_no);
COMMENT ON TABLE cme_record_cert_revocations IS
	'Giấy chứng nhận CME (ghi nhận độc lập) đã thu hồi — giữ số trong sổ cấp giấy toàn viện';

-- G3: mọi đường làm mất số CME đã cấp (thu hồi, sửa tay, xóa người tham dự, xóa hội nghị)
-- đều ghi vào seminar_cme_revocations. Lý do: set_config('app.cme_revoke_reason', ..., true)
-- trong transaction, không có thì ghi lý do mặc định theo thao tác.
CREATE OR REPLACE FUNCTION rms_log_seminar_cme_revocation() RETURNS trigger
	LANGUAGE plpgsql AS $$
DECLARE
	why text := nullif(current_setting('app.cme_revoke_reason', true), '');
BEGIN
	IF OLD.cme_seq IS NULL OR OLD.cme_year IS NULL THEN
		RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
	END IF;
	IF TG_OP = 'UPDATE' AND NEW.cme_seq IS NOT DISTINCT FROM OLD.cme_seq
	   AND NEW.cme_year IS NOT DISTINCT FROM OLD.cme_year THEN
		RETURN NEW;
	END IF;
	INSERT INTO seminar_cme_revocations (participant_id, seminar_id, cme_year, cme_seq, full_name,
		dob, organization, participation_type, cme_credits, cme_issued_date, reason, revoked_by)
	VALUES (OLD.id, OLD.seminar_id, OLD.cme_year, OLD.cme_seq, OLD.full_name, OLD.dob,
		OLD.organization, OLD.participation_type, OLD.cme_credits, OLD.cme_issued_date,
		left(coalesce(why, CASE WHEN TG_OP = 'DELETE' THEN 'Xóa người tham dự đã có số CME'
		                       ELSE 'Thu hồi / đổi số CME' END), 500),
		nullif(current_setting('app.current_user_id', true), '')::varchar(20))
	ON CONFLICT (cme_year, cme_seq) DO NOTHING;
	RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

DROP TRIGGER IF EXISTS trg_seminar_participants_cme_revocation ON seminar_participants;
CREATE TRIGGER trg_seminar_participants_cme_revocation
	BEFORE UPDATE OF cme_seq, cme_year OR DELETE ON seminar_participants
	FOR EACH ROW EXECUTE FUNCTION rms_log_seminar_cme_revocation();
