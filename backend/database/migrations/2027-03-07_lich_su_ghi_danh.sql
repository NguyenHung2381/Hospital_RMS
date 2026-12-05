/* ============================================================================
 * 2027-03-07_lich_su_ghi_danh
 * ----------------------------------------------------------------------------
 *   Tab Học viên của khóa (đợt 3):
 *
 *   course_enrollments.withdrawn_at  mốc HỦY DUYỆT (đã duyệt rồi chuyển sang 'rejected').
 *                                    Trạng thái vẫn là 'rejected' (không chiếm chỗ, mọi luồng
 *                                    cũ giữ nguyên) — cột này chỉ để phân biệt "Hủy duyệt"
 *                                    với "Từ chối" ngay từ đầu. Đổi trạng thái khác ⇒ NULL.
 *                                    Dòng hủy duyệt trước bản này không phân biệt được (NULL).
 *   course_enrollment_events         lịch sử 1 lượt ghi danh: duyệt / từ chối / hủy duyệt,
 *                                    đổi tiến độ, đổi chương trình, chuyển lớp / khóa, gửi
 *                                    thông báo, nhắc nộp hồ sơ. Ghi SAU khi thao tác chính
 *                                    đã commit (enrollmentEventService.record) — ghi lỗi chỉ
 *                                    log, không làm hỏng thao tác. Lượt "đăng ký" không lưu
 *                                    ở đây: suy từ registered_at / created_by.
 *
 *   Chỉ thêm cột / bảng ⇒ không cần bản hoàn tác (image cũ bỏ qua).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

ALTER TABLE course_enrollments
	ADD COLUMN IF NOT EXISTS withdrawn_at timestamptz(3);

CREATE TABLE IF NOT EXISTS course_enrollment_events (
	id            bigint GENERATED ALWAYS AS IDENTITY,
	enrollment_id varchar(20) NOT NULL,
	kind          varchar(20) NOT NULL,
	from_value    varchar(100),
	to_value      varchar(100),
	note          varchar(1000),
	actor_id      varchar(20),
	created_at    timestamptz(3) NOT NULL DEFAULT now(),
	CONSTRAINT course_enrollment_events_pkey PRIMARY KEY (id),
	CONSTRAINT chk_course_enrollment_events_kind
		CHECK (kind IN ('decide', 'progress', 'program', 'class', 'transfer', 'notify', 'remind')),
	CONSTRAINT fk_course_enrollment_events_enrollment FOREIGN KEY (enrollment_id)
		REFERENCES course_enrollments (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ix_course_enrollment_events_enrollment
	ON course_enrollment_events (enrollment_id, id);
