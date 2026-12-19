import type { CustomValues } from '@/shared/formConfig/types';
import type { DocFileCheck } from '@/shared/components/FileCheckNote/fileCheck.types';
import { BASE_URL } from '../../../shared/api/axios';
import { seg } from '../../../shared/api/path';

// Client riêng cho cổng công khai — KHÔNG dùng shared/api/axios.apiClient vì
// nó tự gắn Authorization/refresh-token cho phiên đăng nhập, không phù hợp
// với các trang không cần đăng nhập này (mirror cách features/auth/api/authApi.ts
// gọi thẳng fetch tới /auth/login).
async function send(path: string, options: RequestInit = {}): Promise<Response> {
	// FormData: để trình duyệt tự đặt Content-Type multipart kèm boundary
	const isForm = options.body instanceof FormData;
	return fetch(`${BASE_URL}/api/v1/public${path}`, {
		...options,
		headers: {
			...(isForm ? {} : { 'Content-Type': 'application/json' }),
			...(options.headers ?? {}),
		},
	});
}

// Lỗi validator: máy chủ để câu cụ thể ở errors[].msg, còn `message` chỉ là câu chung
// "Dữ liệu đầu vào không hợp lệ". 'Invalid value' là câu mặc định của express-validator.
const errorMessage = (json: { message?: string; errors?: { msg?: unknown }[] } | null): string => {
	const first = json?.errors?.[0]?.msg;
	if (typeof first === 'string' && first && first !== 'Invalid value') return first;
	return json?.message ?? 'Có lỗi xảy ra, vui lòng thử lại';
};

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
	const res = await send(path, options);
	const json = await res.json();
	if (!res.ok || !json.success) {
		throw new Error(errorMessage(json));
	}
	return json.data as T;
}

// Endpoint trả file (đơn đăng ký .docx): thành công là nội dung file, lỗi vẫn là JSON { message }
async function requestBlob(path: string, options: RequestInit = {}): Promise<Blob> {
	const res = await send(path, options);
	if (!res.ok) {
		const json = await res.json().catch(() => null);
		throw new Error(errorMessage(json));
	}
	return res.blob();
}

// Có file đính kèm ⇒ gửi multipart: field `data` = JSON form (giữ cấu trúc lồng
// nhau như members[]), `files` = các file (backend middlewares/uploadPublic.js).
const buildBody = (data: object, files?: File[]): BodyInit => {
	if (!files?.length) return JSON.stringify(data);
	const form = new FormData();
	form.append('data', JSON.stringify(data));
	files.forEach((f) => form.append('files', f));
	return form;
};

// Gửi kèm file (multipart): captcha đi trong header để máy chủ kiểm TRƯỚC khi nhận file
// (backend publicPortalController.captchaBeforeUpload) — bot không qua captcha không ghi được
// byte nào xuống đĩa. Header chỉ nhận ký tự Latin-1: token captcha là ASCII.
type CaptchaFields = { captcha_token?: string; captcha_answer?: string };
const captchaHeaders = (data: CaptchaFields): Record<string, string> => ({
	'X-Captcha-Token': data.captcha_token ?? '',
	'X-Captcha-Answer': data.captcha_answer ?? '',
});
const withoutCaptcha = <T extends CaptchaFields>(data: T) =>
	Object.fromEntries(
		Object.entries(data).filter(([k]) => k !== 'captcha_token' && k !== 'captcha_answer'),
	) as Omit<T, 'captcha_token' | 'captcha_answer'>;

/** Số file đính kèm tối đa trên cổng công khai — khớp MAX_FILES ở backend (định dạng/dung lượng: useUploadPolicy) */
export const PUBLIC_UPLOAD_MAX_FILES = 10;

export interface PublicCourse {
	id: string;
	name: string;
	description: string | null;
	start_date: string | null;
	end_date: string | null;
	/** Hạn đăng ký (null = không giới hạn) */
	enrollment_end_date: string | null;
	program_name: string | null;
	/** Người đăng ký chọn 1 trong các chương trình này (khóa chỉ có 1 thì tự chọn) */
	programs: PublicProgram[];
	/** 'gphn' = đợt thực hành cấp GPHN (bộ hồ sơ riêng), 'cme' = còn lại. Máy chủ cũ không gửi. */
	kind?: CourseKind;
}

export type CourseKind = 'cme' | 'gphn';

export interface PublicProgram {
	id: string;
	code: string | null;
	name: string;
	description?: string | null;
	duration?: string | null;
	target_audience?: string | null;
	trainee_type_name?: string | null;
	theory_hours?: number | null;
	practice_hours?: number | null;
	tuition_fee?: number | null;
	lesson_count: number;
	/** Khóa ĐTLT / CTCV (class_rule = 1): sĩ số lớp — tối thiểu để mở, tối đa (null = không giới hạn),
	 *  đã duyệt, số người trong danh sách chờ của chương trình. */
	class_rule: number;
	class_min: number;
	class_max: number | null;
	class_approved: number;
	class_waiting: number;
	/** Nội dung theo thứ tự: bài lý thuyết hoặc vòng thực hành GPHN */
	lessons: PublicProgramLesson[];
}

export interface PublicProgramLesson {
	title: string;
	kind: 'theory' | 'rotation';
	theory_hours?: number | null;
	practice_hours?: number | null;
	/** Khoa thực hành của vòng ("Khoa A / Khoa B" = chọn 1 trong) */
	departments?: string | null;
	duration: string | null;
}

export interface TraineeTypeOption {
	id: string;
	name: string;
}

// Server chọn chế độ (backend utils/captcha.js): proof-of-work mặc định (trình
// duyệt tự giải ngầm), hoặc Cloudflare Turnstile / Google reCAPTCHA v2 khi đã
// cấu hình khóa.
export type Captcha =
	| {
			provider: 'pow';
			token: string;
			bits: number;
			expires_in: number;
			/** Server từ chối mã được gửi sớm hơn ngần này giây kể từ lúc cấp (chống bot) */
			min_fill_sec?: number;
	  }
	| { provider: 'turnstile'; site_key: string; action: string }
	/** enterprise: khóa Google Cloud — tải enterprise.js, gọi grecaptcha.enterprise */
	| { provider: 'recaptcha'; site_key: string; enterprise?: boolean };

export const getOpenCourses = () => request<PublicCourse[]>('/courses');
export const getTraineeTypes = () => request<TraineeTypeOption[]>('/trainee-types');
export const getCaptcha = () => request<Captcha>('/captcha');

/** Công tắc chức năng ở Cấu hình hệ thống mà cổng công khai cần (ẩn menu / khối đã tắt) */
export interface PublicFeatures {
	tt32: boolean;
	/** Hồ sơ chương trình TT 32 (mặc định tắt): tab "Chương trình đã ban hành" ở trang công khai */
	program_dossier: boolean;
	data_requests: boolean;
}
export const getPublicFeatures = () => request<PublicFeatures>('/features');

export type RegistrationSource = 'internal' | 'external';

/** Đăng ký khóa học công khai — khóa trường khớp backend registrationConstants.SNAPSHOT_FIELDS */
export interface RegisterPayload {
	source: RegistrationSource;
	full_name: string;
	dob?: string;
	gender?: string;
	ethnicity?: string;
	hometown?: string;
	national_id?: string;
	national_id_issued_date?: string;
	national_id_issued_place?: string;
	permanent_address?: string;
	address?: string;
	phone?: string;
	email?: string;
	qualification?: string;
	graduated_school?: string;
	graduated_year?: number;
	graduated_major?: string;
	degree_number?: string;
	degree_registry_number?: string;
	workplace?: string;
	work_specialty?: string;
	work_seniority?: string;
	trainee_type_id?: string;
	/** Đợt thực hành GPHN (form 'practice_registration') */
	birth_province?: string;
	graduated_date?: string;
	degree_issued_date?: string;
	practice_duration?: string;
	desired_start_date?: string;
	sending_unit?: string;
	vehicle_plate?: string;
	/** Chỉ nội viện */
	staff_number?: string;
	department_id?: string;
	/** Chỉ ngoại viện, tùy chọn */
	invoice_org_name?: string;
	invoice_org_address?: string;
	invoice_tax_code?: string;
	invoice_budget_code?: string;
	invoice_email?: string;
	rules_accepted: boolean;
	declared_true: boolean;
	/** Đồng ý cho Bệnh viện xử lý dữ liệu cá nhân */
	data_consent: boolean;
	/** Đồng ý riêng cho dữ liệu nhạy cảm (Dân tộc) — không tích thì máy chủ không lưu trường đó */
	sensitive_consent?: boolean;
	/** Trường tùy chỉnh (Cấu hình form 'course_registration') */
	custom?: CustomValues;
	course_id: string;
	program_id?: string;
	captcha_token: string;
	captcha_answer: string;
	website?: string; // honeypot — luôn để trống, ẩn khỏi người dùng thật bằng CSS
}

/** Mọi nhánh đăng ký trả cùng hình dạng này (kể cả khi bị chặn ngầm) */
export interface RegisterResult {
	submitted: boolean;
	registration_code: string;
	/** JWT 30 phút để tải đơn ngay ở màn "đăng ký thành công" */
	download_token: string;
	/** Giấy tờ chưa gắn được vào đơn (đơn vẫn đã lưu) — nộp lại ở Tra cứu đơn. Máy chủ cũ không gửi. */
	files_failed?: { kind: string; label: string }[];
	/** Link nhóm Zalo của lớp (chương trình đã chọn) — null khi lớp chưa có nhóm. Máy chủ cũ không gửi. */
	zalo_group_url?: string | null;
}

export type RegistrationFileKind =
	| 'application_signed' // nội viện
	| 'proposal_approved' // nội viện
	| 'national_id'
	| 'degree'
	| 'license'
	| 'decision'; // ngoại viện

export interface RegistrationFileKindDef {
	key: RegistrationFileKind;
	label: string;
	hint: string;
	/** Bắt buộc lúc gửi đăng ký */
	required: boolean;
	/** Không bắt buộc lúc gửi, nộp bổ sung sau được (tờ trình nội viện) — vẫn tính là "còn thiếu" */
	later?: boolean;
}

export interface RegistrationAttachmentRules {
	/** ['.pdf', '.jpg', '.jpeg', '.png'] */
	extensions: string[];
	/** Dung lượng tối đa mỗi file (MB) — = UPLOAD_MAX_MB */
	max_size_mb: number;
	/** Bộ hồ sơ của khóa ĐTLT theo đối tượng */
	kinds: Record<RegistrationSource, RegistrationFileKindDef[]>;
	/** Bộ hồ sơ riêng theo loại khóa (đợt GPHN không đòi CCHN). Máy chủ cũ không gửi. */
	by_course_kind?: Partial<Record<CourseKind, Record<RegistrationSource, RegistrationFileKindDef[]>>>;
}

/** Loại hồ sơ cần nộp của 1 đối tượng ở 1 loại khóa (không có bộ riêng ⇒ bộ ĐTLT). */
export const attachmentKindsFor = (
	rules: RegistrationAttachmentRules,
	source: RegistrationSource,
	courseKind: CourseKind | undefined,
): RegistrationFileKindDef[] =>
	(courseKind && rules.by_course_kind?.[courseKind]?.[source]) || rules.kinds[source] || [];

/** 1 dòng hồ sơ của 1 lượt đăng ký. Luôn có đủ các loại của đối tượng (theo thứ tự trong rules),
 *  thêm dòng 'dossier' ở cuối nếu đơn cũ có file gộp. */
export interface RegistrationFileItem {
	kind: RegistrationFileKind | 'dossier';
	label: string;
	required: boolean;
	/** Nộp bổ sung sau được (tờ trình nội viện) */
	later?: boolean;
	/** true = file gộp nộp theo cách cũ (chỉ xem, không nộp mới) */
	legacy: boolean;
	/** null = chưa nộp (hoặc file đã bị xóa) */
	uploaded_at: string | null;
	file_name: string | null;
	/** Link /uploads có chữ ký. Luôn null ở cổng công khai; null ở quản trị khi thiếu trainees:read_sensitive */
	file_url: string | null;
	mime_type: string | null;
	/** Ngoại viện: trạng thái duyệt của dòng trainee_documents; nội viện / chưa nộp: null */
	review_status: 'pending' | 'approved' | 'rejected' | null;
	/** Kết quả tự kiểm tra loại file (OCR / QR) — chỉ để cảnh báo; null = chưa nộp / loại không kiểm */
	check?: RegistrationFileCheck | null;
}

/** Mã cảnh báo của bước tự kiểm tra (backend docCheckRules.js WARNING_MESSAGES + 'duplicate') */
export type RegistrationFileCheckWarning =
	| 'blank'
	| 'low_resolution'
	| 'duplicate'
	| 'id_mismatch'
	| 'cccd_missing_front'
	| 'cccd_missing_back'
	| 'name_not_found';

/**
 * Kết quả tự kiểm tra 1 file hồ sơ (backend docCheckService.present): phần đoán loại giấy tờ
 * (`level`, `message`, `warnings`) + khối `signature` (kiểm chữ ký — null khi công tắc
 * TRAINING_DOC_SIGNATURE_CHECK tắt hoặc loại giấy tờ không kiểm, ví dụ CCCD).
 */
export type RegistrationFileCheck = DocFileCheck<RegistrationFileCheckWarning>;

/** Kết quả nộp / thay 1 file (công khai và cổng nhân viên) */
export interface RegistrationFileUploadResult {
	kind: RegistrationFileKind;
	uploaded_at: string;
	/** Khóa loại bắt buộc còn thiếu sau lần nộp này */
	files_missing: RegistrationFileKind[];
}

/** Gửi đăng ký: luôn multipart — `data` = JSON form, mỗi loại hồ sơ 1 phần `files[<kind>]` */
export const registerCourse = (data: RegisterPayload, files: Partial<Record<RegistrationFileKind, File>>) => {
	const form = new FormData();
	form.append('data', JSON.stringify(withoutCaptcha(data)));
	(Object.entries(files) as [RegistrationFileKind, File | undefined][]).forEach(([kind, file]) => {
		if (file) form.append(`files[${kind}]`, file);
	});
	return request<RegisterResult>('/course-registration', { method: 'POST', body: form, headers: captchaHeaders(data) });
};

export interface CourseRegistrationRules {
	version: string;
	rules: string[];
	/** Đợt thực hành GPHN: Nội quy thực hành + lựa chọn thời gian đăng ký thực hành */
	by_course_kind?: { gphn?: { version: string; rules: string[]; practice_durations?: string[] } };
	/** Gợi ý "Nơi cấp" CCCD */
	id_issue_places: string[];
	attachments: RegistrationAttachmentRules;
	/** Nguyên văn câu cam kết máy chủ sẽ lưu vào bản ghi xác nhận điện tử */
	consent: RegistrationConsentText;
}
export interface RegistrationConsentText {
	version: string;
	commitments: { rules: string; declared: string; data: string; sensitive?: string };
	/** Đợt thực hành GPHN: câu cam kết theo Nội quy thực hành */
	commitments_by_course_kind?: { gphn?: { rules?: string } };
	signature_note: string;
	/** Thông báo xử lý dữ liệu cá nhân — người đăng ký đọc trước khi đồng ý */
	privacy_notice?: PrivacyNotice;
}
export interface PrivacyNotice {
	version: string;
	title: string;
	sections: { title: string; items: string[] }[];
}
export const getCourseRegistrationRules = () => request<CourseRegistrationRules>('/course-registration/rules');

export interface RegistrationStaff {
	full_name: string;
	department_id: string;
	department_name: string;
	qualification: string | null;
	/** Email trong hồ sơ nhân sự đã che (null = không có email thật) */
	email_masked: string | null;
	/** Trường hồ sơ trong CSDL đã có (chỉ tên trường, không có giá trị) — form ẩn, máy chủ tự điền khi gửi */
	known_fields?: string[];
}
// Không khớp ⇒ 404 với thông báo chung (không lộ mã nhân viên có tồn tại hay không)
export const checkRegistrationStaff = (staff_number: string, full_name: string) =>
	request<RegistrationStaff>('/course-registration/staff-check', {
		method: 'POST',
		body: JSON.stringify({ staff_number, full_name }),
	});

/** Yếu tố xác thực của 1 đơn — luôn gửi trong body (POST), không đưa lên URL */
export type RegistrationProof = { national_id: string } | { email: string } | { download_token: string };

export interface RegistrationStatus {
	registration_code: string;
	full_name: string;
	source: RegistrationSource;
	course_name: string;
	program_name: string | null;
	enrollment_status: 'pending' | 'approved' | 'rejected' | 'waitlisted' | string;
	registered_at: string;
	/** true khi lượt ghi danh còn pending / waitlisted — được nộp / thay file */
	can_upload: boolean;
	/** file_url luôn null ở cổng công khai */
	files: RegistrationFileItem[];
	files_missing: RegistrationFileKind[];
	/** Yêu cầu về dữ liệu cá nhân đã gửi cho đơn này (mới nhất trước); null = chức năng đã tắt */
	data_requests?: RegistrationDataRequest[] | null;
}
const registrationPath = (code: string, action: 'status' | 'application' | 'details' | 'amend' | 'data-request') =>
	`/course-registration/${encodeURIComponent(code)}/${seg(action)}`;

export const getRegistrationStatus = (code: string, proof: RegistrationProof) =>
	request<RegistrationStatus>(registrationPath(code, 'status'), {
		method: 'POST',
		body: JSON.stringify(proof),
	});
/** Đơn đăng ký học (.docx) in từ bản khai đã gửi — trang Theo dõi đơn (CCCD / download_token, không nhận email) */
export const downloadRegistrationApplication = (code: string, proof: { national_id: string } | { download_token: string }) =>
	requestBlob(registrationPath(code, 'application'), { method: 'POST', body: JSON.stringify(proof) });
/** Trang Theo dõi đơn đăng ký: mọi đơn của 1 số CCCD có ngày sinh khớp (mới nhất trước); không có ⇒ lỗi 404 */
export const findRegistrationsByNationalId = (national_id: string, dob: string) =>
	request<RegistrationStatus[]>('/course-registration/lookup', {
		method: 'POST',
		body: JSON.stringify({ national_id, dob }),
	});
/** Bản khai đầy đủ để điền sẵn form sửa (mã + CCCD / download_token, không nhận email) */
export interface RegistrationEditable {
	registration_code: string;
	source: RegistrationSource;
	/** Loại khóa của đơn — 'gphn' sửa bằng bộ ô của form đăng ký thực hành */
	course_kind?: CourseKind;
	enrollment_status: string | null;
	/** Còn chờ duyệt và chưa sửa quá số lần cho phép */
	can_edit: boolean;
	/** Lý do không sửa được (null = sửa được) */
	closed_reason: string | null;
	amendments_left: number;
	snapshot: Record<string, string | number | null | undefined>;
	/** null với nội viện */
	invoice: Record<string, string | null> | null;
	custom: CustomValues;
	/** Nội viện: phần lấy từ hồ sơ nhân sự (không sửa ở đây) + email nhận OTP đã che */
	staff: {
		staff_number: number | string | null;
		full_name: string | null;
		department_id: string | null;
		department_name: string | null;
		qualification: string | null;
		email_masked: string | null;
	} | null;
	amendments: { seq: number; created_at: string; reason: string; fields: string[] }[];
	/** Yêu cầu về dữ liệu cá nhân đã gửi và kết quả; null = chức năng đã tắt */
	data_requests?: RegistrationDataRequest[] | null;
}

export type DataRequestType = 'withdraw_registration' | 'withdraw_consent' | 'delete' | 'copy' | 'restrict' | 'other';
export interface RegistrationDataRequest {
	id: number;
	type: DataRequestType;
	type_label: string;
	content: string | null;
	status: 'open' | 'done' | 'rejected';
	created_at: string;
	due_at: string;
	handled_at: string | null;
	resolution: string | null;
}
export interface DataRequestPayload {
	type: DataRequestType;
	content?: string;
	captcha_token: string;
	captcha_answer: string;
}
/** Gửi yêu cầu về dữ liệu cá nhân (mã + CCCD / download_token, không nhận email) */
export const createRegistrationDataRequest = (
	code: string,
	proof: { national_id: string } | { download_token: string },
	payload: DataRequestPayload,
) =>
	request<{ request: RegistrationDataRequest; data_requests: RegistrationDataRequest[] }>(
		registrationPath(code, 'data-request'),
		{ method: 'POST', body: JSON.stringify({ ...proof, ...payload }) },
	);
export const getRegistrationDetails = (code: string, proof: RegistrationProof) =>
	request<RegistrationEditable>(registrationPath(code, 'details'), {
		method: 'POST',
		body: JSON.stringify(proof),
	});

/** Bản sửa: đúng các trường của form đăng ký (trừ khóa học / nội quy) + lý do + ký lại */
export type AmendPayload = Omit<RegisterPayload, 'course_id' | 'program_id' | 'rules_accepted' | 'website'> & {
	/** Yếu tố thứ hai ĐANG lưu (CCCD cũ / download_token) — body còn chứa CCCD mới */
	access: { national_id: string } | { download_token: string };
	reason: string;
};
export interface AmendResult {
	seq: number;
	consent_hash: string;
	fields: string[];
	identity_changed: boolean;
	/** Trạng thái tra cứu sau khi sửa */
	status: RegistrationStatus;
}
export const amendRegistration = (code: string, payload: AmendPayload) =>
	request<AmendResult>(registrationPath(code, 'amend'), {
		method: 'POST',
		body: JSON.stringify(payload),
	});

/** Nộp / thay 1 loại hồ sơ của đơn (chỉ khi lượt ghi danh còn chờ duyệt) */
export const uploadRegistrationFile = (
	code: string,
	proof: RegistrationProof,
	kind: RegistrationFileKind,
	file: File,
) => {
	const form = new FormData();
	form.append('file', file);
	// Yếu tố thứ hai đi trong header để máy chủ kiểm TRƯỚC khi nhận file (không nhận email ở bước này)
	return request<RegistrationFileUploadResult>(`/course-registration/${encodeURIComponent(code)}/files/${seg(kind)}`, {
		method: 'POST',
		body: form,
		headers: { 'X-Registration-Proof': encodeURIComponent(JSON.stringify(proof)) },
	});
};

/**
 * Kiểm trước 1 file vừa chọn (backend docCheck/docCheckPrecheck.js) — chỉ gợi ý, không chặn gửi.
 * done = đã đọc file (level: ok đúng loại / warn có vẻ nhầm hoặc có lỗi rõ / info chưa đọc được);
 * busy / skipped / disabled / error = không có kết luận (sau khi gửi đơn vẫn được kiểm).
 */
export interface RegistrationPrecheck {
	status: 'done' | 'busy' | 'skipped' | 'disabled' | 'error';
	level?: 'ok' | 'warn' | 'info';
	verdict?: 'ok' | 'mismatch' | 'unclear' | null;
	/** Loại giấy tờ máy đoán khi nộp nhầm ô */
	detected_label?: string | null;
	message?: string;
	warnings?: { code: string; message: string }[];
}

/** nationalId: số CCCD đang khai (nếu có) — để so với mã QR trên thẻ */
export const precheckRegistrationFile = (kind: RegistrationFileKind, file: File, nationalId?: string) => {
	const form = new FormData();
	form.append('file', file);
	if (nationalId) form.append('data', JSON.stringify({ national_id: nationalId }));
	return request<RegistrationPrecheck>(`/course-registration/precheck/${seg(kind)}`, { method: 'POST', body: form });
};

export interface DraftProposalPayload {
	course_id: string;
	program_id?: string;
	staff_number: string;
	full_name: string;
	/** Để in năm sinh trong bảng danh sách */
	dob?: string;
}

/** Đơn đăng ký học điền sẵn (.docx) — in, ký tay, nộp bản giấy ngày khai giảng. Nội viện: kèm mã NV. */
export type DraftApplicationPayload = Omit<
	RegisterPayload,
	'rules_accepted' | 'declared_true' | 'data_consent' | 'sensitive_consent' | 'custom' | 'captcha_token' | 'captcha_answer' | 'website'
>;
export const downloadDraftApplication = (data: DraftApplicationPayload) =>
	requestBlob('/course-registration/draft/application', { method: 'POST', body: JSON.stringify(data) });

/** Tờ trình + Bảng phân tích nhu cầu nháp (.docx) */
export const downloadDraftProposal = (data: DraftProposalPayload) =>
	requestBlob('/course-registration/draft/proposal', { method: 'POST', body: JSON.stringify(data) });

export interface LookupResult {
	full_name: string;
	course_name: string;
	enrollment_status: 'pending' | 'approved' | 'rejected' | 'waitlisted' | string;
	result: string | null;
	score: number | null;
	cert_no: string | null;
	issue_date: string | null;
}

export const lookupByNationalId = (nationalId: string, dob: string, fullName: string) =>
	request<LookupResult[]>('/lookup', {
		method: 'POST',
		body: JSON.stringify({ national_id: nationalId, dob, full_name: fullName }),
	});

// ─── Đăng ký đề tài công khai ────────────────────────────────────────────────
export interface PublicTopicRound {
	id: string;
	name: string;
	year: number;
	round_type_id: string | null;
	round_type_name: string | null;
	registration_start: string | null;
	registration_end: string | null;
}

export interface SimpleOption {
	id: string;
	name: string;
}

export interface TokenTopicRound extends PublicTopicRound {
	status: string;
	registration_open: boolean;
}

export const getOpenTopicRounds = () => request<PublicTopicRound[]>('/topic-rounds');
// Đợt theo public_token trong link đăng ký (?token=) — dùng cho cả cổng công
// khai lẫn form khoa/phòng. Token sai ⇒ throw với thông báo của server.
export const getTopicRoundByToken = (token: string) =>
	request<TokenTopicRound>(`/topic-rounds/by-token/${encodeURIComponent(token)}`);
export const getPublicCategories = () => request<SimpleOption[]>('/categories');
export const getPublicDepartments = () => request<SimpleOption[]>('/departments');
export const getPublicLevels = (roundId: string) =>
	request<SimpleOption[]>(`/levels?round_id=${encodeURIComponent(roundId)}`);

export interface TopicRegisterMember {
	full_name: string;
	role: 'secretary' | 'member';
	staff_number: string;
	phone: string;
	/** Chức danh chuyên môn */
	position: string;
	department_id?: string;
	email?: string;
}

export interface TopicRegisterPayload {
	/** Người đăng ký = chủ nhiệm đề tài */
	full_name: string;
	staff_number: string;
	phone: string;
	position: string;
	/** Khoa phòng của chủ nhiệm — trống thì lấy khoa/phòng của đề tài */
	member_department_id?: string;
	email?: string;
	title: string;
	description?: string;
	round_id: string;
	department_id: string;
	category_id: string;
	members?: TopicRegisterMember[];
	/** Trường tùy chỉnh (Cấu hình form) */
	custom?: CustomValues;
	captcha_token: string;
	captcha_answer: string;
	website?: string; // honeypot — luôn để trống
}

export const registerTopic = (data: TopicRegisterPayload, files?: File[]) =>
	request<{ topic_id: string | null }>('/topic-registration', {
		method: 'POST',
		// Kèm file ⇒ multipart, captcha chuyển sang header; không file ⇒ JSON như cũ
		...(files?.length
			? { body: buildBody(withoutCaptcha(data), files), headers: captchaHeaders(data) }
			: { body: buildBody(data) }),
	});

// ─── Tra cứu hồ sơ đề tài theo mã ────────────────────────────────────────────
export interface TopicStatus {
	id: string;
	title: string;
	status: 'submitted' | 'approved' | 'rejected' | 'supplement' | 'cancelled';
	created_at: string;
	updated_at: string | null;
}

// contact: email hoặc số điện thoại của 1 thành viên đề tài (đã nhập khi nộp hồ sơ)
export const getTopicStatus = (topicId: string, contact: string) =>
	request<TopicStatus>(`/topics/${encodeURIComponent(topicId)}/status?contact=${encodeURIComponent(contact)}`);

// ─── Thư viện đề tài công khai ───────────────────────────────────────────────
export interface FeaturedTopic {
	id: string;
	title: string;
	description: string | null;
	article_type: 'de_tai' | 'bai_bao';
	journal_name: string | null;
	publish_date: string | null;
	created_at: string;
	department_name: string | null;
	round_year: number | null;
	category_name: string | null;
}

export const getFeaturedTopics = () => request<FeaturedTopic[]>('/featured-topics');

// ─── Công khai theo Thông tư 32/2023/TT-BYT Điều 4 khoản 1 (điểm b, d, h) ────────────────
export interface PublicCmeDocument {
	id: string;
	title: string;
	source_type: 'file' | 'link' | null;
	external_url: string | null;
	file_name: string | null;
	file_url: string | null;
}
export interface PublicCmeProgram {
	id: string;
	code: string | null;
	name: string;
	version: string | null;
	target_audience: string | null;
	objectives: string | null;
	theory_hours: number | null;
	practice_hours: number | null;
	credit_hours: number | null;
	assessment_method: string | null;
	completion_criteria: string | null;
	lecturer_requirements: string | null;
	source_type: 'internal' | 'external' | null;
	source_org: string | null;
	issue_decision_no: string | null;
	issue_decision_date: string | null;
	field_name: string | null;
	decision_file_url: string | null;
	documents: PublicCmeDocument[];
}
export interface PublicCmePlanClass {
	program_name: string;
	class_no: number;
	start_date: string | null;
	end_date: string | null;
	location: string | null;
	lecturer_name: string | null;
	lecturer_degree: string | null;
	theory_hours: number | null;
	practice_hours: number | null;
	assessment_method: string | null;
}
export interface PublicCmePlan {
	id: string;
	name: string;
	start_date: string | null;
	end_date: string | null;
	delivery_mode: 'in_person' | 'blended' | null;
	plan_published_at: string | null;
	objectives: string | null;
	description: string | null;
	classes: PublicCmePlanClass[];
}
export const getPublicCmePrograms = () => request<PublicCmeProgram[]>('/cme/programs');
export const getPublicCmePlans = () => request<PublicCmePlan[]>('/cme/plans');

// ─── Hội nghị: đăng ký qua QR, vé QR, bài kiểm tra cuối buổi ─────────────────────
export interface PublicSeminar {
	id: string;
	title: string;
	location: string | null;
	start_date: string | null;
	end_date: string | null;
	/** 'HH:mm' */
	start_time?: string | null;
	end_time?: string | null;
	date_text: string | null;
	grants_cme: boolean;
	cme_default_credits: number | null;
	registration_open: boolean;
}

export interface SeminarRegisterPayload {
	title_prefix?: string;
	full_name: string;
	/** Nội viện: chỉ cần họ tên + mã NV, backend tự lấy phần còn lại */
	staff_number?: string;
	dob?: string;
	gender?: string;
	phone?: string;
	email?: string;
	organization?: string;
	department_raw?: string;
	qualification_raw?: string;
	source: 'internal' | 'external';
	/** Trường tùy chỉnh (Cấu hình form 'seminar_participant') */
	custom?: CustomValues;
	captcha_token: string;
	captcha_answer: string;
	website?: string; // honeypot
}

export interface SeminarTicket {
	title_prefix: string | null;
	full_name: string;
	organization: string | null;
	checked_in_at: string | null;
	seminar: Pick<
		PublicSeminar,
		'title' | 'location' | 'start_date' | 'end_date' | 'start_time' | 'end_time' | 'date_text' | 'grants_cme'
	>;
	/** Các đề kiểm tra của hội nghị (đã soạn câu hỏi), theo thứ tự */
	tests: SeminarTicketTest[];
	cme: { certificate_no: string; year: number; credits: number | null } | null;
}

/** 1 đề kiểm tra trên vé */
export interface SeminarTicketTest {
		id: string;
		title: string;
		/** Phải nộp (và đạt) đề này mới đủ điều kiện CME */
		counts_for_cme: boolean;
		open: boolean;
		/** off = BTC chưa bật · scheduled = chưa tới giờ · open · closed = quá giờ */
		state?: 'off' | 'scheduled' | 'open' | 'closed';
		/** Mở bài: date + start_time · dừng tiếp nhận: end_date + end_time (YYYY-MM-DD) */
		window?: { date: string; end_date?: string; start_time: string | null; end_time: string | null } | null;
		question_count?: number;
		/** Tổng điểm bài kiểm tra */
		max_score?: number | null;
		/** Thời gian làm bài (phút) — null = không giới hạn */
		duration_minutes?: number | null;
		pass_score?: number | null;
		/** Có giới hạn thời gian: đủ điều kiện nhưng chưa bấm "Bắt đầu" */
		can_start?: boolean;
		/** Đã bắt đầu nhưng hết giờ mà chưa nộp */
		expired?: boolean;
		/** Giây còn lại tới hạn nộp khi đang làm bài — null = không giới hạn */
		remaining_seconds?: number | null;
		submitted_at: string | null;
		/** Bài nộp qua QR chung của đề, không được tính vào điều kiện CME */
		cme_excluded?: boolean;
		/**
		 * Chỉ trên vé: bài đã nộp qua QR chung (nhập họ tên). Vé coi như chưa làm và vẫn cho làm
		 * lại (ghi đè bài này) — phòng người khác nhập tên làm thay.
		 */
		qr_result?: {
			submitted_at: string;
			score: number | null;
			max_score: number | null;
			passed: boolean | null;
			/** Đề tính bài nộp qua QR chung vào điều kiện CME */
			counts_for_cme: boolean;
		} | null;
		correct: number | null;
		total: number | null;
		score?: number | null;
		passed?: boolean | null;
		/** Chỉ có khi đang làm bài (đã điểm danh + bài kiểm tra đang mở + chưa nộp) — đã trộn theo vé */
		questions: { q: string; image: string | null; options: string[]; points?: number }[] | null;
}

export const getPublicSeminar = (token: string) =>
	request<PublicSeminar>(`/seminars/${encodeURIComponent(token)}`);
export interface SeminarStaff {
	full_name: string;
	title_prefix: string | null;
	department_name: string | null;
	qualification: string | null;
}
/** Họ tên + mã NV ⇒ thông tin nhân viên (có captcha: mã NV là nửa định danh nội viện) */
export const lookupSeminarStaff = (
	token: string,
	data: { full_name: string; staff_number: string; captcha_token: string; captcha_answer: string },
) =>
	request<SeminarStaff>(`/seminars/${encodeURIComponent(token)}/staff-lookup`, {
		method: 'POST',
		body: JSON.stringify(data),
	});
/** Mất mã QR ⇒ mã vé. Nội viện: họ tên + mã NV; ngoại viện: họ tên + ngày sinh (YYYY-MM-DD) đã khai */
export const lookupSeminarTicket = (
	token: string,
	data: {
		source: 'internal' | 'external';
		full_name: string;
		staff_number?: string;
		dob?: string;
		captcha_token: string;
		captcha_answer: string;
	},
) =>
	request<{ ticket_code: string }>(`/seminars/${encodeURIComponent(token)}/ticket-lookup`, {
		method: 'POST',
		body: JSON.stringify(data),
	});
export const registerSeminar = (token: string, data: SeminarRegisterPayload) =>
	request<{ ticket_code: string }>(`/seminars/${encodeURIComponent(token)}/register`, {
		method: 'POST',
		body: JSON.stringify(data),
	});
export const getSeminarTicket = (code: string) =>
	request<SeminarTicket>(`/seminar-tickets/${encodeURIComponent(code)}`);
/** Link tải ảnh thẻ đại biểu (PNG, attachment) — cho trình duyệt trong Zalo/Facebook không tải được blob */
export const seminarTicketBadgeUrl = (code: string) =>
	`${BASE_URL}/api/v1/public/seminar-tickets/${encodeURIComponent(code)}/qr.png`;
/** Link file lịch .ics của vé — mở bằng link thường (không fetch) để điện thoại hiện "Thêm vào Lịch" */
export const seminarTicketCalendarUrl = (code: string) =>
	`${BASE_URL}/api/v1/public/seminar-tickets/${encodeURIComponent(code)}/calendar`;
export const startSeminarTest = (code: string, testId: string) =>
	request<SeminarTicket>(
		`/seminar-tickets/${encodeURIComponent(code)}/tests/${encodeURIComponent(testId)}/start`,
		{ method: 'POST' },
	);
// ─── QR chung của 1 đề kiểm tra: quét → nhập họ tên → làm bài ─────────────────

/** Trang nhập họ tên (chưa có câu hỏi) */
export interface SeminarTestQrInfo {
	seminar: SeminarTicket['seminar'];
	/** Token trang đăng ký hội nghị (/hoi-nghi/<token>); null khi không còn nhận đăng ký */
	register_token: string | null;
	/** Chỉ người đã điểm danh mới vào làm bài */
	require_check_in: boolean;
	test: Pick<
		SeminarTicketTest,
		'title' | 'state' | 'window' | 'question_count' | 'max_score' | 'duration_minutes' | 'pass_score'
	> & {
		/** BTC đang bật làm bài qua QR chung */
		enabled: boolean;
		/** Bài nộp qua QR chung có tính vào điều kiện cấp CME không */
		counts_for_cme: boolean;
	};
}
/** Người tham dự trùng họ tên — chọn "là tôi" (không phải ai ⇒ phải đăng ký trước) */
export interface SeminarTestQrChoice {
	id: string;
	full_name: string;
	/** Gợi ý đơn vị đã che bớt (chữ cái đầu mỗi từ) — đủ để nhận ra mình */
	organization: string | null;
	/** Khách đã tự thêm qua QR chung trước đó */
	guest: boolean;
}
export type SeminarTestQrEnter =
	/** registered: false = dòng "tự thêm khi làm bài" có từ trước khi bắt buộc đăng ký */
	| { attempt_code: string; registered: boolean }
	| { choices: SeminarTestQrChoice[] }
	/** Ngoại viện nhưng họ tên chỉ trùng người nội viện — gợi ý chọn Nội viện */
	| { internal_match: true }
	/** Ngoại viện, họ tên trùng người đã đăng ký có vé QR riêng — người đó phải làm bài trên vé */
	| { ticket_holder: true }
	/** Chưa có trong danh sách đăng ký — phải đăng ký hội nghị trước khi làm bài */
	| { not_registered: true };
/** Lượt làm bài qua QR chung */
export interface SeminarTestAttempt {
	title_prefix: string | null;
	full_name: string;
	organization: string | null;
	source: 'internal' | 'external';
	/** Khớp người đã có trong danh sách đăng ký (false = hệ thống tự thêm khi vào làm bài) */
	registered: boolean;
	checked_in: boolean;
	/** Khách (tự thêm khi vào làm bài) đã được ban tổ chức duyệt — chưa duyệt thì chưa được cấp CME */
	approved: boolean;
	seminar: SeminarTicket['seminar'];
	qr_enabled: boolean;
	/** Đề bắt buộc điểm danh mới làm bài qua QR chung */
	require_check_in: boolean;
	counts_for_cme: boolean;
	test: SeminarTicketTest;
}
export const getSeminarTestQr = (token: string) =>
	request<SeminarTestQrInfo>(`/seminar-test-qr/${encodeURIComponent(token)}`);
export const enterSeminarTestQr = (
	token: string,
	data: {
		source: 'internal' | 'external';
		full_name: string;
		staff_number?: string;
		organization?: string;
		participant_id?: string;
		as_guest?: boolean;
		/** Bắt buộc với nội viện (họ tên + mã NV) */
		captcha_token?: string;
		captcha_answer?: string;
	},
) =>
	request<SeminarTestQrEnter>(`/seminar-test-qr/${encodeURIComponent(token)}/enter`, {
		method: 'POST',
		body: JSON.stringify(data),
	});
export const getSeminarTestAttempt = (code: string) =>
	request<SeminarTestAttempt>(`/seminar-test-attempts/${encodeURIComponent(code)}`);
export const startSeminarTestAttempt = (code: string) =>
	request<SeminarTestAttempt>(`/seminar-test-attempts/${encodeURIComponent(code)}/start`, {
		method: 'POST',
	});
export const submitSeminarTestAttempt = (code: string, answers: (number | null)[]) =>
	request<{ correct: number; total: number; score: number; max_score: number; passed: boolean }>(
		`/seminar-test-attempts/${encodeURIComponent(code)}`,
		{ method: 'POST', body: JSON.stringify({ answers }) },
	);

/** answers theo thứ tự hiển thị; null = bỏ trống (hết giờ tự nộp) */
export const submitSeminarTest =(code: string, testId: string, answers: (number | null)[]) =>
	request<{ correct: number; total: number; score: number; max_score: number; passed: boolean }>(`/seminar-tickets/${encodeURIComponent(code)}/tests/${encodeURIComponent(testId)}`, {
		method: 'POST',
		body: JSON.stringify({ answers }),
	});

/** Nội quy + câu cam kết nội quy theo loại khóa (đợt thực hành GPHN: Nội quy thực hành) */
export function rulesForKind(rules: CourseRegistrationRules, kind: CourseKind | undefined): CourseRegistrationRules {
	const g = kind === 'gphn' ? rules.by_course_kind?.gphn : undefined;
	if (!g) return rules;
	const commitment = rules.consent.commitments_by_course_kind?.gphn?.rules;
	return {
		...rules,
		version: g.version,
		rules: g.rules,
		consent: commitment
			? { ...rules.consent, commitments: { ...rules.consent.commitments, rules: commitment } }
			: rules.consent,
	};
}
