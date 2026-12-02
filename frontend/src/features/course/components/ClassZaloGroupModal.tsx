import { useState } from 'react';
import { CopySvg, LinkSvg, TrashSvg, UploadSvg, UsersSvg } from '@/assets/icons';
import { Button, FileDropzone, Modal, ModalActions } from '@/shared/components';
import { FormField } from '@/shared/components/Input/FormField';
import { notify } from '@/shared/utils/feedback';
import m from '@/shared/components/Modal/Modal.module.css';
import { saveClassZaloGroup } from '../api/courseApi';
import type { CourseProgramLink, ProgramClass } from '../types/course.type';
import { classLabel } from '../utils/programClass';
import z from './ClassZaloGroupModal.module.css';

const QR_ACCEPT = '.png,.jpg,.jpeg,.webp';

/**
 * Nhóm lớp Zalo của 1 lớp (chương trình trong khóa; mở thêm lớp thì mỗi lớp 1 nhóm): cán bộ dán
 * link nhóm và tải ảnh QR (nếu có). Học viên đã được duyệt vào lớp thấy nhóm ở trang khóa học.
 */
export function ClassZaloGroupModal({
	courseId,
	link,
	cls,
	onClose,
	onSaved,
}: {
	courseId: string;
	link: CourseProgramLink;
	cls: ProgramClass;
	onClose: () => void;
	onSaved: () => void;
}) {
	const savedUrl = cls.zalo_group_url ?? '';
	const savedQr = cls.zalo_qr ?? null;
	const [url, setUrl] = useState(savedUrl);
	const [qr, setQr] = useState<File | null>(null);
	// keep: giữ ảnh đang có · replace: đang chọn ảnh khác (chưa chọn thì vẫn giữ) · remove: bỏ ảnh
	const [qrMode, setQrMode] = useState<'keep' | 'replace' | 'remove'>('keep');
	const [error, setError] = useState('');
	const [busy, setBusy] = useState(false);

	const removeQr = qrMode === 'remove' && !qr;
	const urlChanged = url.trim() !== savedUrl;
	const dirty = urlChanged || !!qr || removeQr;
	const showSavedQr = !!savedQr && qrMode === 'keep';
	const label = classLabel(link, cls);

	const save = async () => {
		const trimmed = url.trim();
		if (trimmed && !/^https?:\/\//i.test(trimmed)) {
			setError('Link phải bắt đầu bằng https:// (vd https://zalo.me/g/…)');
			return;
		}
		setBusy(true);
		try {
			await saveClassZaloGroup(courseId, cls.id, { url: urlChanged ? trimmed : undefined, qr, removeQr });
			notify.success(`Đã lưu nhóm Zalo lớp ${label}`);
			onSaved();
			onClose();
		} catch (err) {
			notify.error(err instanceof Error ? err.message : 'Lưu nhóm Zalo thất bại');
		} finally {
			setBusy(false);
		}
	};

	const copy = (text: string) =>
		void navigator.clipboard?.writeText(text).then(
			() => notify.success('Đã sao chép link nhóm'),
			() => notify.error('Không sao chép được — hãy chọn và sao chép link thủ công'),
		);

	return (
		<Modal
			open
			dirty={dirty}
			onClose={onClose}
			icon={<UsersSvg />}
			title={`Nhóm Zalo lớp ${label}`}
			subtitle='Học viên đã được duyệt vào lớp thấy link nhóm và mã QR ở trang khóa học của mình.'
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={() => void save()}
					loading={busy}
					disabled={!dirty}
					confirmLabel='Lưu nhóm Zalo'
				/>
			}
		>
			<div className={z.form}>
				<FormField
					label='Link nhóm Zalo'
					error={error}
					hint='Trong Zalo: mở nhóm → Tuỳ chọn → Link nhóm → Sao chép link. Để trống rồi lưu để bỏ link.'
				>
					<input
						className={m.formInput}
						type='url'
						inputMode='url'
						placeholder='https://zalo.me/g/…'
						value={url}
						maxLength={500}
						disabled={busy}
						onChange={(e) => {
							setUrl(e.target.value);
							setError('');
						}}
					/>
				</FormField>
				{savedUrl && !urlChanged && (
					<div className={z.linkRow}>
						<a
							className={z.link}
							href={savedUrl}
							target='_blank'
							rel='noopener noreferrer'
						>
							<LinkSvg />
							Mở nhóm
						</a>
						<Button
							variant='ghost'
							size='sm'
							icon={<CopySvg />}
							onClick={() => copy(savedUrl)}
						>
							Sao chép link
						</Button>
					</div>
				)}

				<FormField
					label='Ảnh QR nhóm (nếu có)'
					hint='Ảnh PNG / JPG / WEBP, tối đa 5 MB. Trong Zalo: Link nhóm → Lưu mã QR.'
				>
					{showSavedQr && savedQr ? (
						<div className={z.qrRow}>
							<img
								className={z.qrThumb}
								src={savedQr.file_url}
								alt={`Mã QR nhóm Zalo lớp ${label}`}
							/>
							<div className={z.qrActions}>
								<Button
									variant='secondary'
									size='sm'
									icon={<UploadSvg />}
									disabled={busy}
									onClick={() => setQrMode('replace')}
								>
									Đổi ảnh
								</Button>
								<Button
									variant='ghost'
									size='sm'
									icon={<TrashSvg />}
									disabled={busy}
									onClick={() => setQrMode('remove')}
								>
									Bỏ ảnh
								</Button>
							</div>
						</div>
					) : (
						<div>
							<FileDropzone
								accept={QR_ACCEPT}
								maxSizeMB={5}
								value={qr}
								onChange={setQr}
								disabled={busy}
							/>
							{qrMode !== 'keep' && (
								<p className={z.note}>
									{removeQr
										? 'Ảnh QR hiện tại sẽ bị bỏ khi lưu. '
										: qr
											? ''
											: 'Chưa chọn ảnh mới thì vẫn giữ ảnh QR hiện tại. '}
									<button
										type='button'
										className={z.undo}
										onClick={() => {
											setQr(null);
											setQrMode('keep');
										}}
									>
										Giữ ảnh cũ
									</button>
								</p>
							)}
						</div>
					)}
				</FormField>
			</div>
		</Modal>
	);
}
