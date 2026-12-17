-- Hoàn tác 2027-03-16_nguoi_huong_dan_thuc_hanh: image cũ đọc danh sách NHD ở
-- staff_practice_licenses.mentor_eligible / experience_years ⇒ ghi ngược practice_mentors về 2 cột
-- đó (người chưa có hồ sơ CCHN: tạo hồ sơ trống chỉ mang cờ NHD). Giữ bảng practice_mentors để
-- khoa hướng dẫn không mất; chạy lại migration sẽ nhận thay đổi image cũ ghi vào 2 cột cũ.
SET LOCAL lock_timeout = '10s';

INSERT INTO staff_practice_licenses (id, user_id, mentor_eligible, experience_years, created_by)
SELECT 'LIC' || upper(substr(md5(random()::text || pm.user_id), 1, 17)), pm.user_id, true,
       pm.experience_years, pm.created_by
FROM practice_mentors pm
WHERE NOT EXISTS (SELECT 1 FROM staff_practice_licenses sl WHERE sl.user_id = pm.user_id);

UPDATE staff_practice_licenses sl
SET mentor_eligible = (pm.user_id IS NOT NULL),
    experience_years = CASE WHEN pm.user_id IS NOT NULL THEN pm.experience_years ELSE sl.experience_years END
FROM staff_practice_licenses s2
LEFT JOIN practice_mentors pm ON pm.user_id = s2.user_id
WHERE s2.id = sl.id
  AND (sl.mentor_eligible IS DISTINCT FROM (pm.user_id IS NOT NULL)
       OR (pm.user_id IS NOT NULL AND sl.experience_years IS DISTINCT FROM pm.experience_years));
