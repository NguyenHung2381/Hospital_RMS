import type { CustomValues } from '@/shared/formConfig';
import { apiClient } from '../../../shared/api/axios';
import type { GrantedCredential } from '@/shared/components/GrantedAccountsModal';
import { takeGrantedAccounts } from '@/shared/components/GrantedAccountsModal/grantedAccountsStore';
import { getCheckInDeviceId } from '../../../shared/utils/storage';
import type { TrainingMethods } from '../../../shared/utils/attendanceMethods';
import type { AttendanceMode } from '../../../shared/utils/attendanceMode';
import type {
	AttendanceRow,
	DeviceWindow,
	Certificate,
	ClassSession,
	Course,
	CourseDisplayStatus,
	CourseDocument,
	CourseProgramDocument,
	CourseFormData,
	CourseListResponse,
	CourseProgramLink,
	DocType,
	Enrollment,
	EnrollmentLesson,
	EnrollmentStatus,
	EnrollmentUpdate,
	MentorOptionList,
	PracticeBoard,
	PracticeRecordRow,
	PracticeResultList,
	PracticeResultSave,
	RotationList,
	RotationUpdate,
	Grade,
	SessionKind,
	GradeBulkRow,
	Gradebook,
	GradeHistoryItem,
	GradePart,
	LecturerAssignment,
	CourseLesson,
	ClassZaloGroup,
} from '../types/course.type';
import { CLASS_TYPES } from '../types/course.type';
import { seg } from '../../../shared/api/path';

export type DocumentSource = { type: 'file'; file: File } | { type: 'link'; external_url: string };

const toPayload = (form: CourseFormData) => ({
	name: form.name,
	program_ids: form.program_ids,
	training_form_id: form.training_form_id || null,
	training_type_id: form.training_type_id || null,
	// null = theo kiểu chấm công của loại hình đào tạo
	attendance_mode: form.attendance_mode || null,
	// null = theo mẫu ca tuần của loại hình; không có trong form (không xem được mẫu ca) ⇒ không gửi, giữ nguyên
	...(form.shift_pattern_id !== undefined
		? { shift_pattern_id: form.shift_pattern_id ? Number(form.shift_pattern_id) : null }
		: {}),
	batch_no: form.batch_no ? Number(form.batch_no) : null,
	is_rolling: form.is_rolling,
	// Khóa ĐTLT / CTCV: ngày khóa tự tính từ ngày các lớp — không gửi để khỏi ghi đè.
	...(CLASS_TYPES.has(form.training_type_id)
		? {}
		: { start_date: form.start_date || null, end_date: form.end_date || null }),
	enrollment_start_date: form.enrollment_start_date || null,
	enrollment_end_date: form.enrollment_end_date || null,
	status: form.status,
	is_public_registration: form.is_public_registration,
	description: form.description || null,
	prerequisites: form.prerequisites.map((s) => s.trim()).filter(Boolean),
	objectives: form.objectives.map((s) => s.trim()).filter(Boolean),
	// Chỉ khi tạo khóa theo lớp (CourseFormModal): link nhóm Zalo của lớp 1 theo chương trình
	...(form.zalo_groups && Object.keys(form.zalo_groups).length ? { zalo_groups: form.zalo_groups } : {}),
	...(form.custom ? { custom: form.custom, form_variant: 'admin' } : {}),
});

export interface CourseListParams {
	page?: number;
	limit?: number;
	search?: string;
	program_id?: string;
	status?: string;
	/** Trạng thái hiển thị (suy ra từ ngày) — xem DISPLAY_STATUS_CFG */
	display_status?: string;
	training_type_id?: string;
	/** Bỏ khóa thuộc loại này (khi không lọc training_type_id). */
	exclude_training_type_id?: string;
}

// Không truyền params → giữ hành vi cũ: lấy toàn bộ khóa học.
export const getCourses = (params?: CourseListParams) => {
	const merged = { limit: 0, ...params };
	const entries = Object.entries(merged)
		.filter(([, v]) => v !== undefined && v !== '')
		.map(([k, v]) => [k, String(v)] as [string, string]);
	return apiClient.get<CourseListResponse>(`/courses?${new URLSearchParams(entries).toString()}`);
};
export const getCourse = (id: string) => apiClient.get<Course>(`/courses/${seg(id)}`);

// ─── Vân tay học viên của khóa (tab Vân tay) ─────────────────────────────
export interface CourseFingerprintItem {
	enrollment_id: string;
	trainee_id: string;
	full_name: string;
	internal: boolean;
	program_id: string | null;
	program_name: string | null;
	/** Mã gõ trên máy khi đăng ký vân tay (8 số của mã HV); null = mã cũ không đưa lên máy được */
	pin: string | null;
	fingers: number;
	registered: boolean;
	/** Máy đã có mã của học viên (dù chưa có vân tay) */
	on_device: boolean;
	devices: string[];
	last_punch_at: string | null;
}
export interface CourseFingerprints {
	device_method: boolean;
	training_devices: number;
	total: number;
	registered: number;
	missing: number;
	items: CourseFingerprintItem[];
}
export const getCourseFingerprints = (id: string, programId?: string) =>
	apiClient.get<CourseFingerprints>(
		`/courses/${seg(id)}/fingerprints${programId ? `?program_id=${encodeURIComponent(programId)}` : ''}`,
	);

// ─── Bảng chấm công của khóa (tab Chấm công) ─────────────────────────────
/** present có mặt · late muộn · absent vắng · excused vắng có phép · unmarked chưa điểm danh · upcoming chưa tới · duty ca trực */
export type TimesheetCode = 'present' | 'late' | 'absent' | 'excused' | 'unmarked' | 'upcoming' | 'duty';
export interface TimesheetTotals {
	present: number;
	late: number;
	absent: number;
	excused: number;
	unmarked: number;
	duty: number;
}
export interface TimesheetShiftCell {
	name: string | null;
	code: string | null;
	status: TimesheetCode;
	check_in: string | null;
	check_out: string | null;
	late_min: number | null;
}
export interface CourseTimesheetItem {
	enrollment_id: string;
	trainee_id: string;
	full_name: string;
	internal: boolean;
	program_id: string | null;
	program_name: string | null;
	sessions: Record<string, TimesheetCode>;
	session_totals: TimesheetTotals;
	days: Record<string, { code: TimesheetCode | null; shifts: TimesheetShiftCell[] }>;
	shift_totals: TimesheetTotals;
	/** Có trong bảng "Theo ca": ngoại viện, 1 dòng mỗi học viên (2 chương trình cùng khóa chỉ hiện 1 lần) */
	in_shift_view: boolean;
}
export interface CourseTimesheet {
	course: { id: string; name: string; attendance_mode: string };
	from: string;
	to: string;
	today: string;
	max_days: number;
	/** null = khóa không chấm theo buổi học */
	sessions: { id: string; date: string; start_time: string | null; end_time: string | null; title: string | null }[] | null;
	/** null = khóa không chấm theo ca */
	days: string[] | null;
	items: CourseTimesheetItem[];
}
export interface CourseTimesheetQuery {
	program_id?: string;
	from?: string;
	to?: string;
}
const timesheetQs = (q: CourseTimesheetQuery) => {
	const qs = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => !!e[1])).toString();
	return qs ? `?${qs}` : '';
};
export const getCourseTimesheet = (id: string, q: CourseTimesheetQuery) =>
	apiClient.get<CourseTimesheet>(`/courses/${seg(id)}/timesheet${timesheetQs(q)}`);
export const exportCourseTimesheet = (id: string, q: CourseTimesheetQuery) =>
	apiClient.postBlob(`/courses/${seg(id)}/timesheet/export-excel`, q);
/** `warnings`: khóa ĐÃ tạo nhưng bước phụ (nhận người từ danh sách chờ) lỗi — không tạo lại khóa */
export const createCourse = (form: CourseFormData) =>
	apiClient.post<Course & { warnings?: string[] }>('/courses', toPayload(form));
export const updateCourse = (id: string, form: CourseFormData) =>
	apiClient.put<Course>(`/courses/${seg(id)}`, toPayload(form));
export const deleteCourse = (id: string) => apiClient.delete<null>(`/courses/${seg(id)}`);

// ─── Chốt sổ khóa học: khóa đã kết thúc → khóa điểm danh / điểm / ghi danh; mở lại cần lý do ──
export interface CourseClosingLogEntry {
	id: number;
	action: 'close' | 'reopen';
	reason: string | null;
	actor_id: string | null;
	actor_name: string | null;
	created_at: string;
}
export const closeCourse = (id: string) => apiClient.post<null>(`/courses/${seg(id)}/close`, {});
export const reopenCourse = (id: string, reason: string) =>
	apiClient.post<null>(`/courses/${seg(id)}/reopen`, { reason });
export const getCourseClosingLog = (id: string) =>
	apiClient.get<CourseClosingLogEntry[]>(`/courses/${seg(id)}/closing-log`);

// ─── Chương trình đào tạo áp dụng (N:N, gán qua program_ids của form khóa học) ──
export const getProgramLinks = (courseId: string) =>
	apiClient.get<CourseProgramLink[]>(`/courses/${seg(courseId)}/programs`);
type ClassDates = { start_date: string | null; end_date: string | null };
/** Lớp (chương trình trong khóa ĐTLT / CTCV) đủ sĩ số tối thiểu ⇒ cán bộ mở lớp, kèm ngày học.
 *  classId: lớp cụ thể khi chương trình có nhiều lớp (không gửi = lớp 1). */
export const openClass = (courseId: string, programId: string, dates: ClassDates, classId?: string) =>
	apiClient.post<{ opened: boolean; trainees: number; warnings?: { code: string; message: string }[] }>(`/courses/${seg(courseId)}/programs/open`, {
		program_id: programId,
		class_id: classId,
		...dates,
	});
/** Hủy mở lớp: lớp về trạng thái chờ mở, học viên giữ nguyên (lớp đã có buổi học thì bị chặn). */
export const cancelOpenClass = (courseId: string, programId: string, classId?: string) =>
	apiClient.post<{ cancelled: boolean; trainees: number }>(`/courses/${seg(courseId)}/programs/cancel-open`, {
		program_id: programId,
		class_id: classId,
	});
export const setClassDates = (courseId: string, programId: string, dates: ClassDates, classId?: string) =>
	apiClient.put<ClassDates>(`/courses/${seg(courseId)}/programs/dates`, {
		program_id: programId,
		class_id: classId,
		...dates,
	});
/** Mở thêm lớp: mọi lớp của chương trình đã đầy ⇒ thêm lớp, người chờ của khóa vào lớp mới. */
export const addClass = (courseId: string, programId: string) =>
	apiClient.post<{ class_id: string; class_no: number; moved: number }>(`/courses/${seg(courseId)}/classes`, {
		program_id: programId,
	});
/** Xóa lớp mở thêm (chưa mở, không có buổi riêng): học viên của lớp về danh sách chờ. */
export const removeClass = (courseId: string, classId: string) =>
	apiClient.post<{ removed: boolean; waitlisted: number; moved: number }>(
		`/courses/${seg(courseId)}/classes/remove`,
		{ class_id: classId },
	);
/** Nhóm lớp Zalo của 1 lớp. url: undefined = giữ, '' = bỏ link; qr: ảnh mới; removeQr: bỏ ảnh. */
export const saveClassZaloGroup = (
	courseId: string,
	classId: string,
	data: { url?: string; qr?: File | null; removeQr?: boolean },
) => {
	const form = new FormData();
	form.append('class_id', classId);
	if (data.url !== undefined) form.append('zalo_group_url', data.url.trim());
	if (data.qr) form.append('qr', data.qr);
	else if (data.removeQr) form.append('remove_qr', 'true');
	return apiClient.postForm<ClassZaloGroup>(`/courses/${seg(courseId)}/classes/zalo-group`, form);
};
/** Chuyển học viên đã duyệt sang lớp khác cùng chương trình. */
export const moveToClass = (courseId: string, classId: string, enrollmentIds: string[]) =>
	apiClient.post<{ moved: number; class_no: number }>(`/courses/${seg(courseId)}/classes/move`, {
		class_id: classId,
		enrollment_ids: enrollmentIds,
	});
/** Lớp của chương trình học viên ở 1 khóa có thể chuyển tới (backend enrollmentTransferService). */
export interface TransferClass {
	class_id: string;
	class_no: number;
	class_max: number | null;
	class_approved: number;
	class_min: number;
	opened: boolean;
	started: boolean;
	start_date: string | null;
	end_date: string | null;
	/** null = không giới hạn sĩ số */
	room: number | null;
}
export interface TransferTarget {
	course_id: string;
	course_name: string;
	start_date: string | null;
	end_date: string | null;
	is_rolling: boolean;
	/** Khóa hiện tại — chỉ có khi đổi lớp được (đã duyệt, chương trình có từ 2 lớp) */
	is_current: boolean;
	/** Học viên đã có hồ sơ chương trình này ở khóa đó */
	duplicate: boolean;
	/** Khóa xét sĩ số theo lớp */
	class_rule: boolean;
	classes: TransferClass[];
}
export interface TransferTargets {
	enrollment: {
		id: string;
		status: EnrollmentStatus;
		course_id: string;
		course_name: string;
		program_id: string;
		class_id: string | null;
		trainee_name: string;
		/** Khóa hiện tại xét sĩ số theo lớp */
		class_rule: boolean;
	};
	targets: TransferTarget[];
}
/** Nơi chuyển được 1 hồ sơ: lớp khác cùng khóa, khóa khác cùng chương trình. */
export const getTransferTargets = (enrollmentId: string) =>
	apiClient.get<TransferTargets>(`/courses/enrollments/${seg(enrollmentId)}/transfer-targets`);
/** Chuyển 1 hồ sơ sang lớp / khóa khác (classId bỏ trống ⇒ lớp còn chỗ đầu tiên). */
export const transferEnrollment = (enrollmentId: string, courseId: string, classId: string | null) =>
	apiClient.post<{ course_id: string; course_name: string; class_no: number | null; status: EnrollmentStatus }>(
		`/courses/enrollments/${seg(enrollmentId)}/transfer`,
		{ course_id: courseId, class_id: classId },
	);
/** Gợi ý ngày học (backend utils/classDates.js). */
export interface ClassDateSuggestion {
	start_date: string;
	end_date: string | null;
	workdays: number | null;
	needed_days: number | null;
	warning: string | null;
}
export const suggestClassDates = (courseId: string, programId: string) =>
	apiClient.get<ClassDateSuggestion>(
		`/courses/${seg(courseId)}/programs/suggest-dates?program_id=${encodeURIComponent(programId)}`,
	);

// ─── Cài đặt form đăng ký công khai (/dang-ky-khoa-hoc) ──────────────────
export interface RegistrationSettings {
	/** Tự kiểm tra loại file hồ sơ (OCR / mã QR) — chỉ cảnh báo người duyệt */
	doc_check_enabled: boolean;
	/** Máy chủ có OCR (Tesseract) — không có thì chỉ kiểm được PDF có chữ + mã QR */
	doc_check_ocr: boolean;
}
export const getRegistrationSettings = () => apiClient.get<RegistrationSettings>('/courses/registration-settings');
export const updateRegistrationSettings = (
	data: Partial<Pick<RegistrationSettings, 'doc_check_enabled'>>,
) =>
	apiClient.put<RegistrationSettings>('/courses/registration-settings', data);

// ─── Enrollments ──────────────────────────────────────────────────────────
export const getEnrollments =(courseId: string) =>
	apiClient.get<Enrollment[]>(`/courses/${seg(courseId)}/enrollments`);
export const getEnrollment = (enrollmentId: string) =>
	apiClient.get<Enrollment>(`/courses/enrollments/${seg(enrollmentId)}`);
/** Hồ sơ thực hành GPHN trên mọi khóa (màn "Hồ sơ thực hành GPHN"). */
export const getPracticeRecords = () => apiClient.get<PracticeRecordRow[]>('/courses/practice-records');
/** Vòng đã kết thúc chưa có kết quả — màn "Nhập kết quả vòng" (Phòng Đào tạo nhập hộ từ phiếu giấy). */
export const getPracticeResults = () => apiClient.get<PracticeResultList>('/courses/practice-results');
export const savePracticeResults = (rows: PracticeResultSave[]) =>
	apiClient.put<{ saved: number; failed: { id: string; message: string }[] }>('/courses/practice-results/bulk', { rows });
/** programId: chương trình học viên chọn — bài học của chương trình tự gắn theo. */
/** Ghi danh hộ được duyệt luôn — đủ sĩ số thì status = 'waitlisted'. Khóa GPHN: xếp lịch vòng là bước sau. */
/** waitlist_position: vị trí trong danh sách chờ đợt sau của chương trình (nội viện, lớp đầy). */
/** granted_accounts: duyệt xong server tự cấp tài khoản học viên (người duyệt có trainees:manage) —
 *  lớp API đẩy sang grantedAccountsStore để hiện hộp thoại mật khẩu tạm. */
export type RegisterResult = {
	id: string;
	status: EnrollmentStatus;
	waitlist_position?: number | null;
	granted_accounts?: GrantedCredential[];
};
/** Gửi từ form "Thêm hồ sơ thực hành" (Cấu hình form 'enrollment') — server kiểm + lưu trường tùy chỉnh */
export type EnrollFormExtra = { custom?: CustomValues; form_variant?: 'practice' };
export const registerTrainee = (courseId: string, traineeId: string, programId?: string, extra?: EnrollFormExtra) =>
	apiClient
		.post<RegisterResult>(`/courses/${seg(courseId)}/enrollments`, {
			trainee_id: traineeId,
			program_id: programId || null,
			...extra,
		})
		.then(takeGrantedAccounts);
/** Ghi danh nhân viên nội viện (users) — backend tự tạo/gắn hồ sơ học viên. */
export const registerStaff = (courseId: string, userId: string, programId?: string, extra?: EnrollFormExtra) =>
	apiClient
		.post<RegisterResult>(`/courses/${seg(courseId)}/enrollments`, {
			user_id: userId,
			program_id: programId || null,
			...extra,
		})
		.then(takeGrantedAccounts);
export const updateEnrollment = (enrollmentId: string, data: EnrollmentUpdate) =>
	apiClient.put<null>(`/courses/enrollments/${seg(enrollmentId)}`, data);
export const getEnrollmentLessons = (enrollmentId: string) =>
	apiClient.get<EnrollmentLesson[]>(`/courses/enrollments/${seg(enrollmentId)}/lessons`);
export const syncEnrollmentLessons = (enrollmentId: string) =>
	apiClient.post<{ added: number }>(`/courses/enrollments/${seg(enrollmentId)}/lessons/sync`, {});
// ─── Vòng thực hành GPHN ──────────────────────────────────────────────────
export const getRotations = (enrollmentId: string) =>
	apiClient.get<RotationList>(`/courses/enrollments/${seg(enrollmentId)}/rotations`);
/**
 * Tự động: sinh vòng, xếp lịch so le, chọn khoa / người hướng dẫn ít người nhất, điền hồ sơ.
 * Vòng đã có kết quả giữ nguyên; firstLessonId ép vòng vào trước; carryOver công nhận vòng Đạt ở hồ sơ trước.
 */
export const autoArrangeRotations = (
	enrollmentId: string,
	startDate: string | null,
	opts: { replace?: boolean; firstLessonId?: string | null; carryOver?: boolean } = {},
) =>
	apiClient.post<RotationList>(`/courses/enrollments/${seg(enrollmentId)}/rotations/auto`, {
		start_date: startDate || null,
		replace: !!opts.replace,
		first_lesson_id: opts.firstLessonId || null,
		carry_over: !!opts.carryOver,
	});
/** Tự xếp mọi hồ sơ GPHN của khóa chưa có vòng. */
export const autoArrangeCourse = (courseId: string) =>
	apiClient.post<{ arranged: number; failed: string[] }>(`/courses/${seg(courseId)}/practice/auto-arrange`, {});
export const scheduleRotations = (enrollmentId: string, startDate: string) =>
	apiClient.post<{ scheduled: number; skipped: number }>(`/courses/enrollments/${seg(enrollmentId)}/rotations/schedule`, {
		start_date: startDate,
	});
export const addRotationSegment = (enrollmentId: string, lessonId: string) =>
	apiClient.post<null>(`/courses/enrollments/${seg(enrollmentId)}/rotations/segment`, { lesson_id: lessonId });
export const updateRotation = (rotationId: string, data: RotationUpdate) =>
	apiClient.put<null>(`/courses/rotations/${seg(rotationId)}`, data);
export const refreshRotationMentor = (rotationId: string) =>
	apiClient.post<null>(`/courses/rotations/${seg(rotationId)}/refresh-mentor`, {});
export const retakeRotation = (rotationId: string) =>
	apiClient.post<null>(`/courses/rotations/${seg(rotationId)}/retake`, {});
export const moveRotation = (rotationId: string, direction: 'up' | 'down') =>
	apiClient.post<null>(`/courses/rotations/${seg(rotationId)}/move`, { direction });
export const removeRotation = (rotationId: string) => apiClient.delete<null>(`/courses/rotations/${seg(rotationId)}`);
// ─── Sổ thực hành GPHN (Excel mẫu 3.xlsx) ─────────────────────────────────
/** Thực hành GPHN đang diễn ra vào 1 ngày — theo khoa / người hướng dẫn. */
export const getPracticeBoard = (date: string) =>
	apiClient.get<PracticeBoard>(`/courses/practice-board?${new URLSearchParams({ date }).toString()}`);

export interface PracticeBookImportResult {
	dry_run: boolean;
	summary: {
		records: number;
		records_new: number;
		records_update: number;
		skipped: number;
		trainees_new: number;
		trainees_update: number;
		rotations: number;
		mentors_linked: number;
		programs: Record<string, number>;
		/** Hồ sơ chưa có khoa trong sổ — sẽ tự xếp vòng / khoa / NHD sau khi nhập. */
		auto_arrange: number;
	};
	rows?: {
		row: number;
		practice_code: string;
		full_name: string;
		action: 'new' | 'update';
		trainee_action: 'new' | 'update' | 'duplicate';
		program_code: string | null;
		program_found: boolean;
		rotations: number;
		auto: boolean;
		departments: string;
	}[];
	written?: number;
	/** Ghi danh mới còn chờ duyệt (người nhập không có quyền duyệt / duyệt lỗi). */
	pending?: number;
	trainees_inserted?: number;
	trainees_updated?: number;
	programs_linked?: number;
	/** Chương trình vừa được tạo mẫu vòng từ sổ. */
	templates?: { program_code: string; rounds: number }[];
	arranged?: number;
	warnings: string[];
}
export const downloadPracticeBookTemplate = (courseId: string) =>
	apiClient.postBlob(`/courses/${seg(courseId)}/practice-book/template`, {});
export const importPracticeBook = (courseId: string, file: File, dryRun: boolean) => {
	const form = new FormData();
	form.append('file', file);
	form.append('dry_run', dryRun ? '1' : '0');
	return apiClient.postForm<PracticeBookImportResult>(`/courses/${seg(courseId)}/practice-book/import`, form);
};
export const exportPracticeBook = (courseId: string) =>
	apiClient.postBlob(`/courses/${seg(courseId)}/practice-book/export`, {});

// ─── Giấy tờ thực hành (Đơn đề nghị, Hợp đồng, Quyết định phân công NHD, Phiếu nhận xét,
//     Giấy giới thiệu chuyển khoa) ───────────────────────────────────────────
export type PracticeDocumentType =
	| 'don-de-nghi'
	| 'hop-dong'
	| 'quyet-dinh'
	| 'phieu-nhan-xet'
	| 'giay-gioi-thieu'
	/** Giấy xác nhận hoàn thành — Bác sĩ, Y sĩ / Điều dưỡng, Hộ sinh, KTV (máy chủ chỉ trả mẫu hợp chương trình) */
	| 'xac-nhan-bs'
	| 'xac-nhan'
	| 'gui-xe';
/** Giấy tờ "mỗi vòng 1 tờ" — tải không chọn vòng thì được .zip gồm tờ của mọi vòng. */
export const PER_ROTATION_DOCUMENTS: PracticeDocumentType[] = ['phieu-nhan-xet', 'giay-gioi-thieu'];
export interface PracticeDocumentInfo {
	documents: { type: PracticeDocumentType; label: string; per_rotation: boolean; missing: string[] }[];
	rotations: {
		id: string;
		label: string;
		round_title?: string | null;
		department_name?: string | null;
		/** pending | pass | fail */
		result?: string;
		/** YYYY-MM-DD */
		start_date?: string | null;
		missing: string[];
		/** Ô thiếu theo từng mẫu "mỗi vòng 1 tờ". */
		missing_by_type?: Partial<Record<PracticeDocumentType, string[]>>;
	}[];
}
export const getPracticeDocuments = (enrollmentId: string) =>
	apiClient.get<PracticeDocumentInfo>(`/courses/enrollments/${seg(enrollmentId)}/documents`);
/** .docx; giấy tờ "mỗi vòng 1 tờ": rotation = 1 vòng (id) hoặc các vòng đã chọn (mảng id, ghép
 *  1 file Word, mỗi vòng 1 trang); không chọn ⇒ .zip gồm tờ của mọi vòng. */
/** sign: ký file Word bằng chứng thư cá nhân của người tải (không áp dụng gói .zip nhiều tờ) */
export const downloadPracticeDocument = (
	enrollmentId: string,
	type: PracticeDocumentType,
	rotation?: string | string[],
	sign = false,
) =>
	apiClient.postBlob(`/courses/enrollments/${seg(enrollmentId)}/documents`, {
		type,
		...(Array.isArray(rotation) ? { rotation_ids: rotation } : { rotation_id: rotation ?? null }),
		...(sign ? { sign: true } : {}),
	});

/** Gợi ý người hướng dẫn cho 1 vòng — kèm số học viên đang kèm cùng lúc + lý do không chọn được. */
export const getRotationMentorOptions = (rotationId: string, search: string) =>
	apiClient.get<MentorOptionList>(
		`/courses/rotations/${seg(rotationId)}/mentor-options?${new URLSearchParams({ search })}`,
	);

export const decideEnrollment = (enrollmentId: string, status: EnrollmentStatus, note?: string) =>
	apiClient
		.put<RegisterResult>(`/courses/enrollments/${seg(enrollmentId)}/decide`, { status, note })
		.then(takeGrantedAccounts);
export const removeEnrollment = (enrollmentId: string) =>
	apiClient.delete<null>(`/courses/enrollments/${seg(enrollmentId)}`);

// ─── Lecturer assignments ─────────────────────────────────────────────────
export const getAssignments = (courseId: string) =>
	apiClient.get<LecturerAssignment[]>(`/courses/${seg(courseId)}/lecturer-assignments`);
export const assignLecturer = (
	courseId: string,
	data: { lecturer_id: string; subject_id?: string; note?: string },
) => apiClient.post<{ id: string; warnings?: string[] }>(`/courses/${seg(courseId)}/lecturer-assignments`, data);
export const removeAssignment = (assignmentId: string) =>
	apiClient.delete<null>(`/courses/lecturer-assignments/${seg(assignmentId)}`);
/** Bài học thuộc các chương trình của khóa (dòng của bảng Bài học × Giảng viên) */
export const getCourseLessons = (courseId: string) =>
	apiClient.get<CourseLesson[]>(`/courses/${seg(courseId)}/lessons`);

// ─── Class sessions ───────────────────────────────────────────────────────
export const getSessions = (courseId: string) =>
	apiClient.get<ClassSession[]>(`/courses/${seg(courseId)}/sessions`);
/** Gửi từ hộp thoại buổi học (Cấu hình form 'course_session') — server kiểm + lưu trường tùy chỉnh;
 *  class_id: buổi riêng của 1 lớp khi chương trình có nhiều lớp ('' / bỏ = buổi chung) */
export type SessionFormExtra = { custom?: CustomValues; form_variant?: 'admin'; class_id?: string };
export const createSession = (
	courseId: string,
	data: SessionFormExtra & {
		subject_id?: string;
		lecturer_id?: string;
		session_date: string;
		start_time?: string;
		end_time?: string;
		room?: string;
		session_kind?: SessionKind;
		/** GV chính thêm (người đầu ở lecturer_id) — mã GV, nhận cả 'user:<id>' */
		co_lecturer_ids?: string[];
		/** Trợ giảng (mã GV, nhận cả 'user:<id>' — nhân viên có CCHN) */
		assistant_ids?: string[];
	},
) => apiClient.post<{ id: string; warnings: string[] }>(`/courses/${seg(courseId)}/sessions`, data);
export const updateSession = (
	sessionId: string,
	data: SessionFormExtra & {
		subject_id?: string;
		lecturer_id?: string;
		session_date?: string;
		start_time?: string;
		end_time?: string;
		room?: string;
		session_kind?: SessionKind | '';
		/** Đặt lại toàn bộ GV chính thêm của buổi; bỏ trường = giữ nguyên */
		co_lecturer_ids?: string[];
		/** Đặt lại toàn bộ trợ giảng của buổi; bỏ trường = giữ nguyên */
		assistant_ids?: string[];
	},
) => apiClient.put<{ warnings: string[] }>(`/courses/sessions/${seg(sessionId)}`, data);
export const removeSession = (sessionId: string) => apiClient.delete<null>(`/courses/sessions/${seg(sessionId)}`);
export const createSessionsBulk = (
	courseId: string,
	data: SessionFormExtra & {
		start_date: string;
		end_date: string;
		weekdays: number[];
		start_time?: string;
		end_time?: string;
		room?: string;
		lecturer_id?: string;
		co_lecturer_ids?: string[];
		subject_id?: string;
		session_kind?: SessionKind;
	},
) =>
	apiClient.post<{
		created: number;
		skipped: number;
		/** Ngày rơi vào ngày nghỉ lễ (Cấu hình hệ thống) — không tạo buổi */
		skipped_holidays?: string[];
		warnings: string[];
	}>(`/courses/${seg(courseId)}/sessions/bulk`, data);

// ─── Nhập kế hoạch giảng dạy (Excel) — sessionLecturerImportService ───
/** 'create' = phần chưa có buổi, bật "Tự tạo buổi còn thiếu" ⇒ tạo buổi mới kèm giảng viên */
export type SessionImportStatus = 'update' | 'create' | 'unchanged' | 'skipped' | 'failed';
export interface TeachingPlanPerson {
	name: string;
	/** Mã nhân viên (giảng viên trong viện) */
	staff_number: number | string | null;
	/** Nhân viên có CCHN chưa có hồ sơ giảng viên — ghi thì hệ thống tự tạo hồ sơ */
	is_new: boolean;
}
/** 1 dòng file = 1 phần LT / TH của 1 bài, áp cho các buổi đã xếp trong khoảng ngày. */
export interface SessionImportRow {
	row: number;
	status: SessionImportStatus;
	code: string | null;
	title: string;
	kind: SessionKind | null;
	from?: string | null;
	to?: string | null;
	/** Giờ bắt đầu nếu dòng chỉ định 1 buổi cụ thể trong ngày */
	start?: string | null;
	/** Giảng viên chính — người đầu lưu ở lecturer_id của buổi, người sau là GV chính thêm */
	mains?: TeachingPlanPerson[];
	assistants?: TeachingPlanPerson[];
	/** Số buổi khớp / số buổi sẽ đổi */
	sessions?: number;
	changed?: number;
	/** Dòng 'create': số buổi đã có sẵn trong khoảng ngày (chỉ tạo thêm các ngày còn trống) */
	existing?: number;
	/** "dd/mm/yyyy hh:mm" của các buổi khớp */
	dates?: string[];
	note?: string;
	/** Buổi đã đúng file nhưng phân công GV theo bài lệch các buổi ⇒ ghi sẽ đồng bộ lại */
	resync?: boolean;
}
export interface SessionImportResult {
	dry_run: boolean;
	summary: {
		rows: number;
		update: number;
		unchanged: number;
		skipped: number;
		sessions: number;
		/** Số bài cần đồng bộ lại phân công theo bài */
		resync?: number;
		/** Số dòng sẽ tự tạo buổi / tổng số buổi sẽ tạo */
		create?: number;
		new_sessions?: number;
		updated_sessions?: number;
		created_sessions?: number;
	};
	rows: SessionImportRow[];
	warnings: string[];
}
export interface SessionImportOptions {
	/** Phần chưa có buổi nào trong khoảng ngày ⇒ tạo buổi mới (1 buổi / ngày) */
	createMissing?: boolean;
	/** Các thứ được tạo buổi: 0 = CN … 6 = T7 */
	weekdays?: number[];
	/** Ô Thời gian giảng chỉ ghi 1 ngày ⇒ phần đó học tới trước ngày của phần kế tiếp trong file */
	chainDays?: boolean;
}
export const importSessionLecturers = (
	courseId: string,
	file: File,
	dryRun: boolean,
	{ createMissing = false, weekdays, chainDays = false }: SessionImportOptions = {},
) => {
	const form = new FormData();
	form.append('file', file);
	form.append('dry_run', dryRun ? '1' : '0');
	if (chainDays) form.append('chain_days', '1');
	if (createMissing) {
		form.append('create_missing', '1');
		if (weekdays) form.append('weekdays', weekdays.join(','));
	}
	return apiClient.postForm<SessionImportResult>(`/courses/${seg(courseId)}/sessions/lecturers/import`, form);
};
export const downloadSessionLecturerTemplate = (courseId: string, programId?: string | null) =>
	apiClient.postBlob(`/courses/${seg(courseId)}/sessions/lecturers/template`, { program_id: programId ?? null });

// ─── Nhập danh sách học viên vào khóa (Excel) — enrollmentImportService ─────
/** enroll: học viên có sẵn · new: tạo hồ sơ rồi ghi danh · exists: đã ghi danh · skipped: thiếu dữ liệu ·
 *  done / failed: kết quả sau khi nhập. */
/** approve: đã ghi danh từ lần nhập trước, còn chờ duyệt — lần này duyệt nốt */
export type EnrollmentImportStatus = 'enroll' | 'new' | 'approve' | 'exists' | 'skipped' | 'done' | 'failed';
export interface EnrollmentImportRow {
	row: number;
	full_name: string;
	dob: string | null;
	program_id: string | null;
	program_label: string | null;
	status: EnrollmentImportStatus;
	/** Cách khớp hồ sơ có sẵn: mã NV / CCCD / họ tên + ngày sinh / họ tên + SĐT */
	match: 'staff' | 'cccd' | 'name_dob' | 'name_phone' | null;
	trainee_id: string | null;
	user_id: string | null;
	enrollment_id?: string | null;
	note: string | null;
	warnings: string[];
}
export interface EnrollmentImportResult {
	dry_run: boolean;
	summary: {
		total: number;
		enroll: number;
		/** Lượt đã ghi danh còn chờ duyệt sẽ được duyệt */
		approve?: number;
		new_trainees: number;
		exists: number;
		skipped: number;
		/** Hồ sơ học viên có sẵn sẽ được gắn với tài khoản nhân viên */
		link_staff?: number;
	};
	rows: EnrollmentImportRow[];
	warnings: string[];
	enrolled?: number;
	approved?: number;
	pending?: number;
	waitlisted?: number;
	trainees_created?: number;
	/** Hồ sơ học viên có sẵn vừa gắn với tài khoản nhân viên */
	staff_linked?: number;
	/** Hồ sơ được bổ sung ô còn trống (CCCD, ngày sinh, đối tượng…) từ file */
	profiles_filled?: number;
	failed?: number;
}
export const importEnrollments = (courseId: string, file: File, dryRun: boolean, programId?: string | null) => {
	const form = new FormData();
	form.append('file', file);
	form.append('dry_run', dryRun ? '1' : '0');
	if (programId) form.append('program_id', programId);
	return apiClient.postForm<EnrollmentImportResult>(`/courses/${seg(courseId)}/enrollments/import-excel`, form);
};
export const downloadEnrollmentImportTemplate = (courseId: string) =>
	apiClient.postBlob(`/courses/${seg(courseId)}/enrollments/import-template`, {});

// ─── Attendance ───────────────────────────────────────────────────────────
export const getAttendance = (sessionId: string) =>
	apiClient.get<AttendanceRow[]>(`/courses/sessions/${seg(sessionId)}/attendance`);
/**
 * Lưu điểm danh tay — chỉ gửi dòng cần ghi, dòng không gửi giữ nguyên.
 *   - note không gửi ⇒ giữ ghi chú cũ; null / '' ⇒ xóa ghi chú
 *   - if_missing ⇒ chỉ tạo khi học viên chưa có điểm danh buổi này (đã có thì bỏ qua)
 * Trả `warning` khi đã lưu nhưng chưa tính lại được tiến độ bài học.
 */
export const saveAttendance = (
	sessionId: string,
	records: { enrollment_id: string; status: string; note?: string | null; if_missing?: boolean }[],
) =>
	apiClient.put<{ warning?: string } | null>(`/courses/sessions/${seg(sessionId)}/attendance`, {
		records,
	});

export const getAttendanceQrToken = (sessionId: string) =>
	apiClient.get<{ token: string }>(`/courses/sessions/${seg(sessionId)}/attendance-qr`);

/** Phương thức điểm danh khóa của buổi đang dùng được (hệ thống × loại hình × kiểu chấm công) */
export const getAttendanceMethods = (sessionId: string) =>
	apiClient.get<
		TrainingMethods & { attendance_mode: AttendanceMode | null; device_window: DeviceWindow | null }
	>(
		`/courses/sessions/${seg(sessionId)}/attendance-methods`,
	);

// Thông tin để màn quét báo "<tên> đã điểm danh" — checked_in_at: giờ chấm đầu tiên
// (null nếu giảng viên đã chốt tay trước đó)
export interface AttendanceCheckInResult {
	session_id: string;
	full_name: string;
	course_name: string | null;
	subject_name: string | null;
	session_date: string | null;
	start_time: string | null;
	checked_in_at: string | null;
}

export const checkInAttendance = (token: string) =>
	apiClient.post<AttendanceCheckInResult>('/courses/attendance/check-in', {
		token,
		device_id: getCheckInDeviceId(),
	});

// ─── Documents (tài liệu & bài kiểm tra) ────────────────────────────────────
export const getDocuments = (courseId: string) =>
	apiClient.get<CourseDocument[]>(`/courses/${seg(courseId)}/documents`);

export const addDocument = (
	courseId: string,
	source: DocumentSource,
	data: { doc_type: DocType; title: string; is_public: boolean },
) => {
	const form = new FormData();
	form.append('source_type', source.type);
	if (source.type === 'file') form.append('file', source.file);
	else form.append('external_url', source.external_url);
	form.append('doc_type', data.doc_type);
	form.append('title', data.title);
	form.append('is_public', String(data.is_public));
	return apiClient.postForm<{ id: string }>(`/courses/${seg(courseId)}/documents`, form);
};

/** Tài liệu của các chương trình khóa áp dụng — gán ở Chương trình đào tạo, khóa chỉ đọc. */
export const getCourseProgramDocuments = (courseId: string) =>
	apiClient.get<CourseProgramDocument[]>(`/courses/${seg(courseId)}/program-documents`);

export const removeDocument = (docId: string) => apiClient.delete<null>(`/courses/documents/${seg(docId)}`);
export const incrementDocumentDownload = (docId: string) =>
	apiClient.patch<{ download_count: number }>(`/courses/documents/${seg(docId)}/download`, {});

// ─── Grades ───────────────────────────────────────────────────────────────
export const getGrades = (courseId: string) => apiClient.get<Grade[]>(`/courses/${seg(courseId)}/grades`);

// Bảng điểm Lý thuyết + Thực hành (giai đoạn 4)
export const getGradebook = (courseId: string) => apiClient.get<Gradebook>(`/courses/${seg(courseId)}/gradebook`);
export const saveGradesBulk = (courseId: string, rows: GradeBulkRow[], source?: 'import') =>
	apiClient.put<{ saved: number }>(`/courses/${seg(courseId)}/grades/bulk`, { rows, source });
export const lockGrades = (courseId: string) => apiClient.post<Gradebook>(`/courses/${seg(courseId)}/grades/lock`, {});
export const unlockGrades = (courseId: string, reason?: string) =>
	apiClient.post<Gradebook>(`/courses/${seg(courseId)}/grades/unlock`, { reason: reason || null });
export const retakeGrade = (enrollmentId: string, part: GradePart) =>
	apiClient.post<null>(`/courses/enrollments/${seg(enrollmentId)}/grades/retake`, { part });
export const getGradeHistory = (enrollmentId: string) =>
	apiClient.get<GradeHistoryItem[]>(`/courses/enrollments/${seg(enrollmentId)}/grades/history`);
export const issueCertificatesBulk = (courseId: string, expiryDate?: string) =>
	apiClient.post<{ issued: number; cme_failed: number }>(`/courses/${seg(courseId)}/certificates/bulk`, {
		expiry_date: expiryDate || null,
	});

/** Ghi lại CME tự động của khóa (courseCmeService) — null = không chạy (công tắc tắt / điểm chưa khóa).
 *  *_pending = true: dòng CME vừa ghi đang chờ người quản lý CME duyệt, chưa được cộng
 *  (cấu hình CME_TRAINEE_APPROVAL / CME_LECTURER_APPROVAL hoặc người gọi thiếu quyền). */
export interface CourseCmeSyncResult {
	trainees: number | null;
	trainees_pending: boolean;
	/** Số dòng CME của giấy đã thu hồi (mà chưa bị từ chối) vừa được từ chối */
	trainees_withdrawn?: number;
	lecturers: number | null;
	lecturers_pending: boolean;
	trainee_enabled: boolean;
	lecturer_enabled: boolean;
	grades_locked: boolean;
}
export const syncCourseCme = (courseId: string) =>
	apiClient.post<CourseCmeSyncResult>(`/courses/${seg(courseId)}/cme-sync`, {});

// ─── Certificates ───────────────────────────────────────────────────────────
export const getCertificates = (courseId: string) =>
	apiClient.get<Certificate[]>(`/courses/${seg(courseId)}/certificates`);

export const issueCertificate = (enrollmentId: string, expiryDate?: string) =>
	apiClient.post<{ id: string; cert_no: string; cme_error: string | null }>('/courses/certificates', {
		enrollment_id: enrollmentId,
		expiry_date: expiryDate || null,
	});

/** Xóa giấy và xóa dòng CME của giấy trong cùng 1 giao dịch — lỗi thì giấy còn nguyên. */
export const removeCertificate = (certId: string) =>
	apiClient.delete<{ cme_removed: number }>(`/courses/certificates/${seg(certId)}`);
/** Thu hồi giấy và từ chối dòng CME của giấy trong cùng 1 giao dịch — lỗi thì giấy còn hiệu lực.
 *  already_revoked: giấy đã thu hồi từ trước, lần này chỉ chạy lại bước CME. */
export const revokeCertificate = (certId: string, reason?: string) =>
	apiClient.patch<{ already_revoked: boolean; cme_withdrawn: number }>(`/courses/certificates/${seg(certId)}/revoke`, {
		reason: reason || null,
	});

/** In giấy chứng nhận theo mẫu Phụ lục II TT 32/2023 — cả khóa (hoặc các giấy chọn) ⇒ ZIP. */
export const printCourseCertificates = (courseId: string, opts: { ids?: string[]; sign?: boolean } = {}) =>
	apiClient.postBlob(`/courses/${seg(courseId)}/certificates/print`, { ids: opts.ids, sign: !!opts.sign });
/** In 1 giấy chứng nhận theo mẫu Phụ lục II ⇒ PDF. */
export const printCertificate = (certId: string, sign = false) =>
	apiClient.postBlob(`/courses/certificates/${seg(certId)}/print`, { sign });

/** Người chờ từ đợt trước (nội viện, cùng chương trình) — gợi ý ở tab Học viên của đợt mới. */
export interface WaitlistCandidate {
	id: string;
	trainee_id: string;
	trainee_name: string;
	trainee_phone: string | null;
	trainee_email: string | null;
	from_course_id: string;
	from_course_name: string;
	decided_at: string | null;
	waitlist_position: number;
}
/** Người chờ đợt trước của 1 CHƯƠNG TRÌNH (gộp mọi lớp — máy chủ xếp vào lớp còn chỗ đầu tiên). */
export interface WaitlistClass {
	program_id: string;
	program_code: string | null;
	program_name: string;
	/** Số lớp của chương trình trong khóa này */
	class_count: number;
	/** Lớp sẽ nhận người trước đã khai giảng */
	started: boolean;
	/** Tổng chỗ trống các lớp của chương trình — null = không giới hạn */
	room: number | null;
	candidates: WaitlistCandidate[];
}
export const getWaitlistCandidates = (courseId: string) =>
	apiClient.get<WaitlistClass[]>(`/courses/${seg(courseId)}/waitlist-candidates`);
export const transferWaitlisted = (courseId: string, enrollmentIds: string[]) =>
	apiClient.post<{ moved: number; skipped: number; full: number }>(`/courses/${seg(courseId)}/waitlist-transfer`, {
		enrollment_ids: enrollmentIds,
	});

/** Đơn đăng ký chờ duyệt (mọi khóa) — sidebar admin, Việc của tôi và trang Đăng ký chờ duyệt dùng chung cache. */
export interface PendingEnrollment {
	id: string;
	course_id: string;
	course_name: string;
	trainee_name: string;
	program_id: string | null;
	program_code: string | null;
	program_name: string | null;
	registered_at: string | null;
	training_type_name: string | null;
	/** Trạng thái hiển thị của khóa — 'completed' (đã kết thúc) thì không duyệt thêm. Server cũ chưa trả ⇒ undefined. */
	course_display_status?: CourseDisplayStatus;
	/** Khóa đã chốt sổ ⇒ không duyệt thêm. */
	course_closed_at?: string | null;
}

export const pendingEnrollmentsQuery = {
	queryKey: ['courses', 'pending-enrollments'],
	queryFn: () => apiClient.get<PendingEnrollment[]>('/courses/pending-enrollments'),
};

/** Yêu cầu của người đăng ký về dữ liệu cá nhân (rút đơn, rút đồng ý, xóa, bản sao...) — Luật BVDLCN 2025 */
export type DataRequestStatusFilter = 'open' | 'resolved' | 'all';
export interface AdminDataRequest {
	id: number;
	enrollment_id: string;
	registration_code: string;
	source: string;
	full_name: string | null;
	course_id: string;
	course_name: string;
	program_id: string | null;
	program_name: string | null;
	enrollment_status: string;
	type: string;
	type_label: string;
	content: string | null;
	status: 'open' | 'done' | 'rejected';
	created_at: string;
	due_at: string;
	overdue: boolean;
	resolution: string | null;
	handled_at: string | null;
	handled_by_name: string | null;
	/** Có email đã xác minh để báo kết quả */
	has_email: boolean;
	/** Hồ sơ đã xóa giấy tờ + ẩn danh (hết hạn lưu / theo yêu cầu) */
	anonymized: boolean;
	/** Được "xóa dữ liệu và đóng": loại xóa / rút, chưa ẩn danh, đơn chưa được nhận học */
	erasable: boolean;
}
export const dataRequestsQuery = (status: DataRequestStatusFilter) => ({
	queryKey: ['courses', 'data-requests', status],
	queryFn: () => apiClient.get<AdminDataRequest[]>(`/courses/data-requests?status=${status}`),
});
export const dataRequestCountQuery = {
	queryKey: ['courses', 'data-requests', 'count'],
	queryFn: () => apiClient.get<{ open: number; overdue: number }>('/courses/data-requests/count'),
};
/** erase: xóa giấy tờ + ẩn danh hồ sơ ngay rồi đóng yêu cầu (chỉ khi done, row.erasable) */
export const resolveDataRequest = (id: number, status: 'done' | 'rejected', resolution: string, erase = false) =>
	apiClient.patch<AdminDataRequest>(`/courses/data-requests/${id}`, {
		status,
		resolution,
		...(erase ? { erase: true } : {}),
	});

// ─── Thông tư 32/2023: hình thức tổ chức, công khai kế hoạch lớp, cảnh báo tuân thủ ───
export type DeliveryMode = 'in_person' | 'blended';
export interface CourseTt32Info {
	id: string;
	delivery_mode: DeliveryMode | null;
	plan_published_at: string | null;
	start_date: string | null;
	warnings: { program_id: string; program_name: string; warnings: { code: string; message: string }[] }[];
}
export const getCourseTt32 = (courseId: string) => apiClient.get<CourseTt32Info>(`/courses/${seg(courseId)}/tt32`);
export const updateCourseTt32 = (
	courseId: string,
	data: { delivery_mode?: DeliveryMode | null; plan_published?: boolean },
) => apiClient.put<CourseTt32Info>(`/courses/${seg(courseId)}/tt32`, data);

/** Nhập nhật ký tham dự trực tuyến (Zoom / Teams / Meet — .xlsx / .csv có cột email, số phút). */
export interface OnlineAttendanceResult {
	marked: number;
	already_present: number;
	too_short: { name: string; minutes: number | null }[];
	unmatched: string[];
}
export const importOnlineAttendance = (sessionId: string, file: File, minMinutes?: number) => {
	const form = new FormData();
	form.append('file', file);
	if (minMinutes) form.append('min_minutes', String(minMinutes));
	return apiClient.postForm<OnlineAttendanceResult>(`/courses/sessions/${seg(sessionId)}/attendance-online`, form);
};

/** Gói hồ sơ lưu trữ của khóa (TT 32/2023 Điều 9 khoản 4) ⇒ ZIP. */
export const exportCourseDossier = (courseId: string) =>
	apiClient.postBlob(`/courses/${seg(courseId)}/dossier/export`, {});
