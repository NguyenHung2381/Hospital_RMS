/** suspended: hệ thống tạm khoá vì 1 số serial gửi từ 2 nơi (nghi máy giả) — quản trị mở lại */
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
	created_at: string;
	/** Số học viên server đã gửi xuống máy */
	synced_users: number;
	pending_commands: number;
	failed_commands: number;
	last_punch_at: string | null;
	/** UTC ISO — lúc bị tạm khoá */
	suspended_at: string | null;
	suspend_reason: string | null;
}

export interface DeviceFormData {
	name: string;
	location: string;
	purpose: DevicePurpose;
	name_ascii: boolean;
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
}

export interface Timesheet {
	rows: TimesheetRow[];
	truncated: boolean;
	summary: { punches: number; people: number; days: number; unknown_pins: number };
}

/** waiting: chờ máy gửi vân tay của mã cũ · copying: đang chép xuống mã học viên · deleting: đang xoá mã cũ · done: xong */
export type PinLinkStatus = 'waiting' | 'copying' | 'deleting' | 'done';

/** Mã người dùng trên máy không tự khớp học viên, hoặc đã ghép với học viên */
export interface DevicePin {
	pin: string;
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

export interface TraineeCandidate {
	id: string;
	full_name: string;
	dob: string | null;
	/** Đang thuộc khóa đang học (đã / sẽ có trên máy) */
	on_devices: boolean;
}
