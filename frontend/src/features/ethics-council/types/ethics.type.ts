// Cổng theo dõi Hội đồng Đạo đức — kiểu dữ liệu khớp backend modules/ethics.

export interface EthicsFile {
	id: string;
	file_name: string;
	/** Tên khóa giữ là file_url: backend chỉ ký link /uploads ở các khóa này */
	file_url: string;
}

export interface EthicsDecision {
	id: string;
	decision_no: string;
	title: string;
	issue_date: string | null;
	note: string | null;
	file: EthicsFile | null;
	created_at: string;
	updated_at: string | null;
}

export interface EthicsCertificate {
	id: string;
	meeting_date: string | null;
	minutes_date: string | null;
	minutes_title: string | null;
	certificate_no: string | null;
	topic_content: string;
	topic_id: string | null;
	topic_title: string | null;
	note: string | null;
	minutes_file: EthicsFile | null;
	certificate_file: EthicsFile | null;
	created_at: string;
	updated_at: string | null;
}

export interface EthicsListResponse<T> {
	data: T[];
	pagination: { page: number; limit: number; total: number };
	/** Các năm đang có văn bản (mới → cũ) cho ô lọc năm */
	years: number[];
}

export interface EthicsListParams {
	page: number;
	limit: number;
	search?: string;
	year?: string;
	/** 'missing' = chỉ văn bản còn thiếu file */
	file?: string;
}

export interface DecisionFormData {
	decision_no: string;
	title: string;
	issue_date: string;
	note: string;
}

export interface CertificateFormData {
	meeting_date: string;
	minutes_date: string;
	minutes_title: string;
	certificate_no: string;
	topic_content: string;
	topic_id: string;
	note: string;
}

export type CertificateFileKind = 'minutes' | 'certificate';

export interface TopicOption {
	id: string;
	title: string;
}

/** Đuôi file nhận (khớp ETHICS_FILE_EXTENSIONS ở backend) — đều xem được ngay trên trang. */
export const ETHICS_FILE_ACCEPT = '.pdf,.docx,.png,.jpg,.jpeg,.webp';

export interface FileFieldValue {
	/** File mới chọn để tải lên (thay file cũ nếu có) */
	newFile: File | null;
	/** Bỏ file hiện tại (khi không chọn file mới) */
	remove: boolean;
}
export const EMPTY_FILE_FIELD: FileFieldValue = { newFile: null, remove: false };
