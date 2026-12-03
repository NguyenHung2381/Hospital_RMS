/* ============================================================================
 * 2027-02-18_hoi_dong_dao_duc
 * ----------------------------------------------------------------------------
 *   Cổng theo dõi Hội đồng Đạo đức (trang /admin/hoi-dong-dao-duc, module ethics):
 *
 *   ethics_decisions     Danh mục Quyết định Hội đồng: số QĐ, tên QĐ, ngày cấp, file QĐ.
 *   ethics_certificates  Danh mục Giấy chứng nhận: ngày họp hội đồng, biên bản (ngày, tên,
 *                        file), số giấy chứng nhận, nội dung đề tài được chứng nhận, file
 *                        giấy chứng nhận. topic_id = liên kết TÙY CHỌN tới đề tài trong hệ
 *                        thống (đề tài ngoài viện / chưa có trên hệ thống thì để trống).
 *
 *   File đính kèm lưu ở training_files (entity_type ethics_decision / ethics_minutes /
 *   ethics_certificate, entity_id = id bản ghi) giống minh chứng CME. Trùng số QĐ / số
 *   giấy chứng nhận trong cùng năm do service chặn (số văn bản đánh lại từ đầu mỗi năm
 *   nên không đặt UNIQUE ở DB).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

CREATE TABLE IF NOT EXISTS ethics_decisions (
	id varchar(20) NOT NULL,
	decision_no varchar(100) NOT NULL,
	title varchar(500) COLLATE "vi-VN-x-icu" NOT NULL,
	issue_date date,
	file_id varchar(20),
	note varchar(1000),
	created_at timestamp(3) DEFAULT LOCALTIMESTAMP NOT NULL,
	created_by varchar(20),
	updated_at timestamp(6),
	updated_by varchar(20),
	CONSTRAINT ethics_decisions_pkey PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS ix_ethics_decisions_issue_date ON ethics_decisions (issue_date);
CREATE INDEX IF NOT EXISTS ix_ethics_decisions_file ON ethics_decisions (file_id);
ALTER TABLE ethics_decisions DROP CONSTRAINT IF EXISTS fk_ethdec_file;
ALTER TABLE ethics_decisions ADD CONSTRAINT fk_ethdec_file
	FOREIGN KEY (file_id) REFERENCES training_files (id);
COMMENT ON TABLE ethics_decisions IS 'Danh mục Quyết định Hội đồng Đạo đức';
COMMENT ON COLUMN ethics_decisions.decision_no IS 'Số quyết định';
COMMENT ON COLUMN ethics_decisions.title IS 'Tên quyết định';
COMMENT ON COLUMN ethics_decisions.issue_date IS 'Ngày cấp';
COMMENT ON COLUMN ethics_decisions.file_id IS 'File quyết định (training_files, entity_type ethics_decision)';

CREATE TABLE IF NOT EXISTS ethics_certificates (
	id varchar(20) NOT NULL,
	meeting_date date,
	minutes_date date,
	minutes_title varchar(500) COLLATE "vi-VN-x-icu",
	minutes_file_id varchar(20),
	certificate_no varchar(100),
	topic_content text COLLATE "vi-VN-x-icu" NOT NULL,
	topic_id varchar(15),
	certificate_file_id varchar(20),
	note varchar(1000),
	created_at timestamp(3) DEFAULT LOCALTIMESTAMP NOT NULL,
	created_by varchar(20),
	updated_at timestamp(6),
	updated_by varchar(20),
	CONSTRAINT ethics_certificates_pkey PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS ix_ethics_certificates_meeting_date ON ethics_certificates (meeting_date);
CREATE INDEX IF NOT EXISTS ix_ethics_certificates_topic ON ethics_certificates (topic_id);
CREATE INDEX IF NOT EXISTS ix_ethics_certificates_minutes_file ON ethics_certificates (minutes_file_id);
CREATE INDEX IF NOT EXISTS ix_ethics_certificates_cert_file ON ethics_certificates (certificate_file_id);
ALTER TABLE ethics_certificates DROP CONSTRAINT IF EXISTS fk_ethcert_minutes_file;
ALTER TABLE ethics_certificates ADD CONSTRAINT fk_ethcert_minutes_file
	FOREIGN KEY (minutes_file_id) REFERENCES training_files (id);
ALTER TABLE ethics_certificates DROP CONSTRAINT IF EXISTS fk_ethcert_cert_file;
ALTER TABLE ethics_certificates ADD CONSTRAINT fk_ethcert_cert_file
	FOREIGN KEY (certificate_file_id) REFERENCES training_files (id);
ALTER TABLE ethics_certificates DROP CONSTRAINT IF EXISTS fk_ethcert_topic;
ALTER TABLE ethics_certificates ADD CONSTRAINT fk_ethcert_topic
	FOREIGN KEY (topic_id) REFERENCES topics (id) ON DELETE SET NULL;
COMMENT ON TABLE ethics_certificates IS 'Danh mục Giấy chứng nhận Hội đồng Đạo đức';
COMMENT ON COLUMN ethics_certificates.meeting_date IS 'Ngày họp hội đồng';
COMMENT ON COLUMN ethics_certificates.minutes_date IS 'Ngày biên bản';
COMMENT ON COLUMN ethics_certificates.minutes_title IS 'Tên biên bản';
COMMENT ON COLUMN ethics_certificates.minutes_file_id IS 'File biên bản (training_files, entity_type ethics_minutes)';
COMMENT ON COLUMN ethics_certificates.certificate_no IS 'Số giấy chứng nhận';
COMMENT ON COLUMN ethics_certificates.topic_content IS 'Nội dung đề tài được chứng nhận';
COMMENT ON COLUMN ethics_certificates.topic_id IS 'Đề tài trong hệ thống (tùy chọn)';
COMMENT ON COLUMN ethics_certificates.certificate_file_id IS 'File giấy chứng nhận (training_files, entity_type ethics_certificate)';
