// Kiểu chấm công của khóa học — đặt ở loại hình đào tạo, khóa học được ghi đè
// (backend utils/attendanceMode.js)
export type AttendanceMode = 'shift' | 'none';

export const DEFAULT_ATTENDANCE_MODE: AttendanceMode = 'shift';
export const ATTENDANCE_MODE_ORDER: AttendanceMode[] = ['shift', 'none'];

export const ATTENDANCE_MODE: Record<AttendanceMode, { label: string; short: string; hint: string }> = {
	shift: {
		label: 'Theo ca',
		short: 'Theo ca',
		hint: 'Học viên ngoại viện chấm vân tay, giờ vào / ra theo mẫu ca tuần, chấm ra trong khung giờ trực buổi tối (trang Ca & mẫu ca tuần) thì ghi ca trực. Điểm danh buổi học do giảng viên nhập.',
	},
	none: {
		label: 'Không chấm công',
		short: 'Không chấm',
		hint: 'Dành cho e-learning, trực tuyến — không có ca.',
	},
};

/** Nhãn kiểu chấm công; thiếu ⇒ như mặc định (theo ca) */
export const attendanceModeLabel = (mode: string | null | undefined) =>
	ATTENDANCE_MODE[mode === 'none' ? 'none' : DEFAULT_ATTENDANCE_MODE].label;
