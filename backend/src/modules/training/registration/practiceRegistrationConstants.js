// Đăng ký thực hành cấp giấy phép hành nghề (GPHN) — phần khác với đăng ký khóa ĐTLT.
// Dùng chung cổng đăng ký (POST /public/course-registration), loại khóa (courses/courseKind.js)
// quyết định form nào: 'gphn' ⇒ form 'practice_registration', còn lại 'course_registration'.
//
// Bản khai GPHN theo cột của Sổ thực hành / Danh sách chuyển cổng: nơi sinh (tỉnh), ngày tốt
// nghiệp, ngày cấp bằng, thời gian đăng ký thực hành, ngày muốn bắt đầu, biển số xe, đơn vị cử
// đi. Không hỏi số hiệu / số vào sổ văn bằng, chuyên ngành, đối tượng học viên như ĐTLT.

// Trường chỉ form GPHN có (khóa ĐTLT gửi lên cũng bỏ)
const PRACTICE_ONLY_FIELDS = [
	'birth_province',
	'graduated_date',
	'degree_issued_date',
	'practice_duration',
	'desired_start_date',
	'vehicle_plate',
	'sending_unit',
];

// Trường chỉ form ĐTLT có (đợt thực hành GPHN gửi lên cũng bỏ). workplace: GPHN hỏi "Đơn vị
// cử đi" (sending_unit — cột Sổ thực hành) thay cho "Đơn vị công tác".
const CME_ONLY_FIELDS = [
	'ethnicity',
	'hometown',
	'graduated_major',
	'degree_number',
	'degree_registry_number',
	'workplace',
	'trainee_type_id',
];

// Thời gian đăng ký thực hành (in ra Đơn đề nghị thực hành và cột "Tổng thời gian thực hành")
// — cách viết giống danh mục chương trình (trainingDuration.formatDuration).
const PRACTICE_DURATIONS = [
	'1,5 tháng',
	'02 tháng',
	'03 tháng',
	'05 tháng',
	'06 tháng',
	'09 tháng',
	'12 tháng',
];

// Bản khai → hồ sơ ghi danh (course_enrollments) ngay khi đăng ký: xếp lịch thực hành bắt đầu
// từ ngày muốn bắt đầu, giữ thời gian người đăng ký chọn (practiceAutoService chỉ điền ô trống).
const PRACTICE_ENROLLMENT_FIELDS = {
	practice_duration: 'total_duration',
	desired_start_date: 'start_date',
	vehicle_plate: 'vehicle_plate',
	sending_unit: 'sending_unit',
};

// Nội quy thực hành — BẢN NHÁP, chờ Trung tâm ĐT-CĐT duyệt câu chữ. Đổi nội dung ⇒ đổi
// PRACTICE_RULES_VERSION (course_registrations.rules_version ghi người đăng ký cam kết bản nào).
const PRACTICE_RULES_VERSION = 'gphn-2026-12';
const PRACTICE_RULES = [
	'Chấp hành nghiêm chỉnh nội quy, quy chế của Bệnh viện và của khoa/phòng nơi thực hành; tuân thủ quy định về y đức, an toàn người bệnh và kiểm soát nhiễm khuẩn.',
	'Thực hành đúng chương trình, đúng thời gian đã đăng ký và theo sự phân công, hướng dẫn của người hướng dẫn thực hành. Chỉ thực hiện kỹ thuật chuyên môn khi có sự giám sát của người hướng dẫn.',
	'Đi làm đúng giờ, điểm danh vào/ra theo quy định của khoa. Nghỉ phải báo người hướng dẫn và khoa trước ít nhất 01 ngày làm việc; nghỉ quá thời gian cho phép thì phải thực hành bù hoặc không được xác nhận hoàn thành.',
	'Trang phục: áo blouse, quần trắng, đeo thẻ thực hành trong suốt thời gian ở Bệnh viện.',
	'Giữ bí mật thông tin người bệnh; không chụp ảnh, ghi hình, đăng tải thông tin người bệnh dưới bất kỳ hình thức nào.',
	'Hoàn thành chi phí thực hành theo hợp đồng thực hành. Bệnh viện không hoàn trả chi phí khi người thực hành tự ý dừng thực hành.',
	'Vi phạm nội quy, bỏ thực hành không có lý do chính đáng sẽ bị dừng thực hành và không được cấp giấy xác nhận hoàn thành thực hành.',
];
const PRACTICE_COMMITMENT_RULES = `Tôi đã đọc toàn bộ Nội quy thực hành (phiên bản ${PRACTICE_RULES_VERSION}) và cam kết thực hiện đầy đủ; nếu vi phạm, tôi chấp nhận hình thức xử lý theo nội quy.`;

/** Trường của loại khóa này: bỏ trường chỉ loại kia có. */
const fieldsForKind = (fields, courseKind) => {
	const drop = new Set(courseKind === 'gphn' ? CME_ONLY_FIELDS : PRACTICE_ONLY_FIELDS);
	return fields.filter((k) => !drop.has(k));
};

module.exports = {
	PRACTICE_ONLY_FIELDS,
	CME_ONLY_FIELDS,
	PRACTICE_DURATIONS,
	PRACTICE_ENROLLMENT_FIELDS,
	PRACTICE_RULES_VERSION,
	PRACTICE_RULES,
	PRACTICE_COMMITMENT_RULES,
	fieldsForKind,
};
