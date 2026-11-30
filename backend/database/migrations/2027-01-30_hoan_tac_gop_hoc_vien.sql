/* ============================================================================
 * 2027-01-30_hoan_tac_gop_hoc_vien
 * ----------------------------------------------------------------------------
 *   Hoàn tác gộp học viên (training/trainees/traineeMergeUndoService.js): một lần gộp =
 *   các dòng trainee_merge_log cùng kept_id + merged_at (cùng transaction). Hoàn tác mở lại
 *   hồ sơ bị gộp, trả hồ sơ giữ lại về thông tin trước khi gộp và chuyển ngược các dòng
 *   đã ghi trong moved_json; đánh dấu undone_at / undone_by — giữ dòng nhật ký để tra lại.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE trainee_merge_log ADD COLUMN IF NOT EXISTS undone_at timestamp(3);
ALTER TABLE trainee_merge_log ADD COLUMN IF NOT EXISTS undone_by varchar(20);
COMMENT ON COLUMN trainee_merge_log.undone_at IS 'Đã hoàn tác lần gộp này lúc (NULL = còn hiệu lực)';

CREATE INDEX IF NOT EXISTS ix_trainee_merge_log_at ON trainee_merge_log (merged_at DESC);
