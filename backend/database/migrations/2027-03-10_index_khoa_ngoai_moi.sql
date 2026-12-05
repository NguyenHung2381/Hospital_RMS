/* ============================================================================
 * 2027-03-10_index_khoa_ngoai_moi
 * ----------------------------------------------------------------------------
 *   Index cho các khoá ngoại thêm ở 2027-03-07 (kiểm tra schemaHealth: FK mới phải có index —
 *   xoá / đổi dòng cha khỏi quét cả bảng con). Cột phần lớn NULL ⇒ index partial.
 *
 *   registration_data_requests.handled_by    → users
 *   seminars.professional_field_id           → professional_fields
 *   training_programs.needs_survey_id        → surveys
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

CREATE INDEX IF NOT EXISTS ix_regdatareq_handled_by
	ON registration_data_requests (handled_by) WHERE handled_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_seminars_professional_field
	ON seminars (professional_field_id) WHERE professional_field_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_trprog_needs_survey
	ON training_programs (needs_survey_id) WHERE needs_survey_id IS NOT NULL;
