const systemSettingService = require('./systemSettingService');

// Chức năng con bật/tắt ở Cấu hình hệ thống → Phân hệ chức năng: FEATURE_<KEY>. Giá trị = mặc
// định khi chưa cấu hình (true = bật). Tắt: ẩn giao diện + chặn API của chức năng (route dùng
// middlewares/moduleGuard.requireFeature); dữ liệu giữ nguyên, bật lại là dùng tiếp.
//   ENROLLMENT_BULK  thao tác hàng loạt với học viên của khóa (đổi tiến độ, gửi thông báo, nhắc
//                    nộp hồ sơ) + lịch sử ghi danh
//   DATA_REQUESTS    yêu cầu về dữ liệu cá nhân của người đăng ký (trang tra cứu công khai +
//                    màn "Yêu cầu về dữ liệu")
const FEATURES = {
	ENROLLMENT_BULK: true,
	DATA_REQUESTS: true,
};

const isFeatureEnabled = async (key) => {
	const value = await systemSettingService.getValue(`FEATURE_${key}`);
	return FEATURES[key] ? value !== 'false' : value === 'true';
};

module.exports = { FEATURES, isFeatureEnabled };
