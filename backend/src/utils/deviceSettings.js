const systemSettingService = require('../modules/settings/systemSettingService');

// Cấu hình máy chấm công (Cấu hình hệ thống → Đào tạo → Máy chấm công)
const DEFAULTS = {
	DEVICE_CHECKIN_EARLY_MIN: 30, // chấm sớm nhất trước giờ bắt đầu buổi
	DEVICE_LATE_AFTER_MIN: 15, // quá giờ bắt đầu bao nhiêu phút thì tính "đi muộn"
	// Lượt RA cuối buổi: khung [kết thúc − EARLY, kết thúc + LATE] (utils/sessionWindow)
	DEVICE_CHECKOUT_EARLY_MIN: 15, // chấm ra sớm nhất trước giờ kết thúc buổi
	DEVICE_CHECKOUT_LATE_MIN: 60, // chấm ra muộn nhất sau giờ kết thúc buổi
	DEVICE_CLEANUP_DAYS: 30, // khóa kết thúc bao nhiêu ngày thì dọn học viên khỏi máy
};

const intSetting = async (key, min, max) => {
	const n = Number(await systemSettingService.getValue(key, String(DEFAULTS[key])));
	return Number.isInteger(n) && n >= min && n <= max ? n : DEFAULTS[key];
};

const getDeviceSettings = async () => ({
	earlyMin: await intSetting('DEVICE_CHECKIN_EARLY_MIN', 0, 240),
	lateAfterMin: await intSetting('DEVICE_LATE_AFTER_MIN', 0, 240),
	outEarlyMin: await intSetting('DEVICE_CHECKOUT_EARLY_MIN', 0, 240),
	outLateMin: await intSetting('DEVICE_CHECKOUT_LATE_MIN', 0, 240),
	// Bắt buộc chấm ra: chỉ đủ lượt vào + lượt ra mới là Có mặt / Muộn. Mặc định bật; chỉ đúng
	// chuỗi 'false' là tắt (BOOLEAN_KEYS) — tắt thì lượt ra chỉ ghi giờ để xem
	requireOut: (await systemSettingService.getValue('DEVICE_CHECKOUT_REQUIRED', 'true')) !== 'false',
	cleanupDays: await intSetting('DEVICE_CLEANUP_DAYS', 0, 365),
	// Mặc định bật; chỉ đúng chuỗi 'false' là tắt (BOOLEAN_KEYS)
	fpSync: (await systemSettingService.getValue('DEVICE_FP_SYNC', 'true')) !== 'false',
});

module.exports = { getDeviceSettings };
