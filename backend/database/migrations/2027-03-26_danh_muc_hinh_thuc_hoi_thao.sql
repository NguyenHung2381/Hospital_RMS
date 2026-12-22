/* ============================================================================
 * 2027-03-26_danh_muc_hinh_thuc_hoi_thao
 * ----------------------------------------------------------------------------
 *   seminar_event_types   Danh mục hình thức hội thảo / hội nghị, sửa được ở Danh mục đào tạo
 *                         (trước đây viết cứng trong code + CHECK của seminars.event_type).
 *
 *   id giữ đúng 7 mã cũ ⇒ seminars.event_type và cấu hình SEMINAR_CHECKIN_BY_TYPE không đổi.
 *   'training' và 'other' code dựa vào — ứng dụng chặn xoá (catalog/seminarEventTypeService.js).
 *
 *   Image cũ vẫn chạy được: 7 mã cũ còn nguyên ⇒ hoàn tác ứng dụng không cần rollback.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

CREATE TABLE IF NOT EXISTS seminar_event_types (
	id varchar(30) NOT NULL,
	name varchar(500) COLLATE "vi-VN-x-icu" NOT NULL,
	description text,
	created_at timestamptz DEFAULT now() NOT NULL,
	created_by varchar(20),
	updated_at timestamptz,
	updated_by varchar(20),
	CONSTRAINT seminar_event_types_pkey PRIMARY KEY (id)
);
COMMENT ON TABLE seminar_event_types IS 'Danh mục hình thức hội thảo / hội nghị (seminars.event_type)';

-- Danh mục xếp theo created_at giảm dần ⇒ lùi dần từng mili giây để giữ thứ tự cũ ("Khác" cuối)
INSERT INTO seminar_event_types (id, name, created_at)
SELECT v.id, v.name, now() - v.ord * interval '1 millisecond'
FROM (VALUES
	(1, 'conference', 'Hội nghị'),
	(2, 'sci_seminar', 'Hội thảo khoa học'),
	(3, 'intl_seminar', 'Hội thảo quốc tế'),
	(4, 'sci_conference', 'Hội nghị khoa học'),
	(5, 'sci_activity', 'Sinh hoạt khoa học'),
	(6, 'training', 'Tập huấn'),
	(7, 'other', 'Khác')
) AS v (ord, id, name)
ON CONFLICT (id) DO NOTHING;

-- ci:da-kiem-du-lieu: CHECK cũ chỉ cho đúng 7 mã vừa nạp, nên mọi dòng seminars đều có mã trong danh mục
ALTER TABLE seminars DROP CONSTRAINT IF EXISTS fk_seminars_event_type;
ALTER TABLE seminars ADD CONSTRAINT fk_seminars_event_type
	FOREIGN KEY (event_type) REFERENCES seminar_event_types (id);
ALTER TABLE seminars DROP CONSTRAINT IF EXISTS chk_seminars_event_type;
