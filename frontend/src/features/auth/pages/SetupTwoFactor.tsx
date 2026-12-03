import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { QRCode } from 'antd';
import { defaultPath } from '../../../app/router/authHelpers';
import AuthLayout from '../../../layouts/AuthLayout';
import { apiClient } from '../../../shared/api/axios';
import {
	getStoredUser,
	replaceAccessToken,
	updateStoredUser,
	type StoredUser,
} from '../../../shared/utils/storage';
import { logout, type TwoFaEnabled, type TwoFaSetup } from '../api/authApi';
import { AuthPasswordInput } from '../components/AuthPasswordInput';
import { userMessage } from '../../../shared/api/http';
import styles from './Login.module.css';
import { AlertSvg, KeySvg } from '@/assets/icons';

/** Chép vào bộ nhớ tạm; trang http / trình duyệt cũ không có navigator.clipboard thì dùng execCommand. */
async function copyText(text: string): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		try {
			const ta = document.createElement('textarea');
			ta.value = text;
			ta.setAttribute('readonly', '');
			ta.style.position = 'fixed';
			ta.style.opacity = '0';
			document.body.appendChild(ta);
			ta.select();
			const ok = document.execCommand('copy');
			ta.remove();
			return ok;
		} catch {
			return false;
		}
	}
}

/** Khóa bí mật chia nhóm 4 ký tự cho dễ gõ tay vào ứng dụng xác thực. */
const groupSecret = (secret: string) => secret.replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ');

// Bật xác thực 2 lớp cho tài khoản quản trị (backend permissions/twoFactorPolicy.js):
//   - còn trong hạn chuyển tiếp: được bấm "Để sau";
//   - quá hạn: server chặn mọi API khác nên chỉ còn màn này (hoặc đăng xuất).
// Dùng apiClient (tự làm mới access token khi hết hạn).
// Server bắt nhập lại mật khẩu ở cả 2 bước (khởi tạo + xác nhận): bước đầu hỏi mật
// khẩu, giữ trong state tới khi xác nhận xong. Bật 2FA thu hồi mọi phiên cũ — server
// trả access token mới cho phiên này.
export default function SetupTwoFactor() {
	const navigate = useNavigate();
	const user = getStoredUser<StoredUser>();
	const required = user?.twofa_state === 'required';
	const deadline = user?.twofa_deadline ? new Date(user.twofa_deadline) : null;

	const [password, setPassword] = useState('');
	const [setup, setSetup] = useState<TwoFaSetup | null>(null);
	const [code, setCode] = useState('');
	const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	// Nội dung vừa chép ('secret' | 'codes') — đổi nhãn nút thành "Đã chép"
	const [copied, setCopied] = useState<'secret' | 'codes' | null>(null);
	const copy = async (what: 'secret' | 'codes', text: string) => {
		if (await copyText(text)) setCopied(what);
	};

	// Mỗi lần gọi /2fa/setup sinh secret MỚI trên server — gọi theo thao tác người dùng
	// (nút "Tiếp tục"), không gọi trong effect (StrictMode chạy effect 2 lần ⇒ QR lệch).
	const handleStart = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!password) return setError('Vui lòng nhập mật khẩu hiện tại.');
		setSaving(true);
		setError(null);
		try {
			setSetup(await apiClient.post<TwoFaSetup>('/auth/2fa/setup', { password }));
		} catch (err) {
			setError(userMessage(err, 'Không khởi tạo được 2FA'));
		} finally {
			setSaving(false);
		}
	};

	const handleConfirm = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!/^\d{6}$/.test(code)) return setError('Nhập mã 6 số đang hiện trong ứng dụng xác thực');
		setSaving(true);
		setError(null);
		try {
			const data = await apiClient.post<TwoFaEnabled>('/auth/2fa/verify-setup', { code, password });
			// Server thu hồi mọi phiên (kể cả token đang dùng) rồi cấp token mới cho phiên này
			if (data.access_token) replaceAccessToken(data.access_token);
			setPassword('');
			setBackupCodes(data.backup_codes ?? []);
			updateStoredUser({ twofa_state: null, twofa_deadline: null });
		} catch (err) {
			setError(userMessage(err, 'Mã xác thực không đúng'));
		} finally {
			setSaving(false);
		}
	};

	const handleLater = () => navigate(defaultPath(), { replace: true });
	const handleLogout = async () => {
		await logout();
		navigate('/login', { replace: true });
	};

	return (
		<AuthLayout>
			<div className={styles.loginHeader}>
				<h2 className={styles.loginTitle}>
					Bật xác thực <span>2 lớp</span>
				</h2>
				<p className={styles.loginSubtitle}>
					{required
						? 'Tài khoản quản trị bắt buộc bật xác thực 2 lớp. Hệ thống tạm khóa các chức năng khác cho tới khi bạn bật xong.'
						: `Tài khoản quản trị phải bật xác thực 2 lớp${deadline ? ` trước ${deadline.toLocaleDateString('vi-VN')}` : ''}.`}
				</p>
			</div>

			<div className={styles.loginCard}>
				{error && (
					<div className={`${styles.alertBox} ${styles.alertError}`} role='alert'>
						<AlertSvg width={16} height={16} />
						<span>{error}</span>
					</div>
				)}

				{backupCodes ? (
					<div className={styles.loginForm}>
						<p className={styles.loginSubtitle} style={{ margin: 0 }}>
							Đã bật xác thực 2 lớp. Lưu các <strong>mã khôi phục</strong> dưới đây ở nơi an toàn — dùng
							khi mất điện thoại, mỗi mã 1 lần. Các mã chỉ hiển thị lần này.
						</p>
						<div
							style={{
								display: 'grid',
								gridTemplateColumns: 'repeat(2, 1fr)',
								gap: 6,
								fontFamily: 'var(--font-mono)',
								fontSize: 16,
								userSelect: 'all',
							}}
						>
							{backupCodes.map((c) => (
								<span key={c}>{c}</span>
							))}
						</div>
						<button
							type='button'
							className={styles.forgotLink}
							onClick={() => void copy('codes', backupCodes.join('\n'))}
							style={{ background: 'none', border: 'none', cursor: 'pointer', alignSelf: 'center' }}
						>
							{copied === 'codes' ? 'Đã chép mã khôi phục' : 'Sao chép mã khôi phục'}
						</button>
						<button
							type='button'
							className={styles.submitBtn}
							onClick={() => navigate(defaultPath(), { replace: true })}
						>
							Tôi đã lưu mã, tiếp tục
						</button>
					</div>
				) : !setup ? (
					<form onSubmit={handleStart} className={styles.loginForm} noValidate>
						<p className={styles.loginSubtitle} style={{ margin: 0 }}>
							Nhập lại mật khẩu để bắt đầu. Sau khi bật, các thiết bị khác đang đăng nhập sẽ bị đăng
							xuất.
						</p>
						<div className={styles.inputGroup}>
							<label htmlFor='current-password' className={styles.inputLabel}>
								Mật khẩu hiện tại <span className={styles.inputRequired}>*</span>
							</label>
							<div className={styles.inputWrapper}>
								<AuthPasswordInput
									id='current-password'
									autoComplete='current-password'
									autoFocus
									value={password}
									onChange={(e) => {
										setPassword(e.target.value);
										if (error) setError(null);
									}}
									disabled={saving}
								/>
							</div>
						</div>
						<button type='submit' className={styles.submitBtn} disabled={saving || !password}>
							{saving ? (
								<>
									<span className={styles.btnSpinner} />
									Đang xử lý...
								</>
							) : (
								'Tiếp tục'
							)}
						</button>
						<button
							type='button'
							className={styles.forgotLink}
							onClick={required ? () => void handleLogout() : handleLater}
							style={{ background: 'none', border: 'none', cursor: 'pointer', alignSelf: 'center' }}
						>
							{required ? 'Đăng xuất' : 'Để sau'}
						</button>
					</form>
				) : (
					<form onSubmit={handleConfirm} className={styles.loginForm} noValidate>
						<p className={styles.loginSubtitle} style={{ margin: 0 }}>
							1. Quét mã QR bằng ứng dụng xác thực (Google Authenticator, Microsoft Authenticator, Authy...).
							<br />
							2. Nhập mã 6 số đang hiện trong ứng dụng.
						</p>
						<div
							style={{ display: 'flex', justifyContent: 'center' }}
							role='img'
							aria-label={setup ? 'Mã QR để thêm tài khoản vào ứng dụng xác thực' : 'Đang tạo mã QR'}
						>
							{setup ? <QRCode value={setup.otpauth_uri} /> : <span className={styles.btnSpinner} />}
						</div>
						{setup && (
							// Đang mở trên chính điện thoại thì không quét được QR: mở thẳng ứng dụng xác thực
							// qua liên kết otpauth, hoặc nhập khóa thủ công
							<div className={styles.loginSubtitle} style={{ margin: 0, textAlign: 'center' }}>
								Đang dùng chính điện thoại này?{' '}
								<a href={setup.otpauth_uri}>Mở bằng ứng dụng xác thực</a>, hoặc nhập khóa thủ công:
								<div
									style={{
										marginTop: 6,
										fontFamily: 'var(--font-mono)',
										fontSize: 15,
										letterSpacing: '0.04em',
										userSelect: 'all',
										overflowWrap: 'anywhere',
										color: 'var(--color-gray-900)',
									}}
								>
									{groupSecret(setup.secret)}
								</div>
								<button
									type='button'
									className={styles.forgotLink}
									onClick={() => void copy('secret', setup.secret.replace(/\s+/g, ''))}
									style={{ background: 'none', border: 'none', cursor: 'pointer' }}
								>
									{copied === 'secret' ? 'Đã chép khóa' : 'Sao chép khóa'}
								</button>
							</div>
						)}
						<div className={styles.inputGroup}>
							<label htmlFor='code' className={styles.inputLabel}>
								Mã xác thực <span className={styles.inputRequired}>*</span>
							</label>
							<div className={styles.inputWrapper}>
								<span className={styles.inputIcon}>
									<KeySvg width={16} height={16} />
								</span>
								<input
									id='code'
									className={styles.inputField}
									inputMode='numeric'
									maxLength={6}
									placeholder='000000'
									autoComplete='one-time-code'
									value={code}
									onChange={(e) => {
										setCode(e.target.value.replace(/\D/g, ''));
										if (error) setError(null);
									}}
									disabled={saving || !setup}
								/>
							</div>
						</div>
						<button type='submit' className={styles.submitBtn} disabled={saving || !setup}>
							{saving ? (
								<>
									<span className={styles.btnSpinner} />
									Đang xác nhận...
								</>
							) : (
								'Xác nhận và bật 2FA'
							)}
						</button>
						<button
							type='button'
							className={styles.forgotLink}
							onClick={required ? () => void handleLogout() : handleLater}
							style={{ background: 'none', border: 'none', cursor: 'pointer', alignSelf: 'center' }}
						>
							{required ? 'Đăng xuất' : 'Để sau'}
						</button>
					</form>
				)}
			</div>
		</AuthLayout>
	);
}
