// Cấu hình bảo vệ dữ liệu cá nhân của form đăng ký khóa đào tạo — đặt ở Cấu hình hệ thống:
//
//   TRAINING_REGISTRATION_RETENTION_MONTHS  số tháng giữ hồ sơ KHÔNG được nhận (bị từ chối, hoặc
//       khóa đã kết thúc mà đơn vẫn chờ) trước khi registrationRetentionJob xóa giấy tờ và ẩn danh
//       bản khai. Mặc định 12; 0 = không tự xóa; tối thiểu 3 tháng (còn thời gian giải quyết
//       khiếu nại, đối chiếu học phí), tối đa 120.
//   TRAINING_PRIVACY_CROSS_BORDER  đoạn "chuyển dữ liệu ra nước ngoài" trong Thông báo xử lý dữ
//       liệu cá nhân (mỗi dòng 1 ý) — rỗng = câu mặc định về nhà cung cấp thư điện tử.
//
// Cả hai đi vào Thông báo (registrationPrivacyNotice.privacyNotice) — currentPrivacyNotice() là
// bản đúng cấu hình lúc này, dùng cho trang công khai và bản ghi xác nhận khi người đăng ký ký.
const systemSettingService = require('../../settings/systemSettingService');
const settingRules = require('../../settings/settingRules');
const { privacyNotice, DEFAULT_RETENTION_MONTHS } = require('./registrationPrivacyNotice');

const RETENTION_KEY = 'TRAINING_REGISTRATION_RETENTION_MONTHS';
const CROSS_BORDER_KEY = 'TRAINING_PRIVACY_CROSS_BORDER';
const MIN_RETENTION_MONTHS = 3;
const MAX_RETENTION_MONTHS = 120;
const CROSS_BORDER_MAX = 2000;

const validMonths = (n) =>
	Number.isInteger(n) && (n === 0 || (n >= MIN_RETENTION_MONTHS && n <= MAX_RETENTION_MONTHS));

/**
 * Số tháng giữ — giá trị lạ (sửa thẳng DB, lưu trước khi có kiểm tra) ⇒ mặc định, không bao giờ
 * hiểu nhầm thành xóa sớm.
 * @param {unknown} raw
 */
const parseRetentionMonths = (raw) => {
	if (raw === undefined || raw === null || String(raw).trim() === '')
		return DEFAULT_RETENTION_MONTHS;
	const n = Number(raw);
	return validMonths(n) ? n : DEFAULT_RETENTION_MONTHS;
};

const retentionMonths = async () =>
	parseRetentionMonths(await systemSettingService.getValue(RETENTION_KEY));

const crossBorderText = async () => {
	const v = await systemSettingService.getValue(CROSS_BORDER_KEY);
	return v && String(v).trim() ? String(v) : null;
};

/** Thông báo xử lý dữ liệu cá nhân theo cấu hình hiện tại */
const currentPrivacyNotice = async () =>
	privacyNotice({ crossBorder: await crossBorderText(), retentionMonths: await retentionMonths() });

// Kiểm tra giá trị nhập ở màn Cấu hình hệ thống
const validateSetting = (key, value) => {
	if (value === null || value === undefined || value === '') return null;
	if (key === RETENTION_KEY)
		return validMonths(Number(value))
			? null
			: `Số tháng lưu phải là 0 (không tự xóa) hoặc số nguyên từ ${MIN_RETENTION_MONTHS} đến ${MAX_RETENTION_MONTHS}`;
	if (key === CROSS_BORDER_KEY)
		return String(value).length <= CROSS_BORDER_MAX ? null : `Tối đa ${CROSS_BORDER_MAX} ký tự`;
	return null;
};
settingRules.registerValidator({ validateSetting });

module.exports = {
	RETENTION_KEY,
	CROSS_BORDER_KEY,
	DEFAULT_RETENTION_MONTHS,
	parseRetentionMonths,
	retentionMonths,
	currentPrivacyNotice,
	validateSetting,
};
