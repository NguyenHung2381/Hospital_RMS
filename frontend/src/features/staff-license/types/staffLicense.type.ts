export interface StaffLicense {
	id: string;
	user_id: string;
	user_full_name: string;
	staff_number: number | null;
	department_id: string | null;
	department_name: string | null;
	license_no: string | null;
	issued_date: string | null;
	issuing_authority: string | null;
	practice_scope: string | null;
	primary_specialty: string | null;
	cme_specialty: string | null;
	qualification: string | null;
	title: string | null;
	notes: string | null;
	scope_decision_no: string | null;
	adjusted_scope: string | null;
	scope_adjusted_date: string | null;
	scope_code: string | null;
	/** Số năm kinh nghiệm (Phụ lục 1 danh sách người hướng dẫn thực hành). */
	experience_years: number | null;
	/** Có trong danh sách người hướng dẫn thực hành đủ điều kiện. */
	mentor_eligible: boolean;
	/** Chức danh phải cập nhật kiến thức y khoa (khoản 1 Điều 22 Luật KBCB) hoặc not_required */
	practitioner_title: string | null;
	/** Lĩnh vực chuyên môn trong phạm vi hành nghề — đối chiếu nội dung CME */
	field_ids: string[];
}

export const LICENSE_FIELDS = [
	'license_no',
	'issued_date',
	'issuing_authority',
	'practice_scope',
	'primary_specialty',
	'cme_specialty',
	'qualification',
	'title',
	'scope_decision_no',
	'adjusted_scope',
	'scope_adjusted_date',
	'scope_code',
	'experience_years',
	'notes',
] as const;
export type LicenseField = (typeof LICENSE_FIELDS)[number];

export type StaffLicenseFormData = {
	user_id: string;
	mentor_eligible: boolean;
	practitioner_title: string;
	field_ids: string[];
} & Record<LicenseField, string>;

export const FIELD_LABELS: Record<LicenseField, string> = {
	license_no: 'Số CCHN',
	issued_date: 'Ngày cấp',
	issuing_authority: 'Nơi cấp',
	practice_scope: 'Phạm vi hành nghề',
	primary_specialty: 'Chuyên khoa',
	cme_specialty: 'Chuyên khoa cần cập nhật KTYK liên tục',
	qualification: 'Văn bằng chuyên môn',
	title: 'Chức danh',
	scope_decision_no: 'QĐ bổ sung phạm vi',
	adjusted_scope: 'Phạm vi HĐCM sau điều chỉnh',
	scope_adjusted_date: 'Ngày điều chỉnh phạm vi',
	scope_code: 'Mã hóa phạm vi (2148)',
	experience_years: 'Số năm kinh nghiệm',
	notes: 'Ghi chú',
};

// Cột của nhân sự (users) mà file "Danh sách người hành nghề" bổ sung kèm; mentor_eligible:
// nhập file Phụ lục 1 với lựa chọn "danh sách người hướng dẫn đủ điều kiện".
export type ImportUserField = 'date_of_birth' | 'gender' | 'mentor_eligible';
export const IMPORT_FIELD_LABELS: Record<LicenseField | ImportUserField, string> = {
	...FIELD_LABELS,
	date_of_birth: 'Ngày sinh',
	gender: 'Giới tính',
	mentor_eligible: 'NHD đủ điều kiện',
};

/** Kết quả GET /staff-licenses/mentors — nhân sự làm người hướng dẫn / giảng viên */
export interface StaffMentor {
	user_id: string;
	staff_number: number;
	full_name: string;
	date_of_birth: string | null;
	gender: 'male' | 'female' | 'other' | null;
	qualification: string | null;
	license_no: string | null;
	issued_date: string | null;
	issuing_authority: string | null;
	practice_scope: string | null;
	scope_code: string | null;
	mentor_eligible: boolean;
	experience_years: number | null;
	phone: string | null;
	department_id: string | null;
	department_name: string | null;
}

export interface StaffLicenseListResponse {
	data: StaffLicense[];
	pagination: { page: number; limit: number; total: number };
}

export interface LicenseImportRow {
	row: number;
	staff_number: number;
	full_name: string;
	status: 'new' | 'changed';
	/** token: mã thay đổi — gửi lại lúc xác nhận để chỉ ghi đúng thay đổi đã xem trước */
	changes: {
		field: LicenseField | ImportUserField;
		old: string | number | boolean | null;
		new: string | number | boolean | null;
		token: string;
	}[];
	warnings: string[];
}

export interface LicenseImportResult {
	dry_run: boolean;
	summary: { total: number; new: number; changed: number; unchanged: number; skipped: number };
	rows?: LicenseImportRow[];
	written?: number;
	skipped: { row: number; staff_no: string; full_name: string; reason: string }[];
	warnings: string[];
}
