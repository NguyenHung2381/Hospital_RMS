-- Hoàn tác 2027-03-09_khoa_hoc_moc_huy: bỏ trigger + hàm ghi mốc hủy. Giữ cột cancelled_at
-- (image cũ không đọc tới; chạy lại migration thì dùng tiếp).
SET LOCAL lock_timeout = '10s';

DROP TRIGGER IF EXISTS trg_courses_cancelled_at ON courses;
DROP FUNCTION IF EXISTS rms_course_cancelled_at();
