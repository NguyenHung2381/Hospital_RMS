// Lần ghép mã (attendance_device_pin_links) nào tính cho 1 lượt chấm.
//   Máy cấp lại mã đã xoá cho người đăng ký mới (2027-02-10_ghep_ma_dung_lai_sau_khi_xoa.sql) ⇒
//   1 mã có thể có nhiều lần ghép: lần đã xoá mã cũ (old_deleted_at) chỉ tính lượt chấm TRƯỚC
//   lúc xoá, lượt sau đó thuộc lần ghép đang dùng (nếu có). Lượt chấm thuộc lần ghép xoá mã cũ
//   sớm nhất sau giờ chấm; không có thì lần đang dùng. Cả hai cột là giờ UTC không múi giờ.
// File riêng, không require gì: punchMatcher / seminarPunchMatcher / devicePinLinkService /
// devicePinRelinkService đều dùng, tránh vòng require.

/**
 * Câu con trả id lần ghép tính cho lượt chấm (NULL nếu không có).
 * @param {string} p bí danh bảng attendance_punches trong câu ngoài
 */
const coveringLinkId = (p = 'p') => `(
  SELECT x.id FROM attendance_device_pin_links x
  WHERE x.device_id = ${p}.device_id AND x.pin = ${p}.pin
    AND (x.old_deleted_at IS NULL OR x.old_deleted_at > ${p}.punched_at)
  ORDER BY x.old_deleted_at ASC NULLS LAST
  LIMIT 1)`;

/** Điều kiện SQL: lần ghép đang dùng (mã cũ chưa bị xoá khỏi máy) */
const ACTIVE = 'old_deleted_at IS NULL';

module.exports = { coveringLinkId, ACTIVE };
