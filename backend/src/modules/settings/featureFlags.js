const systemSettingService = require('./systemSettingService');

// Chức năng con bật/tắt ở Cấu hình hệ thống → Phân hệ chức năng: FEATURE_<KEY>. Giá trị = mặc
// định khi chưa cấu hình (true = bật). Tắt: ẩn giao diện + chặn API của chức năng (route dùng
// middlewares/moduleGuard.requireFeature); dữ liệu giữ nguyên, bật lại là dùng tiếp.
//   PROGRAM_DOSSIER  hồ sơ chương trình đào tạo TT 32 (Phụ lục III: tổ soạn thảo, thẩm định, ban
//                    hành, công khai) + cảnh báo / chặn mở lớp từ chương trình chưa ban hành
//   TT32             các phần TT 32 còn lại: hình thức tổ chức + công khai kế hoạch lớp (dải
//                    "Thông tư 32" ở khóa học), nhật ký tham dự trực tuyến, in giấy chứng nhận
//                    Phụ lục II, gói hồ sơ lưu trữ khóa, thông báo cơ sở (Phụ lục IV), sổ giấy
//                    chứng nhận toàn viện, trang công khai /cong-khai-dao-tao
//   ENROLLMENT_BULK  thao tác hàng loạt với học viên của khóa (đổi tiến độ, gửi thông báo, nhắc
//                    nộp hồ sơ) + lịch sử ghi danh
//   DATA_REQUESTS    yêu cầu về dữ liệu cá nhân của người đăng ký (trang tra cứu công khai +
//                    màn "Yêu cầu về dữ liệu")
const FEATURES = {
	PROGRAM_DOSSIER: false,
	TT32: true,
	ENROLLMENT_BULK: true,
	DATA_REQUESTS: true,
};

const isFeatureEnabled = async (key) => {
	const value = await systemSettingService.getValue(`FEATURE_${key}`);
	return FEATURES[key] ? value !== 'false' : value === 'true';
};

module.exports = { FEATURES, isFeatureEnabled };
