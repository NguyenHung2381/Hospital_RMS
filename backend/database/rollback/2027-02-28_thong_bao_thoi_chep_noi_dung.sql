-- Hoàn tác 2027-02-28_thong_bao_thoi_chep_noi_dung: chép lại tiêu đề / nội dung từ lượt gửi vào
-- dòng người nhận do code mới ghi (title NULL), đặt lại NOT NULL.
SET LOCAL lock_timeout = '10s';

UPDATE notifications n SET title = b.title, message = b.message
FROM notification_batches b
WHERE b.id = n.batch_id AND n.title IS NULL;

ALTER TABLE notifications ALTER COLUMN title SET NOT NULL;

COMMENT ON COLUMN notifications.title IS NULL;
COMMENT ON COLUMN notifications.message IS NULL;
