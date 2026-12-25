import { apiClient } from '../../../shared/api/axios';
import type {
	Lesson,
	ProgramDocument,
	LessonFormData,
	ProgramLessonLink,
	ProgramResultRow,
	ProgramRotation,
	RotationDraft,
	TrainingProgram,
	TrainingProgramFormData,
	TrainingProgramListResponse,
} from '../types/trainingProgram.type';
import { seg } from '../../../shared/api/path';

export type DocumentSource = { type: 'file'; file: File } | { type: 'link'; external_url: string };

export const getTrainingPrograms = () =>
	apiClient.get<TrainingProgramListResponse>('/training-programs?limit=0');

const numOrNull = (s: string) => (s.trim() === '' ? null : Number(s));

const toPayload = (form: TrainingProgramFormData) => ({
	name: form.name,
	code: form.code || null,
	// Có số thì server tự sinh chữ hiển thị ("03 tháng"); không thì giữ chữ cũ.
	duration: form.duration || null,
	duration_value: numOrNull(form.duration_value),
	duration_unit: form.duration_value.trim() ? form.duration_unit : null,
	department_id: form.department_id || null,
	department_note: form.department_note || null,
	trainee_type_ids: form.trainee_type_ids,
	training_type_id: form.training_type_id || null,
	professional_field_id: form.professional_field_id || null,
	practice_form_id: form.practice_form_id || null,
	practice_code_suffix: form.practice_code_suffix.trim().toUpperCase() || null,
	target_audience: form.target_audience || null,
	theory_hours: numOrNull(form.theory_hours),
	practice_hours: numOrNull(form.practice_hours),
	exam_parts: form.exam_parts || null,
	credit_hours: numOrNull(form.credit_hours),
	tuition_fee: numOrNull(form.tuition_fee),
	min_capacity: form.min_capacity ? Number(form.min_capacity) : null,
	max_capacity: form.max_capacity ? Number(form.max_capacity) : null,
	display_order: form.display_order ? Number(form.display_order) : 0,
	description: form.description || null,
	...(form.custom ? { custom: form.custom, form_variant: 'admin' } : {}),
});

export const createTrainingProgram = (form: TrainingProgramFormData) =>
	apiClient.post<TrainingProgram>('/training-programs', toPayload(form));

export const updateTrainingProgram = (id: string, form: TrainingProgramFormData) =>
	apiClient.put<TrainingProgram>(`/training-programs/${seg(id)}`, toPayload(form));

// Đồng bộ vòng thực hành nhập ở form chương trình: gỡ vòng bị xóa (bài học vẫn
// giữ cho hồ sơ cũ), sửa vòng có sẵn, tạo + gắn vòng mới.
export const syncProgramRotations = async (
	programId: string,
	programCode: string,
	before: ProgramRotation[],
	after: RotationDraft[],
) => {
	const keep = new Set(after.map((r) => r.link_id).filter(Boolean));
	for (const r of before) if (!keep.has(r.link_id)) await unlinkLesson(r.link_id);

	const fields = (r: RotationDraft) => ({
		title: r.title.trim(),
		duration_value: r.duration_value.trim() ? Number(r.duration_value) : null,
		duration_unit: r.duration_value.trim() ? r.duration_unit : null,
		department_ids: r.department_ids,
	});
	const newIds: string[] = [];
	for (const [i, r] of after.entries()) {
		if (r.lesson_id) await apiClient.put<null>(`/training-programs/lessons/${seg(r.lesson_id)}`, fields(r));
		else {
			const { id } = await apiClient.post<{ id: string }>('/training-programs/lessons', {
				...fields(r),
				code: `${programCode}_V${i + 1}`,
				lesson_kind: 'rotation',
			});
			newIds.push(id);
		}
	}
	if (newIds.length) await linkLessons(programId, newIds);
	if (after.length < 2) return;

	// Lưu thứ tự vòng (người dùng có thể đưa lên/xuống): giữ nguyên các vị trí
	// của bài học khác, chỉ xếp lại các vòng vào đúng những vị trí của vòng.
	let j = 0;
	const rotLessonIds = after.map((r) => r.lesson_id || newIds[j++]);
	const rotSet = new Set(rotLessonIds);
	const links = await getLessons(programId);
	const linkByLesson = new Map(links.map((l) => [l.lesson_id, l.id]));
	let k = 0;
	await reorderLessons(
		programId,
		links.map((l) => (rotSet.has(l.lesson_id) ? linkByLesson.get(rotLessonIds[k++])! : l.id)),
	);
};

export const deleteTrainingProgram = (id: string) =>
	apiClient.delete<null>(`/training-programs/${seg(id)}`);

// ─── Bài học — 1 bài học (nội dung dùng chung) có thể gắn vào NHIỀU chương
// trình đào tạo (N:N). getLessons trả về các LƯỢT GẮN của 1 chương trình cụ
// thể; getAllLessons trả về toàn bộ nội dung bài học đang có, dùng cho picker
// "đính kèm bài học có sẵn" thay vì tạo trùng nội dung. ──────────────────────
export const getLessons = (programId: string) =>
	apiClient.get<ProgramLessonLink[]>(`/training-programs/${seg(programId)}/lessons`);

export const getAllLessons = () => apiClient.get<Lesson[]>('/training-programs/lessons/all');

/** Bản gọn cho ô chọn bài học (mã / tên / loại / thời lượng) — nhẹ hơn getAllLessons nhiều lần. */
export type LessonOption = Pick<Lesson, 'id' | 'code' | 'title' | 'lesson_kind' | 'duration_value' | 'duration_unit' | 'is_active'>;
export const getLessonOptions = () =>
	apiClient.get<LessonOption[]>('/training-programs/lessons/all?fields=lite');

const lessonPayload = (data: LessonFormData) => ({
	code: data.code,
	title: data.title,
	description: data.description || null,
	is_active: data.is_active,
	theory_hours: data.theory_hours ? Number(data.theory_hours) : 0,
	practice_hours: data.practice_hours ? Number(data.practice_hours) : 0,
	credits: data.credits ? Number(data.credits) : 0,
	lesson_kind: data.lesson_kind,
	duration_value: data.duration_value.trim() ? Number(data.duration_value) : null,
	duration_unit: data.duration_value.trim() ? data.duration_unit : null,
	allow_split: data.lesson_kind === 'rotation' && data.allow_split,
	department_ids: data.lesson_kind === 'rotation' ? data.department_ids : [],
	...(data.custom ? { custom: data.custom, form_variant: 'admin' } : {}),
});

// Tạo bài học mới — chương trình áp dụng lưu riêng qua setLessonPrograms
// (gọi sau khi tạo xong, xem LessonFormModal).
export const createLesson = (data: LessonFormData) =>
	apiClient.post<{ id: string }>('/training-programs/lessons', lessonPayload(data));

// Sửa nội dung DÙNG CHUNG (không gồm program_ids) — ảnh hưởng mọi chương
// trình đang gắn bài học này.
export const updateLesson = (lessonId: string, data: LessonFormData) =>
	apiClient.put<null>(`/training-programs/lessons/${seg(lessonId)}`, lessonPayload(data));

// Chương trình đào tạo đang gắn với 1 bài học — khởi tạo multi-select khi sửa
export const getLessonPrograms = (lessonId: string) =>
	apiClient.get<string[]>(`/training-programs/lessons/${seg(lessonId)}/programs`);

// Gán LẠI TOÀN BỘ danh sách chương trình cho 1 bài học (multi-select ở form)
export const setLessonPrograms = (lessonId: string, programIds: string[]) =>
	apiClient.put<string[]>(`/training-programs/lessons/${seg(lessonId)}/programs`, { program_ids: programIds });

// Đính kèm NHIỀU bài học có sẵn cùng lúc (checkbox multi-select)
export const linkLessons = (programId: string, lessonIds: string[]) =>
	apiClient.post<{ linked: number }>(`/training-programs/${seg(programId)}/lessons/link-many`, {
		lesson_ids: lessonIds,
	});

// Sắp xếp lại toàn bộ thứ tự bài học của 1 chương trình (sau khi kéo-thả)
export const reorderLessons = (programId: string, linkIds: string[]) =>
	apiClient.put<ProgramLessonLink[]>(`/training-programs/${seg(programId)}/lessons/reorder`, {
		link_ids: linkIds,
	});

// Gỡ bài học khỏi 1 chương trình (không xóa nội dung nếu còn chương trình
// khác đang dùng chung — server tự dọn khi đây là lượt gắn cuối cùng)
export const unlinkLesson = (linkId: string) =>
	apiClient.delete<null>(`/training-programs/lesson-links/${seg(linkId)}`);

// Xóa hẳn bài học (mọi chương trình đang dùng sẽ mất luôn — dùng cẩn thận)
export const deleteLesson = (lessonId: string) =>
	apiClient.delete<null>(`/training-programs/lessons/${seg(lessonId)}`);

// ─── Tài liệu của chương trình (khóa học áp dụng chương trình dùng lại) ─────
export const getProgramDocuments = (programId: string) =>
	apiClient.get<ProgramDocument[]>(`/training-programs/${seg(programId)}/documents`);

export const addProgramDocument = (
	programId: string,
	source: DocumentSource,
	data: { title: string; is_public: boolean },
) => {
	const form = new FormData();
	form.append('source_type', source.type);
	if (source.type === 'file') form.append('file', source.file);
	else form.append('external_url', source.external_url);
	form.append('title', data.title);
	form.append('is_public', String(data.is_public));
	return apiClient.postForm<{ id: string }>(`/training-programs/${seg(programId)}/documents`, form);
};

export const removeProgramDocument = (docId: string) =>
	apiClient.delete<null>(`/training-programs/documents/${seg(docId)}`);

export const incrementProgramDocumentDownload = (docId: string) =>
	apiClient.patch<{ download_count: number }>(`/training-programs/documents/${seg(docId)}/download`, {});

// ─── Nhập danh mục chương trình + vòng thực hành từ Excel (mẫu 1.xlsx) ─────
/** skipped = không ghi (mã vòng trùng trong file, thiếu quyền sửa… — xem cảnh báo) */
export type CatalogImportStatus = 'new' | 'update' | 'skipped';
export interface CatalogImportProgramRow {
	row: number;
	status: CatalogImportStatus;
	code: string;
	name: string;
	training_type_id: string | null;
	department_name: string | null;
	department_note: string | null;
	duration: string | null;
	target_audience: string | null;
}
export interface CatalogImportLessonRow {
	row: number;
	status: CatalogImportStatus;
	program_code: string;
	code: string;
	title: string;
	duration: string | null;
	allow_split: boolean;
	departments: { id: string; name: string }[];
}
export interface CatalogImportResult {
	dry_run: boolean;
	summary: {
		programs_total: number;
		programs_new: number;
		programs_skipped: number;
		lessons_total: number;
		lessons_new: number;
		lessons_skipped: number;
	};
	programs?: CatalogImportProgramRow[];
	lessons?: CatalogImportLessonRow[];
	programs_created?: number;
	programs_updated?: number;
	lessons_created?: number;
	lessons_updated?: number;
	links_created?: number;
	warnings: string[];
}

export const downloadProgramCatalogTemplate = () =>
	apiClient.postBlob('/training-programs/import-catalog-template', {});

export const importProgramCatalog = (file: File, dryRun: boolean) => {
	const form = new FormData();
	form.append('file', file);
	form.append('dry_run', dryRun ? '1' : '0');
	return apiClient.postForm<CatalogImportResult>('/training-programs/import-catalog', form);
};

// ─── Nhập giảng viên giảng dạy từng bài của chương trình từ Excel ──────────
export interface LessonLecturerImportPerson {
	name: string;
	degree: string | null;
	/** 'existing' = đã có trong danh mục Giảng viên · 'new' = sẽ tạo · 'error' = không xác định được */
	status: 'existing' | 'new' | 'error';
	/** Giảng viên mới: có khớp được nhân sự để gắn tài khoản không. */
	has_account?: boolean;
	note: string | null;
}
export interface LessonLecturerImportRow {
	row: number;
	lesson_id: string;
	code: string | null;
	title: string;
	/** set = đặt lại giảng viên · clear = gỡ hết · unchanged = giống hiện tại · skipped = bỏ qua (xem cảnh báo) */
	status: 'set' | 'clear' | 'unchanged' | 'skipped';
	main: LessonLecturerImportPerson | null;
	assistants: LessonLecturerImportPerson[];
	current_count: number;
	/** Mục tiêu bài học mới trong file (chỉ có khi khác nội dung đang lưu) */
	objectives?: string;
}
export interface LessonLecturerImportResult {
	dry_run: boolean;
	summary: {
		lessons_total: number;
		lessons_set: number;
		lessons_cleared: number;
		lessons_objectives: number;
		lessons_unchanged: number;
		lessons_skipped: number;
		lecturers_new: number;
		lecturers_linked: number;
	};
	lessons: LessonLecturerImportRow[];
	lecturers_created?: number;
	/** Bài chưa lưu được khi ghi (lỗi hệ thống / giảng viên mới chưa tạo được) — nhập lại để lưu tiếp */
	failed?: { row: number; lesson_id: string; code: string | null; title: string; reason: string }[];
	warnings: string[];
}

export const importLessonLecturers = (programId: string, file: File, dryRun: boolean) => {
	const form = new FormData();
	form.append('file', file);
	form.append('dry_run', dryRun ? '1' : '0');
	return apiClient.postForm<LessonLecturerImportResult>(
		`/training-programs/${seg(programId)}/lessons/lecturers/import`,
		form,
	);
};

/** File mẫu .xlsx điền sẵn các bài của chương trình và giảng viên đang gán. */
export const downloadLessonLecturerTemplate = (programId: string) =>
	apiClient.postBlob(`/training-programs/${seg(programId)}/lessons/lecturers/template`, {});

// ─── Kết quả học tập theo chương trình (view chỉ-đọc) ──────────────────────
export const getProgramResults = (programId: string) =>
	apiClient.get<ProgramResultRow[]>(`/training-programs/${seg(programId)}/results`);
