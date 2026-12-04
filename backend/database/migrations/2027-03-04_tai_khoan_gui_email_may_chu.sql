/* ============================================================================
 * 2027-03-04_tai_khoan_gui_email_may_chu
 * ----------------------------------------------------------------------------
 *   Máy chủ SMTP riêng cho từng tài khoản gửi (mail_accounts). Bản trước cho
 *   mọi tài khoản dùng chung SMTP_HOST của cấu hình — sai khi máy chủ chính
 *   không phải Gmail (vd Mailjet / Brevo): tài khoản Gmail đăng nhập vào máy
 *   chủ của nhà cung cấp khác thì luôn bị từ chối.
 *
 *     smtp_host    NULL = Gmail (smtp.gmail.com)
 *     smtp_port    NULL = 465 nếu smtp_secure = 'ssl', không thì 587
 *     smtp_secure  '' = STARTTLS | 'ssl' = SSL/TLS
 *
 * Idempotent.
 * ==========================================================================*/

ALTER TABLE mail_accounts ADD COLUMN IF NOT EXISTS smtp_host varchar(255);
ALTER TABLE mail_accounts ADD COLUMN IF NOT EXISTS smtp_port integer;
ALTER TABLE mail_accounts ADD COLUMN IF NOT EXISTS smtp_secure varchar(10) DEFAULT '' NOT NULL;

ALTER TABLE mail_accounts DROP CONSTRAINT IF EXISTS chk_mailacc_smtp_port;
ALTER TABLE mail_accounts ADD CONSTRAINT chk_mailacc_smtp_port
	CHECK (smtp_port IS NULL OR smtp_port BETWEEN 1 AND 65535);

ALTER TABLE mail_accounts DROP CONSTRAINT IF EXISTS chk_mailacc_smtp_secure;
ALTER TABLE mail_accounts ADD CONSTRAINT chk_mailacc_smtp_secure CHECK (smtp_secure IN ('', 'ssl'));
