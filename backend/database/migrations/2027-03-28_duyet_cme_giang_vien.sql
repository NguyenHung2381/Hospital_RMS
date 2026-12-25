/* ============================================================================
 * 2027-03-28_duyet_cme_giang_vien
 * ----------------------------------------------------------------------------
 *   course_lecturer_cme_approvals   Số CME giảng viên đã được người quản lý CME duyệt cho từng
 *                                   khóa — duyệt ngay khi xếp lịch học, trước khi dạy.
 *
 *   Duyệt là ghi luôn dòng cme_records đã duyệt. Khi khóa điểm tính lại theo số tiết thực dạy:
 *   bằng `hours` thì giữ số đã duyệt, khác thì chờ duyệt lại (courses/lecturerCmeApprovalStore.js).
 *
 *   Chỉ thêm bảng ⇒ không cần bản hoàn tác (image cũ bỏ qua bảng mới).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

CREATE TABLE IF NOT EXISTS course_lecturer_cme_approvals (
	course_id varchar(20) NOT NULL,
	user_id varchar(20) NOT NULL,
	hours numeric(8, 2) NOT NULL,
	credits numeric(6, 2) NOT NULL,
	approved_by varchar(20) NOT NULL,
	approved_at timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT course_lecturer_cme_approvals_pkey PRIMARY KEY (course_id, user_id),
	CONSTRAINT fk_lec_cme_approval_course FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE CASCADE,
	CONSTRAINT fk_lec_cme_approval_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
	CONSTRAINT chk_lec_cme_approval_credits CHECK (credits > 0)
);
CREATE INDEX IF NOT EXISTS ix_lec_cme_approval_user ON course_lecturer_cme_approvals (user_id);
COMMENT ON TABLE course_lecturer_cme_approvals IS 'Số CME giảng viên đã duyệt theo khóa (duyệt khi xếp lịch, đối chiếu lại khi khóa điểm)';
COMMENT ON COLUMN course_lecturer_cme_approvals.hours IS 'Số tiết lúc duyệt; số tiết thực dạy khác số này thì phải duyệt lại';
