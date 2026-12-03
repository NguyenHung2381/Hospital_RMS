import { useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { DocumentView, type DocumentViewFile } from './DocumentView';
import styles from './FileViewerModal.module.css';
import { XSvg } from '@/assets/icons';

export { DocumentView } from './DocumentView';
export type { DocumentViewFile } from './DocumentView';

interface FileViewerModalProps {
	file: DocumentViewFile;
	onClose: () => void;
	/** Dòng phụ dưới tên tệp (loại giấy tờ, ngày nộp, trạng thái) */
	meta?: ReactNode;
	/** Nút xử lý ngay trên tệp đang xem (vd Duyệt / Từ chối) — cạnh tên tệp, khỏi đóng ra tìm lại dòng */
	actions?: ReactNode;
	/** Ghi chú đặt trên nội dung (vd kết quả tự kiểm chữ ký) */
	notice?: ReactNode;
}

export function FileViewerModal({ file, onClose, meta, actions, notice }: FileViewerModalProps) {
	const dialogRef = useRef<HTMLDivElement>(null);
	// Giữ Tab trong khung xem, Esc để đóng, trả focus về nút đã mở (trước đây không có)
	useFocusTrap(dialogRef, { active: true, onEscape: onClose });
	// Portal ra body: mở từ trong Modal / Drawer (transform, overflow) không bị khung cha giữ lại
	return createPortal(
		<div
			className={styles.viewerBackdrop}
			onClick={(e) => {
				if (e.target === e.currentTarget) onClose();
			}}
		>
			<div
				ref={dialogRef}
				className={styles.viewerModal}
				role='dialog'
				aria-modal='true'
				aria-label={file.name}
				tabIndex={-1}
			>
				<div className={styles.viewerHeader}>
					<div className={styles.viewerHeading}>
						<span className={styles.viewerTitle}>{file.name}</span>
						{meta && <span className={styles.viewerMeta}>{meta}</span>}
					</div>
					{actions && <div className={styles.viewerActions}>{actions}</div>}
					<button
						type='button'
						className={styles.viewerClose}
						onClick={onClose}
						aria-label='Đóng'
					>
						<XSvg className='icon-glyph' aria-hidden='true' />
					</button>
				</div>
				{notice && <div className={styles.viewerNotice}>{notice}</div>}
				{/* key: chuyển sang tệp khác thì dựng lại khung xem (không giữ trang / lỗi của tệp trước) */}
				<DocumentView
					key={file.url}
					file={file}
				/>
			</div>
		</div>,
		document.body,
	);
}
