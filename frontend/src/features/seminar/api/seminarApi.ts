import { apiClient } from '../../../shared/api/axios';
import { getCheckInDeviceId } from '../../../shared/utils/storage';
import type {
	DepartmentStaff,
	ParticipationType,
	RequiredAbsentee,
	SeminarListImportResult,
	CmeRegister,
	CmeStats,
	ParticipantForm,
	ParticipantImportResult,
	Seminar,
	SeminarForm,
	SeminarListResponse,
	SeminarAgendaItem,
	SeminarParticipant,
	SeminarTest,
	SeminarTestInput,
	SeminarDocument,
	SeminarDocumentForm,
} from '../types/seminar.type';
import { seg } from '../../../shared/api/path';
import { queryString } from '@/shared/api/path';

export interface SeminarListParams {
	page?: number;
	limit?: number;
	search?: string;
	scope?: string;
	event_type?: string;
	year?: number | string;
	grants_cme?: '1';
	/** '1' = chỉ tập huấn bệnh viện, '0' = loại trừ (trang Hội thảo) */
	hospital_training?: '0' | '1';
}

const numOrNull = (v: string) => {
	if (v == null || String(v).trim() === '') return null;
	const n = Number(v);
	return Number.isFinite(n) ? n : null;
};

const formToPayload = (f: SeminarForm) => ({
	title: f.title.trim(),
	event_type: f.event_type,
	scope: f.scope,
	location: f.location || null,
	start_date: f.start_date || null,
	end_date: f.end_date || null,
	start_time: f.start_time || null,
	end_time: f.end_time || null,
	date_text: f.date_text || null,
	event_year: f.event_year ? Number(f.event_year) : null,
	host_chair: f.host_chair || null,
	speakers: f.speakers || null,
	permit_doc_no: f.permit_doc_no || null,
	co_organizers: f.co_organizers || null,
	coordinator: f.coordinator || null,
	grants_cme: f.grants_cme,
	cme_default_credits: f.cme_default_credits ? Number(f.cme_default_credits) : null,
	manual_participant_count: numOrNull(f.manual_participant_count),
	manual_internal_count: numOrNull(f.manual_internal_count),
	manual_external_count: numOrNull(f.manual_external_count),
	manual_foreign_count: numOrNull(f.manual_foreign_count),
	manual_cme_count: numOrNull(f.manual_cme_count),
	notes: f.notes || null,
	organizer_department_id: f.organizer_department_id || null,
	topic_id: f.topic_id || null,
	lesson_hours: numOrNull(f.lesson_hours),
	session_count: f.session_count ? Number(f.session_count) : null,
	professional_field_id: f.professional_field_id || null,
	required_department_ids: f.required_department_ids,
});

const participantPayload = (f: ParticipantForm) => ({
	user_id: f.user_id || null,
	title_prefix: f.title_prefix || null,
	full_name: f.full_name.trim(),
	dob: f.dob || null,
	dob_text: f.dob_text || null,
	gender: f.gender || null,
	organization: f.organization || null,
	department_raw: f.department_raw || null,
	staff_number: f.staff_number ? Number(f.staff_number) : null,
	qualification_raw: f.qualification_raw || null,
	source: f.source,
	is_foreign: f.is_foreign,
	participation_type: f.participation_type,
	cme_credits: f.cme_credits ? Number(f.cme_credits) : null,
	cme_sessions: f.cme_sessions ? Number(f.cme_sessions) : null,
	cme_report_count: f.cme_report_count ? Number(f.cme_report_count) : null,
	notes: f.notes || null,
	// Nội viện: bỏ hẳn (undefined ⇒ không gửi) để sửa không xoá SĐT lấy từ tài khoản
	...(f.source === 'external'
		? {
				phone: f.phone?.trim() || null,
				cme_mailing_address: f.cme_mailing_address?.trim() || null,
			}
		: {}),
});

// ─── Seminars ────────────────────────────────────────────────────────────────
export const getSeminars = (params?: SeminarListParams) =>
	apiClient.get<SeminarListResponse>(`/seminars${queryString(params as Record<string, unknown>)}`);

export const getSeminar = (id: string) =>
	apiClient.get<Seminar>(`/seminars/${seg(id)}`);

export const createSeminar = (form: SeminarForm) =>
	apiClient.post<Seminar>('/seminars', formToPayload(form));

export const updateSeminar = (id: string, form: SeminarForm) =>
	apiClient.put<Seminar>(`/seminars/${seg(id)}`, formToPayload(form));

export const deleteSeminar = (id: string) =>
	apiClient.delete<null>(`/seminars/${seg(id)}`);

export interface SeminarCheckInResult {
	seminar_id: string;
	title_prefix: string | null;
	full_name: string | null;
	seminar_title: string | null;
	checked_in_at: string | null;
}

export const checkInSeminar = (token: string) =>
	apiClient.post<SeminarCheckInResult>('/seminars/checkin', {
		token,
		device_id: getCheckInDeviceId(),
	});

export interface TicketCheckIn {
	id: string;
	title_prefix: string | null;
	full_name: string;
	organization: string | null;
	checked_in_at: string;
	already: boolean;
}

export const checkInTicket = (seminarId: string, code: string) =>
	apiClient.post<TicketCheckIn>(`/seminars/${seg(seminarId)}/checkin-ticket`, { code });

/** Bộ đếm "đã điểm danh / tổng" của màn quét vé (nhẹ, khác getSeminar tải cả danh sách) */
export const getCheckInCounts = (seminarId: string) =>
	apiClient.get<{ total: number; checked: number }>(`/seminars/${seg(seminarId)}/checkin-counts`);

/** Ban tổ chức bấm "Điểm danh" / huỷ điểm danh tay cho 1 người tham dự */
export interface ManualCheckIn {
	id: string;
	full_name: string;
	checked_in_at: string | null;
	checkin_method: string | null;
	already?: boolean;
}
export const checkInParticipant = (seminarId: string, pid: string) =>
	apiClient.post<ManualCheckIn>(`/seminars/${seg(seminarId)}/participants/${seg(pid)}/checkin`, {});
export const undoCheckInParticipant = (seminarId: string, pid: string) =>
	apiClient.delete<ManualCheckIn>(`/seminars/${seg(seminarId)}/participants/${seg(pid)}/checkin`);

/** Ban tổ chức duyệt / bỏ duyệt khách (tự thêm khi làm bài qua QR chung) — chưa duyệt thì chưa được cấp CME */
export interface GuestApproval {
	id: string;
	full_name: string;
	guest_approved_at: string | null;
	already?: boolean;
}
export const approveGuest = (seminarId: string, pid: string) =>
	apiClient.post<GuestApproval>(`/seminars/${seg(seminarId)}/participants/${seg(pid)}/approve-guest`, {});
export const unapproveGuest = (seminarId: string, pid: string) =>
	apiClient.delete<GuestApproval>(`/seminars/${seg(seminarId)}/participants/${seg(pid)}/approve-guest`);

/** Ban tổ chức tích / bỏ tích "Đã làm bài kiểm tra" (theo dõi, không tính CME) */
export interface TestDone {
	id: string;
	full_name: string;
	test_done_at: string | null;
	already?: boolean;
}
export const markTestDone = (seminarId: string, pid: string) =>
	apiClient.post<TestDone>(`/seminars/${seg(seminarId)}/participants/${seg(pid)}/test-done`, {});
export const unmarkTestDone = (seminarId: string, pid: string) =>
	apiClient.delete<TestDone>(`/seminars/${seg(seminarId)}/participants/${seg(pid)}/test-done`);

/** Điểm danh tay / tích làm bài hàng loạt — chỉ ghi dòng chưa có; skipped = đã có từ trước */
export interface BulkMarkResult {
	updated: number;
	skipped: number;
}
export const bulkCheckIn = (seminarId: string, ids: string[]) =>
	apiClient.post<BulkMarkResult>(`/seminars/${seg(seminarId)}/participants/bulk-checkin`, { participant_ids: ids });
export const bulkMarkTestDone = (seminarId: string, ids: string[]) =>
	apiClient.post<BulkMarkResult>(`/seminars/${seg(seminarId)}/participants/bulk-test-done`, { participant_ids: ids });

// ─── Văn bản liên quan (số văn bản, ngày ban hành, file đính kèm) ───────────────
const documentForm = (form: SeminarDocumentForm, file: File | null, removeFile = false) => {
	const fd = new FormData();
	fd.append('doc_no', form.doc_no.trim());
	fd.append('title', form.title.trim());
	fd.append('issue_date', form.issue_date);
	if (file) fd.append('file', file);
	else if (removeFile) fd.append('remove_file', '1');
	return fd;
};
export const createSeminarDocument = (seminarId: string, form: SeminarDocumentForm, file: File | null) =>
	apiClient.postForm<SeminarDocument>(`/seminars/${seg(seminarId)}/documents`, documentForm(form, file));
export const updateSeminarDocument = (
	seminarId: string,
	docId: string,
	form: SeminarDocumentForm,
	file: File | null,
	removeFile: boolean,
) =>
	apiClient.postForm<SeminarDocument>(
		`/seminars/${seg(seminarId)}/documents/${seg(docId)}`,
		documentForm(form, file, removeFile),
	);
export const deleteSeminarDocument = (seminarId: string, docId: string) =>
	apiClient.delete<null>(`/seminars/${seg(seminarId)}/documents/${seg(docId)}`);

// ─── Lấy người tham dự nội viện từ máy chấm công (backend seminarDeviceImportService) ───
export interface DeviceImportRow {
	/** Mã trên máy */
	pin: string;
	/** UTC ISO */
	first_at: string;
	last_at: string;
	punches: number;
	status: 'new' | 'existing' | 'unmatched';
	reason?: string;
	/** Tên người dùng khai trên máy (chưa xác minh) — giúp nhận ra mã không khớp */
	device_name: string | null;
	user: { id: string; full_name: string; staff_number: number; department_name: string | null } | null;
	participant: { id: string; full_name: string; checked_in_at: string | null; checkin_method: string | null } | null;
}
export interface DeviceImportPreview {
	dry_run: true;
	/** 'YYYY-MM-DDTHH:mm' giờ VN */
	from: string;
	to: string;
	devices: { id: number; name: string; serial_no: string; purpose: string; last_seen_at: string | null; selected: boolean }[];
	method_enabled: boolean;
	summary: { new: number; existing: number; unmatched: number; punches: number };
	warnings: string[];
	rows: DeviceImportRow[];
}
export interface DeviceImportResult {
	dry_run: false;
	inserted: number;
	checked_in: number;
	linked_punches: number;
	warnings: string[];
}
export interface DeviceImportInput {
	from?: string;
	to?: string;
	device_ids?: number[];
	/** Mã trên máy cần thêm khi xác nhận */
	pins?: string[];
}
export const previewDeviceImport = (seminarId: string, input: DeviceImportInput) =>
	apiClient.post<DeviceImportPreview>(`/seminars/${seg(seminarId)}/participants/import-device`, {
		...input,
		dry_run: true,
	});
export const commitDeviceImport = (seminarId: string, input: DeviceImportInput) =>
	apiClient.post<DeviceImportResult>(`/seminars/${seg(seminarId)}/participants/import-device`, {
		...input,
		dry_run: false,
	});

// Đề kiểm tra — nhiều đề / hội nghị
export const createSeminarTest = (seminarId: string, data: SeminarTestInput) =>
	apiClient.post<SeminarTest>(`/seminars/${seg(seminarId)}/tests`, data);
export const updateSeminarTest = (seminarId: string, testId: string, data: SeminarTestInput) =>
	apiClient.put<SeminarTest>(`/seminars/${seg(seminarId)}/tests/${seg(testId)}`, data);
export const deleteSeminarTest = (seminarId: string, testId: string) =>
	apiClient.delete(`/seminars/${seg(seminarId)}/tests/${seg(testId)}`);

export const updateSeminarAgenda = (id: string, agenda: SeminarAgendaItem[] | null) =>
	apiClient.put<Seminar>(`/seminars/${seg(id)}`, { agenda });

/** Xuất Excel 1 hội nghị — parts trống = mọi phần (người tham dự, bài học, CME nội/ngoại viện) */
export const exportSeminarDetailExcel = (id: string, parts?: ('participants' | 'agenda' | 'cme')[]) =>
	apiClient.postBlob(`/seminars/${seg(id)}/export-excel`, { parts });

export const uploadSeminarTestImage = (id: string, file: File) => {
	const form = new FormData();
	form.append('image', file);
	return apiClient.postForm<{ url: string }>(`/seminars/${seg(id)}/test-image`, form);
};

export const addParticipant = (seminarId: string, form: ParticipantForm) =>
	apiClient.post<SeminarParticipant>(
		`/seminars/${seg(seminarId)}/participants`,
		participantPayload(form),
	);

export const updateParticipant = (
	seminarId: string,
	pid: string,
	form: Partial<ParticipantForm>,
) =>
	apiClient.put<SeminarParticipant>(
		`/seminars/${seg(seminarId)}/participants/${seg(pid)}`,
		participantPayload({ ...(form as ParticipantForm) }),
	);

export const deleteParticipant = (seminarId: string, pid: string) =>
	apiClient.delete<null>(`/seminars/${seg(seminarId)}/participants/${seg(pid)}`);

// ─── Tập huấn bệnh viện ──────────────────────────────────────────────────────
export const getDepartmentStaff = (seminarId: string, departmentId: string) =>
	apiClient.get<DepartmentStaff[]>(
		`/seminars/${seg(seminarId)}/department-staff?department_id=${encodeURIComponent(departmentId)}`,
	);

export const addSeminarUsers = (seminarId: string, userIds: string[]) =>
	apiClient.post<{ inserted: number; skipped: number }>(
		`/seminars/${seg(seminarId)}/participants/add-users`,
		{ user_ids: userIds },
	);

/** Thêm cả khoa bắt buộc: mọi nhân sự các khoa bắt buộc chưa có trong danh sách */
export const addRequiredStaff = (seminarId: string) =>
	apiClient.post<{ inserted: number; skipped: number }>(`/seminars/${seg(seminarId)}/participants/add-required`, {});

export const getRequiredAbsentees = (seminarId: string) =>
	apiClient.get<RequiredAbsentee[]>(`/seminars/${seg(seminarId)}/required-absentees`);

export const importParticipantsExcel = (
	seminarId: string,
	file: File,
	dryRun: boolean,
	issueCme: boolean,
	/** Số tín chỉ cho dòng để trống cột "Số tín chỉ", theo vai trò. */
	creditsByRole?: Partial<Record<ParticipationType, number>>,
) => {
	const form = new FormData();
	form.append('dry_run', dryRun ? '1' : '0');
	form.append('issue_cme', issueCme ? '1' : '0');
	if (creditsByRole) form.append('credits_by_role', JSON.stringify(creditsByRole));
	form.append('file', file);
	return apiClient.postForm<ParticipantImportResult>(
		`/seminars/${seg(seminarId)}/participants/import-excel`,
		form,
	);
};

export const downloadParticipantImportTemplate = () =>
	apiClient.postBlob('/seminars/participant-import-template', {});

// ─── CME ─────────────────────────────────────────────────────────────────────
export interface IssueCmeResult {
	issued: number;
	from: number | null;
	to: number | null;
	year: number;
	/** Người tự đăng ký chưa điểm danh / chưa làm bài kiểm tra — không được cấp */
	skipped: number;
}

export const issueCme = (
	seminarId: string,
	participantIds: string[],
	year?: number,
) =>
	apiClient.post<IssueCmeResult>(
		`/seminars/${seg(seminarId)}/participants/issue-cme`,
		{ participant_ids: participantIds, year },
	);

// ─── Giấy chứng nhận CME (mẫu PDF của hội nghị → ZIP mỗi người 1 file) ────────
export interface CertificateTemplateInfo {
	file_name: string;
	uploaded_at: string;
	uploaded_by: string;
	size: number;
	/** Các ô trên giấy và hệ thống có tìm thấy chỗ điền trong mẫu không */
	fields: { key: string; label: string; found: boolean }[];
	/** Dãy "....." không nhận ra là ô nào — giữ nguyên trên giấy */
	unknown: string[];
	/** Mẫu không có lớp chữ (chữ đã chuyển thành nét vẽ) — đặt ô / sửa chữ ở màn chỉnh mẫu */
	vector?: boolean;
}

export const getCertificateTemplate = (seminarId: string) =>
	apiClient.get<CertificateTemplateInfo | null>(`/seminars/${seg(seminarId)}/certificate-template`);

export const uploadCertificateTemplate = (seminarId: string, file: File) => {
	const form = new FormData();
	form.append('file', file);
	return apiClient.postForm<CertificateTemplateInfo>(`/seminars/${seg(seminarId)}/certificate-template`, form);
};

export const deleteCertificateTemplate = (seminarId: string) =>
	apiClient.delete<null>(`/seminars/${seg(seminarId)}/certificate-template`);

// Vị trí 1 ô trên mẫu — điểm PDF, gốc trên-trái trang
/** Font của mẫu mà máy chủ có bản đầy đủ — màn chỉnh vẽ giống bản in */
interface CertificateWebFont {
	font_family?: 'Barlow';
	font_weight?: number;
}
export interface CertificateSlot extends CertificateWebFont {
	x0: number;
	x1: number;
	/** Đường chân chữ (từ mép trên trang) */
	baseline: number;
	size: number;
	align: 'left' | 'center';
	hidden: boolean;
	color: string;
	bold: boolean;
	italic: boolean;
	/** Chữ in liền sau giá trị (vd "/GCN/2025" sau số giấy) */
	suffix: string;
	/** Kiểu chữ có chân (Times) */
	serif: boolean;
}
export interface CertificateLayoutField {
	key: string;
	label: string;
	/** Chữ minh hoạ (dữ liệu mẫu) */
	sample: string;
	/** Hệ thống tự dò được ô này trên mẫu */
	auto: boolean;
	slot: CertificateSlot | null;
}
/** Dòng chữ in sẵn trên mẫu (tên hội nghị, ngày tháng...) — sửa được */
export interface CertificateText extends CertificateWebFont {
	id: string;
	/** Chữ gốc trên mẫu */
	original: string;
	text: string;
	x0: number;
	x1: number;
	baseline: number;
	size: number;
	align: 'left' | 'center';
	color: string;
	bold: boolean;
	italic: boolean;
	serif: boolean;
	/** Dòng chữ dạng nét vẽ: không đọc được chữ (original rỗng) — hiện ảnh cắt theo `box` */
	vector: boolean;
	/** Khung dòng gốc trên mẫu */
	box: { x0: number; y0: number; x1: number; y1: number };
	/** Dòng chấm thứ hai của cùng giá trị — chữ dài chảy xuống đó */
	line2?: { x0: number; x1: number; baseline: number };
	/** Dòng thông tin hội nghị nhận ra được ("Chủ đề", "Thời gian"...) */
	info_label?: string;
	/** Vị trí / cỡ của dòng gốc (trước khi sửa) */
	base: Pick<CertificateText, 'x0' | 'x1' | 'baseline' | 'size' | 'align'>;
	/** Đã sửa (dòng gốc đã bị xóa khỏi ảnh nền) */
	edited: boolean;
	/** Ký tự font của mẫu in được; null = in được mọi ký tự (có font đầy đủ) */
	charset: string | null;
}

/** Ký tự font của mẫu không có → in bằng font thay thế (khác kiểu chữ) */
export const missingChars = (text: string, charset: string | null) =>
	charset == null ? [] : [...new Set([...text.normalize('NFC')])].filter((c) => c.trim() && !charset.includes(c));
export interface CertificateLayout {
	/** Phiên bản mẫu lúc tải — gửi lại khi lưu; người khác vừa lưu thì máy chủ trả 409 */
	rev: number;
	page: { width: number; height: number };
	/** Mẫu chữ nét vẽ: ô / dòng sửa xóa chữ cũ đúng vùng của nó */
	vector: boolean;
	/** Máy chủ có font có chân (Times...) để in kiểu có chân */
	serif_font: boolean;
	image_url: string;
	fields: CertificateLayoutField[];
	texts: CertificateText[];
}
export type CertificateSlotEdit = Pick<
	CertificateSlot,
	'x0' | 'x1' | 'baseline' | 'size' | 'align' | 'hidden' | 'color' | 'bold' | 'italic' | 'serif' | 'suffix'
>;
export type CertificateTextEdit = Pick<CertificateText, 'text' | 'x0' | 'x1' | 'baseline' | 'size' | 'align'> &
	Partial<Pick<CertificateText, 'color' | 'bold' | 'italic' | 'serif'>>;

export const getCertificateLayout = (seminarId: string) =>
	apiClient.get<CertificateLayout>(`/seminars/${seg(seminarId)}/certificate-template/layout`);

/** texts: TOÀN BỘ các dòng đang sửa — dòng không gửi lên trở về chữ gốc */
export const saveCertificateLayout = (
	seminarId: string,
	slots: Record<string, CertificateSlotEdit>,
	texts: Record<string, CertificateTextEdit>,
	rev: number,
) =>
	apiClient.put<CertificateLayout>(`/seminars/${seg(seminarId)}/certificate-template/layout`, {
		slots,
		texts,
		rev,
	});

export const resetCertificateLayout = (seminarId: string) =>
	apiClient.post<CertificateLayout>(`/seminars/${seg(seminarId)}/certificate-template/layout/reset`, {});

// Thông tin hội nghị in sẵn trên giấy — sửa nhanh không cần mở màn chỉnh mẫu
export type CertificateInfoKey = 'form' | 'content' | 'organizer' | 'time' | 'sign_date';
export interface CertificateInfoField {
	key: CertificateInfoKey;
	label: string;
	/** Tìm thấy dòng tương ứng trên mẫu */
	found: boolean;
	value: string;
	original: string;
	/** Phần giữ nguyên đứng trước (vd "4. Thời gian: ") */
	prefix: string;
	/** Ký tự font của mẫu in được; null = in được mọi ký tự (có font đầy đủ) */
	charset: string | null;
	/** Phôi in được 2 dòng: Enter = chọn chỗ ngắt dòng */
	multiline?: boolean;
	/** Mẫu nét vẽ: khung đoạn chữ đang có trên mẫu (cắt từ ảnh nền image_url) */
	box?: { x0: number; y0: number; x1: number; y1: number };
	image_url?: string;
	page?: { width: number; height: number };
}

export const getCertificateInfo = (seminarId: string) =>
	apiClient.get<CertificateInfoField[]>(`/seminars/${seg(seminarId)}/certificate-template/info`);

export const saveCertificateInfo = (seminarId: string, values: Partial<Record<CertificateInfoKey, string>>) =>
	apiClient.put<CertificateInfoField[]>(`/seminars/${seg(seminarId)}/certificate-template/info`, { values });

export const previewCertificate = (seminarId: string) =>
	apiClient.postBlob(`/seminars/${seg(seminarId)}/certificate-template/preview`, {});

/** participantIds rỗng = mọi người đã có số CME. sign: ký số bằng chứng thư bệnh viện */
export const exportCertificates = (seminarId: string, participantIds?: string[], sign = false) =>
	apiClient.postBlob(`/seminars/${seg(seminarId)}/certificates`, {
		participant_ids: participantIds,
		...(sign ? { sign: true } : {}),
	});

export const exportCertificatesFromExcel = (seminarId: string, file: File, sign = false) => {
	const form = new FormData();
	form.append('file', file);
	if (sign) form.append('sign', '1');
	return apiClient.postBlob(`/seminars/${seg(seminarId)}/certificates/from-excel`, form);
};

export const revokeCme = (seminarId: string, pid: string, reason?: string) =>
	apiClient.post<null>(
		`/seminars/${seg(seminarId)}/participants/${seg(pid)}/revoke-cme`,
		{ reason: reason ?? '' },
	);

export const bulkCmeStatus = (
	seminarId: string,
	participantIds: string[],
	status: 'issued' | 'signed',
) =>
	apiClient.post<{ updated: number }>(
		`/seminars/${seg(seminarId)}/participants/bulk-cme`,
		{ participant_ids: participantIds, status },
	);

// ─── Reports ────────────────────────────────────────────────────────────────
export interface CmeRegisterParams {
	page?: number;
	limit?: number;
	search?: string;
	source?: 'internal' | 'external';
}

// Không truyền page/limit → lấy hết sổ của năm (dùng cho luồng "thu hồi tất cả").
export const getCmeRegister = (year: number, params?: CmeRegisterParams) => {
	const entries = Object.entries({ year, ...params })
		.filter(([, v]) => v !== undefined && v !== '')
		.map(([k, v]) => [k, String(v)] as [string, string]);
	return apiClient.get<CmeRegister>(`/seminars/cme/register?${new URLSearchParams(entries).toString()}`);
};

/** Sổ cấp CME 1 năm ra Excel: sheet nội viện (theo khoa/phòng) và ngoại viện (theo đơn vị) */
export const exportCmeRegisterExcel = (year: number, search?: string) =>
	apiClient.postBlob('/seminars/cme/register/export', { year, search: search || undefined });

/** Xoá hẳn số đã thu hồi chưa trao giấy (chưa ký nhận); số đã trao server giữ lại (kept) */
export const deleteCmeRevocations = (ids: number[]) =>
	apiClient.post<{ deleted: number; kept: number }>('/seminars/cme/revocations/delete', { ids });

export const getCmeStats = (year: number) =>
	apiClient.get<CmeStats>(`/seminars/cme/stats?year=${year}`);

export const updateCmeRegisterSeq = (year: number, lastSeq: number) =>
	apiClient.put<{ year: number; last_seq: number }>(
		`/seminars/cme/register/${seg(year)}`,
		{ last_seq: lastSeq },
	);

// ─── Nhập / xuất Excel danh sách hội thảo ────────────────────────────────────
export interface SeminarExportFilters {
	search?: string;
	scope?: string;
	event_type?: string;
	year?: string;
	grants_cme?: '1';
	hospital_training?: '0' | '1';
}

export const exportSeminarsExcel = (filters: SeminarExportFilters) =>
	apiClient.postBlob('/seminars/export-excel', filters);

export const downloadSeminarImportTemplate = () =>
	apiClient.postBlob('/seminars/import-template', {});

export const importSeminarsExcel = (file: File, dryRun: boolean) => {
	const form = new FormData();
	form.append('dry_run', dryRun ? '1' : '0');
	form.append('file', file);
	return apiClient.postForm<SeminarListImportResult>('/seminars/import-excel', form);
};
