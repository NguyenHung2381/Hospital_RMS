/* ============================================================================
 * 2027-02-08_hoc_phi_go_khoan_bi_tu_choi
 * ----------------------------------------------------------------------------
 *   tuition_payments.hidden_at — học viên gỡ khoản nộp ĐÃ BỊ TỪ CHỐI khỏi danh sách của
 *   mình (H095).
 *
 *   Trước đây cancelMine xóa cứng cả khoản bị từ chối: mất lịch sử duyệt (lý do từ chối,
 *   người duyệt, chứng từ). Nay khoản bị từ chối chỉ được ẩn ở cổng học viên; phòng Đào tạo
 *   vẫn thấy. Khoản còn chờ duyệt vẫn rút lại (xóa) như cũ.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE tuition_payments ADD COLUMN IF NOT EXISTS hidden_at timestamp(3);

COMMENT ON COLUMN tuition_payments.hidden_at IS
	'Học viên đã gỡ khoản bị từ chối khỏi danh sách của mình (chỉ áp cho status = rejected)';
