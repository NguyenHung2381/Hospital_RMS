// Kiểu chấm công của khóa học — đặt ở loại hình đào tạo, khóa học được ghi đè
// (backend utils/attendanceMode.js)
export type AttendanceMode = 'session' | 'shift' | 'both' | 'none';

export const ATTENDANCE_MODE_ORDER: AttendanceMode[] = ['session', 'shift', 'both', 'none'];

export const ATTENDANCE_MODE: Record<AttendanceMode, { label: string; short: string; hint: string }> = {
	session: {
		label: 'Theo buổi học',
		short: 'Buổi học',
		hint: 'Học viên chấm vân tay vào / ra từng buổi học. Mỗi buổi học là 1 ca trên Bảng công, giờ vào / ra theo giờ buổi học; buổi chưa đặt giờ lấy giờ theo mẫu ca tuần.',
	},
	shift: {
		label: 'Theo ca',
		short: 'Ca',
		hint: 'Giờ vào / ra theo mẫu ca tuần. Buổi học không nhận lượt chấm vân tay (giảng viên vẫn điểm danh tay được).',
	},
	both: {
		label: 'Cả buổi học và ca',
		short: 'Buổi học + ca',
		hint: 'Học nguyên ngày: 1 lượt chấm vân tay tính cho cả công theo ca (kèm ca trực) lẫn điểm danh buổi học. Ca lấy theo mẫu ca tuần; buổi chưa đặt giờ cũng lấy giờ theo mẫu này.',
	},
	none: {
		label: 'Không chấm công',
		short: 'Không chấm',
		hint: 'Dành cho e-learning, trực tuyến — không điểm danh buổi học, không có ca.',
	},
};

/** Nhãn kiểu chấm công; giá trị lạ / thiếu ⇒ như mặc định (cả hai) */
export const attendanceModeLabel = (mode: string | null | undefined) =>
	ATTENDANCE_MODE[(mode as AttendanceMode) ?? 'both']?.label ?? ATTENDANCE_MODE.both.label;
