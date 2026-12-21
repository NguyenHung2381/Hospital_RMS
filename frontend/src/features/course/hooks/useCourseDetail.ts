import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '../../../shared/api/axios';
import { showToast } from '@/shared/utils/feedback';
import type { RegisterResult } from '../api/courseApi';
import { academicLevel } from '../utils/academicLevel';
import {
	assignLecturer as apiAssignLecturer,
	createSession as apiCreateSession,
	createSessionsBulk as apiCreateSessionsBulk,
	decideEnrollment as apiDecideEnrollment,
	getAssignments,
	getCourseLessons,
	getCourseProgramDocuments,
	getCertificates,
	getDocuments,
	getEnrollments,
	getGrades,
	getProgramLinks,
	getSessions,
	incrementDocumentDownload as apiIncrementDocumentDownload,
	issueCertificate as apiIssueCertificate,
	registerTrainee as apiRegisterTrainee,
	registerStaff as apiRegisterStaff,
	type EnrollFormExtra,
	type SessionFormExtra,
	removeAssignment as apiRemoveAssignment,
	removeCertificate as apiRemoveCertificate,
	removeDocument as apiRemoveDocument,
	removeEnrollment as apiRemoveEnrollment,
	removeSession as apiRemoveSession,
	revokeCertificate as apiRevokeCertificate,
	updateSession as apiUpdateSession,
} from '../api/courseApi';
import type {
	Certificate,
	ClassSession,
	CourseDocument,
	CourseLesson,
	CourseProgramDocument,
	CourseProgramLink,
	Enrollment,
	EnrollmentStatus,
	Grade,
	SessionKind,
	LecturerAssignment,
} from '../types/course.type';

export interface SimpleItem {
	id: string;
	name: string;
}

/** Giảng viên: bác sĩ/nhân viên nội viện hoặc chuyên gia ngoài viện (GS/PGS/TS...).
 * group 'staff' = nhân viên khoa có CCHN chưa là GV (id 'user:…', phân công thì tự tạo hồ sơ GV). */
export interface LecturerItem extends SimpleItem {
	is_external: boolean;
	group: 'department' | 'staff' | 'other';
	department_name?: string | null;
	/** Thứ hạng trình độ (GS = 1 … chưa rõ = 99) — xếp giảng viên trong khoa, xem utils/academicLevel. */
	level: number;
	/** Họ tên gốc (không kèm học vị) — xếp A→Z trong cùng trình độ. */
	full_name: string;
}

/** Ứng viên ghi danh — `name` gộp sẵn (dùng cho SearchableSelect), các trường còn lại cho danh sách tìm kiếm. */
export interface EnrollCandidate extends SimpleItem {
	full_name: string;
	is_internal: boolean;
	/** Dòng phụ: SĐT · email · khoa (học viên) hoặc mã NV · khoa (nhân viên chưa có hồ sơ). */
	sub: string;
	/** Nhân viên nội viện chưa có hồ sơ học viên — ghi danh sẽ tự tạo hồ sơ. */
	is_staff: boolean;
}

interface PersonRow {
	id: string;
	full_name: string;
	phone?: string | null;
	email?: string | null;
	department_name?: string | null;
	specialty?: string | null;
	is_employee?: boolean | null;
}

interface LecturerRow extends PersonRow {
	is_external: boolean;
	group: LecturerItem['group'];
	department_name?: string | null;
	academic_degree?: string | null;
	academic_rank?: string | null;
}

/** GET /courses/staff-candidates — dạng gọn: tên khoa gửi một lần, mỗi người là
 * [id, full_name, staff_number, chỉ số trong departments | null]. */
interface StaffCandidates {
	departments: string[];
	rows: [string, string, string | number | null, number | null][];
}

/** Tiền tố id cho nhân viên nội viện chưa có hồ sơ học viên trong danh sách chọn —
 * registerTrainee nhận ra để gửi `user_id` thay vì `trainee_id`. */
const STAFF_OPTION_PREFIX = 'user:';

/** Ứng viên ghi danh: hồ sơ học viên (nội + ngoại viện) + nhân viên nội viện chưa có hồ sơ học viên. */
export const fetchEnrollCandidates = async (): Promise<EnrollCandidate[]> => {
	const [traineeRows, staff] = await Promise.all([
		apiClient.get<{ data: PersonRow[] }>('/trainees?limit=0&fields=lite').then((r) => r.data),
		apiClient
			.get<StaffCandidates>('/courses/staff-candidates')
			.then(({ departments, rows }) =>
				rows.map(([id, full_name, staff_number, d]) => ({
					id,
					full_name,
					staff_number: staff_number == null ? null : String(staff_number),
					department_name: d == null ? null : departments[d],
				})),
			)
			.catch(() => []),
	]);
	return [
		...traineeRows.map((t) => ({
			id: t.id,
			name: joinLabel(t.full_name, t.phone, t.is_employee ? 'Nội viện' : 'Ngoại viện'),
			full_name: t.full_name,
			is_internal: !!t.is_employee,
			sub: joinLabel(t.phone, t.email, t.department_name),
			is_staff: false,
		})),
		...staff.map((u) => ({
			id: STAFF_OPTION_PREFIX + u.id,
			name: joinLabel(u.full_name, u.staff_number, u.department_name, 'Nội viện'),
			full_name: u.full_name,
			is_internal: true,
			sub: joinLabel(u.staff_number && `Mã NV ${u.staff_number}`, u.department_name),
			is_staff: true,
		})),
	];
};

/** Ghi danh 1 ứng viên của fetchEnrollCandidates (id 'user:…' = nhân viên chưa có hồ sơ học viên). */
export const registerCandidate = (courseId: string, candidateId: string, programId?: string, extra?: EnrollFormExtra) =>
	candidateId.startsWith(STAFF_OPTION_PREFIX)
		? apiRegisterStaff(courseId, candidateId.slice(STAFF_OPTION_PREFIX.length), programId, extra)
		: apiRegisterTrainee(courseId, candidateId, programId, extra);

/** Cảnh báo trùng lịch giảng viên từ backend — không chặn, chỉ báo. */
const warnClashes = (warnings?: string[]) => {
	if (!warnings?.length) return;
	const more = warnings.length > 1 ? ` (và ${warnings.length - 1} buổi trùng khác)` : '';
	showToast('info', `Cảnh báo trùng lịch giảng viên: ${warnings[0]}${more}`);
};

const joinLabel = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' · ');

// "PGS.TS Nguyễn Văn A · Tim mạch" — thêm học hàm/học vị trước tên nếu tên chưa ghi sẵn.
const toLecturerItem = (l: LecturerRow): LecturerItem => {
	const title = [l.academic_rank, l.academic_degree].filter(Boolean).join('.');
	const hasTitle = !title || /^(GS|PGS|TS|ThS|BS|CN|DS|ĐD)[.\s]/i.test(l.full_name.trim());
	return {
		id: l.id,
		name: joinLabel(hasTitle ? l.full_name : `${title} ${l.full_name}`, l.specialty),
		is_external: !!l.is_external,
		group: l.group,
		department_name: l.department_name,
		level: academicLevel(l.academic_rank, l.academic_degree, l.full_name),
		full_name: l.full_name,
	};
};

/** Các bước của trang chi tiết khóa học, theo đúng thứ tự công việc. */
export type DetailTab =
	| 'enrollments'
	| 'fingerprints'
	| 'tuition'
	| 'sessions'
	| 'timesheet'
	| 'documents'
	| 'exams'
	| 'results';

/** Có chọn nhân viên CCHN (chưa là GV) làm GV chính / trợ giảng — sau khi lưu thì nạp lại danh sách GV. */
const hasStaffOption = (d: { lecturer_id?: string; co_lecturer_ids?: string[]; assistant_ids?: string[] }) =>
	[d.lecturer_id, ...(d.co_lecturer_ids ?? []), ...(d.assistant_ids ?? [])].some((id) =>
		id?.startsWith(STAFF_OPTION_PREFIX),
	);

export function useCourseDetail(courseId: string) {
	const [programLinks, setProgramLinks] = useState<CourseProgramLink[]>([]);
	const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
	const [assignments, setAssignments] = useState<LecturerAssignment[]>([]);
	const [sessions, setSessions] = useState<ClassSession[]>([]);
	const [documents, setDocuments] = useState<CourseDocument[]>([]);
	// Tài liệu của các chương trình khóa áp dụng (gán ở Chương trình đào tạo)
	const [programDocuments, setProgramDocuments] = useState<CourseProgramDocument[]>([]);
	const [grades, setGrades] = useState<Grade[]>([]);
	const [certificates, setCertificates] = useState<Certificate[]>([]);
	const [trainees, setTrainees] = useState<EnrollCandidate[]>([]);
	const [lecturers, setLecturers] = useState<LecturerItem[]>([]);
	const [lessons, setLessons] = useState<SimpleItem[]>([]);
	const [courseLessons, setCourseLessons] = useState<CourseLesson[]>([]);
	const [loading, setLoading] = useState(true);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');
	const [attendanceSessionId, setAttendanceSessionId] = useState<string | null>(null);

	const load = useCallback(() => {
		// allSettled: một API lỗi không làm mọi tab rỗng như "chưa có dữ liệu" — phần tải được vẫn hiện,
		// phần lỗi được nêu tên trong thông báo
		const parts: [string, Promise<unknown>, (v: never) => void][] = [
			['chương trình', getProgramLinks(courseId), setProgramLinks],
			['ghi danh', getEnrollments(courseId), setEnrollments],
			['phân công', getAssignments(courseId), setAssignments],
			['buổi học', getSessions(courseId), setSessions],
			['tài liệu', getDocuments(courseId), setDocuments],
			['điểm', getGrades(courseId), setGrades],
			['chứng nhận', getCertificates(courseId), setCertificates],
			['bài học', getCourseLessons(courseId), setCourseLessons],
			['tài liệu chương trình', getCourseProgramDocuments(courseId), setProgramDocuments],
		];
		return Promise.allSettled(parts.map((p) => p[1]))
			.then((results) => {
				const failed: string[] = [];
				let firstMsg = '';
				results.forEach((res, i) => {
					if (res.status === 'fulfilled') parts[i][2](res.value as never);
					else {
						failed.push(parts[i][0]);
						if (!firstMsg && res.reason instanceof Error) firstMsg = res.reason.message;
					}
				});
				setError(
					failed.length
						? `Không tải được ${failed.join(', ')}${firstMsg ? ` — ${firstMsg}` : ''}. Thử lại sau ít phút.`
						: '',
				);
			})
			.finally(() => setLoading(false));
	}, [courseId]);

	useEffect(() => {
		load();
	}, [load]);

	// Ô "thêm học viên" gộp 2 nguồn: hồ sơ học viên (cả nội viện lẫn ngoại viện) +
	// nhân viên nội viện chưa có hồ sơ học viên (tạo tự động khi ghi danh).
	const loadEnrollCandidates = useCallback(() => {
		fetchEnrollCandidates()
			.then(setTrainees)
			.catch(() => {});
	}, []);

	// GV khoa của chương trình + nhân viên khoa đó có CCHN (xem listLecturerCandidates)
	const loadLecturers = useCallback(() => {
		apiClient
			.get<LecturerRow[]>(`/courses/${courseId}/lecturer-candidates`)
			.then((r) => setLecturers(r.map(toLecturerItem)))
			.catch(() => {});
	}, [courseId]);

	useEffect(() => {
		loadLecturers();
	}, [loadLecturers]);

	// Ứng viên ghi danh (mọi hồ sơ học viên + nhân viên, hàng trăm KB) và toàn bộ bài học
	// chỉ dùng ở ô "thêm học viên" / chọn bài khi khóa chưa có bài — tải khi cần tới
	// (lần đầu mở), không tải cùng lúc mở trang (trang đã có ~10 request song song).
	const candidatesRequested = useRef(false);
	const ensureEnrollCandidates = useCallback(() => {
		if (candidatesRequested.current) return;
		candidatesRequested.current = true;
		fetchEnrollCandidates()
			.then(setTrainees)
			.catch(() => {
				candidatesRequested.current = false;
			});
	}, []);
	const lessonsRequested = useRef(false);
	const ensureAllLessons = useCallback(() => {
		if (lessonsRequested.current) return;
		lessonsRequested.current = true;
		apiClient
			.get<{ id: string; code: string; title: string }[]>('/training-programs/lessons/all?fields=lite')
			.then((r) => setLessons(r.map((l) => ({ id: l.id, name: l.code ? `${l.code} — ${l.title}` : l.title }))))
			.catch(() => {
				lessonsRequested.current = false;
			});
	}, []);

	/** `label` ("Nguyễn Văn A → ĐTLT_1") ghi vào thông báo để biết đã thêm đúng người, đúng lớp. */
	const registerTrainee = useCallback(
		async (
			traineeId: string,
			programId?: string,
			label?: string,
		): Promise<{ ok: true; result: RegisterResult } | { ok: false; error: string }> => {
			setBusy(true);
			setError('');
			try {
				const out = await registerCandidate(courseId, traineeId, programId);
				// Nhân viên vừa được tạo hồ sơ học viên — nạp lại để không còn hiện 2 lần.
				if (traineeId.startsWith(STAFF_OPTION_PREFIX)) loadEnrollCandidates();
				// Ghi danh hộ được duyệt luôn; khóa GPHN xếp lịch vòng ở bước sau
				const who = label ? `${label}: ` : '';
				if (out.status === 'waitlisted')
					showToast('info', `${who}lớp đã đủ sĩ số tối đa — vào danh sách chờ khóa sau (vị trí ${out.waitlist_position ?? '?'})`);
				else showToast('success', `${who}đã ghi danh và duyệt`);
				await load();
				return { ok: true, result: out };
			} catch (err) {
				const msg = err instanceof Error ? err.message : 'Đăng ký thất bại';
				setError(msg);
				return { ok: false, error: msg };
			} finally {
				setBusy(false);
			}
		},
		[courseId, load, loadEnrollCandidates],
	);

	const decideEnrollment = useCallback(
		async (enrollmentId: string, status: EnrollmentStatus, note?: string) => {
			setBusy(true);
			setError('');
			try {
				const before = enrollments.find((e) => e.id === enrollmentId);
				const out = await apiDecideEnrollment(enrollmentId, status, note);
				const who = before?.trainee_name ? ` ${before.trainee_name}` : '';
				if (out.status === 'waitlisted')
					showToast('info', `Lớp đã đủ sĩ số tối đa — vào danh sách chờ khóa sau (vị trí ${out.waitlist_position ?? '?'})`);
				else if (status === 'approved') showToast('success', `Đã duyệt${who}`);
				else if (status === 'rejected')
					showToast('success', before?.status === 'approved' ? `Đã hủy duyệt${who}` : `Đã từ chối${who}`);
				await load();
			} catch (err) {
				// Toast (không chỉ banner đầu tab — bấm ở dòng cuối bảng thì banner nằm ngoài màn hình).
				// Kèm tên học viên — lỗi duyệt (vd lớp đã đủ sĩ số) đọc được ngay
				const name = enrollments.find((e) => e.id === enrollmentId)?.trainee_name;
				const msg = err instanceof Error ? err.message : 'Cập nhật thất bại';
				showToast('error', name ? `${name}: ${msg}` : msg);
			} finally {
				setBusy(false);
			}
		},
		[load, enrollments],
	);

	/** Duyệt/từ chối nhiều đăng ký. Gọi tuần tự để backend kiểm tra sĩ số theo đúng thứ tự;
	 *  lỗi ở một đăng ký không chặn các đăng ký còn lại. Trả về danh sách id xử lý thất bại. */
	const decideEnrollmentsBulk = useCallback(
		async (enrollmentIds: string[], status: EnrollmentStatus) => {
			setBusy(true);
			setError('');
			const failed: string[] = [];
			const reasons: string[] = [];
			for (const id of enrollmentIds) {
				try {
					await apiDecideEnrollment(id, status);
				} catch (err) {
					failed.push(id);
					const name = enrollments.find((e) => e.id === id)?.trainee_name ?? id;
					reasons.push(`${name}: ${err instanceof Error ? err.message : 'Cập nhật thất bại'}`);
				}
			}
			if (failed.length) {
				const more = reasons.length > 3 ? ` · … và ${reasons.length - 3} đăng ký khác` : '';
				setError(`${failed.length}/${enrollmentIds.length} đăng ký không cập nhật được — ${reasons.slice(0, 3).join(' · ')}${more}`);
				showToast('error', `${failed.length}/${enrollmentIds.length} đăng ký không cập nhật được — xem chi tiết đầu tab`);
			}
			const done = enrollmentIds.length - failed.length;
			if (done > 0) showToast('success', `Đã ${status === 'approved' ? 'duyệt' : 'từ chối / hủy duyệt'} ${done} đăng ký`);
			try {
				await load();
			} finally {
				setBusy(false);
			}
			return failed;
		},
		[load, enrollments],
	);

	const removeEnrollment = useCallback(
		async (enrollmentId: string) => {
			setBusy(true);
			try {
				await apiRemoveEnrollment(enrollmentId);
				await load();
			} catch (err) {
				setError(err instanceof Error ? err.message : 'Xóa thất bại');
			} finally {
				setBusy(false);
			}
		},
		[load],
	);

	const assignLecturer = useCallback(
		async (data: { lecturer_id: string; subject_id?: string; note?: string }) => {
			setBusy(true);
			setError('');
			try {
				await apiAssignLecturer(courseId, data);
				await load();
				if (data.lecturer_id.startsWith(STAFF_OPTION_PREFIX)) loadLecturers();
			} catch (err) {
				setError(err instanceof Error ? err.message : 'Phân công thất bại');
			} finally {
				setBusy(false);
			}
		},
		[courseId, load, loadLecturers],
	);

	const removeAssignment = useCallback(
		async (assignmentId: string) => {
			setBusy(true);
			try {
				await apiRemoveAssignment(assignmentId);
				await load();
			} catch (err) {
				setError(err instanceof Error ? err.message : 'Xóa thất bại');
			} finally {
				setBusy(false);
			}
		},
		[load],
	);

	const createSession = useCallback(
		async (data: SessionFormExtra & {
			subject_id?: string;
			lecturer_id?: string;
			session_date: string;
			start_time?: string;
			end_time?: string;
			room?: string;
			session_kind?: SessionKind;
			co_lecturer_ids?: string[];
			assistant_ids?: string[];
		}) => {
			setBusy(true);
			setError('');
			try {
				warnClashes((await apiCreateSession(courseId, data)).warnings);
				await load();
				if (hasStaffOption(data)) loadLecturers();
				return true;
			} catch (err) {
				setError(err instanceof Error ? err.message : 'Thêm buổi học thất bại');
				return false;
			} finally {
				setBusy(false);
			}
		},
		[courseId, load, loadLecturers],
	);

	const updateSession = useCallback(
		async (sessionId: string, data: Parameters<typeof apiUpdateSession>[1]) => {
			setBusy(true);
			setError('');
			try {
				warnClashes((await apiUpdateSession(sessionId, data)).warnings);
				await load();
				// Nhân viên CCHN vừa thành GV — nạp lại để đổi sang mã GV thật
				if (hasStaffOption(data)) loadLecturers();
				return true;
			} catch (err) {
				setError(err instanceof Error ? err.message : 'Cập nhật buổi học thất bại');
				return false;
			} finally {
				setBusy(false);
			}
		},
		[load, loadLecturers],
	);

	const removeSession = useCallback(
		async (sessionId: string) => {
			setBusy(true);
			try {
				await apiRemoveSession(sessionId);
				await load();
			} catch (err) {
				setError(err instanceof Error ? err.message : 'Xóa thất bại');
			} finally {
				setBusy(false);
			}
		},
		[load],
	);

	const createSessionsBulk = useCallback(
		async (data: SessionFormExtra & {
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
		}) => {
			setBusy(true);
			setError('');
			try {
				const result = await apiCreateSessionsBulk(courseId, data);
				warnClashes(result.warnings);
				await load();
				if (hasStaffOption(data)) loadLecturers();
				return result;
			} catch (err) {
				setError(err instanceof Error ? err.message : 'Tạo lịch hàng loạt thất bại');
				return null;
			} finally {
				setBusy(false);
			}
		},
		[courseId, load, loadLecturers],
	);


	const removeDocument = useCallback(
		async (docId: string) => {
			setBusy(true);
			try {
				await apiRemoveDocument(docId);
				await load();
			} catch (err) {
				setError(err instanceof Error ? err.message : 'Xóa thất bại');
			} finally {
				setBusy(false);
			}
		},
		[load],
	);

	const incrementDocumentDownload = useCallback((docId: string) => {
		apiIncrementDocumentDownload(docId).catch(() => {});
		setDocuments((prev) => prev.map((d) => (d.id === docId ? { ...d, download_count: d.download_count + 1 } : d)));
	}, []);

	const issueCertificate = useCallback(
		async (enrollmentId: string, expiryDate?: string) => {
			setBusy(true);
			setError('');
			try {
				const r = await apiIssueCertificate(enrollmentId, expiryDate);
				if (r.cme_error) showToast('error', 'Đã cấp giấy chứng nhận nhưng chưa cập nhật được tín chỉ CME — bấm "Ghi lại CME".');
				await load();
			} catch (err) {
				setError(err instanceof Error ? err.message : 'Cấp chứng chỉ thất bại');
			} finally {
				setBusy(false);
			}
		},
		[load],
	);

	const removeCertificate = useCallback(
		async (certId: string) => {
			setBusy(true);
			try {
				// Xóa giấy và CME cùng 1 giao dịch: lỗi thì giấy còn nguyên, bấm xóa lại
				await apiRemoveCertificate(certId);
				await load();
			} catch (err) {
				setError(err instanceof Error ? err.message : 'Xóa thất bại');
			} finally {
				setBusy(false);
			}
		},
		[load],
	);

	const revokeCertificate = useCallback(
		async (certId: string, reason?: string) => {
			setBusy(true);
			try {
				// Thu hồi giấy và từ chối CME cùng 1 giao dịch: lỗi thì giấy vẫn còn hiệu lực, bấm thu hồi lại
				await apiRevokeCertificate(certId, reason);
				await load();
			} catch (err) {
				setError(err instanceof Error ? err.message : 'Thu hồi thất bại');
			} finally {
				setBusy(false);
			}
		},
		[load],
	);

	return {
		courseId,
		reload: load,
		/** Ứng viên giảng viên đổi khi nhân viên có CCHN vừa được tạo hồ sơ GV (nhập Excel). */
		reloadLecturers: loadLecturers,
		programLinks,
		enrollments,
		assignments,
		sessions,
		documents,
		programDocuments,
		grades,
		certificates,
		trainees,
		ensureEnrollCandidates,
		lecturers,
		lessons,
		ensureAllLessons,
		courseLessons,
		loading,
		busy,
		error,
		setError,
		attendanceSessionId,
		setAttendanceSessionId,
		registerTrainee,
		decideEnrollment,
		decideEnrollmentsBulk,
		removeEnrollment,
		assignLecturer,
		removeAssignment,
		createSession,
		updateSession,
		createSessionsBulk,
		removeSession,
		removeDocument,
		incrementDocumentDownload,
		issueCertificate,
		removeCertificate,
		revokeCertificate,
	};
}
