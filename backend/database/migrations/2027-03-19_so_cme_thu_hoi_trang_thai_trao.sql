/* ============================================================================
 * 2027-03-19_so_cme_thu_hoi_trang_thai_trao
 * ----------------------------------------------------------------------------
 *   Số CME hội thảo đã thu hồi (seminar_cme_revocations) ghi thêm trạng thái CME lúc thu hồi
 *   (cme_status: issued / signed / pending). Số chưa trao giấy cho người dự (chưa "Đã ký nhận",
 *   cme_status <> 'signed') được xoá hẳn khỏi sổ thu hồi (cấp nhầm); số đã trao chỉ được thu
 *   hồi — giữ trong sổ (TT 32/2023 Điều 9 khoản 4). Xem seminarCmeService.deleteRevocations.
 *
 *   Dòng thu hồi trước bản này: cme_status NULL — không ghi trạng thái ⇒ vẫn xoá được (như chưa trao).
 *
 *   Chỉ thêm cột + thay thân hàm trigger (image cũ không đọc cột mới) ⇒ không cần rollback.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

ALTER TABLE seminar_cme_revocations ADD COLUMN IF NOT EXISTS cme_status varchar(15);
COMMENT ON COLUMN seminar_cme_revocations.cme_status IS
	'Trạng thái CME lúc thu hồi; signed = đã trao (ký nhận) ⇒ không xoá khỏi sổ. NULL = thu hồi trước 2027-03-19 (xoá được)';

CREATE OR REPLACE FUNCTION rms_log_seminar_cme_revocation() RETURNS trigger
	LANGUAGE plpgsql AS $$
DECLARE
	why text := nullif(current_setting('app.cme_revoke_reason', true), '');
BEGIN
	IF OLD.cme_seq IS NULL OR OLD.cme_year IS NULL THEN
		RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
	END IF;
	IF TG_OP = 'UPDATE' AND NEW.cme_seq IS NOT DISTINCT FROM OLD.cme_seq
	   AND NEW.cme_year IS NOT DISTINCT FROM OLD.cme_year THEN
		RETURN NEW;
	END IF;
	INSERT INTO seminar_cme_revocations (participant_id, seminar_id, cme_year, cme_seq, full_name,
		dob, organization, participation_type, cme_credits, cme_issued_date, cme_status, reason,
		revoked_by)
	VALUES (OLD.id, OLD.seminar_id, OLD.cme_year, OLD.cme_seq, OLD.full_name, OLD.dob,
		OLD.organization, OLD.participation_type, OLD.cme_credits, OLD.cme_issued_date,
		coalesce(OLD.cme_status, 'issued'),
		left(coalesce(why, CASE WHEN TG_OP = 'DELETE' THEN 'Xóa người tham dự đã có số CME'
		                       ELSE 'Thu hồi / đổi số CME' END), 500),
		nullif(current_setting('app.current_user_id', true), '')::varchar(20))
	ON CONFLICT (cme_year, cme_seq) DO NOTHING;
	RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
