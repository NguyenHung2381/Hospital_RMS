import { KeySvg, CheckSvg, CopySvg } from '@/assets/icons';
import { useState } from 'react';
import { Modal } from '@/shared/components';
import styles from '../pages/UserList.module.css';
import type { User } from '../types/user.type';
import { useAsyncAction } from '@/shared/hooks/useAsyncAction';

interface ResetPasswordModalProps {
	user: User;
	onClose: () => void;
	/** Trả về mật khẩu tạm do server sinh */
	onConfirm: () => Promise<string>;
}

export function ResetPasswordModal({
	user,
	onClose,
	onConfirm,
}: ResetPasswordModalProps) {
	const { loading, run } = useAsyncAction();
	const [error, setError] = useState<string | null>(null);
	const [tempPassword, setTempPassword] = useState<string | null>(null);
	const [copied, setCopied] = useState(false);

	const handleConfirm = async () => {
		setError(null);
		await run(async () => {
			setTempPassword(await onConfirm());
		}, 'Có lỗi xảy ra', setError);
	};

	const copy = async () => {
		if (!tempPassword) return;
		try {
			await navigator.clipboard.writeText(tempPassword);
			setCopied(true);
		} catch {
			// Trình duyệt chặn clipboard (http thường) — người dùng tự bôi đen để chép
		}
	};

	return (
		<Modal
			open
			onClose={onClose}
			size='sm'
			// Đã hiện mật khẩu tạm thì không đóng khi bấm nhầm ra ngoài
			closeOnBackdrop={!tempPassword}
			title={tempPassword ? 'Đã đặt lại mật khẩu' : 'Đặt lại mật khẩu?'}
			icon={<KeySvg />}
			iconStyle={{ background: 'var(--tone-amber-bg)', color: 'var(--tone-amber-fg)' }}
			footer={
				<>
					{error && (
						<span
							className={styles.fieldError}
							style={{ flex: 1 }}
							role='alert'
						>
							{error}
						</span>
					)}
					{tempPassword ? (
						<>
							<button
								type='button'
								className={styles.btnCancel}
								onClick={() => void copy()}
							>
								<span className='icon-label'>{copied ? <CheckSvg aria-hidden='true' /> : <CopySvg aria-hidden='true' />}{copied ? 'Đã sao chép' : 'Sao chép'}</span>
							</button>
							<button
								type='button'
								className={styles.btnConfirmBlue}
								onClick={onClose}
							>
								Đóng
							</button>
						</>
					) : (
						<>
							<button
								type='button'
								className={styles.btnCancel}
								onClick={onClose}
							>
								Hủy bỏ
							</button>
							<button
								type='button'
								className={styles.btnConfirmBlue}
								onClick={() => void handleConfirm()}
								disabled={loading}
								style={{ background: '#b45309', borderColor: '#b45309' }}
							>
								{loading ? (
									<>
										<span className={styles.spinner} /> Đang đặt lại...
									</>
								) : (
									<>
										<KeySvg /> Xác nhận
									</>
								)}
							</button>
						</>
					)}
				</>
			}
		>
			{tempPassword ? (
				<div>
					<div className={styles.modalSubtitle}>
						Mật khẩu của <strong>{user.full_name}</strong> đã được đặt về tên đăng
						nhập. Người dùng phải đổi mật khẩu ở lần đăng nhập tới.
					</div>
					<div
						style={{
							marginTop: 12,
							fontFamily: 'var(--font-mono)',
							fontSize: 18,
							letterSpacing: 1,
							background: 'var(--tone-gray-bg)',
							padding: '8px 12px',
							borderRadius: 6,
							userSelect: 'all',
						}}
					>
						{tempPassword}
					</div>
				</div>
			) : (
				<div className={styles.modalSubtitle}>
					Mật khẩu của <strong>{user.full_name}</strong> sẽ được đặt về tên đăng nhập (
					{user.username}) và tài khoản bị đăng xuất khỏi mọi thiết bị.
				</div>
			)}
		</Modal>
	);
}
