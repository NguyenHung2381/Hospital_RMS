import { apiClient } from '../../../shared/api/axios';
import type {
	AttendanceDevice,
	CommandStatus,
	DeviceCommand,
	DeviceFormData,
	DevicePinList,
	DevicePunch,
	DeviceStatus,
	PunchFilter,
	Timesheet,
	TraineeCandidate,
} from '../types/attendanceDevice.type';

const qs = (params: Record<string, string | number | undefined | null>) => {
	const sp = new URLSearchParams();
	for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
	const s = sp.toString();
	return s ? `?${s}` : '';
};

export const attendanceDeviceApi = {
	list: () => apiClient.get<AttendanceDevice[]>('/attendance-devices'),

	update: (id: number, data: Partial<DeviceFormData> & { status?: DeviceStatus }) =>
		apiClient.patch<null>(`/attendance-devices/${id}`, {
			...data,
			...(data.name !== undefined ? { name: data.name.trim() || null } : {}),
			...(data.location !== undefined ? { location: data.location.trim() || null } : {}),
		}),

	remove: (id: number) => apiClient.delete<null>(`/attendance-devices/${id}`),

	resync: (id: number) => apiClient.post<{ queued: number }>(`/attendance-devices/${id}/resync`, {}),

	pullAttlog: (id: number, from: string, to: string) =>
		apiClient.post<null>(`/attendance-devices/${id}/pull-attlog`, { from, to }),

	/** Máy gửi lại toàn bộ người dùng + vân tay đang có (lấy vân tay đăng ký từ trước) */
	pullFingerprints: (id: number) =>
		apiClient.post<{ queued: boolean }>(`/attendance-devices/${id}/pull-fingerprints`, {}),

	/** Đẩy tay học viên xuống mọi máy (giữ trên máy theo cài đặt "Dọn học viên khỏi máy sau") */
	pushTrainees: (traineeIds: string[]) =>
		apiClient.post<{ pushed: number; skipped: { id: string; reason: string }[]; queued: number }>(
			'/attendance-devices/push-trainees',
			{ trainee_ids: traineeIds },
		),

	syncAll: () => apiClient.post<{ queued: number }>('/attendance-devices/sync', {}),

	punches: (q: { status?: PunchFilter; from?: string; to?: string; device_id?: number | '' }) =>
		apiClient.get<DevicePunch[]>(`/attendance-devices/punches${qs(q)}`),

	rematch: (days = 7) =>
		apiClient.post<{ matched: number; total: number }>('/attendance-devices/punches/rematch', { days }),

	/** Bảng công trong khoảng ngày (tối đa 93 ngày) */
	timesheet: (q: { from: string; to: string; device_id?: number | '' }) =>
		apiClient.get<Timesheet>(`/attendance-devices/timesheet${qs(q)}`),

	/** File Excel: Tổng hợp · Bảng công · Lượt chấm */
	exportTimesheet: (q: { from: string; to: string; device_id?: number | '' }) =>
		apiClient.postBlob('/attendance-devices/timesheet/export-excel', {
			from: q.from,
			to: q.to,
			...(q.device_id ? { device_id: q.device_id } : {}),
		}),

	/** Mã trên máy không tự khớp học viên + mã đã ghép */
	pins: (id: number) => apiClient.get<DevicePinList>(`/attendance-devices/${id}/pins`),

	/** Ghép mã trên máy với học viên (lượt chấm + chép vân tay sang mã học viên) */
	linkPins: (id: number, links: { pin: string; trainee_id: string }[], deleteOld: boolean) =>
		apiClient.post<{ linked: number; rematching: number; check_queued: boolean }>(
			`/attendance-devices/${id}/pins/link`,
			{ links, delete_old: deleteOld },
		),

	unlinkPin: (id: number, pin: string) =>
		apiClient.delete<null>(`/attendance-devices/${id}/pins/${encodeURIComponent(pin)}`),

	/** Tìm học viên để ghép (tên / mã / số điện thoại, ≥ 2 ký tự) */
	traineeCandidates: (q: string) =>
		apiClient.get<TraineeCandidate[]>(`/attendance-devices/trainee-candidates${qs({ q })}`),

	commands: (q: { device_id?: number | ''; status?: CommandStatus | '' }) =>
		apiClient.get<DeviceCommand[]>(`/attendance-devices/commands${qs(q)}`),
};
