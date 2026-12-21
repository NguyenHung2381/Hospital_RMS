/** suspended: hệ thống tạm khóa vì 1 số serial gửi từ 2 nơi (nghi máy giả) — quản trị mở lại */
export type DeviceStatus = 'pending' | 'active' | 'disabled' | 'suspended';

/** training = chấm công học viên, seminar = hội nghị (không nhận học viên, ghép người tham dự hội nghị — không ghép buổi học / ca), both = cả hai */
export type DevicePurpose = 'training' | 'seminar' | 'both';

export interface AttendanceDevice {
	id: number;
	serial_no: string;
	name: string | null;
	location: string | null;
	status: DeviceStatus;
	purpose: DevicePurpose;
	name_ascii: boolean;
	push_version: string | null;
	firmware: string | null;
	fp_algorithm: string | null;
	/** UTC ISO */
	last_seen_at: string | null;
	last_ip: string | null;
	/** Số người dùng / vân tay máy tự báo */
	user_count: number | null;
	fp_count: number | null;
	/** Số lượt chấm máy đang giữ trong bộ nhớ */
	att_count: number | null;
	created_at: string;
	/** Số học viên server đã gửi xuống máy */
	synced_users: number;
	pending_commands: number;
	failed_commands: number;
	last_punch_at: string | null;
	/** UTC ISO — lúc bị tạm khóa */
	suspended_at: string | null;
	suspend_reason: string | null;
}

export interface DeviceFormData {
	name: string;
	location: string;
	purpose: DevicePurpose;
	name_ascii: boolean;
}

export interface RematchResult {
	/** Lượt ghép thêm được vào buổi học / số lượt đã xét */
	matched: number;
	total: number;
	seminar_matched: number;
	/** Số dòng điểm danh theo ca thêm / sửa */
	shift_changed: number;
	/** Chưa xong trong thời gian chờ — máy chủ đang chạy tiếp nền */
	running: boolean;
}

export type PunchMatchStatus =
	| 'pending'
	| 'matched'
	| 'no_trainee'
	| 'no_session'
	| 'kept_manual'
	| 'locked'
	| 'not_training';
export type PunchFilter = 'unmatched' | 'matched' | 'skipped' | 'all';

export interface DevicePunch {
	id: number;
	pin: string;
	/** UTC ISO */
	punched_at: string;
	verify_mode: number | null;
	match_status: PunchMatchStatus;
	received_at: string;
	trainee_id: string | null;
	trainee_name: string | null;
	session_id: string | null;
	session_date: string | null;
	start_time: string | null;
	end_time: string | null;
	course_id: string | null;
	course_name: string | null;
	device_id: number;
	device_name: string;
	/** Hội nghị được ghép (máy dành cho hội nghị) — độc lập với match_status (buổi học) */
	seminar_id: string | null;
	seminar_title: string | null;
	participant_name: string | null;
}

export type CommandStatus = 'pending' | 'sent' | 'done' | 'failed' | 'cancelled';

export interface DeviceCommand {
	id: number;
	device_id: number;
	device_name: string;
	kind: 'user_upsert' | 'user_delete' | 'fp_upsert' | 'query_attlog' | 'info' | 'other';
	trainee_id: string | null;
	trainee_name: string | null;
	/** Mô tả lệnh — server không bao giờ trả nguyên văn lệnh (lệnh vân tay chứa mẫu sinh trắc) */
	summary: string;
	status: CommandStatus;
	return_code: number | null;
	attempts: number;
	created_at: string;
	sent_at: string | null;
	done_at: string | null;
	/** Lệnh kéo lại lượt chấm: khoảng ngày (giờ VN) và số lượt hệ thống đã có / mới nhận */
	attlog?: AttlogResult | null;
}

export interface AttlogResult {
	from: string;
	to: string;
	/** Lượt của máy trong khoảng đang có trên hệ thống */
	in_range: number;
	/** Lượt mới nhận từ lúc tạo lệnh (lượt trùng máy gửi lại không tính) */
	received: number;
}

/** Bảng công: mỗi người (mã trên máy) mỗi ngày một dòng — giờ đã là giờ Việt Nam */
export interface TimesheetRow {
	/** YYYY-MM-DD */
	work_date: string;
	pin: string;
	trainee_id: string | null;
	trainee_name: string | null;
	/** HH:MM:SS */
	first_time: string;
	last_time: string;
	span_minutes: number;
	punch_count: number;
	matched_count: number;
	/** "07:31 · 11:30 · 16:45" */
	times: string;
	devices: string;
	courses: string | null;
	/** Điểm danh theo ca (Ca & điểm danh) của các ca bắt đầu ngày này — ghi từ lượt chấm */
	shifts: TimesheetShift[];
	/** Chương trình / khóa học viên đang học vào ngày này (ghi danh đã duyệt) */
	enrollments?: TimesheetEnrollment[];
}

export interface TimesheetEnrollment {
	course_id: string;
	course_name: string;
	program_id: string | null;
	program_name: string | null;
	/** Ngày của ghi danh không bao ngày này — ghi danh gần nhất, chỉ để tham khảo */
	off_dates?: boolean;
}

export interface TimesheetShift {
	shift_id: number | null;
	/** null = điểm danh tự do (không có lịch ca) */
	shift_name: string | null;
	shift_code: string | null;
	/** HH:MM giờ VN */
	shift_start: string | null;
	shift_end: string | null;
	check_in: string | null;
	check_out: string | null;
	late_min: number | null;
	early_min: number | null;
	/** Hết ca mà chưa có giờ ra */
	missing_out: boolean;
	/** 'session' = buổi học của khóa chấm công theo buổi học (vd. ĐTLT) — giờ ca là giờ buổi */
	source?: 'session';
	session_id?: string;
	/** Buổi học: trạng thái điểm danh của khóa (bảng attendance); null = chưa điểm danh */
	status?: 'present' | 'late' | 'absent' | null;
	/** Buổi học: đơn xin phép phủ buổi ('absent' = vắng có phép) */
	leave_type?: 'late' | 'absent' | null;
	/** Buổi học: điểm danh của khóa ghi Vắng */
	absent?: boolean;
	/** Buổi học đã qua mà chưa có dòng điểm danh */
	unmarked?: boolean;
}

export interface Timesheet {
	rows: TimesheetRow[];
	truncated: boolean;
	summary: { punches: number; people: number; days: number; unknown_pins: number };
}

/** waiting: chờ máy gửi vân tay của mã cũ · copying: đang chép xuống mã học viên · deleting: đang xóa mã cũ · done: xong */
export type PinLinkStatus = 'waiting' | 'copying' | 'deleting' | 'done';

/** Mã người dùng trên máy không tự khớp học viên, hoặc đã ghép với học viên */
export interface DevicePin {
	pin: string;
	/** Lần ghép của dòng này (null = mã chưa ghép) — 1 mã có thể có nhiều lần ghép */
	link_id: number | null;
	/** Lần ghép đã xóa mã cũ khỏi máy: chỉ còn là lịch sử, mã có thể đã cấp cho người khác */
	retired: boolean;
	/** Tên gõ trên máy (máy gửi lên) */
	device_name: string | null;
	/** Mã trùng mã nhân viên của tài khoản này */
	staff_name: string | null;
	/** Lượt chấm của mã chưa nhận ra được người */
	unmatched_punches: number;
	/** UTC ISO */
	last_punch_at: string | null;
	trainee_id: string | null;
	trainee_name: string | null;
	status: PinLinkStatus | null;
	/** Có chép vân tay sang mã học viên không (false = chỉ ghép lượt chấm) */
	copy_fp: boolean | null;
	delete_old: boolean | null;
	/** UTC ISO */
	linked_at: string | null;
	old_deleted_at: string | null;
	fingers_received: number;
	fingers_copied: number;
	/** Mã học viên trên máy đang giữ vân tay của mã cũ (lần ghép đã xóa mã cũ, đã chép vân tay) */
	moved_to_pin: string | null;
}

/** Kết quả đổi học viên của mã đã ghép */
export interface PinRelinkResult {
	previous_trainee_name: string | null;
	trainee_name: string;
	/** Số ngón vân tay chuyển sang học viên mới (ngón họ đã có thì giữ của họ) */
	moved_fingers: number;
	/** Số máy xóa rồi nạp lại học viên cũ (đang giữ ngón của người mới trên mã người cũ) */
	reloading_devices: number;
	/** Số lượt chấm của mã chuyển khỏi học viên cũ (đang ghép lại cho người mới) */
	punches: number;
	/** Điểm danh buổi học của học viên cũ đã bỏ / giữ vì khóa đã chốt điểm */
	attendance_removed: number;
	attendance_locked: number;
	/** Điểm danh hội nghị của học viên cũ đã bỏ */
	seminar_reset: number;
	/** Điểm danh hội nghị của học viên cũ giữ lại vì đã được cấp số CME */
	seminar_locked?: number;
}

export interface DevicePinList {
	device_status: DeviceStatus;
	/** Máy đào tạo + bật đồng bộ vân tay ⇒ ghép thì chép vân tay */
	can_copy: boolean;
	fp_sync: boolean;
	/** UTC ISO — lần cuối máy gửi danh sách người dùng */
	people_updated_at: string | null;
	/** Đang chờ máy gửi lại danh sách người dùng + vân tay */
	check_pending: boolean;
	pins: DevicePin[];
}

/** deleting: lệnh xóa đang chờ máy · blocked: đã xóa, ngưng đồng bộ · pushing: đang đẩy xuống · stale: lần lấy gần nhất máy không gửi mã này */
export type DevicePersonState = 'deleting' | 'blocked' | 'pushing' | 'stale' | 'ok';

/** 1 người dùng trên máy chấm công (màn Người dùng trên máy) */
export interface DevicePerson {
	pin: string;
	/** Tên gõ trên máy */
	device_name: string | null;
	/** Quyền quản trị máy (vào được menu của máy) */
	is_admin: boolean;
	/** Số ngón có vân tay đã ghi nhận */
	fingers: number;
	/** Máy đã gửi mã này lên (lệnh lấy danh sách / máy tự gửi) */
	on_device: boolean;
	/** UTC ISO */
	reported_at: string | null;
	/** Hệ thống đã đẩy học viên này xuống máy */
	managed: boolean;
	synced_at: string | null;
	trainee_id: string | null;
	trainee_name: string | null;
	/** trainee: mã học viên · linked: mã cũ đã ghép với học viên */
	match: 'trainee' | 'linked' | null;
	/** Mã trùng mã nhân viên của tài khoản này */
	staff_name: string | null;
	/** Đã xóa tay khỏi máy — hệ thống không đẩy lại tới khi bấm Đẩy lại */
	blocked: boolean;
	blocked_at: string | null;
	/** Học viên đang học — xóa thì bị ngưng đồng bộ trên máy này */
	wanted: boolean;
	deleting: boolean;
	pushing: boolean;
	stale: boolean;
	last_punch_at: string | null;
	state: DevicePersonState;
}

export interface DevicePeopleList {
	device: {
		id: number;
		status: DeviceStatus;
		/** Liên lạc trong 10 phút gần nhất — mất kết nối thì không cho xóa */
		online: boolean;
		last_seen_at: string | null;
		/** Máy tự báo */
		user_count: number | null;
		fp_count: number | null;
		att_count: number | null;
		log_cleared_at: string | null;
		data_cleared_at: string | null;
	};
	people_updated_at: string | null;
	check_pending: boolean;
	clear_log_pending: boolean;
	clear_data_pending: boolean;
	attlog_query_pending: boolean;
	/** Số lượt chấm hệ thống đã nhận từ máy này */
	received_punches: number;
	last_received_at: string | null;
	people: DevicePerson[];
}

export interface TraineeCandidate {
	id: string;
	full_name: string;
	dob: string | null;
	/** Đang thuộc khóa đang học (đã / sẽ có trên máy) */
	on_devices: boolean;
}
