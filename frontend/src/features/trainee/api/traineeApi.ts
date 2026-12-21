import { apiClient } from '../../../shared/api/axios';
import type {
	Trainee,
	TraineeEnrollment,
	TraineeFormData,
	TraineeFilterOptions,
	TraineeImportResult,
	TraineeListQuery,
	TraineeListResponse,
	TraineeProgress,
	TraineeDuplicateList,
	TraineeMergePreview,
	TraineeMergeResult,
	TraineeMergeLog,
	TraineeMergeUndoPreview,
	TraineeMergeUndoResult,
} from '../types/trainee.type';
import { seg } from '../../../shared/api/path';
import { isMaskedNationalId } from '../utils/nationalId';

/** lite: chỉ các cột bảng danh sách cần (bỏ địa chỉ, văn bằng...) — form sửa / xuất Excel tải bản đủ. */
export const getTrainees = (query: TraineeListQuery = {}, { lite = false }: { lite?: boolean } = {}) => {
	const qs = new URLSearchParams({ limit: '0' });
	if (lite) qs.set('fields', 'lite');
	for (const [k, v] of Object.entries(query)) if (v) qs.set(k, v);
	return apiClient.get<TraineeListResponse>(`/trainees?${qs.toString()}`);
};

/** Lựa chọn cho thanh lọc: khóa/đợt có học viên, năm, hình thức học (theo loại hình nếu có). */
export const getTraineeFilterOptions = (trainingTypeId?: string) =>
	apiClient.get<TraineeFilterOptions>(
		`/trainees/filter-options${trainingTypeId ? `?training_type_id=${encodeURIComponent(trainingTypeId)}` : ''}`,
	);

export const getTrainee = (traineeId: string) => apiClient.get<Trainee>(`/trainees/${seg(traineeId)}`);

export const getTraineeEnrollments = (traineeId: string) =>
	apiClient.get<TraineeEnrollment[]>(`/trainees/${seg(traineeId)}/enrollments`);

export const getTraineeProgress = (traineeId: string) =>
	apiClient.get<TraineeProgress[]>(`/trainees/${seg(traineeId)}/progress`);

const toPayload = (form: TraineeFormData) => ({
	full_name: form.full_name,
	dob: form.dob || null,
	gender: form.gender || null,
	// CCCD đã che (người thiếu quyền xem, chưa sửa) ⇒ không gửi, giữ nguyên số trong DB
	...(isMaskedNationalId(form.national_id) ? {} : { national_id: form.national_id || null }),
	phone: form.phone || null,
	email: form.email || null,
	address: form.address || null,
	permanent_address: form.permanent_address || null,
	trainee_type_id: form.trainee_type_id || null,
	department_id: form.department_id || null,
	national_id_issued_date: form.national_id_issued_date || null,
	national_id_issued_place: form.national_id_issued_place || null,
	graduated_school: form.graduated_school || null,
	graduated_year: form.graduated_year ? Number(form.graduated_year) : null,
	workplace: form.workplace || null,
	position: form.position || null,
	qualification: form.qualification || null,
	notes: form.notes || null,
	birth_province: form.birth_province || null,
	graduated_date: form.graduated_date || null,
	degree_issued_date: form.degree_issued_date || null,
	legacy_code: form.legacy_code || null,
	is_active: form.is_active,
	is_employee: form.is_employee,
	...(form.custom ? { custom: form.custom, form_variant: 'admin' } : {}),
});

export const createTrainee = (form: TraineeFormData) =>
	apiClient.post<Trainee>('/trainees', toPayload(form));

export const updateTrainee = (id: string, form: TraineeFormData) =>
	apiClient.put<Trainee>(`/trainees/${seg(id)}`, toPayload(form));

export const deleteTrainee = (id: string) => apiClient.delete<null>(`/trainees/${seg(id)}`);

export interface GrantedTraineeAccount {
	trainee_id: string;
	user_id: string;
	username: string;
	full_name: string;
	password_plain: string;
}

export interface GrantTraineeAccountsResult {
	credentials: GrantedTraineeAccount[];
	skipped: { trainee_id: string; full_name: string | null; reason: string }[];
	/** Nội viện: không cấp tài khoản học viên, dùng tài khoản nhân viên (newly_linked: vừa gắn lần này). */
	staff_accounts: {
		trainee_id: string;
		full_name: string;
		user_id: string;
		username: string | null;
		newly_linked: boolean;
	}[];
}

// Bắt buộc truyền danh sách học viên — backend không còn "cấp cho tất cả".
// Tên đăng nhập = số CCCD, mật khẩu mặc định CDT@2026 (bắt đổi ở lần đăng nhập đầu). Học viên
// chưa có / sai CCCD hoặc CCCD đã là tên đăng nhập khác ⇒ nằm trong skipped kèm lý do.
// Học viên nội viện không được cấp: gắn / dùng tài khoản nhân viên ⇒ staff_accounts.
export const grantTraineeAccounts = (traineeIds: string[]) =>
	apiClient.post<GrantTraineeAccountsResult>('/trainees/grant-accounts', {
		trainee_ids: traineeIds,
	});

// Tài khoản học viên cấp riêng — quản lý tại hồ sơ học viên, không qua /users.
// Đặt lại về mật khẩu mặc định của học viên (CDT@2026), bắt đổi ở lần đăng nhập tới.
export const resetTraineeAccountPassword = (traineeId: string) =>
	apiClient.post<{ temporary_password: string } | null>(
		`/trainees/${seg(traineeId)}/account/reset-password`,
		{},
	);

export const setTraineeAccountActive = (traineeId: string, isActive: boolean) =>
	apiClient.patch<null>(`/trainees/${seg(traineeId)}/account`, { is_active: isActive });

export const downloadTraineeImportTemplate = () => apiClient.postBlob('/trainees/import-template', {});

export const importTraineesExcel = (file: File, dryRun: boolean) => {
	const form = new FormData();
	form.append('dry_run', dryRun ? '1' : '0');
	form.append('file', file);
	return apiClient.postForm<TraineeImportResult>('/trainees/import-excel', form);
};

// ─── Gộp học viên trùng ──────────────────────────────────────────────────────

/** Nhóm học viên nghi trùng (cùng tên + ngày sinh / SĐT / email, hoặc cùng SĐT + ngày sinh). */
export const getTraineeDuplicates = () => apiClient.get<TraineeDuplicateList>('/trainees/duplicates');

/** Đánh dấu các học viên là những người khác nhau — không hiện lại trong danh sách nghi trùng. */
export const dismissTraineeDuplicates = (traineeIds: string[]) =>
	apiClient.post<{ dismissed: number }>('/trainees/duplicates/dismiss', { trainee_ids: traineeIds });

/** Xem trước khi gộp: trường có giá trị khác nhau, lý do chặn / cảnh báo. */
export const previewTraineeMerge = (traineeIds: string[]) =>
	apiClient.post<TraineeMergePreview>('/trainees/merge/preview', { trainee_ids: traineeIds });

/** Gộp mergeIds vào keepId. fields: { <trường>: <mã học viên lấy giá trị> }. */
export const mergeTrainees = (keepId: string, mergeIds: string[], fields: Record<string, string>) =>
	apiClient.post<TraineeMergeResult>('/trainees/merge', { keep_id: keepId, merge_ids: mergeIds, fields });

/** Lịch sử gộp (mới nhất trước); traineeId: chỉ các lần có học viên này. */
export const getTraineeMerges = (traineeId?: string) =>
	apiClient.get<TraineeMergeLog[]>(
		`/trainees/merges${traineeId ? `?trainee_id=${encodeURIComponent(traineeId)}` : ''}`,
	);

/** Xem trước hoàn tác lần gộp: lý do chặn, cảnh báo, dữ liệu trả về. */
export const previewUndoTraineeMerge = (logId: number) =>
	apiClient.get<TraineeMergeUndoPreview>(`/trainees/merges/${logId}/undo`);

/** Hoàn tác lần gộp. dismiss: đánh dấu các hồ sơ là những người khác nhau. */
export const undoTraineeMerge = (logId: number, dismiss: boolean) =>
	apiClient.post<TraineeMergeUndoResult>(`/trainees/merges/${logId}/undo`, { dismiss });
