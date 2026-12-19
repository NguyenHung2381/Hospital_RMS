// Hằng số dùng chung của form đăng ký khóa đào tạo liên tục (nội viện / ngoại viện):
// nội quy lớp học, danh sách trường của bản khai (snapshot), nơi cấp CCCD.

const { PRIVACY_NOTICE_VERSION } = require('./registrationPrivacyNotice');

// Đổi nội dung nội quy thì đổi luôn phiên bản — course_registrations.rules_version ghi
// người đăng ký đã cam kết theo bản nào.
// 2026-02: mục 6 thêm "không hoàn trả học phí trong mọi trường hợp không hoàn thành khóa học"
const RULES_VERSION = '2026-02';

const CLASS_RULES = [
	'Chấp hành nghiêm chỉnh nội quy, quy chế của bệnh viện và lớp học, tuân thủ các quy định về y đức, kiểm soát nhiễm khuẩn.',
	'Không tham gia khóa đào tạo nào khác trong thời gian học tập tại Bệnh viện. Nếu học 2 khóa đào tạo cùng lúc sẽ bị ngừng học khóa đã đăng ký tại Bệnh viện và không được hoàn trả học phí.',
	'Quy định về thời gian: Đi học đúng giờ, đúng chương trình đã đăng ký, không vắng quá 20% số tiết lý thuyết theo quy định và không vắng buổi thực hành nào. Trường hợp vắng, nghỉ học, học viên phải báo cáo với khoa/phòng/trung tâm phụ trách giảng dạy và có đơn xin nghỉ học gửi về TT ĐT-CĐT ít nhất trước 01 ngày làm việc. Học viên vắng quá 03 buổi không có lý do sẽ bị thôi học.',
	'Học viên được bảo lưu kết quả học tập nếu có lý do chính đáng và được sự đồng ý của khoa/phòng/trung tâm phụ trách giảng dạy, TT ĐT-CĐT. Thời hạn bảo lưu trong vòng 06 tháng.',
	'Trang phục: Áo blouse trắng, quần dài trắng, đeo thẻ học viên, không mang dép lê.',
	'Học phí: Hoàn thành học phí đầy đủ vào ngày khai giảng lớp học. Bệnh viện không hoàn trả học phí trong tất cả các trường hợp học viên không hoàn thành khóa học.',
	'Tham gia đầy đủ các buổi thi lý thuyết và thực hành. Trường hợp vắng thi không có lý do chính đáng sẽ bị đình chỉ học tập và không đủ điều kiện cấp chứng chỉ.',
	'Trường hợp học viên không đi học đầy đủ, bị đình chỉ học và không đủ điều kiện dự thi và cấp chứng chỉ; không được hoàn trả học phí.',
	'Đối với học viên là cán bộ, nhân viên của Bệnh viện HNĐK Nghệ An, khi đăng ký đào tạo phải có tờ trình của khoa/phòng/trung tâm đang công tác và xác nhận của Ban giám đốc Bệnh viện.',
];

// Nguyên văn các cam kết người đăng ký tích chọn. Ghi nguyên văn vào
// course_registrations.consent_record (registrationConsent.js) để sau này đối chiếu đúng chữ người
// đó đã đồng ý, kể cả khi câu chữ ở đây đã sửa. Đổi câu chữ ⇒ đổi CONSENT_VERSION.
// Câu chữ nên được bộ phận pháp chế của bệnh viện rà soát trước khi dùng chính thức.
// Thông báo xử lý dữ liệu đầy đủ: registrationPrivacyNotice.js (đổi nội dung thông báo ⇒ đổi cả
// PRIVACY_NOTICE_VERSION ở đó lẫn CONSENT_VERSION ở đây).
// 2026-12b: bỏ bước gõ lại họ tên để ký — người học ký tay đơn giấy nộp ngày khai giảng
// 2026-12c: nội viện đính kèm đơn đã ký lúc gửi (SIGNATURE_NOTE đổi câu chữ)
// 2026-12d: câu cam kết nội quy dẫn phiên bản nội quy 2026-02
const CONSENT_VERSION = '2026-12d';
const COMMITMENTS = {
	rules: `Tôi đã đọc toàn bộ Nội quy lớp học (phiên bản ${RULES_VERSION}) và cam kết thực hiện đầy đủ; nếu vi phạm, tôi chấp nhận hình thức xử lý theo nội quy.`,
	declared:
		'Tôi cam đoan các thông tin đã khai và giấy tờ đã đính kèm là đúng sự thật, chịu hoàn toàn trách nhiệm trước Bệnh viện và trước pháp luật nếu có sai lệch.',
	data: `Tôi đã đọc Thông báo xử lý dữ liệu cá nhân (phiên bản ${PRIVACY_NOTICE_VERSION}) và đồng ý để Bệnh viện Hữu nghị Đa khoa Nghệ An thu thập, lưu trữ và xử lý dữ liệu cá nhân cơ bản đã khai cùng giấy tờ đính kèm cho mục đích xét duyệt đăng ký, tổ chức đào tạo, thu học phí, cấp giấy chứng nhận và lưu hồ sơ đào tạo, theo đúng nội dung thông báo đó. Tôi biết mình có quyền xem, sửa, yêu cầu xóa, hạn chế xử lý hoặc rút lại sự đồng ý trên trang Tra cứu đăng ký.`,
	// Đồng ý RIÊNG cho dữ liệu nhạy cảm (SENSITIVE_FIELDS) — không bắt buộc; không tích thì máy
	// chủ không lưu các trường đó (publicRegistrationSnapshot.buildSnapshot)
	sensitive:
		'Tôi đồng ý để Bệnh viện xử lý thông tin Dân tộc đã khai — là dữ liệu cá nhân nhạy cảm — chỉ để thống kê, báo cáo về công tác đào tạo. Tôi biết thông tin này không bắt buộc, việc không khai hoặc không đồng ý không ảnh hưởng đến việc xét duyệt.',
};
// Trường bản khai là dữ liệu cá nhân nhạy cảm (danh mục của Nghị định 356/2025/NĐ-CP: nguồn gốc
// dân tộc). Luôn KHÔNG bắt buộc (formRegistry optionalOnly) và chỉ được lưu khi người đăng ký
// tích đồng ý riêng (sensitive_consent).
const SENSITIVE_FIELDS = ['ethnicity'];
const SIGNATURE_NOTE =
	'Tích chọn các cam kết là cách bạn xác nhận bản đăng ký điện tử này (Luật Giao dịch điện tử 2023). Hệ thống lưu nguyên văn nội dung đã xác nhận, thời điểm, địa chỉ IP và thiết bị gửi làm bằng chứng. Đơn đăng ký học có chữ ký tay: nhân viên Bệnh viện đính kèm bản scan khi gửi đăng ký; học viên ngoại viện nộp bản giấy vào ngày khai giảng.';

const SOURCES = ['internal', 'external'];

// Gợi ý nơi cấp CCCD (người đăng ký vẫn nhập được nơi khác)
const ID_ISSUE_PLACES = ['Bộ Công an', 'Cục Cảnh sát quản lý hành chính về trật tự xã hội'];

// Trường của bản khai lưu ở course_registrations.snapshot — cũng là khóa của form
// 'course_registration' (Cấu hình form) và là dữ liệu in ra Đơn đăng ký.
const SNAPSHOT_FIELDS = [
	'full_name',
	'dob',
	'gender',
	'ethnicity',
	'hometown',
	'national_id',
	'national_id_issued_date',
	'national_id_issued_place',
	'permanent_address',
	'address',
	'phone',
	'email',
	'qualification',
	'graduated_school',
	'graduated_year',
	'graduated_major',
	'degree_number',
	'degree_registry_number',
	'workplace',
	// RETIRED_FIELDS — form không còn hỏi, giữ để đọc / in bản khai cũ
	'work_specialty',
	'work_seniority',
	'trainee_type_id',
	// Chỉ nội viện
	'staff_number',
	'department_id',
	// Chỉ đợt thực hành GPHN (practiceRegistrationConstants.PRACTICE_ONLY_FIELDS)
	'birth_province',
	'graduated_date',
	'degree_issued_date',
	'practice_duration',
	'desired_start_date',
	'vehicle_plate',
	'sending_unit',
];

// Trường của snapshot ghi tiếp vào hồ sơ học viên (traineeService.create). Các trường
// còn lại (hometown, graduated_major, work_specialty, work_seniority) chỉ nằm trong snapshot;
// trường thực hành GPHN (thời gian, ngày bắt đầu, biển số xe, đơn vị cử đi) vào hồ sơ ghi danh.
const TRAINEE_FIELDS = [
	'full_name',
	'dob',
	'gender',
	'ethnicity',
	'national_id',
	'national_id_issued_date',
	'national_id_issued_place',
	'permanent_address',
	'address',
	'phone',
	'email',
	'qualification',
	'graduated_school',
	'graduated_year',
	'degree_number',
	'degree_registry_number',
	'workplace',
	'trainee_type_id',
	'department_id',
	// Đợt thực hành GPHN
	'birth_province',
	'graduated_date',
	'degree_issued_date',
];

// Trường đã bỏ khỏi form đăng ký: bản khai mới không có; sửa bản khai cũ thì giữ nguyên giá trị cũ
const RETIRED_FIELDS = ['work_specialty', 'work_seniority'];

const INVOICE_FIELDS = [
	'invoice_org_name',
	'invoice_org_address',
	'invoice_tax_code',
	'invoice_budget_code',
	'invoice_email',
];

// Người đăng ký tự sửa bản khai (trang Tra cứu) — chỉ khi lượt ghi danh còn chờ duyệt, tối đa
// MAX_AMENDMENTS lần. Sửa trường định danh thì màn duyệt tô cảnh báo; hồ sơ học viên KHÔNG tự đổi.
const AMEND_STATUSES = ['pending', 'waitlisted'];
const MAX_AMENDMENTS = 5;
const IDENTITY_FIELDS = ['full_name', 'dob', 'gender', 'national_id'];

module.exports = {
	AMEND_STATUSES,
	MAX_AMENDMENTS,
	IDENTITY_FIELDS,
	RULES_VERSION,
	CLASS_RULES,
	CONSENT_VERSION,
	COMMITMENTS,
	SENSITIVE_FIELDS,
	SIGNATURE_NOTE,
	SOURCES,
	ID_ISSUE_PLACES,
	SNAPSHOT_FIELDS,
	TRAINEE_FIELDS,
	INVOICE_FIELDS,
	RETIRED_FIELDS,
};
