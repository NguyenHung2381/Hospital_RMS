import { useState, type ReactNode } from 'react';
import { DownloadSvg, InfoSvg } from '@/assets/icons';
import { saveBlob } from '@/shared/utils/saveBlob';
import styles from './ImportTemplateNote.module.css';

type Props = {
	/** 1–2 câu: cột bắt buộc + điều người dùng cần biết. Chi tiết để trong file mẫu. */
	children: ReactNode;
	fileName: string;
	onError?: (message: string) => void;
	disabled?: boolean;
	className?: string;
} & (
	| { /** Tạo file mẫu từ API */ download: () => Promise<Blob>; href?: never }
	| { /** File mẫu tĩnh đi kèm giao diện */ href: string; download?: never }
);

/** Khung hướng dẫn ngắn + nút "Tải file mẫu" ở đầu các hộp thoại nhập file. */
export function ImportTemplateNote({ children, fileName, onError, disabled, className, download, href }: Props) {
	const [busy, setBusy] = useState(false);

	const onDownload = async () => {
		if (!download) return;
		setBusy(true);
		try {
			saveBlob(await download(), fileName);
		} catch (e) {
			onError?.(e instanceof Error ? e.message : 'Tải file mẫu thất bại');
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className={className ? `${styles.note} ${className}` : styles.note}>
			<InfoSvg />
			<span className={styles.text}>{children}</span>
			{href ? (
				<a className={styles.btn} href={href} download={fileName}>
					<DownloadSvg /> Tải file mẫu
				</a>
			) : (
				<button type='button' className={styles.btn} onClick={() => void onDownload()} disabled={busy || disabled}>
					<DownloadSvg /> {busy ? 'Đang tạo…' : 'Tải file mẫu'}
				</button>
			)}
		</div>
	);
}
