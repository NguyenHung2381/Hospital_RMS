/* ============================================================================
 * 2027-02-06_duyet_khach_qr_chung_hoi_nghi
 * ----------------------------------------------------------------------------
 *   seminar_participants
 *     guest_approved_at   Ban tổ chức đã duyệt người "khách" — dòng hệ thống tự thêm khi làm
 *     guest_approved_by   bài qua QR chung mà không khớp ai trong danh sách đăng ký
 *                         (joined_via_test). Khách chưa được duyệt thì KHÔNG đủ điều kiện cấp
 *                         CME dù đã điểm danh và đạt bài (seminarCmeService.CME_ELIGIBLE_SQL).
 *                         Dòng không phải khách để NULL, không dùng tới.
 *
 * Khách đã có từ trước vẫn chưa được duyệt (BTC duyệt lại); số CME đã cấp giữ nguyên.
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE seminar_participants ADD COLUMN IF NOT EXISTS guest_approved_at timestamp(3);
ALTER TABLE seminar_participants ADD COLUMN IF NOT EXISTS guest_approved_by varchar(20);
COMMENT ON COLUMN seminar_participants.guest_approved_at IS
	'Giờ (UTC) ban tổ chức duyệt khách tự thêm qua QR chung (joined_via_test) — chưa duyệt thì chưa được cấp CME';
COMMENT ON COLUMN seminar_participants.guest_approved_by IS 'Người duyệt khách (users.id)';
