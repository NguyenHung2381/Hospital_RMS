import {
	attachmentKindsFor,
	type CourseKind,
	type DraftApplicationPayload,
	type DraftProposalPayload,
	type RegistrationAttachmentRules,
	type RegistrationFileKind,
	type RegistrationSource,
} from '../../api/publicApi';
import { CheckedFileSlot } from './CheckedFileSlot';
import { DraftDocuments } from './DraftDocuments';
import s from '../../pages/CourseRegisterPublic.module.css';

interface Props {
	source: RegistrationSource;
	/** Loại khóa đang chọn — đợt GPHN có bộ hồ sơ riêng (không đòi CCHN) */
	courseKind?: CourseKind;
	rules: RegistrationAttachmentRules;
	files: Partial<Record<RegistrationFileKind, File>>;
	onFile: (kind: RegistrationFileKind, file: File | null) => void;
	errors: Record<string, string | undefined>;
	/** Dữ liệu để máy chủ điền sẵn Đơn đăng ký học (chưa chọn khóa / chưa có họ tên ⇒ undefined) */
	application?: DraftApplicationPayload;
	/** Chỉ nội viện (đã khớp hồ sơ nhân sự): dữ liệu để máy chủ điền sẵn tờ trình */
	proposal?: DraftProposalPayload;
	/** Số CCCD đã khai ở bước trước — máy so với mã QR khi kiểm file CCCD */
	nationalId?: string;
}

// Mục "Hồ sơ đính kèm": mỗi loại hồ sơ bắt buộc 1 ô file (danh sách lấy từ máy chủ — rules.attachments)
export function StepAttach({ source, courseKind, rules, files, onFile, errors, application, proposal, nationalId }: Props) {
	const internal = source === 'internal';
	// Trang đăng ký thực hành: cách nộp + giới hạn file đã nói 1 lần ở đầu mục
	const gphn = courseKind === 'gphn';
	return (
		<>
			{/* Ngoại viện không tải đơn ở đây: đơn tự tải về máy khi gửi đăng ký xong */}
			{internal && (
				<DraftDocuments
					application={application}
					proposal={proposal}
					courseKind={courseKind}
				/>
			)}
			{internal ? (
				<h3 className={s.attachTitle}>
					Đính kèm {gphn ? 'đơn đề nghị thực hành' : 'đơn đăng ký học'} đã ký và tờ trình đã duyệt
				</h3>
			) : gphn ? null : (
				<div className={s.note}>
					Đính kèm các giấy tờ bên dưới, mỗi ô 1 file (PDF, JPG hoặc PNG); ô không bắt buộc được để trống. Phòng Đào
					tạo dùng các file này để xét duyệt; file cũng được lưu vào hồ sơ học viên của bạn.
				</div>
			)}
			<div className={s.slotGrid}>
				{attachmentKindsFor(rules, source, courseKind).map((k) => (
					<CheckedFileSlot
						key={k.key}
						kind={k.key}
						label={k.label}
						hint={k.hint}
						required={k.required}
						later={k.later}
						file={files[k.key] ?? null}
						onChange={(f) => onFile(k.key, f)}
						error={errors[`file_${k.key}`]}
						extensions={rules.extensions}
						maxSizeMB={rules.max_size_mb}
						nationalId={nationalId}
					/>
				))}
			</div>
			{/* Giới hạn định dạng / dung lượng đã hiện trong từng ô — ở đây chỉ nói cách nộp */}
			{!gphn && <p className={s.attachNote}>Thiếu giấy tờ bắt buộc thì chưa gửi được đăng ký.</p>}
		</>
	);
}
