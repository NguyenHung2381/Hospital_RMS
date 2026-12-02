import { useState } from 'react';
import { CopySvg, LinkSvg, UsersSvg } from '@/assets/icons';
import { Button, Card } from '@/shared/components';
import { FileViewerModal } from '@/shared/components/FileViewerModal';
import { notify } from '@/shared/utils/feedback';
import type { MyZaloGroup } from '../api/meApi';
import styles from './MyZaloGroupsCard.module.css';

/**
 * Nhóm lớp Zalo của lớp mình (cán bộ nhập ở thanh lớp, tab Học viên của khóa).
 * Trên điện thoại bấm "Vào nhóm Zalo"; trên máy tính quét mã QR bằng Zalo trên điện thoại.
 */
export function MyZaloGroupsCard({ groups }: { groups: MyZaloGroup[] }) {
	const [viewer, setViewer] = useState<{ url: string; name: string } | null>(null);
	if (!groups.length) return null;
	const many = groups.length > 1;

	const copy = (url: string) =>
		void navigator.clipboard?.writeText(url).then(
			() => notify.success('Đã sao chép link nhóm'),
			() => notify.error('Không sao chép được link'),
		);

	return (
		<Card>
			<Card.Header
				icon={<UsersSvg />}
				title='Nhóm lớp Zalo'
				sub='Tham gia nhóm để nhận thông báo lịch học và trao đổi với lớp.'
			/>
			<Card.Body>
				<div className={styles.list}>
					{groups.map((g) => (
						<div
							key={`${g.program_id}-${g.class_no}`}
							className={styles.group}
						>
							{g.qr && (
								<button
									type='button'
									className={styles.qrBtn}
									onClick={() => g.qr && setViewer({ url: g.qr.file_url, name: g.qr.file_name ?? 'ma-qr-nhom-zalo.png' })}
									aria-label='Phóng to mã QR nhóm Zalo'
								>
									<img
										className={styles.qr}
										src={g.qr.file_url}
										alt={`Mã QR nhóm Zalo${many ? ` — ${g.program_name}` : ''}`}
									/>
								</button>
							)}
							<div className={styles.body}>
								{many && (
									<div className={styles.program}>
										{g.program_name}
										{g.class_no > 1 ? ` · Lớp ${g.class_no}` : ''}
									</div>
								)}
								{g.qr && (
									<p className={styles.hint}>
										Mở Zalo trên điện thoại → biểu tượng quét mã QR → quét mã bên cạnh. Bấm vào mã để phóng to.
									</p>
								)}
								{g.url ? (
									<div className={styles.actions}>
										<a
											className={styles.join}
											href={g.url}
											target='_blank'
											rel='noopener noreferrer'
										>
											<LinkSvg />
											Vào nhóm Zalo
										</a>
										<Button
											variant='ghost'
											size='sm'
											icon={<CopySvg />}
											onClick={() => copy(g.url ?? '')}
										>
											Sao chép link
										</Button>
									</div>
								) : null}
							</div>
						</div>
					))}
				</div>
			</Card.Body>
			{viewer && (
				<FileViewerModal
					file={{ ...viewer, isWord: false }}
					onClose={() => setViewer(null)}
				/>
			)}
		</Card>
	);
}
