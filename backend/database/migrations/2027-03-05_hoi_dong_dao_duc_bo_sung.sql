/* ============================================================================
 * 2027-03-05_hoi_dong_dao_duc_bo_sung
 * ----------------------------------------------------------------------------
 *   Bổ sung cổng Hội đồng Đạo đức (2027-02-18_hoi_dong_dao_duc):
 *
 *   ethics_invitations   Thư mời họp Hội đồng: ngày + giờ họp, số thư mời, nội dung họp,
 *                        địa điểm họp, file thư mời (tùy chọn).
 *   ethics_procedures    Quy trình Hội đồng Đạo đức: mã số, tên, số phiên bản, ngày ban
 *                        hành, file quy trình. Một mã có nhiều phiên bản — service chặn
 *                        trùng (mã, phiên bản).
 *   ethics_certificates  + topic_code (Mã đề tài — thay cột "Ngày biên bản" trên giao diện)
 *                        + research_file_id (file Hồ sơ nghiên cứu).
 *                        minutes_date thôi dùng; giữ cột để không mất dữ liệu đã nhập, và
 *                        chép sang meeting_date nếu dòng đó chưa có ngày họp (biên bản lập
 *                        ngay buổi họp) để năm lọc / sắp xếp không đổi.
 *
 *   File đính kèm lưu ở training_files (entity_type ethics_invitation / ethics_procedure /
 *   ethics_research, entity_id = id bản ghi).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

CREATE TABLE IF NOT EXISTS ethics_invitations (
	id varchar(20) NOT NULL,
	meeting_date date NOT NULL,
	meeting_time varchar(5),
	invitation_no varchar(100),
	content text COLLATE "vi-VN-x-icu" NOT NULL,
	location varchar(500) COLLATE "vi-VN-x-icu",
	file_id varchar(20),
	note varchar(1000),
	created_at timestamptz(3) DEFAULT now() NOT NULL,
	created_by varchar(20),
	updated_at timestamptz(6),
	updated_by varchar(20),
	CONSTRAINT ethics_invitations_pkey PRIMARY KEY (id),
	CONSTRAINT ck_ethinv_meeting_time CHECK (meeting_time IS NULL OR meeting_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);
CREATE INDEX IF NOT EXISTS ix_ethics_invitations_meeting_date ON ethics_invitations (meeting_date);
CREATE INDEX IF NOT EXISTS ix_ethics_invitations_file ON ethics_invitations (file_id);
ALTER TABLE ethics_invitations DROP CONSTRAINT IF EXISTS fk_ethinv_file;
ALTER TABLE ethics_invitations ADD CONSTRAINT fk_ethinv_file
	FOREIGN KEY (file_id) REFERENCES training_files (id);
COMMENT ON TABLE ethics_invitations IS 'Thư mời họp Hội đồng Đạo đức';
COMMENT ON COLUMN ethics_invitations.meeting_date IS 'Ngày họp';
COMMENT ON COLUMN ethics_invitations.meeting_time IS 'Giờ họp HH:MM (tùy chọn)';
COMMENT ON COLUMN ethics_invitations.invitation_no IS 'Số thư mời';
COMMENT ON COLUMN ethics_invitations.content IS 'Nội dung họp';
COMMENT ON COLUMN ethics_invitations.location IS 'Địa điểm họp';
COMMENT ON COLUMN ethics_invitations.file_id IS 'File thư mời (training_files, entity_type ethics_invitation)';

CREATE TABLE IF NOT EXISTS ethics_procedures (
	id varchar(20) NOT NULL,
	code varchar(100) NOT NULL,
	title varchar(500) COLLATE "vi-VN-x-icu" NOT NULL,
	version varchar(50),
	issue_date date,
	file_id varchar(20),
	note varchar(1000),
	created_at timestamptz(3) DEFAULT now() NOT NULL,
	created_by varchar(20),
	updated_at timestamptz(6),
	updated_by varchar(20),
	CONSTRAINT ethics_procedures_pkey PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS ix_ethics_procedures_code ON ethics_procedures (lower(btrim(code)));
CREATE INDEX IF NOT EXISTS ix_ethics_procedures_file ON ethics_procedures (file_id);
ALTER TABLE ethics_procedures DROP CONSTRAINT IF EXISTS fk_ethproc_file;
ALTER TABLE ethics_procedures ADD CONSTRAINT fk_ethproc_file
	FOREIGN KEY (file_id) REFERENCES training_files (id);
COMMENT ON TABLE ethics_procedures IS 'Quy trình Hội đồng Đạo đức';
COMMENT ON COLUMN ethics_procedures.code IS 'Mã số quy trình';
COMMENT ON COLUMN ethics_procedures.title IS 'Tên quy trình';
COMMENT ON COLUMN ethics_procedures.version IS 'Số phiên bản';
COMMENT ON COLUMN ethics_procedures.issue_date IS 'Ngày ban hành';
COMMENT ON COLUMN ethics_procedures.file_id IS 'File quy trình (training_files, entity_type ethics_procedure)';

ALTER TABLE ethics_certificates ADD COLUMN IF NOT EXISTS topic_code varchar(50);
ALTER TABLE ethics_certificates ADD COLUMN IF NOT EXISTS research_file_id varchar(20);
CREATE INDEX IF NOT EXISTS ix_ethics_certificates_research_file ON ethics_certificates (research_file_id);
ALTER TABLE ethics_certificates DROP CONSTRAINT IF EXISTS fk_ethcert_research_file;
ALTER TABLE ethics_certificates ADD CONSTRAINT fk_ethcert_research_file
	FOREIGN KEY (research_file_id) REFERENCES training_files (id);
UPDATE ethics_certificates SET meeting_date = minutes_date
WHERE meeting_date IS NULL AND minutes_date IS NOT NULL;
COMMENT ON COLUMN ethics_certificates.topic_code IS 'Mã đề tài (gõ tay, hoặc điền sẵn mã đề tài trên hệ thống khi liên kết)';
COMMENT ON COLUMN ethics_certificates.research_file_id IS 'File hồ sơ nghiên cứu (training_files, entity_type ethics_research)';
COMMENT ON COLUMN ethics_certificates.minutes_date IS 'Ngày biên bản — THÔI DÙNG từ 2027-03-05 (giữ dữ liệu cũ)';
