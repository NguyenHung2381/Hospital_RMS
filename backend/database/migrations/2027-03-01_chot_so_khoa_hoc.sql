/* ============================================================================
 * 2027-03-01_chot_so_khoa_hoc
 * ----------------------------------------------------------------------------
 *   Chốt sổ khoá học (kế hoạch CSDL 2027–2030, mục 4.3 / giai đoạn 4): khoá đã kết thúc
 *   (đã qua ngày kết thúc, không hủy — display_status 'completed') được chốt sổ ⇒ điểm danh
 *   và điểm của khoá đóng băng, dữ liệu nhiều năm ổn định, báo cáo năm tính sẵn được.
 *
 *   courses.closed_at / closed_by   mốc chốt sổ (NULL = chưa chốt). CHECK: khoá chốt không hủy,
 *                                   không mở liên tục, end_date trước ngày chốt — đang chốt thì
 *                                   không hủy khoá / dời ngày kết thúc được.
 *   course_closing_log              nhật ký chốt / mở lại (ai, lúc nào, lý do).
 *   trigger trg_*_course_closed     chặn INSERT / UPDATE / DELETE attendance và grades của
 *                                   khoá đã chốt — mọi đường ghi (màn hình, nhập Excel, máy
 *                                   chấm công, xoá ghi danh kéo theo) đều dừng ở đây. Lỗi
 *                                   SQLSTATE RMS01 ⇒ API trả 409 (middlewares/errorHandler.js).
 *                                   Việc cần thiết thì mở lại sổ (quyền courses:reopen).
 *                                   Script quản trị bỏ qua được: SET LOCAL rms.course_closed_override = 'on'.
 *
 *   Hoàn tác (database/rollback/ cùng tên): bỏ trigger + CHECK để image cũ (không biết chốt
 *   sổ) ghi được; giữ cột và nhật ký.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

ALTER TABLE courses
	ADD COLUMN IF NOT EXISTS closed_at timestamptz(3),
	ADD COLUMN IF NOT EXISTS closed_by varchar(20);

-- Chạy lại sau khi hoàn tác (image cũ có thể đã hủy / dời ngày khoá đang chốt): bỏ mốc chốt sai
UPDATE courses SET closed_at = NULL, closed_by = NULL
WHERE closed_at IS NOT NULL
  AND NOT (status <> 'cancelled' AND NOT is_rolling AND end_date IS NOT NULL
           AND end_date < (closed_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date);

-- courses.status chỉ còn lưu 'draft' / 'cancelled'; "Hoàn thành" suy từ ngày (display_status) ⇒
-- khoá chốt phải: không hủy, không mở liên tục, ngày kết thúc trước ngày chốt (giờ VN).
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_courses_closed_completed') THEN
		ALTER TABLE courses ADD CONSTRAINT chk_courses_closed_completed
			CHECK (closed_at IS NULL
			       OR (status <> 'cancelled' AND NOT is_rolling AND end_date IS NOT NULL
			           AND end_date < (closed_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date));
	END IF;
END $$;

CREATE TABLE IF NOT EXISTS course_closing_log (
	id         bigint GENERATED ALWAYS AS IDENTITY,
	course_id  varchar(20) NOT NULL,
	action     varchar(10) NOT NULL,
	reason     varchar(500),
	actor_id   varchar(20),
	created_at timestamptz(3) NOT NULL DEFAULT now(),
	CONSTRAINT course_closing_log_pkey PRIMARY KEY (id),
	CONSTRAINT chk_course_closing_log_action CHECK (action IN ('close', 'reopen')),
	CONSTRAINT fk_course_closing_log_course FOREIGN KEY (course_id)
		REFERENCES courses (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ix_course_closing_log_course
	ON course_closing_log (course_id, created_at DESC);

-- Khoá học của lượt ghi danh đã chốt sổ ⇒ dừng (trừ khi script quản trị bật override)
CREATE OR REPLACE FUNCTION rms_assert_course_open() RETURNS trigger
	LANGUAGE plpgsql AS $$
DECLARE
	enr text := CASE WHEN TG_OP = 'DELETE' THEN OLD.enrollment_id ELSE NEW.enrollment_id END;
	closed timestamptz;
BEGIN
	IF coalesce(current_setting('rms.course_closed_override', true), '') = 'on' THEN
		RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
	END IF;
	SELECT c.closed_at INTO closed
	FROM course_enrollments e JOIN courses c ON c.id = e.course_id
	WHERE e.id = enr;
	IF closed IS NULL AND TG_OP = 'UPDATE' AND OLD.enrollment_id IS DISTINCT FROM NEW.enrollment_id THEN
		SELECT c.closed_at INTO closed
		FROM course_enrollments e JOIN courses c ON c.id = e.course_id
		WHERE e.id = OLD.enrollment_id;
	END IF;
	IF closed IS NOT NULL THEN
		RAISE EXCEPTION 'Khóa học đã chốt sổ — mở lại sổ trước khi sửa % (lượt ghi danh %)',
			TG_TABLE_NAME, enr
			USING ERRCODE = 'RMS01';
	END IF;
	RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

DROP TRIGGER IF EXISTS trg_attendance_course_closed ON attendance;
CREATE TRIGGER trg_attendance_course_closed
	BEFORE INSERT OR UPDATE OR DELETE ON attendance
	FOR EACH ROW EXECUTE FUNCTION rms_assert_course_open();

DROP TRIGGER IF EXISTS trg_grades_course_closed ON grades;
CREATE TRIGGER trg_grades_course_closed
	BEFORE INSERT OR UPDATE OR DELETE ON grades
	FOR EACH ROW EXECUTE FUNCTION rms_assert_course_open();

-- Xoá / chuyển lượt ghi danh của khoá đã chốt: điểm danh, điểm đi theo (ON DELETE CASCADE chạy
-- sau khi dòng ghi danh đã xoá nên trigger trên attendance / grades không tra ra khoá) ⇒ chặn ở đây.
CREATE OR REPLACE FUNCTION rms_assert_enrollment_course_open() RETURNS trigger
	LANGUAGE plpgsql AS $$
BEGIN
	IF coalesce(current_setting('rms.course_closed_override', true), '') = 'on'
	   OR (TG_OP = 'UPDATE' AND OLD.course_id IS NOT DISTINCT FROM NEW.course_id) THEN
		RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
	END IF;
	IF EXISTS (SELECT 1 FROM courses c WHERE c.closed_at IS NOT NULL
	           AND c.id IN (OLD.course_id, CASE WHEN TG_OP = 'UPDATE' THEN NEW.course_id END)) THEN
		RAISE EXCEPTION 'Khóa học đã chốt sổ — mở lại sổ trước khi xoá / chuyển lượt ghi danh %', OLD.id
			USING ERRCODE = 'RMS01';
	END IF;
	RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

DROP TRIGGER IF EXISTS trg_course_enrollments_course_closed ON course_enrollments;
CREATE TRIGGER trg_course_enrollments_course_closed
	BEFORE UPDATE OF course_id OR DELETE ON course_enrollments
	FOR EACH ROW EXECUTE FUNCTION rms_assert_enrollment_course_open();

-- Xoá khoá đã chốt (kéo theo ghi danh, điểm danh, điểm) ⇒ chặn
CREATE OR REPLACE FUNCTION rms_assert_course_not_closed_delete() RETURNS trigger
	LANGUAGE plpgsql AS $$
BEGIN
	IF OLD.closed_at IS NOT NULL
	   AND coalesce(current_setting('rms.course_closed_override', true), '') <> 'on' THEN
		RAISE EXCEPTION 'Khóa học % đã chốt sổ — mở lại sổ trước khi xoá', OLD.id
			USING ERRCODE = 'RMS01';
	END IF;
	RETURN OLD;
END $$;

DROP TRIGGER IF EXISTS trg_courses_closed_delete ON courses;
CREATE TRIGGER trg_courses_closed_delete
	BEFORE DELETE ON courses
	FOR EACH ROW EXECUTE FUNCTION rms_assert_course_not_closed_delete();
