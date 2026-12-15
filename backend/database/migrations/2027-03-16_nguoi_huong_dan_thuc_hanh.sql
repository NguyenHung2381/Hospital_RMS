/* ============================================================================
 * 2027-03-16_nguoi_huong_dan_thuc_hanh
 * ----------------------------------------------------------------------------
 *   Tách người hướng dẫn thực hành (NHD) khỏi hồ sơ CCHN thành danh sách riêng — màn
 *   "Giảng viên" chia 2 tab: Người hướng dẫn thực hành | Giảng viên giảng dạy.
 *
 *   practice_mentors   1 dòng = 1 nhân sự có trong danh sách NHD đủ điều kiện (Phụ lục 1).
 *     department_id    KHOA HƯỚNG DẪN theo Phụ lục 1 — có thể khác khoa nhân sự
 *                      (users.department_id). Gợi ý / tự xếp NHD cho vòng thực hành dùng
 *                      COALESCE(department_id, users.department_id).
 *     experience_years "Số năm kinh nghiệm" của Phụ lục 1.
 *
 *   Thay cho staff_practice_licenses.mentor_eligible / experience_years (2027-02-09): dữ liệu
 *   chép sang, khoa hướng dẫn để trống (= khoa nhân sự) — nhập lại Phụ lục 1 ở tab NHD để ghi
 *   đúng khoa. Hai cột cũ GIỮ NGUYÊN cho image cũ (code mới không đọc / ghi), bỏ ở bản sau.
 *
 *   Hoàn tác (database/rollback/ cùng tên): ghi ngược danh sách về 2 cột cũ cho image cũ,
 *   giữ bảng (khoa hướng dẫn không mất). Chạy lại sau khi hoàn tác: nhận thay đổi image cũ
 *   đã ghi vào 2 cột cũ.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

CREATE TABLE IF NOT EXISTS practice_mentors (
	user_id varchar(20) NOT NULL,
	department_id varchar(20),
	experience_years smallint,
	note varchar(500),
	created_at timestamptz DEFAULT now() NOT NULL,
	created_by varchar(20),
	updated_at timestamptz,
	updated_by varchar(20),
	CONSTRAINT practice_mentors_pkey PRIMARY KEY (user_id),
	CONSTRAINT ck_practice_mentors_experience CHECK (experience_years BETWEEN 0 AND 80)
);
CREATE INDEX IF NOT EXISTS ix_practice_mentors_department ON practice_mentors (department_id);
ALTER TABLE practice_mentors DROP CONSTRAINT IF EXISTS fk_practice_mentors_user;
ALTER TABLE practice_mentors ADD CONSTRAINT fk_practice_mentors_user
	FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;
ALTER TABLE practice_mentors DROP CONSTRAINT IF EXISTS fk_practice_mentors_department;
ALTER TABLE practice_mentors ADD CONSTRAINT fk_practice_mentors_department
	FOREIGN KEY (department_id) REFERENCES departments (id) ON DELETE SET NULL;

COMMENT ON TABLE practice_mentors IS
	'Danh sách người hướng dẫn thực hành đủ điều kiện (Phụ lục 1) — tab NHD ở màn Giảng viên';
COMMENT ON COLUMN practice_mentors.department_id IS
	'Khoa hướng dẫn theo Phụ lục 1 (NULL = theo khoa nhân sự users.department_id)';
COMMENT ON COLUMN practice_mentors.experience_years IS 'Số năm kinh nghiệm (Phụ lục 1)';

-- Lần đầu: chép danh sách đang đánh dấu. Chạy lại sau khi hoàn tác: image cũ có thể đã thêm /
-- bỏ đánh dấu ⇒ đồng bộ theo 2 cột cũ (bản hoàn tác đã ghi đủ danh sách vào đó trước khi
-- image cũ chạy, nên dòng nào cột cũ báo "không" là image cũ đã bỏ).
INSERT INTO practice_mentors (user_id, department_id, experience_years, created_by)
SELECT sl.user_id, NULL, sl.experience_years, sl.updated_by
FROM staff_practice_licenses sl
WHERE sl.mentor_eligible
ON CONFLICT (user_id) DO UPDATE SET experience_years = EXCLUDED.experience_years
	WHERE practice_mentors.experience_years IS DISTINCT FROM EXCLUDED.experience_years;

DELETE FROM practice_mentors pm
USING staff_practice_licenses sl
WHERE sl.user_id = pm.user_id AND NOT sl.mentor_eligible;
