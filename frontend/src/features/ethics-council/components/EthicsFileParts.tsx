import { useRef } from 'react';
import { EyeSvg, FileSvg, TrashSvg, UploadSvg } from '@/assets/icons';
import { FileDropzone } from '@/shared/components';
import { useUploadPolicy } from '@/shared/hooks/useUploadPolicy';
import { EMPTY_FILE_FIELD, ETHICS_FILE_ACCEPT, type EthicsFile, type FileFieldValue } from '../types/ethics.type';
import styles from '../pages/EthicsCouncil.module.css';

/** Mở file trong trình xem tài liệu (PDF / Word / ảnh) */
export type OpenFile = (file: EthicsFile) => void;

/**
 * Ô file trong bảng: bấm tên file để xem ngay trên trang. Chưa có file thì ghi rõ
 * "Chưa có file" và (khi có quyền sửa) nút Tải lên nhanh — thay / bỏ file làm trong form Sửa.
 */
export function FileCell({
	file,
	onOpen,
	onUpload,
	busy,
	label,
}: {
	file: EthicsFile | null;
	onOpen: OpenFile;
	/** Có quyền sửa → hiện nút tải lên khi chưa có file */
	onUpload?: (f: File) => void;
	busy?: boolean;
	/** Tên loại file cho trình đọc màn hình, vd "file biên bản" */
	label: string;
}) {
	const inputRef = useRef<HTMLInputElement>(null);
	if (file)
		return (
			<button
				type='button'
				className={styles.fileLink}
				onClick={() => onOpen(file)}
				title={`Xem ${label}: ${file.file_name}`}
			>
				<FileSvg aria-hidden='true' />
				<span className={styles.fileName}>{file.file_name}</span>
			</button>
		);
	return (
		<div className={styles.fileMissing}>
			<span>Chưa có file</span>
			{onUpload && (
				<>
					<button
						type='button'
						className={styles.fileUploadBtn}
						disabled={busy}
						onClick={() => inputRef.current?.click()}
						aria-label={`Tải lên ${label}`}
					>
						<UploadSvg aria-hidden='true' /> Tải lên
					</button>
					<input
						ref={inputRef}
						type='file'
						hidden
						accept={ETHICS_FILE_ACCEPT}
						onChange={(e) => {
							const f = e.target.files?.[0];
							e.target.value = '';
							if (f) onUpload(f);
						}}
					/>
				</>
			)}
		</div>
	);
}

/** Ô file trong form Thêm / Sửa: file hiện có (xem / bỏ) + ô chọn file mới. */
export function FileField({
	current,
	value,
	onChange,
	onOpen,
	disabled,
}: {
	current: EthicsFile | null;
	value: FileFieldValue;
	onChange: (v: FileFieldValue) => void;
	onOpen: OpenFile;
	disabled?: boolean;
}) {
	const { maxSizeMB } = useUploadPolicy();
	const showCurrent = current && !value.remove && !value.newFile;
	return (
		<div className={styles.fileField}>
			{showCurrent && (
				<div className={styles.fileCurrent}>
					<FileSvg aria-hidden='true' />
					<span className={styles.fileName}>{current.file_name}</span>
					<button
						type='button'
						className={styles.fileSmallBtn}
						onClick={() => onOpen(current)}
					>
						<EyeSvg aria-hidden='true' /> Xem
					</button>
					<button
						type='button'
						className={`${styles.fileSmallBtn} ${styles.fileSmallDanger}`}
						disabled={disabled}
						onClick={() => onChange({ newFile: null, remove: true })}
					>
						<TrashSvg aria-hidden='true' /> Bỏ file
					</button>
				</div>
			)}
			{current && value.remove && !value.newFile && (
				<div className={styles.fileRemoved}>
					File “{current.file_name}” sẽ bị bỏ khi lưu.
					<button
						type='button'
						className={styles.fileSmallBtn}
						onClick={() => onChange(EMPTY_FILE_FIELD)}
					>
						Hoàn tác
					</button>
				</div>
			)}
			<FileDropzone
				value={value.newFile}
				onChange={(f) => onChange({ newFile: f, remove: false })}
				accept={ETHICS_FILE_ACCEPT}
				hint={`PDF, Word (.docx) hoặc ảnh — tối đa ${maxSizeMB}MB${current ? '. Chọn file mới sẽ thay file hiện có' : ''}`}
				maxSizeMB={maxSizeMB}
				compact
				disabled={disabled}
			/>
		</div>
	);
}
