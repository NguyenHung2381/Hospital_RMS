/* ============================================================================
 * 2027-02-12_sinh_hoat_khoa_hoc
 * ----------------------------------------------------------------------------
 *   seminars.event_type  thêm 'sci_activity' = Sinh hoạt khoa học (buổi sinh hoạt khoa học
 *                        của khoa / bệnh viện) — 1 hình thức trong mục Hội thảo & hội nghị.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

-- ci:da-kiem-du-lieu: CHECK mới chỉ nới rộng tập giá trị cũ (thêm sci_activity), mọi dòng đang hợp lệ vẫn hợp lệ
ALTER TABLE seminars DROP CONSTRAINT IF EXISTS chk_seminars_event_type;
ALTER TABLE seminars ADD CONSTRAINT chk_seminars_event_type
	CHECK (event_type IN ('other', 'training', 'sci_conference', 'intl_seminar', 'sci_seminar', 'conference', 'sci_activity'));
