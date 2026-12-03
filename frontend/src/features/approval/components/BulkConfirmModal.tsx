import { useEffect, useId, useRef } from 'react';
import { useFocusTrap } from '@/shared/hooks/useFocusTrap';
import { confirmDialog } from '@/shared/components';
import { CheckCircleSvg, XCircleSvg } from '@/assets/icons';
import { SignToggle } from '../../signing/components/SignToggle';
import { useSignPreference } from '../../signing/hooks/useSignPreference';
import styles from '../pages/Approval.module.css';

interface BulkConfirmModalProps {
	action: 'approve' | 'reject';
	count: number;
	comment: string;
	onChangeComment: (v: string) => void;
	onConfirm: () => void;
	onClose: () => void;
	loading: boolean;
}

export function BulkConfirmModal({
	action,
	count,
	comment,
	onChangeComment,
	onConfirm,
	onClose,
	loading,
}: BulkConfirmModalProps) {
	const dialogRef = useRef<HTMLDivElement>(null);
	const commentRef = useRef<HTMLTextAreaElement>(null);
	const titleId = useId();
	const descId = useId();
	// Giữ focus trong hộp thoại, Esc để đóng, trả focus về nút đã mở khi đóng
	// Đang gửi thì không đóng; đã gõ nội dung thì hỏi trước khi bỏ (trước đây Esc / bấm nền
	// đóng ngay, kể cả lúc đang gửi, và mất lý do vừa gõ)
	const requestClose = async () => {
		if (loading) return;
		if (
			comment.trim() &&
			!(await confirmDialog({
				title: 'Bỏ nội dung đã nhập?',
				message: 'Nội dung bạn vừa nhập sẽ mất khi đóng hộp thoại.',
				confirmLabel: 'Bỏ nội dung',
				cancelLabel: 'Tiếp tục nhập',
				tone: 'danger',
			}))
		)
			return;
		onClose();
	};
	useFocusTrap(dialogRef, { active: true, onEscape: () => void requestClose() });
	useEffect(() => {
		commentRef.current?.focus();
	}, []);

	// Cùng khóa với duyệt từng đề tài (ConfirmModal) và useApproval.handleBulkAction
	const [sign, setSign] = useSignPreference('topic-approval');
	const isApprove = action === 'approve';
	const canSubmit = isApprove || comment.trim().length > 0;

	return (
		<div
			className={styles.modalBackdrop}
			onClick={(e) => {
				// Bấm nền: chỉ đóng khi chưa gõ gì và không đang gửi
				if (e.target === e.currentTarget && !loading && !comment.trim()) onClose();
			}}
		>
			<div
				ref={dialogRef}
				className={styles.modal}
				role='dialog'
				aria-modal='true'
				aria-labelledby={titleId}
				aria-describedby={descId}
				tabIndex={-1}
			>
				<div className={styles.modalBody}>
					<div
						className={`${styles.modalIcon} ${styles[isApprove ? 'iconApprove' : 'iconReject']}`}
					>
						{isApprove ? <CheckCircleSvg /> : <XCircleSvg />}
					</div>
					<h2 id={titleId} className={styles.modalTitle}>
						{isApprove ? 'Phê duyệt' : 'Không phê duyệt'} {count} đề tài đã chọn
					</h2>
					<p id={descId} className={styles.modalDesc}>
						Thao tác này sẽ {isApprove ? 'phê duyệt' : 'không phê duyệt'}{' '}
						<strong>{count} đề tài</strong> cùng lúc.
						{isApprove
							? ' Chủ nhiệm các đề tài sẽ nhận thông báo và có thể bắt đầu triển khai.'
							: ' Vui lòng nêu rõ lý do để các nhóm nghiên cứu có thể cải thiện.'}
					</p>
					<textarea
						ref={commentRef}
						className={styles.modalComment}
						aria-label={isApprove ? 'Nhận xét chung' : 'Lý do không phê duyệt'}
						aria-required={!isApprove}
						placeholder={
							isApprove
								? 'Nhận xét chung (không bắt buộc)...'
								: 'Lý do không phê duyệt áp dụng cho tất cả (bắt buộc)...'
						}
						value={comment}
						onChange={(e) => onChangeComment(e.target.value)}
						rows={3}
						maxLength={500}
					/>
					<SignToggle
						feature='topic_approval'
						source='personal'
						checked={sign}
						onChange={setSign}
						disabled={loading}
						style={{ marginTop: 'var(--space-3)', textAlign: 'left' }}
					/>
					{sign && (
						<p className={styles.modalDesc} style={{ marginTop: 'var(--space-2)', marginBottom: 0 }}>
							Mỗi đề tài có một phiếu phê duyệt PDF ký bằng chứng thư của bạn, lưu vào tài liệu đề tài. Đề tài ký
							không được thì quyết định chưa được ghi và vẫn được chọn để thử lại.
						</p>
					)}
				</div>
				<div className={styles.modalFooter}>
					<button
						type='button'
						className={styles.btnCancel}
						onClick={() => void requestClose()}
						disabled={loading}
					>
						Hủy
					</button>
					<button
						type='button'
						className={
							styles[
								isApprove ? 'btnConfirmApprove' : 'btnConfirmReject'
							] as string
						}
						onClick={onConfirm}
						disabled={loading || !canSubmit}
					>
						{loading ? (
							<>
								<span
									className={styles.spinner}
									style={isApprove ? {} : { borderTopColor: 'currentColor' }}
								/>{' '}
								Đang xử lý...
							</>
						) : isApprove ? (
							`Phê duyệt ${count} đề tài`
						) : (
							`Không phê duyệt ${count} đề tài`
						)}
					</button>
				</div>
			</div>
		</div>
	);
}
