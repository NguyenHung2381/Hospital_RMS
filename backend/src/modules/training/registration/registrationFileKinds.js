// Loại file hồ sơ bắt buộc khi đăng ký khóa ĐTLT theo đối tượng — nguồn duy nhất cho
// middleware upload, service, màn tra cứu / cổng nhân viên / quản trị. FE nhận qua
// GET /public/course-registration/rules (attachments.kinds, attachments.by_course_kind).
// Đợt thực hành GPHN dùng bộ riêng (kindsFor(source, 'gphn')).
//
// File THUẦN (không require CSDL / service) để registrationApprovalGate.js, middleware
// upload và service đều dùng được mà không vòng require.
const REGISTRATION_FILE_EXTENSIONS = ['.pdf', '.jpg', '.jpeg', '.png'];
const ACCEPT_MESSAGE = 'Hồ sơ chỉ nhận file PDF, JPG hoặc PNG.';

const REGISTRATION_FILE_KINDS = {
	// Nội viện (2026-12-15): Đơn đăng ký học đã ký + tờ trình đã được khoa + Ban giám đốc duyệt đều
	// BẮT BUỘC lúc gửi đăng ký. Đơn: tải bản điền sẵn trên form, in, ký tay, scan / chụp rồi đính kèm.
	internal: [
		{
			key: 'application_signed',
			label: 'Đơn đăng ký học đã ký',
			required: true,
			doc_type: null,
			hint: 'Đơn đăng ký học tải ở mục trên, in ra, ký tay rồi scan hoặc chụp rõ nét. Nhiều trang thì gộp vào 1 file PDF.',
		},
		{
			key: 'proposal_approved',
			label: 'Tờ trình đã duyệt',
			required: true,
			doc_type: null,
			hint: 'Tờ trình cử cán bộ kèm Bảng phân tích nhu cầu đào tạo, có xác nhận của Ban giám đốc. Nhiều trang thì gộp vào 1 file PDF.',
		},
	],
	external: [
		{
			key: 'national_id',
			label: 'Căn cước công dân',
			required: true,
			doc_type: 'national_id',
			hint: 'Cả 2 mặt: gộp vào 1 file PDF, hoặc chụp 2 mặt trong cùng 1 ảnh.',
		},
		{
			key: 'degree',
			label: 'Bằng tốt nghiệp',
			required: true,
			doc_type: 'degree',
			hint: 'Bản scan hoặc ảnh chụp bằng tốt nghiệp chuyên môn.',
		},
		{
			key: 'license',
			label: 'Chứng chỉ hành nghề',
			// Bắt buộc (TT Đào tạo chốt lại 2026-12-15); chưa có CCHN thì liên hệ Trung tâm Đào tạo – Chỉ đạo tuyến
			required: true,
			doc_type: 'license',
			hint: 'Bản scan hoặc ảnh chụp chứng chỉ hành nghề / giấy phép hành nghề. Chưa có chứng chỉ hành nghề: vui lòng liên hệ lại với Trung tâm Đào tạo – Chỉ đạo tuyến.',
		},
		{
			key: 'decision',
			label: 'Quyết định cử đi học',
			// Không bắt buộc: người tự đi học (không có đơn vị cử) không có quyết định này
			required: false,
			doc_type: 'decision',
			hint: 'Quyết định hoặc công văn của đơn vị cử bạn tham gia khóa học.',
		},
	],
};

// Dữ liệu cũ (1 PDF gộp đơn + tờ trình của nội viện) — chỉ hiển thị, không nộp mới
const LEGACY_KIND = {
	key: 'dossier',
	label: 'Hồ sơ nộp bổ sung (đơn + tờ trình, 1 file)',
	required: false,
	doc_type: null,
};
// Loại đã thôi yêu cầu: đơn cũ đã nộp vẫn hiển thị (legacy), không nộp / thay mới được.
// 'application_signed' từng nằm ở đây (2026-12-14) rồi được yêu cầu lại cho nội viện (2026-12-15).
const RETIRED_KINDS = [];

const ALL_KINDS = [...REGISTRATION_FILE_KINDS.internal, ...REGISTRATION_FILE_KINDS.external];
const UPLOADABLE_KINDS = ALL_KINDS.map((k) => k.key);
const DISPLAY_KINDS = [...ALL_KINDS, ...RETIRED_KINDS];
// Tên phần multipart khi gửi đăng ký
const FORM_FIELD = (key) => `files[${key}]`;

// Đợt thực hành GPHN (courseKind.js): người đi thực hành chính là người CHƯA có chứng chỉ /
// giấy phép hành nghề ⇒ không đòi CCHN. Các loại khác giữ như khóa ĐTLT.
const NOT_FOR_GPHN = ['license'];

/**
 * Loại hồ sơ của 1 đối tượng trong 1 loại khóa.
 * @param {string} source 'internal' | 'external'
 * @param {string} [courseKind] 'cme' (mặc định) | 'gphn'
 */
const kindsFor = (source, courseKind = 'cme') => {
	const list = REGISTRATION_FILE_KINDS[source] ?? [];
	return courseKind === 'gphn' ? list.filter((k) => !NOT_FOR_GPHN.includes(k.key)) : list;
};
const kindDef = (source, key, courseKind = 'cme') =>
	kindsFor(source, courseKind).find((k) => k.key === key) ?? null;
const labelOf = (key) =>
	key === LEGACY_KIND.key
		? LEGACY_KIND.label
		: (DISPLAY_KINDS.find((k) => k.key === key)?.label ?? key);

/**
 * Khóa loại còn thiếu.
 * @param {string} source 'internal' | 'external'
 * @param {Iterable<string>} presentKinds loại có file còn hiệu lực (chưa xóa, không bị từ chối)
 * @param {{ atSubmit?: boolean, courseKind?: string }} [opts] atSubmit = lúc gửi đăng ký: chỉ
 *   xét loại bắt buộc (required); mặc định xét cả loại nộp bổ sung sau (later) — dùng cho trạng
 *   thái hồ sơ. courseKind: loại khóa của lượt ghi danh (mặc định 'cme')
 * @returns {string[]}
 */
const missingKinds = (source, presentKinds, { atSubmit = false, courseKind = 'cme' } = {}) => {
	const have = new Set(presentKinds);
	if (source === 'internal' && have.has(LEGACY_KIND.key)) return [];
	return kindsFor(source, courseKind)
		.filter((k) => (k.required || (!atSubmit && k.later)) && !have.has(k.key))
		.map((k) => k.key);
};

/**
 * Loại không còn yêu cầu với đơn này nhưng đơn có file — để vẫn hiển thị: loại đã thôi yêu cầu,
 * và loại của cùng đối tượng mà loại khóa này không đòi (vd CCHN đã nộp cho đợt GPHN trước khi
 * bỏ yêu cầu). File của đối tượng kia không hiện.
 * @param {Iterable<string>} presentKinds
 * @param {string} [source]
 * @param {string} [courseKind]
 */
const retiredKindsIn = (presentKinds, source = null, courseKind = 'cme') => {
	const have = new Set(presentKinds);
	const listed = new Set(kindsFor(source, courseKind).map((k) => k.key));
	const stray = (REGISTRATION_FILE_KINDS[source] ?? []).filter(
		(k) => have.has(k.key) && !listed.has(k.key),
	);
	return [...RETIRED_KINDS.filter((k) => have.has(k.key)), ...stray];
};

const strip = (list) => list.map(({ doc_type: _d, ...k }) => k);
/**
 * Mô tả gửi FE (bỏ doc_type). `kinds` theo đối tượng là bộ của khóa ĐTLT (giữ nguyên hình dạng
 * cũ); `by_course_kind.gphn` là bộ của đợt thực hành GPHN.
 */
const publicKinds = () => ({
	internal: strip(kindsFor('internal')),
	external: strip(kindsFor('external')),
});
const publicKindsByCourse = () => ({
	gphn: {
		internal: strip(kindsFor('internal', 'gphn')),
		external: strip(kindsFor('external', 'gphn')),
	},
});

module.exports = {
	REGISTRATION_FILE_EXTENSIONS,
	ACCEPT_MESSAGE,
	LEGACY_KIND,
	UPLOADABLE_KINDS,
	FORM_FIELD,
	kindsFor,
	kindDef,
	labelOf,
	missingKinds,
	retiredKindsIn,
	publicKinds,
	publicKindsByCourse,
};
