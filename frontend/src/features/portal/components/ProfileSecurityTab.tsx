import { useId } from 'react';
import { QRCode } from 'antd';
import { AlertSvg, CheckSvg, KeySvg, LockSvg, LogoutSvg, ShieldSvg, XSvg } from '@/assets/icons';
import { PasswordInput } from '@/shared/components/Input/PasswordInput';
import { PASSWORD_HINT, PASSWORD_MIN_LENGTH } from '@/shared/utils/password';
import type { useProfile } from '../hooks/useProfile';
import styles from '../pages/Profile.module.css';
import { formatDateOr } from '@/shared/utils/formatDate';

type ProfileState = ReturnType<typeof useProfile>;

const SPINNER = (
	<span
		className={styles.spinner}
		style={{
			width: 14,
			height: 14,
			border: '2px solid rgba(255,255,255,0.4)',
			borderTopColor: 'var(--color-white)',
		}}
	/>
);

/** Tab "Bảo mật" của Hồ sơ cá nhân: đổi mật khẩu, xác thực 2 lớp, đăng xuất mọi thiết bị. */
export default function ProfileSecurityTab({ d }: { d: ProfileState }) {
	const uid = useId();
	const changedAt = d.profile?.password_changed_at;

	return (
		<>
			{/* Đổi mật khẩu */}
			<div className={styles.detailCard}>
				<div className={styles.detailCardHeader}>
					<div
						className={styles.detailCardIcon}
						style={{ background: 'var(--tone-amber-bg)', color: 'var(--tone-amber-fg)' }}
					>
						<LockSvg />
					</div>
					<div>
						<div className={styles.detailCardTitle}>Đổi mật khẩu</div>
						<div className={styles.detailCardSub}>
							{changedAt ? `Đổi lần cuối ${formatDateOr(changedAt)} · ` : ''}
							{PASSWORD_HINT}; không chứa tên đăng nhập
						</div>
					</div>
				</div>

				<form
					className={styles.pwdForm}
					onSubmit={(e) => {
						e.preventDefault();
						void d.handleChangePassword();
					}}
				>
					<div className={styles.formGroup}>
						<label
							className={styles.formLabel}
							htmlFor='pwd-old'
						>
							Mật khẩu hiện tại
						</label>
						<PasswordInput
							id='pwd-old'
							className={styles.formInput}
							placeholder='Nhập mật khẩu hiện tại...'
							value={d.oldPwd}
							autoComplete='current-password'
							onChange={(v) => {
								d.setOldPwd(v);
								d.setPwdError('');
							}}
						/>
					</div>

					<div className={styles.formGroup}>
						<label
							className={styles.formLabel}
							htmlFor='pwd-new'
						>
							Mật khẩu mới
						</label>
						<PasswordInput
							id='pwd-new'
							className={styles.formInput}
							placeholder='Nhập mật khẩu mới...'
							value={d.newPwd}
							autoComplete='new-password'
							onChange={(v) => {
								d.setNewPwd(v);
								d.setPwdError('');
							}}
						/>
						{d.newPwd.length > 0 && (
							<div className={styles.strengthBar}>
								<div
									className={styles.strengthFill}
									style={
										d.newPwd.length < PASSWORD_MIN_LENGTH
											? { width: '33%', background: 'var(--color-error)' }
											: d.newPwd.length < PASSWORD_MIN_LENGTH + 4
												? { width: '66%', background: 'var(--color-warning)' }
												: { width: '100%', background: 'var(--color-primary)' }
									}
								/>
							</div>
						)}
					</div>

					<div className={styles.formGroup}>
						<label
							className={styles.formLabel}
							htmlFor='pwd-confirm'
						>
							Xác nhận mật khẩu mới
						</label>
						<PasswordInput
							id='pwd-confirm'
							className={styles.formInput}
							placeholder='Nhập lại mật khẩu mới...'
							value={d.confirmPwd}
							autoComplete='new-password'
							onChange={(v) => {
								d.setConfirmPwd(v);
								d.setPwdError('');
							}}
						/>
						{d.confirmPwd && d.newPwd && (
							<div
								className={styles.matchHint}
								style={{
									color: d.confirmPwd === d.newPwd ? 'var(--color-primary-dark)' : 'var(--tone-red-fg)',
								}}
							>
								<span className='icon-label'>
									{d.confirmPwd === d.newPwd ? <CheckSvg aria-hidden='true' /> : <XSvg aria-hidden='true' />}
									{d.confirmPwd === d.newPwd ? 'Mật khẩu khớp' : 'Mật khẩu không khớp'}
								</span>
							</div>
						)}
					</div>

					{d.pwdError && (
						<div className={styles.errorMsg}>
							<AlertSvg /> {d.pwdError}
						</div>
					)}

					<div className={styles.pwdFooter}>
						<button
							type='submit'
							className={styles.btnPrimary}
							disabled={d.pwdSaving}
						>
							{d.pwdSaving ? SPINNER : <CheckSvg />}
							{d.pwdSaving ? 'Đang lưu...' : 'Đổi mật khẩu'}
						</button>
					</div>
				</form>
			</div>

			{/* Xác thực 2 lớp (TOTP) */}
			<div className={styles.detailCard}>
				<div
					className={`${styles.detailCardHeader} ${d.twoFaEnabled === false && !d.twoFaSetup && !d.showTwoFaPwd ? styles.headerOnly : ''}`}
				>
					<div
						className={styles.detailCardIcon}
						style={{ background: 'var(--tone-blue-bg)', color: 'var(--tone-blue-fg)' }}
					>
						<KeySvg />
					</div>
					<div className={styles.headerText}>
						<div className={styles.detailCardTitle}>
							Xác thực 2 lớp (2FA)
							{d.twoFaEnabled !== null && (
								<span
									className={styles.statusChip}
									style={
										d.twoFaEnabled
											? { background: 'var(--tone-green-bg)', color: 'var(--tone-green-fg)' }
											: { background: 'var(--color-gray-100)', color: 'var(--color-gray-600)' }
									}
								>
									{d.twoFaEnabled ? 'Đang bật' : 'Chưa bật'}
								</span>
							)}
						</div>
						<div className={styles.detailCardSub}>
							{d.twoFaEnabled
								? 'Mỗi lần đăng nhập cần thêm mã từ ứng dụng xác thực'
								: 'Bảo vệ tài khoản bằng mã OTP từ Google Authenticator hoặc ứng dụng tương tự'}
						</div>
					</div>
					{d.twoFaEnabled === false && !d.twoFaSetup && !d.showTwoFaPwd && (
						<button
							type='button'
							className={`${styles.btnPrimary} ${styles.headerAction}`}
							onClick={d.handleStart2FASetup}
							disabled={d.twoFaSaving}
						>
							<KeySvg />
							Bật xác thực 2 lớp
						</button>
					)}
				</div>

				{d.twoFaEnabled === null ? null : d.showTwoFaPwd && !d.twoFaSetup ? (
					<form
						className={styles.pwdForm}
						onSubmit={(e) => {
							e.preventDefault();
							void d.handleBegin2FASetup();
						}}
					>
						<div className={styles.formGroup}>
							<label htmlFor={`${uid}-f2fa`} className={styles.formLabel}>
								Nhập mật khẩu để bắt đầu bật xác thực 2 lớp
							</label>
							<PasswordInput
								id={`${uid}-f2fa`}
								className={styles.formInput}
								placeholder='Mật khẩu hiện tại...'
								autoComplete='current-password'
								value={d.twoFaPwd}
								onChange={d.setTwoFaPwd}
							/>
						</div>

						{d.twoFaError && (
							<div className={styles.errorMsg}>
								<AlertSvg /> {d.twoFaError}
							</div>
						)}

						<div className={styles.pwdFooter}>
							<button
								type='button'
								className={styles.btnSecondary}
								onClick={d.handleCancel2FASetup}
								disabled={d.twoFaSaving}
							>
								Hủy
							</button>
							<button
								type='submit'
								className={styles.btnPrimary}
								disabled={d.twoFaSaving || !d.twoFaPwd}
							>
								{d.twoFaSaving ? SPINNER : <KeySvg />}
								Tiếp tục
							</button>
						</div>
					</form>
				) : d.twoFaSetup ? (
					<div className={styles.pwdForm}>
						<div style={{ display: 'flex', gap: 20, alignItems: 'flex-start', flexWrap: 'wrap' }}>
							<QRCode value={d.twoFaSetup.otpauth_uri} />
							<div style={{ flex: 1, minWidth: 220 }}>
								<div
									className={styles.formLabel}
									style={{ marginBottom: 6 }}
								>
									1. Quét mã QR bằng ứng dụng xác thực (Google Authenticator, Authy...)
								</div>
								<div
									className={styles.formLabel}
									style={{ marginBottom: 6 }}
								>
									2. Nhập mã 6 số hiện tại để xác nhận
								</div>
								<input
									type='text'
									inputMode='numeric'
									maxLength={6}
									className={styles.formInput}
									aria-label='Mã xác thực 6 số'
									placeholder='000000'
									value={d.twoFaCode}
									onChange={(e) => d.setTwoFaCode(e.target.value.replace(/\D/g, ''))}
								/>
							</div>
						</div>

						{d.twoFaError && (
							<div className={styles.errorMsg}>
								<AlertSvg /> {d.twoFaError}
							</div>
						)}

						<div className={styles.pwdFooter}>
							<button
								type='button'
								className={styles.btnSecondary}
								onClick={d.handleCancel2FASetup}
								disabled={d.twoFaSaving}
							>
								Hủy
							</button>
							<button
								type='button'
								className={styles.btnPrimary}
								onClick={() => void d.handleConfirm2FASetup()}
								disabled={d.twoFaSaving || d.twoFaCode.trim().length === 0}
							>
								{d.twoFaSaving ? SPINNER : <CheckSvg />}
								Xác nhận & bật 2FA
							</button>
						</div>
					</div>
				) : d.twoFaEnabled ? (
					<div className={styles.pwdForm}>
						{/* Mã khôi phục: dùng khi mất điện thoại — mỗi mã 1 lần */}
						{d.backupCodes ? (
							<div
								style={{
									border: '1px solid var(--tone-amber-border)',
									background: 'var(--tone-amber-bg)',
									borderRadius: 8,
									padding: 12,
								}}
							>
								<div
									className={styles.formLabel}
									style={{ color: 'var(--tone-amber-fg)', marginBottom: 8 }}
								>
									Lưu các mã khôi phục dưới đây ở nơi an toàn (in ra hoặc lưu vào trình quản lý mật khẩu).
									Mất điện thoại thì dùng 1 mã thay cho mã 6 số — mỗi mã chỉ dùng được 1 lần. Các mã{' '}
									<strong>chỉ hiển thị lần này</strong>.
								</div>
								<div
									style={{
										display: 'grid',
										gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))',
										gap: 6,
										fontFamily: 'var(--font-mono)',
										fontSize: 15,
										userSelect: 'all',
									}}
								>
									{d.backupCodes.map((c) => (
										<span key={c}>{c}</span>
									))}
								</div>
								<div className={styles.pwdFooter}>
									<button
										type='button'
										className={styles.btnSecondary}
										onClick={() => void navigator.clipboard?.writeText(d.backupCodes?.join('\n') ?? '')}
									>
										Sao chép
									</button>
									<button
										type='button'
										className={styles.btnPrimary}
										onClick={d.dismissBackupCodes}
									>
										Đã lưu, đóng lại
									</button>
								</div>
							</div>
						) : d.showRegenBackup ? (
							<>
								<div className={styles.formGroup}>
									<label
										htmlFor={`${uid}-f1`}
										className={styles.formLabel}
									>
										Nhập mật khẩu để tạo bộ mã khôi phục mới (bộ cũ sẽ mất hiệu lực)
									</label>
									<PasswordInput
										id={`${uid}-f1`}
										className={styles.formInput}
										placeholder='Mật khẩu hiện tại...'
										autoComplete='current-password'
										value={d.regenPwd}
										onChange={d.setRegenPwd}
									/>
								</div>
								<div className={styles.formGroup}>
									<label
										htmlFor={`${uid}-f4`}
										className={styles.formLabel}
									>
										Mã xác thực
									</label>
									<input
										id={`${uid}-f4`}
										type='text'
										className={styles.formInput}
										placeholder='Mã 6 số từ ứng dụng, hoặc 1 mã khôi phục'
										autoComplete='one-time-code'
										maxLength={20}
										value={d.regenCode}
										onChange={(e) => d.setRegenCode(e.target.value)}
									/>
								</div>
								{d.twoFaError && (
									<div className={styles.errorMsg}>
										<AlertSvg /> {d.twoFaError}
									</div>
								)}
								<div className={styles.pwdFooter}>
									<button
										type='button'
										className={styles.btnSecondary}
										onClick={() => {
											d.setShowRegenBackup(false);
											d.setRegenPwd('');
											d.setRegenCode('');
										}}
										disabled={d.twoFaSaving}
									>
										Hủy
									</button>
									<button
										type='button'
										className={styles.btnPrimary}
										onClick={() => void d.handleRegenerateBackupCodes()}
										disabled={d.twoFaSaving || !d.regenPwd || !d.regenCode.trim()}
									>
										Tạo mã mới
									</button>
								</div>
							</>
						) : (
							!d.showDisable2Fa && (
								<div className={styles.formLabel}>
									Còn <strong>{d.backupRemaining}</strong> mã khôi phục chưa dùng.{' '}
									<button
										type='button'
										className={styles.linkBtn}
										onClick={() => d.setShowRegenBackup(true)}
									>
										Tạo lại mã khôi phục
									</button>
								</div>
							)
						)}
						{d.backupCodes || d.showRegenBackup ? null : !d.showDisable2Fa ? (
							<div className={styles.pwdFooter}>
								<button
									type='button'
									className={styles.btnDangerOutline}
									onClick={() => d.setShowDisable2Fa(true)}
								>
									Tắt xác thực 2 lớp
								</button>
							</div>
						) : (
							<>
								<div className={styles.formGroup}>
									<label
										htmlFor={`${uid}-f2`}
										className={styles.formLabel}
									>
										Nhập mật khẩu để xác nhận
									</label>
									<PasswordInput
										id={`${uid}-f2`}
										className={styles.formInput}
										placeholder='Mật khẩu hiện tại...'
										autoComplete='current-password'
										value={d.disablePwd}
										onChange={d.setDisablePwd}
									/>
								</div>
								<div className={styles.formGroup}>
									<label
										htmlFor={`${uid}-f3`}
										className={styles.formLabel}
									>
										Mã xác thực
									</label>
									<input
										id={`${uid}-f3`}
										type='text'
										className={styles.formInput}
										placeholder='Mã 6 số từ ứng dụng, hoặc 1 mã khôi phục'
										autoComplete='one-time-code'
										maxLength={20}
										value={d.disableCode}
										onChange={(e) => d.setDisableCode(e.target.value)}
									/>
								</div>
								{d.twoFaError && (
									<div className={styles.errorMsg}>
										<AlertSvg /> {d.twoFaError}
									</div>
								)}
								<div className={styles.pwdFooter}>
									<button
										type='button'
										className={styles.btnSecondary}
										onClick={() => {
											d.setShowDisable2Fa(false);
											d.setDisablePwd('');
											d.setDisableCode('');
										}}
										disabled={d.twoFaSaving}
									>
										Hủy
									</button>
									<button
										type='button'
										className={styles.btnDangerOutline}
										onClick={() => void d.handleDisable2FA()}
										disabled={d.twoFaSaving || !d.disablePwd || !d.disableCode.trim()}
									>
										Xác nhận tắt 2FA
									</button>
								</div>
							</>
						)}
					</div>
				) : null}
			</div>

			{/* Đăng xuất mọi thiết bị */}
			<div className={styles.detailCard}>
				<div className={`${styles.detailCardHeader} ${styles.headerOnly}`}>
					<div
						className={styles.detailCardIcon}
						style={{ background: 'var(--tone-red-bg)', color: 'var(--tone-red-fg)' }}
					>
						<ShieldSvg />
					</div>
					<div className={styles.headerText}>
						<div className={styles.detailCardTitle}>Phiên đăng nhập</div>
						<div className={styles.detailCardSub}>
							Đăng xuất khỏi tất cả thiết bị đang dùng tài khoản này, kể cả thiết bị hiện tại
						</div>
					</div>
					<button
						type='button'
						className={`${styles.btnDangerOutline} ${styles.headerAction}`}
						onClick={() => void d.handleLogoutAll()}
						disabled={d.loggingOutAll}
					>
						<LogoutSvg />
						{d.loggingOutAll ? 'Đang đăng xuất...' : 'Đăng xuất mọi thiết bị'}
					</button>
				</div>
			</div>
		</>
	);
}
