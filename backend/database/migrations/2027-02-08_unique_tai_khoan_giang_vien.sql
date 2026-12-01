/* ============================================================================
 * 2027-02-08_unique_tai_khoan_giang_vien
 * ----------------------------------------------------------------------------
 *   lecturers.user_id — mỗi tài khoản chỉ gắn 1 hồ sơ giảng viên (H096).
 *
 *   lecturers.user_id là thứ trao quyền dạy / chấm (/me/teaching, PAPER_GRADER_SQL,
 *   phạm vi khóa 'assigned'): nhiều hồ sơ giảng viên cùng user_id thì tài khoản đó gộp
 *   phân công của tất cả. Code mới (lecturerService.create / update) đã từ chối liên kết
 *   trùng; index này chặn nốt hai yêu cầu cùng lúc.
 *
 *   Dữ liệu đang trùng:
 *     - Hồ sơ ĐÃ NGỪNG HOẠT ĐỘNG trùng tài khoản với hồ sơ khác: gỡ liên kết (user_id = NULL).
 *       Hồ sơ ngừng hoạt động vốn không còn quyền gì (mọi kiểm tra quyền đòi is_active), nên
 *       chỉ mất cái tên tài khoản hiển thị. Nếu cả nhóm đều ngừng hoạt động, giữ liên kết ở
 *       hồ sơ tạo sớm nhất.
 *     - Còn từ 2 hồ sơ ĐANG HOẠT ĐỘNG cùng tài khoản: KHÔNG tự chọn (gỡ nhầm là mất quyền
 *       chấm của người đang dạy) — dừng migration, liệt kê các hồ sơ để cán bộ gộp / gỡ
 *       liên kết tay ở màn Giảng viên rồi chạy lại.
 *
 *   Index thường ix_lecturers_user cùng cột ⇒ thay bằng UNIQUE partial.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

-- 1) Gỡ liên kết các hồ sơ ngừng hoạt động bị trùng tài khoản
UPDATE lecturers l
SET user_id = NULL, updated_at = LOCALTIMESTAMP
FROM (
	SELECT id,
	       ROW_NUMBER() OVER (PARTITION BY user_id
	                          ORDER BY is_active DESC, created_at, id) AS rn
	FROM lecturers
	WHERE user_id IS NOT NULL
) d
WHERE l.id = d.id AND d.rn > 1 AND l.is_active = false;

-- 2) Còn trùng (≥ 2 hồ sơ đang hoạt động) ⇒ báo lỗi rõ ràng
DO $$
DECLARE
	dup text;
BEGIN
	SELECT string_agg(format('tài khoản %s: giảng viên %s', user_id, ids), '; ')
	INTO dup
	FROM (
		SELECT user_id, string_agg(id, ', ' ORDER BY id) AS ids
		FROM lecturers
		WHERE user_id IS NOT NULL
		GROUP BY user_id
		HAVING COUNT(*) > 1
	) g;
	IF dup IS NOT NULL THEN
		RAISE EXCEPTION 'Có tài khoản gắn nhiều hồ sơ giảng viên đang hoạt động — gỡ liên kết hoặc ngừng hoạt động hồ sơ thừa rồi chạy lại migration: %', dup;
	END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_lecturers_user_id
	ON lecturers (user_id) WHERE user_id IS NOT NULL;

DROP INDEX IF EXISTS ix_lecturers_user;
