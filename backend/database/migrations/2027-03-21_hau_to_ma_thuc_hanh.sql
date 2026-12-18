/* ============================================================================
 * 2027-03-21_hau_to_ma_thuc_hanh
 * ----------------------------------------------------------------------------
 *   Mã thực hành GPHN = Mã học viên + "." + hậu tố loại (736.ĐD, 724.BS, 714.KTV) — cấp
 *   lúc duyệt hồ sơ (practiceCodeService). Hậu tố trước đây suy cứng từ mã chương trình;
 *   nay là cột của chương trình để phòng Đào tạo sửa được.
 *
 *   training_programs.practice_code_suffix   hậu tố (NULL = suy theo mã chương trình)
 *
 *   Điền sẵn cho chương trình GPHN_<LOẠI>_n như sổ: KTV* → KTV, DTH (điều dưỡng) → ĐD
 *   (sổ dùng ĐD từ mã 720), còn lại giữ nguyên loại (BS, YS, HS, DD = dinh dưỡng).
 *
 *   Chỉ thêm cột ⇒ không cần bản hoàn tác (image cũ bỏ qua cột mới).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

ALTER TABLE training_programs ADD COLUMN IF NOT EXISTS practice_code_suffix varchar(10);

COMMENT ON COLUMN training_programs.practice_code_suffix IS
	'Hậu tố Mã thực hành GPHN (BS, ĐD, KTV...) — NULL: suy theo mã chương trình';

UPDATE training_programs p
SET practice_code_suffix = CASE
		WHEN s.base LIKE 'KTV%' THEN 'KTV'
		WHEN s.base = 'DTH' THEN 'ĐD'
		ELSE s.base
	END
FROM (SELECT id, substring(code COLLATE "C" FROM '^GPHN_([A-Z]+)_') AS base FROM training_programs) s
WHERE s.id = p.id AND s.base IS NOT NULL AND p.practice_code_suffix IS NULL;
