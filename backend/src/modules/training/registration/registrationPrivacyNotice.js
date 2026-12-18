// Thông báo xử lý dữ liệu cá nhân của form đăng ký khóa đào tạo liên tục — nội dung người đăng
// ký phải được biết TRƯỚC khi đồng ý (Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15, Nghị định
// 356/2025/NĐ-CP): bên xử lý, loại dữ liệu (cơ bản / nhạy cảm), mục đích, bên nhận, chuyển ra
// nước ngoài, thời gian lưu, hậu quả, quyền của người đăng ký và cách thực hiện quyền.
//
// Trang /chinh-sach-du-lieu-dang-ky và bước Xác nhận của form hiển thị đúng nội dung này
// (GET /public/course-registration/rules → consent.privacy_notice). Bản ghi xác nhận
// (registrationConsent.buildRecord) lưu NGUYÊN VĂN kèm phiên bản ⇒ đổi câu chữ thì đổi
// PRIVACY_NOTICE_VERSION (và CONSENT_VERSION ở registrationConstants.js).
//
// Hai phần cấu hình được ở Cấu hình hệ thống (registrationPrivacySettings.js đọc và truyền vào):
//   - crossBorder: đoạn "chuyển dữ liệu ra nước ngoài" ở mục Bên được tiếp cận dữ liệu (mỗi dòng
//     1 ý) — rỗng = câu mặc định về nhà cung cấp thư điện tử;
//   - retentionMonths: số tháng giữ hồ sơ không được nhận trước khi job tự xóa / ẩn danh
//     (registrationRetentionJob) — 0 = không tự xóa, câu chữ chung chung như trước.
// Nội dung khác mặc định ⇒ version thêm hậu tố băm (2026-12.ab12cd34) để phân biệt các bản.
//
// Câu chữ cần bộ phận pháp chế của bệnh viện rà soát trước khi dùng chính thức.
//
// File thuần (không CSDL).
const crypto = require('crypto');

// 2026-12b: bỏ mã đăng ký + mã xác minh email
// 2026-12c: thêm dữ liệu của form đăng ký thực hành GPHN (nơi sinh, ngày tốt nghiệp / cấp bằng,
// thời gian thực hành, biển số xe, đơn vị cử đi) và mục đích tổ chức thực hành
const PRIVACY_NOTICE_VERSION = '2026-12c';

// Mục tiêu phản hồi yêu cầu của người đăng ký (ngày, tính từ lúc nhận). Thời hạn tối đa do
// pháp luật quy định; Bệnh viện đặt mục tiêu ngắn hơn để còn thời gian đối chiếu.
const DATA_REQUEST_DUE_DAYS = 7;

// Câu mặc định về việc dữ liệu có thể ra nước ngoài (qua nhà cung cấp thư điện tử)
const DEFAULT_CROSS_BORDER =
	'Nhà cung cấp dịch vụ thư điện tử — chỉ để gửi thư thông báo cho bạn. Máy chủ của nhà cung cấp có thể đặt ở nước ngoài; thư chỉ chứa thông tin cần cho việc thông báo (họ tên, tên khóa học).';
// Số tháng lưu hồ sơ không được nhận khi chưa cấu hình (registrationPrivacySettings)
const DEFAULT_RETENTION_MONTHS = 12;
const RETENTION_ITEM_DEFAULT =
	'Hồ sơ không được nhận hoặc đã rút được xóa hoặc ẩn danh khi không còn cần cho các mục đích trên; bạn có thể yêu cầu xóa sớm hơn.';
const retentionItem = (months) =>
	months > 0
		? `Hồ sơ không được nhận (bị từ chối, hoặc khóa học đã kết thúc mà đơn chưa được duyệt) được tự động xóa giấy tờ đính kèm và ẩn danh thông tin cá nhân sau ${months} tháng; bạn có thể yêu cầu xóa sớm hơn.`
		: RETENTION_ITEM_DEFAULT;

const CONTROLLER = 'Bệnh viện Hữu nghị Đa khoa Nghệ An';
const UNIT = 'Trung tâm Đào tạo và Chỉ đạo tuyến';

// Chỗ giữ các ý cấu hình được trong SECTIONS — privacyNotice() thay bằng nội dung thật
const CROSS_BORDER = Symbol('cross-border');
const RETENTION = Symbol('retention');

/** @type {{ title: string, items: (string | symbol)[] }[]} */
const SECTIONS = [
	{
		title: 'Bên xử lý dữ liệu',
		items: [
			`${CONTROLLER} là bên kiểm soát và xử lý dữ liệu cá nhân bạn khai trên form này. Đơn vị trực tiếp tiếp nhận và quản lý hồ sơ: ${UNIT}.`,
		],
	},
	{
		title: 'Dữ liệu được thu thập',
		items: [
			'Dữ liệu cá nhân cơ bản: họ tên, ngày sinh, giới tính, quê quán, số căn cước công dân và ngày cấp, nơi cấp, địa chỉ thường trú và liên hệ, số điện thoại, email, trình độ, văn bằng (trường, năm, chuyên ngành, số hiệu, số vào sổ), đơn vị công tác; với nhân viên Bệnh viện: mã nhân viên, khoa/phòng; thông tin xuất hóa đơn (nếu có).',
			'Với đăng ký thực hành cấp giấy phép hành nghề: nơi sinh, ngày tốt nghiệp và ngày cấp bằng, thời gian đăng ký thực hành và ngày muốn bắt đầu, đơn vị cử đi, biển số xe gửi tại Bệnh viện (nếu có).',
			'Giấy tờ đính kèm: ảnh hoặc bản chụp căn cước công dân, bằng tốt nghiệp, chứng chỉ hành nghề, quyết định cử đi học; với nhân viên Bệnh viện: tờ trình đã duyệt.',
			'Dữ liệu cá nhân nhạy cảm: Dân tộc. Đây là thông tin KHÔNG bắt buộc. Bệnh viện chỉ lưu thông tin này khi bạn tích ô đồng ý riêng; không khai hoặc không đồng ý không ảnh hưởng đến việc xét duyệt.',
			'Dữ liệu kỹ thuật khi gửi form: thời điểm, địa chỉ IP, thông tin trình duyệt — dùng làm bằng chứng xác nhận điện tử và chống gửi giả mạo.',
		],
	},
	{
		title: 'Mục đích xử lý',
		items: [
			'Xét duyệt đăng ký, đối chiếu giấy tờ, xếp lớp và tổ chức đào tạo.',
			'Với thực hành cấp giấy phép hành nghề: cấp mã thực hành, ký hợp đồng thực hành, phân công người hướng dẫn, xếp lịch các khoa, cấp giấy giới thiệu gửi xe và giấy xác nhận hoàn thành thực hành.',
			'Thu học phí, xuất hóa đơn và biên lai.',
			'Điểm danh, đánh giá kết quả, cấp giấy chứng nhận và lưu hồ sơ đào tạo theo quy định.',
			'Thông tin Dân tộc (nếu bạn đồng ý): chỉ để thống kê, báo cáo về công tác đào tạo.',
			'Bệnh viện không dùng dữ liệu của bạn cho quảng cáo, không mua bán dữ liệu cá nhân.',
		],
	},
	{
		title: 'Bên được tiếp cận dữ liệu',
		items: [
			`Cán bộ ${UNIT} và các khoa/phòng/trung tâm tham gia giảng dạy, theo đúng phần việc được phân công.`,
			'Cơ quan nhà nước có thẩm quyền, khi pháp luật yêu cầu.',
			CROSS_BORDER,
		],
	},
	{
		title: 'Thời gian xử lý và lưu trữ',
		items: [
			'Dữ liệu được xử lý từ khi bạn gửi đăng ký đến khi kết thúc khóa học và hoàn tất cấp giấy chứng nhận.',
			'Hồ sơ của học viên được nhận học được lưu cùng hồ sơ đào tạo theo thời hạn lưu trữ hồ sơ đào tạo của Bệnh viện theo quy định pháp luật về lưu trữ.',
			RETENTION,
		],
	},
	{
		title: 'Hậu quả có thể xảy ra',
		items: [
			'Nếu không cung cấp thông tin bắt buộc hoặc không đồng ý xử lý dữ liệu, Bệnh viện không thể xét duyệt đăng ký của bạn.',
			'Nếu rút lại sự đồng ý hoặc yêu cầu xóa khi đang học, Bệnh viện có thể không tiếp tục tổ chức đào tạo hoặc cấp giấy chứng nhận cho bạn; dữ liệu pháp luật bắt buộc lưu (như hồ sơ thu học phí, sổ cấp chứng nhận) vẫn được giữ. Việc rút lại không ảnh hưởng tính hợp pháp của việc xử lý đã thực hiện trước đó.',
			'Dữ liệu có thể bị lộ, mất nếu xảy ra sự cố an toàn thông tin. Bệnh viện áp dụng các biện pháp bảo vệ: phân quyền truy cập, mã hóa đường truyền, ghi nhật ký, sao lưu; khi có sự cố sẽ thông báo theo quy định.',
		],
	},
	{
		title: 'Quyền của bạn',
		items: [
			'Được biết về việc xử lý dữ liệu; đồng ý hoặc không đồng ý; xem, chỉnh sửa hoặc yêu cầu chỉnh sửa; yêu cầu cung cấp bản sao dữ liệu; yêu cầu xóa; yêu cầu hạn chế xử lý; phản đối xử lý; rút lại sự đồng ý.',
			'Khiếu nại, tố cáo, khởi kiện và yêu cầu bồi thường thiệt hại theo quy định pháp luật.',
		],
	},
	{
		title: 'Cách thực hiện quyền',
		items: [
			'Trang "Theo dõi đơn đăng ký": nhập số CCCD đã khai để xem bản khai, tự sửa khi đơn còn chờ duyệt, hoặc bấm "Gửi yêu cầu về dữ liệu cá nhân" (rút đơn, rút lại sự đồng ý, xóa, cung cấp bản sao, hạn chế xử lý, yêu cầu khác).',
			`Hoặc liên hệ trực tiếp ${UNIT}, ${CONTROLLER}.`,
			`Bệnh viện phản hồi trong vòng ${DATA_REQUEST_DUE_DAYS} ngày kể từ khi nhận yêu cầu.`,
		],
	},
];

const TITLE = 'Thông báo xử lý dữ liệu cá nhân — đăng ký khóa đào tạo';

/** Đoạn cấu hình (nhiều dòng) ⇒ các ý; rỗng ⇒ [] */
const linesOf = (text) =>
	String(text ?? '')
		.split(/\r?\n/)
		.map((s) => s.trim())
		.filter(Boolean);

const build = ({ crossBorder = null, retentionMonths = DEFAULT_RETENTION_MONTHS } = {}) => {
	const cross = linesOf(crossBorder);
	return SECTIONS.map((s) => ({
		title: s.title,
		items: s.items.flatMap((item) => {
			if (item === CROSS_BORDER) return cross.length ? cross : [DEFAULT_CROSS_BORDER];
			if (item === RETENTION) return [retentionItem(retentionMonths)];
			return [item];
		}),
	}));
};
const DEFAULT_JSON = JSON.stringify(build());

/**
 * Phần gửi FE và lưu vào bản ghi xác nhận.
 * @param {{ crossBorder?: string | null, retentionMonths?: number }} [settings]
 */
const privacyNotice = (settings = {}) => {
	const sections = build(settings);
	const json = JSON.stringify(sections);
	const version =
		json === DEFAULT_JSON
			? PRIVACY_NOTICE_VERSION
			: `${PRIVACY_NOTICE_VERSION}.${crypto.createHash('sha256').update(json).digest('hex').slice(0, 8)}`;
	return { version, title: TITLE, sections };
};

module.exports = {
	PRIVACY_NOTICE_VERSION,
	DATA_REQUEST_DUE_DAYS,
	DEFAULT_CROSS_BORDER,
	DEFAULT_RETENTION_MONTHS,
	privacyNotice,
};
