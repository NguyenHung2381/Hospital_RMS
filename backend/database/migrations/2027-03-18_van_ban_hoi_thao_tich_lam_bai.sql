/* ============================================================================
 * 2027-03-18_van_ban_hoi_thao_tich_lam_bai
 * ----------------------------------------------------------------------------
 *   Chi tiết hội thảo / hội nghị (modules/seminars):
 *
 *   seminar_documents        Văn bản liên quan của 1 sự kiện (quyết định, kế hoạch, công văn…):
 *                            số văn bản, trích yếu, ngày ban hành, 1 file đính kèm
 *                            (training_files, entity_type seminar_document). Xoá sự kiện ⇒
 *                            xoá theo (file do seminarService.remove gỡ).
 *
 *   seminar_participants
 *     test_done_at / _by     Ban tổ chức tích "Đã làm bài kiểm tra" (làm bài trên giấy…) — như
 *                            điểm danh tay. Chỉ để theo dõi, KHÔNG thay bài nộp trực tuyến trong
 *                            điều kiện cấp CME (seminarCmeService.CME_ELIGIBLE_SQL).
 *
 *   Image cũ không đọc bảng / cột mới ⇒ hoàn tác ứng dụng không cần rollback.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

CREATE TABLE IF NOT EXISTS seminar_documents (
	id varchar(20) NOT NULL,
	seminar_id varchar(20) NOT NULL,
	doc_no varchar(100) NOT NULL,
	title varchar(500) COLLATE "vi-VN-x-icu",
	issue_date date,
	file_id varchar(20),
	created_at timestamptz DEFAULT now() NOT NULL,
	created_by varchar(20),
	updated_at timestamptz,
	updated_by varchar(20),
	CONSTRAINT seminar_documents_pkey PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS ix_seminar_documents_seminar ON seminar_documents (seminar_id, issue_date);
CREATE INDEX IF NOT EXISTS ix_seminar_documents_file ON seminar_documents (file_id);
ALTER TABLE seminar_documents DROP CONSTRAINT IF EXISTS fk_seminar_documents_seminar;
ALTER TABLE seminar_documents ADD CONSTRAINT fk_seminar_documents_seminar
	FOREIGN KEY (seminar_id) REFERENCES seminars (id) ON DELETE CASCADE;
ALTER TABLE seminar_documents DROP CONSTRAINT IF EXISTS fk_seminar_documents_file;
ALTER TABLE seminar_documents ADD CONSTRAINT fk_seminar_documents_file
	FOREIGN KEY (file_id) REFERENCES training_files (id);

COMMENT ON TABLE seminar_documents IS 'Văn bản liên quan của hội thảo / hội nghị / tập huấn';
COMMENT ON COLUMN seminar_documents.doc_no IS 'Số văn bản (vd 123/QĐ-BV)';
COMMENT ON COLUMN seminar_documents.title IS 'Trích yếu / tên văn bản';
COMMENT ON COLUMN seminar_documents.issue_date IS 'Ngày ban hành';
COMMENT ON COLUMN seminar_documents.file_id IS 'File văn bản (training_files, entity_type seminar_document)';

ALTER TABLE seminar_participants ADD COLUMN IF NOT EXISTS test_done_at timestamptz;
ALTER TABLE seminar_participants ADD COLUMN IF NOT EXISTS test_done_by varchar(20);
COMMENT ON COLUMN seminar_participants.test_done_at IS
	'Ban tổ chức tích "Đã làm bài kiểm tra" (theo dõi; không thay bài nộp trực tuyến khi xét CME)';
COMMENT ON COLUMN seminar_participants.test_done_by IS 'Người tích "Đã làm bài kiểm tra"';
