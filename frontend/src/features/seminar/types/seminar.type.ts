import type { CustomValues } from '../../../shared/formConfig/types';
import type { SeminarCheckinMethod, SeminarMethods } from '../../../shared/utils/attendanceMethods';

// ─── Hội thảo / Hội nghị & CME ────────────────────────────────────────────────

export type SeminarScope = 'external' | 'hosted';
export type SeminarEventType =
	| 'conference'
	| 'sci_seminar'
	| 'intl_seminar'
	| 'sci_conference'
	| 'sci_activity'
	| 'training'
	| 'other';
export type ParticipationType =
	| 'attendee'
	| 'speaker'
	| 'chair'
	| 'organizer'
	| 'trainee';
export type ParticipantSource = 'internal' | 'external';
export type CmeStatus = 'none' | 'pending' | 'issued' | 'signed';

export const SCOPE_LABELS: Record<SeminarScope, string> = {
	external: 'Đơn vị ngoài tổ chức (cử người dự)',
	hosted: 'Bệnh viện tổ chức',
};

export const EVENT_TYPE_LABELS: Record<SeminarEventType, string> = {
	conference: 'Hội nghị',
	sci_seminar: 'Hội thảo khoa học',
	intl_seminar: 'Hội thảo quốc tế',
	sci_conference: 'Hội nghị khoa học',
	sci_activity: 'Sinh hoạt khoa học',
	training: 'Tập huấn',
	other: 'Khác',
};

export const PARTICIPATION_LABELS: Record<ParticipationType, string> = {
	attendee: 'Đại biểu',
	speaker: 'Báo cáo viên',
	chair: 'Chủ tọa',
	organizer: 'Ban tổ chức',
	trainee: 'Học viên',
};

export const SOURCE_LABELS: Record<ParticipantSource, string> = {
	internal: 'Nội viện',
	external: 'Ngoại viện',
};

export const CME_STATUS_LABELS: Record<CmeStatus, string> = {
	none: 'Chưa cấp',
	pending: 'Chờ cấp',
	issued: 'Đã cấp',
	signed: 'Đã ký nhận',
};

export interface SeminarParticipant {
	id: string;
	/** Chứng chỉ hành nghề có ghi lĩnh vực nhưng không gồm lĩnh vực của hội nghị */
	field_mismatch?: boolean;
	seminar_id: string;
	user_id: string | null;
	title_prefix: string | null;
	full_name: string;
	dob: string | null;
	dob_text: string | null;
	gender: string | null;
	organization: string | null;
	department_raw: string | null;
	/** Trường tùy chỉnh điền khi đăng ký công khai (Cấu hình form 'seminar_participant') */
	custom?: CustomValues;
	staff_number: number | null;
	qualification_raw: string | null;
	source: ParticipantSource;
	is_foreign: boolean;
	participation_type: ParticipationType;
	cme_year: number | null;
	cme_seq: number | null;
	cme_certificate_no: string | null;
	cme_credits: number | null;
	/** Số buổi dự / chủ trì (null = cả hội nghị) */
	cme_sessions?: number | null;
	/** Số báo cáo (báo cáo viên) */
	cme_report_count?: number | null;
	/** Giờ tín chỉ sẽ ghi khi cấp nếu chưa nhập tay (quy đổi theo vai trò, Phụ lục I) */
	cme_credits_auto?: number | null;
	cme_status: CmeStatus;
	cme_issued_date: string | null;
	notes: string | null;
	phone: string | null;
	email: string | null;
	/** Địa chỉ gửi giấy chứng nhận CME (đại biểu ngoại viện) */
	cme_mailing_address?: string | null;
	/**
	 * Mã vé tự đăng ký qua QR — chỉ trả cho người có quyền seminars:update; người chỉ đọc
	 * nhận null, dùng has_ticket (xem detailUtils.hasTicket)
	 */
	ticket_code: string | null;
	/** Có = tự đăng ký qua QR (phải điểm danh + làm bài kiểm tra mới được cấp CME) */
	has_ticket?: boolean;
	/**
	 * Tài khoản tạo dòng. Trùng user_id = tự đăng ký tập huấn trên cổng (/me/hospital-trainings):
	 * như vé QR, phải điểm danh mới được cấp CME (xem detailUtils.selfCreated)
	 */
	created_by?: string | null;
	checked_in_at: string | null;
	/**
	 * Cách điểm danh: qr = tự quét QR hội trường, ticket = quét vé, device = máy chấm công vân tay,
	 * manual = ban tổ chức bấm "Điểm danh"
	 */
	checkin_method?: SeminarCheckinMethod | null;
	/** Hệ thống tự thêm khi làm bài kiểm tra qua QR chung — không có trong danh sách đăng ký */
	joined_via_test?: boolean;
	/** Ban tổ chức đã duyệt khách (joined_via_test) — chưa duyệt thì chưa được cấp CME */
	guest_approved_at?: string | null;
	guest_approved_by?: string | null;
	/** Bài làm theo từng đề kiểm tra (chỉ đề đã bắt đầu / đã nộp) */
	test_results?: SeminarTestResult[];
	/** Ban tổ chức tích "Đã làm bài kiểm tra" (vd làm bài trên giấy) — chỉ theo dõi, không tính CME */
	test_done_at?: string | null;
	user_full_name?: string | null;
	user_staff_number?: number | null;
	user_department_name?: string | null;
}

export interface Seminar {
	id: string;
	title: string;
	event_type: SeminarEventType;
	/** Chỉ ở chi tiết: phương thức điểm danh dùng được theo loại hội nghị (hệ thống × loại) */
	checkin_methods?: SeminarMethods;
	event_type_raw: string | null;
	scope: SeminarScope;
	location: string | null;
	start_date: string | null;
	end_date: string | null;
	/** 'HH:mm' — giờ bắt đầu (ngày start_date) / kết thúc (ngày end_date) */
	start_time: string | null;
	end_time: string | null;
	date_text: string | null;
	event_year: number | null;
	host_chair: string | null;
	speakers: string | null;
	permit_doc_no: string | null;
	co_organizers: string | null;
	grants_cme: boolean;
	cme_default_credits: number | null;
	coordinator: string | null;
	notes: string | null;
	manual_participant_count: number | null;
	manual_internal_count: number | null;
	manual_external_count: number | null;
	manual_foreign_count: number | null;
	manual_cme_count: number | null;
	/** Mã trong link/QR đăng ký công khai /hoi-nghi/<public_token> */
	public_token: string | null;
	/** Các đề kiểm tra (nhiều đề / hội nghị) — chỉ có ở chi tiết */
	tests?: SeminarTest[];
	/** Văn bản liên quan (số, ngày ban hành, file) — chỉ có ở chi tiết */
	documents?: SeminarDocument[];
	/** JSON SeminarAgendaItem[] — chương trình / danh sách bài học */
	agenda: string | null;
	/** Tập huấn bệnh viện (event_type 'training' + scope 'hosted') */
	organizer_department_id: string | null;
	organizer_department_name?: string | null;
	topic_id: string | null;
	topic_name?: string | null;
	/** Số tiết — 1 tiết = 1 giờ tín chỉ CME */
	lesson_hours: number | null;
	/** Số buổi (1 buổi = 4 giờ) — quy đổi CME theo vai trò, Phụ lục I TT 32 */
	session_count?: number | null;
	/** Lĩnh vực chuyên môn của chủ đề — đối chiếu phạm vi hành nghề */
	professional_field_id?: string | null;
	professional_field_name?: string | null;
	/** Lĩnh vực ngoài phạm vi chuyên môn cơ sở được phê duyệt (Cài đặt → Tín chỉ CME) */
	field_out_of_scope?: boolean;
	/** Khoa bắt buộc tham dự */
	required_departments?: { id: string; name: string }[];
	created_at: string;
	participant_count?: number;
	cme_issued_count?: number;
	internal_count?: number;
	external_count?: number;
	foreign_count?: number;
	participants?: SeminarParticipant[];
}

/** 1 đề kiểm tra của hội nghị (bảng seminar_tests) */
export interface SeminarTest {
	id: string;
	seminar_id: string;
	title: string;
	sort_order: number;
	/** Người tự đăng ký phải nộp (và đạt điểm đạt nếu đặt) đề này mới được cấp CME */
	counts_for_cme: boolean;
	/** JSON SeminarTestQuestion[] — người chỉ xem nhận bản không có đáp án (`answer`) */
	test_questions: string | null;
	test_open: boolean;
	/** Mở bài: test_date + test_start_time — trống ngày = ngày kết thúc (hoặc bắt đầu) hội nghị */
	test_date: string | null;
	test_start_time: string | null;
	/** Dừng tiếp nhận: test_end_date (trống = ngày mở bài) + test_end_time */
	test_end_date: string | null;
	test_end_time: string | null;
	/** Thời gian làm bài (phút) tính từ lúc bấm "Bắt đầu" — null = không giới hạn */
	test_duration_minutes: number | null;
	/** Điểm đạt — null = chỉ cần nộp bài */
	test_pass_score: number | null;
	/** Thang điểm tối đa (vd 10, 100): điểm bài làm quy về thang này rồi mới so điểm đạt — null = tổng điểm các câu */
	test_score_scale: number | null;
	test_shuffle_questions: boolean;
	test_shuffle_options: boolean;
	/** Mã trong link QR chung của đề /hoi-nghi/kiem-tra/<qr_token> (quét → nhập họ tên → làm bài); null = QR chưa mở và chỉ có quyền xem */
	qr_token: string | null;
	/** Link QR chung đang nhận người vào làm bài */
	qr_enabled: boolean;
	/** Bài nộp qua QR chung có tính vào điều kiện cấp CME không */
	qr_counts_for_cme: boolean;
	/** Người đã tự đăng ký (có vé QR riêng) cũng vào làm bài qua QR chung bằng họ tên */
	qr_allow_ticket_holders: boolean;
	/** Chỉ người đã điểm danh mới vào làm bài qua QR chung */
	qr_require_check_in: boolean;
}

/** Payload tạo / sửa đề kiểm tra */
export type SeminarTestInput = Partial<
	Omit<SeminarTest, 'id' | 'seminar_id' | 'sort_order' | 'test_questions' | 'qr_token'>
> & { test_questions?: SeminarTestQuestion[] | null };

/** Bài làm của 1 người cho 1 đề */
export interface SeminarTestResult {
	test_id: string;
	participant_id: string;
	test_correct: number | null;
	test_total: number | null;
	/** Điểm theo trọng số từng câu — null với bài nộp trước khi có điểm từng câu (dùng test_correct) */
	test_score: number | null;
	test_max_score: number | null;
	/** Lúc bấm "Bắt đầu làm bài" (chỉ khi có giới hạn thời gian) */
	test_started_at: string | null;
	test_submitted_at: string | null;
	/** ticket = làm trên vé QR cá nhân · qr = làm qua QR chung của đề (chỉ nhập họ tên) */
	via?: 'ticket' | 'qr';
}

export interface SeminarTestQuestion {
	q: string;
	/** Ảnh minh họa (link /uploads đã ký) */
	image?: string | null;
	options: string[];
	/** Chỉ số phương án đúng */
	answer: number;
	/** Điểm của câu (mặc định 1) */
	points?: number;
}

/** Một bài học / bài báo cáo trong chương trình hội nghị */
export interface SeminarAgendaItem {
	title: string;
	speaker?: string;
	/** YYYY-MM-DD — hội nghị nhiều ngày */
	date?: string;
	start_time?: string;
	end_time?: string;
	note?: string;
}

export interface SeminarListResponse {
	data: Seminar[];
	pagination: { page: number; limit: number; total: number };
}

export interface SeminarForm {
	title: string;
	event_type: SeminarEventType;
	scope: SeminarScope;
	location: string;
	start_date: string;
	end_date: string;
	start_time: string;
	end_time: string;
	date_text: string;
	event_year: string;
	host_chair: string;
	speakers: string;
	permit_doc_no: string;
	co_organizers: string;
	coordinator: string;
	grants_cme: boolean;
	cme_default_credits: string;
	manual_participant_count: string;
	manual_internal_count: string;
	manual_external_count: string;
	manual_foreign_count: string;
	manual_cme_count: string;
	notes: string;
	organizer_department_id: string;
	topic_id: string;
	lesson_hours: string;
	session_count: string;
	professional_field_id: string;
	required_department_ids: string[];
}

export const isHospitalTraining = (s: Pick<Seminar, 'event_type' | 'scope'>) =>
	s.event_type === 'training' && s.scope === 'hosted';

/** Nhân sự 1 khoa — chọn người tham dự tập huấn */
export interface DepartmentStaff {
	id: string;
	staff_number: number | null;
	full_name: string;
	department_name: string | null;
	in_list: boolean;
}

/** Nhân sự thuộc khoa bắt buộc nhưng chưa tham dự */
export interface RequiredAbsentee {
	id: string;
	staff_number: number | null;
	full_name: string;
	department_name: string | null;
	reason: 'not_listed' | 'not_checked_in';
}

export const EMPTY_SEMINAR_FORM: SeminarForm = {
	title: '',
	event_type: 'conference',
	scope: 'external',
	location: '',
	start_date: '',
	end_date: '',
	start_time: '',
	end_time: '',
	date_text: '',
	event_year: String(new Date().getFullYear()),
	host_chair: '',
	speakers: '',
	permit_doc_no: '',
	co_organizers: '',
	coordinator: '',
	grants_cme: false,
	cme_default_credits: '',
	manual_participant_count: '',
	manual_internal_count: '',
	manual_external_count: '',
	manual_foreign_count: '',
	manual_cme_count: '',
	notes: '',
	organizer_department_id: '',
	topic_id: '',
	lesson_hours: '',
	session_count: '',
	professional_field_id: '',
	required_department_ids: [],
};

export interface ParticipantForm {
	user_id: string | null;
	title_prefix: string;
	full_name: string;
	dob: string;
	dob_text: string;
	gender: string;
	organization: string;
	department_raw: string;
	staff_number: string;
	qualification_raw: string;
	source: ParticipantSource;
	is_foreign: boolean;
	participation_type: ParticipationType;
	cme_credits: string;
	cme_sessions: string;
	cme_report_count: string;
	notes: string;
	/** Chỉ hiện / chỉ gửi khi Nguồn = Ngoại viện (nội viện lấy từ hồ sơ nhân sự) */
	phone: string;
	cme_mailing_address: string;
}

export const EMPTY_PARTICIPANT_FORM: ParticipantForm = {
	user_id: null,
	title_prefix: '',
	full_name: '',
	dob: '',
	dob_text: '',
	gender: '',
	organization: '',
	department_raw: '',
	staff_number: '',
	qualification_raw: '',
	source: 'internal',
	is_foreign: false,
	participation_type: 'attendee',
	cme_credits: '',
	cme_sessions: '',
	cme_report_count: '',
	notes: '',
	phone: '',
	cme_mailing_address: '',
};

export interface CmeRegisterEntry {
	id: string;
	cme_year: number;
	cme_seq: number;
	cme_certificate_no: string;
	title_prefix: string | null;
	full_name: string;
	dob: string | null;
	dob_text: string | null;
	gender: string | null;
	organization: string | null;
	source: ParticipantSource;
	participation_type: ParticipationType;
	cme_credits: number | null;
	cme_status: CmeStatus;
	cme_issued_date: string | null;
	notes: string | null;
	seminar_id: string;
	seminar_title: string;
}

/** Số CME đã thu hồi — giữ trong sổ, không cấp lại */
export interface CmeRevokedEntry {
	id: number;
	cme_seq: number;
	cme_certificate_no: string;
	full_name: string | null;
	organization: string | null;
	participation_type: string | null;
	cme_credits: number | null;
	cme_issued_date: string | null;
	reason: string | null;
	revoked_at: string;
	revoked_by_name: string | null;
	seminar_id: string | null;
	seminar_title: string | null;
	/** Trạng thái CME lúc thu hồi; signed = đã trao (ký nhận). null = thu hồi trước khi có ghi nhận */
	cme_status?: CmeStatus | null;
	/** Chưa trao giấy (chưa ký nhận, kể cả thu hồi trước khi ghi trạng thái) ⇒ được xoá hẳn khỏi sổ */
	deletable?: boolean;
}

export interface CmeRegister {
	year: number;
	last_seq: number;
	entries: CmeRegisterEntry[];
	revoked?: CmeRevokedEntry[];
	/** Số lượt cấp mỗi nhóm theo năm + từ khóa (không theo bộ lọc nguồn) — số trên tab */
	source_counts?: Record<ParticipantSource, number>;
	pagination: { page: number; limit: number; total: number };
}

export interface CmeStats {
	year: number;
	last_seq: number | null;
	total: number;
	speakers: number;
	attendees: number;
	internal_count: number;
	external_count: number;
	signed_count: number;
	total_credits: number;
}

export type SeminarModal = 'add' | 'edit' | 'delete' | null;

// ─── Nhập Excel người tham dự ────────────────────────────────────────────────
export interface ParticipantImportRow {
	row: number;
	raw_name: string;
	title_prefix: string | null;
	full_name: string;
	dob: string | null;
	dob_text: string | null;
	gender: string | null;
	organization: string | null;
	department_raw: string | null;
	staff_number: number | null;
	qualification_raw: string | null;
	cme_credits: number | null;
	/** Nguồn số tín chỉ: ô trong file, mặc định theo vai trò, hoặc chưa có. */
	credits_source?: 'file' | 'default' | null;
	participation_type: ParticipationType;
	source: ParticipantSource;
	is_foreign: boolean;
	matched_user: {
		id: string;
		full_name: string;
		department_name: string | null;
	} | null;
	/** Người này đã có trong danh sách người tham dự — nhập sẽ không thêm lại */
	existing?: boolean;
	warnings: string[];
}

export interface ParticipantImportResult {
	dry_run: boolean;
	rows?: ParticipantImportRow[];
	summary?: {
		total: number;
		matched: number;
		internal: number;
		external: number;
		with_credits: number;
		/** Số dòng đã có trong danh sách (không thêm lại) */
		existing?: number;
		/** Dòng chỉ ghi MNV mà không có cán bộ đang làm việc mang mã đó — bỏ qua */
		skipped_invalid?: number;
		/** Số giờ gõ tay lệch mức quy đổi Phụ lục I TT 32 (vẫn lưu, chỉ cảnh báo) */
		credits_off_scale?: number;
	};
	inserted?: number;
	/** Số dòng bỏ qua vì đã có trong danh sách / lặp lại trong file */
	skipped_existing?: number;
	cme_issued?: number;
	cme_from?: number | null;
	cme_to?: number | null;
	cme_year?: number | null;
	warnings: string[];
}

// ─── Nhập Excel danh sách hội thảo ───────────────────────────────────────────
export interface SeminarListImportRow {
	row: number;
	title: string;
	event_type: SeminarEventType;
	event_type_raw: string | null;
	scope: SeminarScope;
	start_date: string | null;
	end_date: string | null;
	date_text: string | null;
	event_year: number | null;
	location: string | null;
	grants_cme: boolean;
	cme_default_credits: number | null;
	manual_participant_count: number | null;
	warnings: string[];
	errors: string[];
	duplicate: boolean;
}

export interface SeminarListImportResult {
	dry_run: boolean;
	summary: { total: number; importable: number; duplicates: number; invalid: number };
	rows?: SeminarListImportRow[];
	inserted?: number;
	failures?: string[];
}

/** File đính kèm (link /uploads đã ký, có hạn) */
export interface SeminarFile {
	id: string;
	file_name: string;
	file_url: string;
}

/** Văn bản liên quan của sự kiện (quyết định, kế hoạch, công văn…) */
export interface SeminarDocument {
	id: string;
	seminar_id: string;
	doc_no: string;
	/** Trích yếu / tên văn bản */
	title: string | null;
	/** 'YYYY-MM-DD' */
	issue_date: string | null;
	file: SeminarFile | null;
	created_at: string;
	updated_at: string | null;
}

export interface SeminarDocumentForm {
	doc_no: string;
	title: string;
	issue_date: string;
}
