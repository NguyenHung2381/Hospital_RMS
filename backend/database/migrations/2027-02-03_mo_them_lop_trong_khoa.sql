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
