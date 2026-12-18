-- Kiểm tra trước khi mở trang /dang-ky-thuc-hanh và cấp Mã thực hành lúc duyệt (PR cấp mã):
--
--   1. Số mã lớn nhất đang có — mã tiếp theo hệ thống sẽ cấp là số này + 1. Sổ thực hành
--      giấy đã đến 735 (Danh sách chuyển cổng 15.12.2026): nếu DB chưa tới 735 thì NHẬP SỔ
--      (Hồ sơ thực hành → Nhập sổ, file danh sách chuyển cổng) TRƯỚC khi duyệt hồ sơ mới,
--      không thì hệ thống cấp lại 728… trùng người đã có trong sổ giấy.
--   2. Mã 720–760 đang có (kiểm hậu tố ĐD/DTH, số trùng).
--   3. Hậu tố mã thực hành của chương trình GPHN (migration 2027-03-21 điền sẵn — chạy
--      script SAU migration).
--   4. Lĩnh vực chuyên môn / hình thức hành nghề MẶC ĐỊNH của chương trình: cặp hay gặp
--      nhất trong hồ sơ đã có và tỉ lệ. Lĩnh vực phụ thuộc văn bằng từng người (Cử nhân /
--      Cao đẳng điều dưỡng) nên mặc định chỉ là giá trị điền sẵn, cán bộ vẫn sửa ở hồ sơ.
--
-- Mặc định CHỈ ĐỌC:
--   psql -h 127.0.0.1 -U rms_migrate -d rms_hospital -f gphn-kiem-tra-ma-thuc-hanh.sql
-- Ghi mặc định lĩnh vực / hình thức (chỉ chương trình còn trống, có ≥ 5 hồ sơ, cặp chiếm
-- ≥ 80% và có đúng tên trong danh mục) — xem kết quả mục 4 trước:
--   psql -h 127.0.0.1 -U rms_migrate -d rms_hospital -v apply=1 -f gphn-kiem-tra-ma-thuc-hanh.sql
\set ON_ERROR_STOP on
\pset footer off

\echo '== 1. Số lớn nhất (Mã học viên / Mã thực hành) =='
SELECT
	(SELECT MAX(CASE WHEN legacy_code COLLATE "C" ~ '^\s*[0-9]{1,9}\s*$' THEN trim(legacy_code)::int END)
	 FROM trainees) AS max_ma_hoc_vien,
	(SELECT MAX(CASE WHEN practice_code COLLATE "C" ~ '^[0-9]{1,9}\.' THEN split_part(practice_code, '.', 1)::int END)
	 FROM course_enrollments) AS max_ma_thuc_hanh;

\echo '== 2. Mã 720–760 =='
SELECT e.practice_code, t.legacy_code, t.full_name, tp.code AS chuong_trinh, e.status
FROM course_enrollments e
JOIN trainees t ON t.id = e.trainee_id
LEFT JOIN training_programs tp ON tp.id = e.program_id
WHERE e.practice_code COLLATE "C" ~ '^7[2-5][0-9]\.|^760\.'
ORDER BY split_part(e.practice_code, '.', 1)::int, e.practice_code;

\echo '== 3. Hậu tố mã thực hành theo chương trình =='
SELECT code, name, practice_code_suffix
FROM training_programs
WHERE code COLLATE "C" LIKE 'GPHN\_%'
ORDER BY code;

\echo '== 4. Lĩnh vực / hình thức mặc định đề xuất =='
CREATE TEMP TABLE gphn_de_xuat AS
WITH cap AS (
	SELECT e.program_id, e.professional_field AS linh_vuc, e.practice_form AS hinh_thuc, COUNT(*) AS n,
		SUM(COUNT(*)) OVER (PARTITION BY e.program_id) AS tong,
		ROW_NUMBER() OVER (PARTITION BY e.program_id ORDER BY COUNT(*) DESC) AS hang
	FROM course_enrollments e
	WHERE e.professional_field IS NOT NULL AND e.practice_form IS NOT NULL
	GROUP BY e.program_id, e.professional_field, e.practice_form
)
SELECT tp.id AS program_id, tp.code, c.linh_vuc, c.hinh_thuc, c.n, c.tong,
	round(100.0 * c.n / c.tong) AS phan_tram,
	(SELECT pf.id FROM professional_fields pf WHERE pf.name = c.linh_vuc ORDER BY pf.id LIMIT 1) AS field_id,
	(SELECT f.id FROM practice_forms f WHERE f.name = c.hinh_thuc ORDER BY f.id LIMIT 1) AS form_id,
	tp.professional_field_id IS NULL AND tp.practice_form_id IS NULL AS con_trong
FROM training_programs tp
JOIN cap c ON c.program_id = tp.id AND c.hang = 1
WHERE tp.code COLLATE "C" LIKE 'GPHN\_%';

SELECT code, linh_vuc, hinh_thuc, n || '/' || tong AS so_ho_so, phan_tram AS "%",
	CASE
		WHEN NOT con_trong THEN 'đã có mặc định — giữ'
		WHEN tong < 5 THEN 'không ghi: dưới 5 hồ sơ, chọn tay ở chương trình'
		WHEN phan_tram < 80 THEN 'không ghi: dưới 80%, chọn tay ở chương trình'
		WHEN field_id IS NULL OR form_id IS NULL THEN 'không ghi: tên không có trong danh mục'
		ELSE 'ghi khi chạy -v apply=1'
	END AS ket_qua
FROM gphn_de_xuat ORDER BY code;

\if :{?apply}
BEGIN;
SET LOCAL lock_timeout = '10s';
UPDATE training_programs tp
SET professional_field_id = d.field_id, practice_form_id = d.form_id, updated_at = now()
FROM gphn_de_xuat d
WHERE d.program_id = tp.id AND d.con_trong AND d.tong >= 5 AND d.phan_tram >= 80
	AND d.field_id IS NOT NULL AND d.form_id IS NOT NULL
	AND tp.professional_field_id IS NULL AND tp.practice_form_id IS NULL;
COMMIT;
\echo 'Đã ghi mặc định cho các chương trình "ghi khi chạy -v apply=1" ở trên.'
\endif
