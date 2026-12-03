import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import AuthLayout from '../../../layouts/AuthLayout';
import { checkPassword, PASSWORD_HINT } from '../../../shared/utils/password';
import { forgotPasswordApi, resetPasswordApi } from '../api/authApi';
import { useCaptcha } from '../../public/hooks/useCaptcha';
import { userMessage } from '../../../shared/api/http';
import styles from './Login.module.css';
import { AuthPasswordInput } from '../components/AuthPasswordInput';
import { AlertSvg } from '@/assets/icons';

// Bước 1: nhập tên đăng nhập hoặc email → server gửi OTP tới email của tài khoản.
// Bước 2: nhập OTP + mật khẩu mới.
// Cả 2 bước (và "Gửi lại mã") bắt buộc ô chống bot như cổng công khai — mỗi mã chỉ dùng
// 1 lần nên lấy mã mới sau mỗi lần gửi (thành công hay lỗi).
export default function ForgotPassword() {
	const navigate = useNavigate();
	// Link trong email (?u=tên đăng nhập) đi thẳng tới bước nhập OTP
	const linkedUser = useSearchParams()[0].get('u') ?? '';
	const [step, setStep] = useState<1 | 2>(linkedUser ? 2 : 1);
	const [username, setUsername] = useState(linkedUser);
	const [code, setCode] = useState('');
	const [pwd, setPwd] = useState('');
	const [confirm, setConfirm] = useState('');
	const [info, setInfo] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	// "Gửi lại mã" chờ 60 giây như cổng công khai — bấm dồn sẽ dính giới hạn của máy chủ
	const [resendAt, setResendAt] = useState(0);
	const [now, setNow] = useState(() => Date.now());
	const cooldown = Math.max(0, Math.ceil((resendAt - now) / 1000));
	useEffect(() => {
		if (resendAt <= Date.now()) return;
		const t = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(t);
	}, [resendAt]);
	const captcha = useCaptcha();
	const CAPTCHA_REQUIRED = 'Vui lòng tích ô xác nhận "Tôi không phải người máy" trước khi gửi.';

	const run = async (fn: () => Promise<void>) => {
		setError(null);
		setBusy(true);
		try {
			await fn();
		} catch (err) {
			setError(userMessage(err, 'Có lỗi xảy ra, vui lòng thử lại.'));
		} finally {
			setBusy(false);
		}
	};

	const sendOtp = (e?: React.FormEvent) => {
		e?.preventDefault();
		if (!username.trim()) return setError('Vui lòng nhập tên đăng nhập hoặc email.');
		const proof = captcha.payload;
		if (!proof) return setError(CAPTCHA_REQUIRED);
		void run(async () => {
			try {
				const msg = await forgotPasswordApi(username.trim(), proof);
				setInfo(step === 2 ? `Đã gửi lại mã. ${msg}` : msg);
				setStep(2);
				setNow(Date.now());
				setResendAt(Date.now() + 60_000);
			} finally {
				captcha.reload();
			}
		});
	};

	const submitReset = (e: React.FormEvent) => {
		e.preventDefault();
		if (!/^\d{6}$/.test(code)) return setError('Mã OTP gồm 6 chữ số.');
		const policyError = checkPassword(pwd, username.trim());
		if (policyError) return setError(policyError);
		if (pwd !== confirm) return setError('Mật khẩu xác nhận không khớp.');
		const proof = captcha.payload;
		if (!proof) return setError(CAPTCHA_REQUIRED);
		void run(async () => {
			try {
				await resetPasswordApi(username.trim(), code, pwd, proof);
			} catch (err) {
				captcha.reload();
				throw err;
			}
			navigate('/login', {
				replace: true,
				state: { notice: 'Đã đặt lại mật khẩu. Đăng nhập bằng mật khẩu mới.' },
			});
		});
	};

	const input = (
		id: string,
		label: string,
		value: string,
		set: (v: string) => void,
		{ password, ...extra }: React.InputHTMLAttributes<HTMLInputElement> & { password?: boolean } = {},
	) => {
		const common = {
			id,
			value,
			onChange: (e: React.ChangeEvent<HTMLInputElement>) => { set(e.target.value); setError(null); },
			disabled: busy,
			...extra,
		};
		return (
			<div className={styles.inputGroup}>
				<label htmlFor={id} className={styles.inputLabel}>{label}</label>
				<div className={styles.inputWrapper}>
					{password ? (
						<AuthPasswordInput {...common} />
					) : (
						<input className={styles.inputField} {...common} />
					)}
				</div>
			</div>
		);
	};

	return (
		<AuthLayout>
			<div className={styles.loginHeader}>
				<h2 className={styles.loginTitle}>Quên <span>mật khẩu</span></h2>
				<p className={styles.loginSubtitle}>
					{step === 1
						? 'Nhập tên đăng nhập hoặc email, mã OTP sẽ được gửi tới email của tài khoản.'
						: 'Nhập mã OTP trong email và đặt mật khẩu mới.'}
				</p>
			</div>
			<div className={styles.loginCard}>
				{error && (
					<div className={`${styles.alertBox} ${styles.alertError}`} role='alert'>
						<AlertSvg width={16} height={16} />
						<span>{error}</span>
					</div>
				)}
				{step === 2 && (
					<p className={styles.loginSubtitle}>
						Tài khoản: <strong>{username.trim()}</strong>{' '}
						<button
							type='button'
							className={styles.linkButton}
							disabled={busy}
							onClick={() => {
								setStep(1);
								setCode('');
								setInfo(null);
								setError(null);
								setResendAt(0);
							}}
						>
							Đổi tài khoản
						</button>
					</p>
				)}
				{step === 2 && info && (
					<p
						className={styles.loginSubtitle}
						role='status'
					>
						{info}
					</p>
				)}
				<form onSubmit={step === 1 ? sendOtp : submitReset} className={styles.loginForm} noValidate>
					{step === 1 ? (
						input('username', 'Tên đăng nhập hoặc email', username, setUsername, { autoFocus: true, autoComplete: 'username', placeholder: 'Email hoặc tài khoản' })
					) : (
						<>
							{input('otp', 'Mã OTP (6 số)', code, setCode, { inputMode: 'numeric', maxLength: 6, autoComplete: 'one-time-code', autoFocus: true })}
							{input('pwd', 'Mật khẩu mới', pwd, setPwd, { password: true, autoComplete: 'new-password', 'aria-describedby': 'pwd-hint' })}
							{input('confirm', 'Nhập lại mật khẩu mới', confirm, setConfirm, { password: true, autoComplete: 'new-password' })}
							<p
								id='pwd-hint'
								className={styles.loginSubtitle}
								style={{ margin: 0 }}
							>
								{PASSWORD_HINT}; không chứa tên đăng nhập.
							</p>
						</>
					)}
					{captcha.field}
					<button type='submit' className={styles.submitBtn} disabled={busy}>
						{busy ? 'Đang xử lý...' : step === 1 ? 'Gửi mã OTP' : 'Đặt lại mật khẩu'}
					</button>
					{step === 2 && (
						<button
							type='button'
							className={styles.linkButton}
							disabled={busy || cooldown > 0}
							onClick={() => sendOtp()}
						>
							{cooldown > 0 ? `Gửi lại mã sau ${cooldown} giây` : 'Gửi lại mã'}
						</button>
					)}
					<Link to='/login' className={styles.forgotLink} style={{ alignSelf: 'center' }}>
						Quay lại đăng nhập
					</Link>
				</form>
			</div>
		</AuthLayout>
	);
}
