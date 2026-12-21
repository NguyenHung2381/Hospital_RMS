import { apiClient } from '../../../shared/api/axios';
import type {
	AttendanceDevice,
	CommandStatus,
	DeviceCommand,
	DeviceFormData,
	DevicePeopleList,
	DevicePinList,
	DevicePunch,
	PinRelinkResult,
	DeviceStatus,
	PunchFilter,
	RematchResult,
	Timesheet,
	TraineeCandidate,
} from '../types/attendanceDevice.type';
import { queryString } from '@/shared/api/path';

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
		apiClient.get<DevicePunch[]>(`/attendance-devices/punches${queryString(q)}`),

	/** Ghép lại lượt chưa khớp trong `days` ngày gần nhất (tối đa 90); lâu quá thì máy chủ chạy tiếp nền */
	rematch: (days: number) =>
		apiClient.post<RematchResult>('/attendance-devices/punches/rematch', { days }),

	/** Bảng công trong khoảng ngày (tối đa 93 ngày) */
	timesheet: (q: { from: string; to: string; device_id?: number | '' }) =>
		apiClient.get<Timesheet>(`/attendance-devices/timesheet${queryString(q)}`),

	/** File Excel: Tổng hợp · Bảng công · Lượt chấm */
	exportTimesheet: (q: { from: string; to: string; device_id?: number | ''; course_id?: string; program_id?: string }) =>
		apiClient.postBlob('/attendance-devices/timesheet/export-excel', {
			from: q.from,
			to: q.to,
			...(q.device_id ? { device_id: q.device_id } : {}),
			...(q.course_id ? { course_id: q.course_id } : {}),
			...(q.program_id ? { program_id: q.program_id } : {}),
		}),

	/** Mã trên máy không tự khớp học viên + mã đã ghép */
	pins: (id: number) => apiClient.get<DevicePinList>(`/attendance-devices/${id}/pins`),

	/** Ghép mã trên máy với học viên (lượt chấm + chép vân tay sang mã học viên) */
	linkPins: (id: number, links: { pin: string; trainee_id: string }[], deleteOld: boolean) =>
		apiClient.post<{ linked: number; rematching: number; check_queued: boolean }>(
			`/attendance-devices/${id}/pins/link`,
			{ links, delete_old: deleteOld },
		),

	/** Đổi học viên của mã đã ghép (ghép nhầm người) — chuyển vân tay + lượt chấm sang người đúng */
	relinkPin: (id: number, pin: string, traineeId: string, linkId: number | null) =>
		apiClient.put<PinRelinkResult>(`/attendance-devices/${id}/pins/${encodeURIComponent(pin)}`, {
			trainee_id: traineeId,
			link_id: linkId,
		}),

	/** linkId: lần ghép cần gỡ (lần đã xóa mã cũ); null = lần đang dùng */
	unlinkPin: (id: number, pin: string, linkId: number | null) =>
		apiClient.delete<null>(
			`/attendance-devices/${id}/pins/${encodeURIComponent(pin)}${linkId ? `?link_id=${linkId}` : ''}`,
		),

	/** Toàn bộ người dùng trên máy + số liệu máy */
	people: (id: number) => apiClient.get<DevicePeopleList>(`/attendance-devices/${id}/people`),

	/** Máy gửi lại toàn bộ người dùng + vân tay */
	refreshPeople: (id: number) =>
		apiClient.post<{ queued: boolean }>(`/attendance-devices/${id}/people/refresh`, {}),

	/** Xóa người dùng khỏi máy (học viên ⇒ ngưng đồng bộ trên máy này) */
	deletePeople: (id: number, pins: string[]) =>
		apiClient.post<{ queued: number; blocked: number; skipped: number }>(
			`/attendance-devices/${id}/people/delete`,
			{ pins },
		),

	/** Bỏ chặn ⇒ hệ thống đẩy lại học viên xuống máy */
	unblockPeople: (id: number, traineeIds: string[]) =>
		apiClient.post<{ unblocked: number; queued: number }>(`/attendance-devices/${id}/people/unblock`, {
			trainee_ids: traineeIds,
		}),

	/** Xóa lượt chấm trong bộ nhớ máy (lượt đã về hệ thống giữ nguyên) */
	clearLog: (id: number) => apiClient.post<{ queued: number }>(`/attendance-devices/${id}/clear-log`, {}),

	/** Xóa sạch máy — confirm = tên máy */
	clearData: (id: number, confirm: string, blockTrainees: boolean) =>
		apiClient.post<{ queued: number; blocked: number }>(`/attendance-devices/${id}/clear-data`, {
			confirm,
			block_trainees: blockTrainees,
		}),

	/** Tìm học viên để ghép (tên / mã / số điện thoại, ≥ 2 ký tự) */
	traineeCandidates: (q: string) =>
		apiClient.get<TraineeCandidate[]>(`/attendance-devices/trainee-candidates${queryString({ q })}`),

	commands: (q: { device_id?: number | ''; status?: CommandStatus | '' }) =>
		apiClient.get<DeviceCommand[]>(`/attendance-devices/commands${queryString(q)}`),
};
