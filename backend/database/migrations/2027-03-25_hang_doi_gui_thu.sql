/* ============================================================================
 * 2027-03-25_hang_doi_gui_thu
 * ----------------------------------------------------------------------------
 *   mail_outbox   Thư chờ gửi (modules/notifications/mailOutbox.js). Thư soạn xong ghi vào
 *                 đây trước khi gọi SMTP, gửi được thì xoá dòng. Máy chủ sập / SMTP lỗi thì
 *                 thư còn nguyên, lượt sau gửi lại.
 *
 *   payload       Nội dung thư đã mã hoá (utils/secretBox): có họ tên, tài khoản đăng nhập…
 *   next_at       Lúc được gửi (lại). Người lấy dòng đẩy next_at lên phía trước làm "giữ chỗ".
 *
 *   Image cũ không đọc bảng này ⇒ hoàn tác ứng dụng không cần rollback.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

CREATE TABLE IF NOT EXISTS mail_outbox (
	id varchar(36) NOT NULL,
	payload text NOT NULL,
	attempts smallint DEFAULT 0 NOT NULL,
	next_at timestamptz DEFAULT now() NOT NULL,
	created_at timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT mail_outbox_pkey PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS ix_mail_outbox_next ON mail_outbox (next_at);

COMMENT ON TABLE mail_outbox IS 'Thư chờ gửi — gửi được thì xoá dòng';
COMMENT ON COLUMN mail_outbox.payload IS 'Nội dung thư đã mã hoá (secretBox, mục đích mail-outbox)';
COMMENT ON COLUMN mail_outbox.attempts IS 'Số lần đã lấy ra gửi';
COMMENT ON COLUMN mail_outbox.next_at IS 'Lúc được gửi (lại)';
