/* ============================================================================
 * 2027-01-28_tai_lieu_theo_chuong_trinh
 * ----------------------------------------------------------------------------
 *   Tài liệu học tập gán theo CHƯƠNG TRÌNH đào tạo thay vì theo từng bài học:
 *     - bảng mới program_documents (cùng cột với lesson_documents cũ, khóa theo program_id);
 *     - khóa học không tự tải tài liệu nữa mà lấy tài liệu của các chương trình nó áp dụng
 *       (course_programs) — xem programDocumentService.js;
 *     - chuyển tài liệu bài học cũ sang mọi chương trình đang dùng bài học đó (1 bài học gắn
 *       N chương trình → N dòng cùng trỏ 1 file; xóa ở 1 chương trình chỉ xóa file khi không
 *       còn dòng nào khác trỏ tới), rồi bỏ bảng lesson_documents. Tài liệu của bài học chưa
 *       gắn chương trình nào thì không có chỗ chuyển — không có thì mới bỏ bảng, có thì giữ
 *       nguyên bảng để xử lý tay.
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

	IF NOT EXISTS (
		SELECT 1 FROM lesson_documents d
		WHERE NOT EXISTS (SELECT 1 FROM lesson_programs lp WHERE lp.lesson_id = d.lesson_id)
	) THEN
		DROP TABLE lesson_documents;
	ELSE
		RAISE NOTICE 'lesson_documents còn tài liệu của bài học chưa gắn chương trình — giữ bảng';
	END IF;
END $$;
