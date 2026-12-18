// Form 'practice_registration' (đăng ký thực hành cấp GPHN trên cổng công khai, trang
// /dang-ky-thuc-hanh) — cùng route gửi với 'course_registration', khóa loại 'gphn'
// (courses/courseKind.js) dùng form này. Trường chung lấy nguyên khai báo của form ĐTLT;
// quy ước khai báo trường xem đầu formRegistry.js.
const { COURSE_REGISTRATION_FORM } = require('./formRegistry.courseRegistration');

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

const shared = (key, patch = {}) => {
	const f = COURSE_REGISTRATION_FORM.fields.find((x) => x.key === key);
	if (!f) throw new Error(`formRegistry.practiceRegistration: thiếu trường ${key}`);
	return { ...f, ...patch };
};

const PRACTICE_REGISTRATION_FORM = {
	key: 'practice_registration',
	module: 'TRAINING',
	title: 'Đăng ký thực hành GPHN',
	description:
		'Form đăng ký thực hành cấp giấy phép hành nghề trên cổng công khai — dữ liệu vào Sổ thực hành và in ra Đơn đề nghị thực hành.',
	variants: [{ key: 'public', label: 'Đăng ký công khai' }],
	// Khóa = SNAPSHOT_FIELDS trừ CME_ONLY_FIELDS (practiceRegistrationConstants.js)
	fields: [
		shared('source'),
		shared('full_name'),
		shared('dob'),
		shared('gender'),
		{
			key: 'birth_province',
			label: 'Nơi sinh (tỉnh/thành phố)',
			type: 'text',
			required: true,
			base: { maxLength: 100 },
		},
		shared('national_id'),
		shared('national_id_issued_date'),
		shared('national_id_issued_place'),
		shared('permanent_address', { label: 'Hộ khẩu thường trú' }),
		shared('address'),
		shared('phone'),
		shared('email'),
		shared('qualification', { label: 'Trình độ chuyên môn' }),
		shared('graduated_school', { label: 'Trường đào tạo' }),
		{ key: 'graduated_date', label: 'Ngày tốt nghiệp', type: 'date', required: true },
		{ key: 'degree_issued_date', label: 'Ngày cấp bằng', type: 'date', required: true },
		{
			key: 'practice_duration',
			label: 'Thời gian đăng ký thực hành',
			type: 'select',
			required: true,
			options: PRACTICE_DURATIONS.map((v) => ({ value: v, label: v })),
		},
		{
			key: 'desired_start_date',
			label: 'Ngày muốn bắt đầu thực hành',
			type: 'date',
			required: true,
		},
		{
			key: 'sending_unit',
			label: 'Đơn vị cử đi',
			type: 'text',
			when: { source: 'external' },
			base: { maxLength: 200 },
		},
		{
			key: 'vehicle_plate',
			label: 'Biển số xe gửi tại Bệnh viện',
			type: 'text',
			base: { maxLength: 20 },
		},
		shared('staff_number'),
		shared('department_id'),
		shared('invoice_org_name'),
		shared('invoice_org_address'),
		shared('invoice_tax_code'),
		shared('invoice_budget_code'),
		shared('invoice_email'),
		shared('rules_accepted', { label: 'Cam kết thực hiện nội quy thực hành' }),
		shared('declared_true'),
	],
};

module.exports = { PRACTICE_REGISTRATION_FORM, PRACTICE_DURATIONS };
