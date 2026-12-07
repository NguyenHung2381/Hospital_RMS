import { useEffect, useState, useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AlertSvg, ChevLSvg } from '@/assets/icons';
import { DatePicker } from '@/shared/components';
import PublicLayout from '../../../layouts/PublicLayout';
import { GENDER_OPTIONS } from '../../../shared/utils/gender';
import { qualificationOptions } from '@/shared/utils/qualification';
import {
	getPublicSeminar,
	lookupSeminarStaff,
	lookupSeminarTicket,
	registerSeminar,
	type PublicSeminar,
	type SeminarStaff,
} from '../api/publicApi';
import { FormSection, SubGroup } from '../components/FormSection';
import { HOSPITAL, SourcePicker, type Source } from '../components/SourcePicker';
import { useCaptcha } from '../hooks/useCaptcha';
import { seminarWhen } from '../utils/seminarWhen';
import { PUBLIC_FIELD } from '../utils/fieldClasses';
import { allowedOptions } from '@/shared/formConfig/allowedOptions';
import { CfgField } from '@/shared/formConfig/CfgField';
import { CustomFields } from '@/shared/formConfig/CustomFields';
import type { CustomValues } from '@/shared/formConfig/types';
import { useFormConfig } from '@/shared/formConfig/useFormConfig';
import styles from './PublicPortal.module.css';

// Tra lại vé: nội viện như lúc đăng ký (họ tên + mã NV), ngoại viện họ tên + ngày sinh
const LOOKUP_HINTS = {
	internal: 'Nhập họ tên và mã nhân viên',
	external: 'Nhập họ tên và ngày sinh đã khai khi đăng ký',
} as const;

const EMPTY_FORM = {
	title_prefix: '',
	full_name: '',
	staff_number: '',
	dob: '',
	gender: '',
	phone: '',
	email: '',
	source: '' as '' | 'internal' | 'external',
	organization: '',
	department_raw: '',
	qualification_raw: '',
	website: '', // honeypot
};

// Trang mở ra khi quét QR đăng ký hội nghị (QR do ban tổ chức tải ở trang chi tiết hội
// nghị, gắn vào văn bản). Đăng ký xong chuyển sang trang vé — trang vé tự lưu ảnh QR cá
// nhân về máy. Mất / chưa lưu được ảnh QR thì quét lại QR này → "Xem lại mã QR đã đăng
// ký" → họ tên + ngày sinh ⇒ mở lại trang vé (backend seminarPublicService.lookupTicket).
const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

export default function SeminarRegisterPublic() {
	const { token = '' } = useParams();
	const navigate = useNavigate();
	const captcha = useCaptcha();
	// Tra nhân viên (họ tên + mã NV) cũng phải qua bước xác nhận — mã chỉ dùng 1 lần nên tách riêng
	// với mã của nút Đăng ký
	const staffCaptcha = useCaptcha();
	const [seminar, setSeminar] = useState<PublicSeminar | null>(null);
	const [loadError, setLoadError] = useState('');
	const [form, setForm] = useState(EMPTY_FORM);
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState('');
	// Nhân viên nội viện tìm thấy theo họ tên + mã NV (null = chưa tra / không khớp)
	const [staff, setStaff] = useState<SeminarStaff | null>(null);
	const [lookingUp, setLookingUp] = useState(false);
	// Lỗi tra nhân viên hiện ngay dưới nút "Lấy thông tin" (lỗi chung cuộn lên đầu trang, dễ bị lỡ)
	const [lookupError, setLookupError] = useState('');
	// Nhãn / bắt buộc / trường tùy chỉnh theo Cấu hình form
	const cfg = useFormConfig('seminar_participant', 'public');
	const [custom, setCustomState] = useState<CustomValues>({});
	const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
	// 'lookup': xem lại mã QR đã đăng ký bằng họ tên + ngày sinh
	const [mode, setMode] = useState<'register' | 'lookup'>('register');
	const [lookupForm, setLookupForm] = useState({
		source: '' as Source | '',
		full_name: '',
		staff_number: '',
		dob: '',
	});
	const setCustom = (next: CustomValues) => {
		setCustomState(next);
		setFieldErrors((errs) => {
			const n = { ...errs };
			Object.keys(next).forEach((k) => next[k] !== custom[k] && delete n[k]);
			return n;
		});
	};

	useEffect(() => {
		getPublicSeminar(token)
			.then(setSeminar)
			.catch((e) => setLoadError(e instanceof Error ? e.message : 'Không tải được thông tin hội nghị'));
	}, [token]);

	// Lỗi không gắn được vào ô nào (gửi thất bại, chống bot…) thì cuộn lên đầu để thấy thông báo;
	// lỗi của một ô thì focus thẳng ô đó (fail bên dưới) nên không cuộn lên
	const focusedFieldRef = useRef(false);
	useEffect(() => {
		if (!error) return;
		if (focusedFieldRef.current) {
			focusedFieldRef.current = false;
			return;
		}
		window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
	}, [error]);

	/** Báo lỗi tại ô: tô đỏ + focus ô, đồng thời giữ dòng tóm tắt ở đầu form. */
	const fail = (key: string, msg: string) => {
		setFieldErrors((errs) => ({ ...errs, [key]: msg }));
		const id =
			key === 'full_name' && form.source === 'internal'
				? 's-staff-name'
				: key === 'staff_number'
					? 's-staff-number'
					: `s-${key}`;
		const el = document.getElementById(id);
		if (el) {
			focusedFieldRef.current = true;
			el.focus({ preventScroll: true });
			el.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
		}
		setError(msg);
	};

	const set = (field: keyof typeof EMPTY_FORM) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
		setForm((f) => ({ ...f, [field]: e.target.value }));
		setFieldErrors((errs) => (errs[field] ? { ...errs, [field]: '' } : errs));
	};

	const setSource = (source: Source) => {
		setError('');
		setForm((f) => ({ ...f, source }));
	};

	// Đổi họ tên / mã NV thì kết quả tra cũ không còn đúng
	const setStaffField = (field: 'full_name' | 'staff_number') => (e: React.ChangeEvent<HTMLInputElement>) => {
		// Đã tra xong (mã xác nhận đã dùng) mà sửa lại ⇒ lấy mã mới cho lần tra sau
		if (staff) staffCaptcha.reload();
		setStaff(null);
		setLookupError('');
		set(field)(e);
	};

	// fromButton: bấm "Lấy thông tin" (rời ô nhập thì chỉ tra khi đã xác nhận xong, không báo lỗi)
	const lookup = async (fromButton = false) => {
		if (staff || lookingUp) return;
		if (!form.full_name.trim() || !form.staff_number.trim()) {
			if (fromButton) {
				const key = !form.full_name.trim() ? 'full_name' : 'staff_number';
				setFieldErrors((errs) => ({
					...errs,
					[key]: key === 'full_name' ? 'Vui lòng nhập họ tên' : 'Vui lòng nhập mã nhân viên',
				}));
				document.getElementById(key === 'full_name' ? 's-staff-name' : 's-staff-number')?.focus();
			}
			return;
		}
		if (!staffCaptcha.payload) {
			if (fromButton) setLookupError('Vui lòng tích ô xác nhận bên dưới trước khi lấy thông tin.');
			return;
		}
		setLookupError('');
		setLookingUp(true);
		try {
			setStaff(
				await lookupSeminarStaff(token, {
					full_name: form.full_name.trim(),
					staff_number: form.staff_number.trim(),
					...staffCaptcha.payload,
				}),
			);
		} catch (err) {
			setLookupError(err instanceof Error ? err.message : 'Không tra cứu được thông tin nhân viên');
			staffCaptcha.reload(); // mã xác nhận chỉ dùng 1 lần
		} finally {
			setLookingUp(false);
		}
	};

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		setError('');
		if (!form.source) return setError('Vui lòng chọn nội viện / ngoại viện');
		if (!form.full_name.trim()) return fail('full_name', 'Vui lòng nhập họ tên');
		if (form.source === 'internal') {
			if (!form.staff_number.trim()) return fail('staff_number', 'Vui lòng nhập mã nhân viên');
			if (!staff) return fail('staff_number', 'Vui lòng bấm "Lấy thông tin" để xác nhận nhân viên');
		}
		// Bắt buộc / ràng buộc theo Cấu hình form — nội viện chỉ có họ tên + mã NV
		const values: Record<string, string> =
			form.source === 'internal'
				? { source: form.source, full_name: form.full_name, staff_number: form.staff_number }
				: Object.fromEntries(Object.entries(form).filter(([k]) => k !== 'website' && k !== 'staff_number'));
		const cfgErrs = cfg.validate(values, custom, { mode: 'create' });
		setFieldErrors(cfgErrs);
		const firstCfgKey = Object.keys(cfgErrs).find((k) => cfgErrs[k]);
		if (firstCfgKey) return fail(firstCfgKey, cfgErrs[firstCfgKey]);
		if (!captcha.payload) return setError('Vui lòng hoàn tất bước xác nhận');

		setSubmitting(true);
		try {
			// Nội viện chỉ gửi họ tên + mã NV — backend tự lấy phần còn lại từ hồ sơ nhân sự
			const { full_name, staff_number, website, ...rest } = form;
			const res = await registerSeminar(token, {
				full_name,
				website,
				...(form.source === 'internal' ? { staff_number } : rest),
				source: form.source,
				custom,
				...captcha.payload,
			});
			// Nội viện + ngoại viện: sang trang vé hiện QR ngay (tự lưu ảnh QR 1 lần)
			navigate(`/hoi-nghi/ve/${res.ticket_code}`, { state: { justRegistered: true } });
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Đăng ký thất bại, vui lòng thử lại');
		} finally {
			captcha.reload(); // mã xác nhận chỉ dùng 1 lần
			setSubmitting(false);
		}
	};

	const switchMode = (next: 'register' | 'lookup') => {
		setError('');
		setMode(next);
		// Đã chọn đối tượng / gõ họ tên ở form đăng ký thì mang sang form tra vé
		if (next === 'lookup')
			setLookupForm((f) => ({
				...f,
				source: f.source || form.source,
				full_name: f.full_name || form.full_name,
				staff_number: f.staff_number || form.staff_number,
			}));
		window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
	};

	const handleLookup = async (e: React.FormEvent) => {
		e.preventDefault();
		setError('');
		const { source } = lookupForm;
		if (!source) return setError('Vui lòng chọn nội viện / ngoại viện');
		if (!lookupForm.full_name.trim()) return setError('Vui lòng nhập họ tên');
		if (source === 'internal' && !lookupForm.staff_number.trim()) return setError('Vui lòng nhập mã nhân viên');
		if (source === 'external' && !lookupForm.dob) return setError('Vui lòng chọn ngày sinh');
		if (!captcha.payload) return setError('Vui lòng hoàn tất bước xác nhận');
		setSubmitting(true);
		try {
			const res = await lookupSeminarTicket(token, {
				source,
				full_name: lookupForm.full_name.trim(),
				...(source === 'internal' ? { staff_number: lookupForm.staff_number.trim() } : { dob: lookupForm.dob }),
				...captcha.payload,
			});
			// Trang vé tự lưu lại ảnh QR như lúc vừa đăng ký
			navigate(`/hoi-nghi/ve/${res.ticket_code}`, { state: { recovered: true } });
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Không tra cứu được, vui lòng thử lại');
		} finally {
			captcha.reload(); // mã xác nhận chỉ dùng 1 lần
			setSubmitting(false);
		}
	};

	if (loadError || !seminar) {
		return (
			<PublicLayout
				bare
				title='Đăng ký tham dự hội nghị'
			>
				{loadError ? (
					<div
					className={`${styles.alertBox} ${styles.alertError}`}
					role='alert'
				>
						<AlertSvg /> {loadError}
					</div>
				) : (
					<div className={styles.emptyNotice}>Đang tải thông tin hội nghị...</div>
				)}
			</PublicLayout>
		);
	}

	return (
		<PublicLayout
			plain
			bare
			title='Đăng ký tham dự hội nghị'
		>
			<div className={styles.section}>
				<div className={styles.sectionBody}>
					<div className={styles.courseName}>{seminar.title}</div>
					<div className={styles.courseMeta}>
						Thời gian: {seminarWhen(seminar)}
						{seminar.location ? ` · Địa điểm: ${seminar.location}` : ''}
					</div>
					{seminar.grants_cme && (
						<div className={styles.courseMeta}>
							Có cấp chứng nhận CME{seminar.cme_default_credits ? ` (${seminar.cme_default_credits} tín chỉ)` : ''} —
							yêu cầu điểm danh bằng mã QR cá nhân và làm bài kiểm tra cuối buổi.
						</div>
					)}
				</div>
			</div>

			{mode === 'register' && (
				<div className={`${styles.section} ${styles.ticketLookupCard}`}>
					<span>Đã đăng ký nhưng mất hoặc chưa lưu được mã QR?</span>
					<button
						type='button'
						className={styles.ticketLookupBtn}
						onClick={() => switchMode('lookup')}
					>
						Xem lại mã QR đã đăng ký
					</button>
				</div>
			)}

			{mode === 'lookup' ? (
				<>
					{error && (
						<div
							className={`${styles.alertBox} ${styles.alertError}`}
							role='alert'
						>
							<AlertSvg /> {error}
						</div>
					)}
					<form
						onSubmit={handleLookup}
						noValidate
					>
						<FormSection
							step={1}
							title='Xem lại mã QR đã đăng ký'
							description='Chọn đối tượng như lúc đăng ký.'
						>
							<SourcePicker
								value={lookupForm.source}
								onChange={(source) => {
									setError('');
									setLookupForm((f) => ({ ...f, source }));
								}}
								hint={(v) => LOOKUP_HINTS[v]}
							/>
						</FormSection>
						{lookupForm.source && (
							<FormSection
								step={2}
								title={lookupForm.source === 'internal' ? 'Thông tin nhân viên' : 'Thông tin người tham dự'}
								description={
									lookupForm.source === 'internal'
										? 'Họ tên và mã nhân viên như lúc đăng ký.'
										: 'Họ tên và ngày sinh đã khai khi đăng ký.'
								}
							>
								<div className={styles.formGrid}>
									<div className={styles.formGroup}>
										<label
											className={styles.label}
											htmlFor='l-full_name'
										>
											Họ và tên <span className={styles.required}>*</span>
										</label>
										<input
											id='l-full_name'
											className={styles.input}
											value={lookupForm.full_name}
											onChange={(e) => setLookupForm((f) => ({ ...f, full_name: e.target.value }))}
											placeholder='VD: Nguyễn Văn An'
											autoComplete='name'
											required
										/>
									</div>
									{lookupForm.source === 'internal' ? (
										<div className={styles.formGroup}>
											<label
												className={styles.label}
												htmlFor='l-staff_number'
											>
												Mã nhân viên <span className={styles.required}>*</span>
											</label>
											<input
												id='l-staff_number'
												className={styles.input}
												inputMode='numeric'
												value={lookupForm.staff_number}
												onChange={(e) => setLookupForm((f) => ({ ...f, staff_number: e.target.value }))}
												placeholder='VD: 1234'
												required
											/>
										</div>
									) : (
										<div className={styles.formGroup}>
											<label
												className={styles.label}
												htmlFor='l-dob'
											>
												Ngày sinh <span className={styles.required}>*</span>
											</label>
											<DatePicker
												id='l-dob'
												value={lookupForm.dob}
												max={new Date().toISOString().slice(0, 10)}
												onChange={(v) => setLookupForm((f) => ({ ...f, dob: v }))}
											/>
										</div>
									)}
								</div>
							</FormSection>
						)}
						{lookupForm.source && (
							<div className={styles.formFooter}>
								{captcha.field}
								<button
									type='submit'
									className={styles.submitBtn}
									disabled={submitting}
								>
									{submitting ? 'Đang tìm...' : 'Xem mã QR'}
								</button>
							</div>
						)}
					</form>
					<button
						type='button'
						className={styles.ticketLookupBack}
						onClick={() => switchMode('register')}
					>
						<span className='icon-label'>
							<ChevLSvg aria-hidden='true' />
							Quay lại đăng ký
						</span>
					</button>
				</>
			) : !seminar.registration_open ? (
				<div
					className={`${styles.alertBox} ${styles.alertError}`}
					role='alert'
				>
					<AlertSvg /> Hội nghị đã kết thúc, không nhận đăng ký.
				</div>
			) : (
				<>
					{error && (
						<div
					className={`${styles.alertBox} ${styles.alertError}`}
					role='alert'
				>
							<AlertSvg /> {error}
						</div>
					)}
					<form
						onSubmit={handleSubmit}
						noValidate
					>
						<div
							className={styles.hp}
							aria-hidden='true'
						>
							<label htmlFor='website'>Website</label>
							<input
								id='website'
								name='website'
								type='text'
								tabIndex={-1}
								autoComplete='off'
								value={form.website}
								onChange={set('website')}
							/>
						</div>

						<FormSection
							step={1}
							title='Đối tượng tham dự'
						>
							<SourcePicker
								value={form.source}
								onChange={setSource}
							/>
						</FormSection>

						{form.source === 'internal' && (
							<FormSection
								step={2}
								title='Thông tin nhân viên'
								description='Nhập họ tên và mã nhân viên, hệ thống tự lấy thông tin còn lại từ hồ sơ nhân sự.'
							>
								<div className={styles.formGrid}>
									<CfgField
										cfg={cfg}
										name='full_name'
										htmlFor='s-staff-name'
										label='Họ và tên'
										required
										error={fieldErrors.full_name}
										classes={PUBLIC_FIELD}
									>
										<input
											id='s-staff-name'
											className={styles.input}
											value={form.full_name}
											onChange={setStaffField('full_name')}
											onBlur={() => void lookup()}
											placeholder='VD: Nguyễn Văn An'
											autoComplete='name'
											required
										/>
									</CfgField>
									<CfgField
										cfg={cfg}
										name='staff_number'
										htmlFor='s-staff-number'
										label='Mã nhân viên'
										required
										error={fieldErrors.staff_number}
										classes={PUBLIC_FIELD}
									>
										<div className={styles.searchRow}>
											<input
												id='s-staff-number'
												className={styles.input}
												inputMode='numeric'
												value={form.staff_number}
												onChange={setStaffField('staff_number')}
												onBlur={() => void lookup()}
												placeholder='VD: 1234'
												required
											/>
											<button
												type='button'
												className={styles.searchBtn}
												onClick={() => void lookup(true)}
												disabled={lookingUp || !!staff}
											>
												{lookingUp ? 'Đang tìm...' : 'Lấy thông tin'}
											</button>
										</div>
									</CfgField>
								</div>
								{lookupError && (
									<div
										className={`${styles.alertBox} ${styles.alertError}`}
										role='alert'
									>
										<AlertSvg /> {lookupError}
									</div>
								)}
								{!staff && staffCaptcha.field}
								{staff && (
									<div
					className={`${styles.alertBox} ${styles.alertSuccess}`}
					role='status'
				>
										<div>
											<strong>
												{staff.title_prefix ? `${staff.title_prefix}. ` : ''}
												{staff.full_name}
											</strong>
											<div>
												{[staff.department_name, staff.qualification, HOSPITAL].filter(Boolean).join(' · ')}
											</div>
										</div>
									</div>
								)}
							</FormSection>
						)}

						{form.source === 'external' && (
							<FormSection
								step={2}
								title='Thông tin người tham dự'
								description='Thông tin dùng để điểm danh và lập danh sách cấp chứng nhận CME — vui lòng nhập chính xác.'
							>
								<SubGroup title='Thông tin cá nhân'>
									<div className={styles.formGrid}>
										<CfgField
											cfg={cfg}
											name='title_prefix'
											htmlFor='s-title_prefix'
											label='Học hàm / học vị'
											error={fieldErrors.title_prefix}
											classes={PUBLIC_FIELD}
										>
											<input
												id='s-title_prefix'
												className={styles.input}
												value={form.title_prefix}
												onChange={set('title_prefix')}
												placeholder='VD: BS., ThS., TS.'
												maxLength={10}
											/>
										</CfgField>
										<CfgField
											cfg={cfg}
											name='full_name'
											htmlFor='s-full_name'
											label='Họ và tên'
											required
											error={fieldErrors.full_name}
											classes={PUBLIC_FIELD}
										>
											<input
												id='s-full_name'
												className={styles.input}
												value={form.full_name}
												onChange={set('full_name')}
												placeholder='VD: Nguyễn Văn An'
												autoComplete='name'
												required
											/>
										</CfgField>
										<CfgField
											cfg={cfg}
											name='dob'
											htmlFor='s-dob'
											label='Ngày sinh'
											error={fieldErrors.dob}
											classes={PUBLIC_FIELD}
										>
											<DatePicker
												id='s-dob'
												value={form.dob}
												hasError={!!fieldErrors.dob}
												max={new Date().toISOString().slice(0, 10)}
												onChange={(v) => setForm((f) => ({ ...f, dob: v }))}
											/>
										</CfgField>
										<CfgField
											cfg={cfg}
											name='gender'
											htmlFor='s-gender'
											label='Giới tính'
											error={fieldErrors.gender}
											classes={PUBLIC_FIELD}
										>
											<select
												id='s-gender'
												className={styles.select}
												value={form.gender}
												onChange={set('gender')}
											>
												<option value=''>-- Chọn --</option>
												{allowedOptions(cfg, 'gender', GENDER_OPTIONS).map((o) => (
													<option
														key={o.value}
														value={o.value}
													>
														{o.label}
													</option>
												))}
											</select>
										</CfgField>
										<CfgField
											cfg={cfg}
											name='phone'
											htmlFor='s-phone'
											label='Số điện thoại'
											required
											error={fieldErrors.phone}
											classes={PUBLIC_FIELD}
										>
											<input
												id='s-phone'
												className={styles.input}
												type='tel'
												value={form.phone}
												onChange={set('phone')}
												placeholder='VD: 0912345678'
												autoComplete='tel'
												required
											/>
										</CfgField>
										<CfgField
											cfg={cfg}
											name='email'
											htmlFor='s-email'
											label='Email'
											error={fieldErrors.email}
											classes={PUBLIC_FIELD}
										>
											<input
												id='s-email'
												type='email'
												className={styles.input}
												value={form.email}
												onChange={set('email')}
												placeholder='email@example.com'
												autoComplete='email'
											/>
										</CfgField>
									</div>
								</SubGroup>

								<SubGroup title='Công tác'>
									<div className={styles.formGrid}>
										<CfgField
											cfg={cfg}
											name='organization'
											htmlFor='s-organization'
											label='Đơn vị công tác'
											required
											error={fieldErrors.organization}
											classes={PUBLIC_FIELD}
										>
											<input
												id='s-organization'
												className={styles.input}
												value={form.organization}
												onChange={set('organization')}
												placeholder='Bệnh viện / cơ sở y tế'
											/>
										</CfgField>
										<CfgField
											cfg={cfg}
											name='department_raw'
											htmlFor='s-department_raw'
											label='Khoa / phòng'
											error={fieldErrors.department_raw}
											classes={PUBLIC_FIELD}
										>
											<input
												id='s-department_raw'
												className={styles.input}
												value={form.department_raw}
												onChange={set('department_raw')}
											/>
										</CfgField>
										<CfgField
											cfg={cfg}
											name='qualification_raw'
											htmlFor='s-qualification_raw'
											label='Trình độ chuyên môn'
											error={fieldErrors.qualification_raw}
											classes={PUBLIC_FIELD}
										>
											<select
												id='s-qualification_raw'
												className={styles.select}
												value={form.qualification_raw}
												onChange={set('qualification_raw')}
												aria-invalid={fieldErrors.qualification_raw ? true : undefined}
											>
												<option value=''>-- Chọn --</option>
												{qualificationOptions(form.qualification_raw).map((q) => (
													<option
														key={q}
														value={q}
													>
														{q}
													</option>
												))}
											</select>
										</CfgField>
									</div>
								</SubGroup>
							</FormSection>
						)}

						{form.source && cfg.custom.length > 0 && (
							<FormSection
								step={3}
								title='Thông tin bổ sung'
							>
								<div className={styles.formGrid}>
									<CustomFields
										cfg={cfg}
										value={custom}
										onChange={setCustom}
										errors={fieldErrors}
										title={null}
										inputClassName={styles.input}
										classes={PUBLIC_FIELD}
									/>
								</div>
							</FormSection>
						)}

						{form.source && (
							<div className={styles.formFooter}>
								{/* Nội viện: ô xác nhận "Lấy thông tin" đang hiện thì chưa hiện ô thứ 2 — tra xong mới tới bước nộp */}
								{(form.source !== 'internal' || staff) && captcha.field}
								<button
									type='submit'
									className={styles.submitBtn}
									disabled={submitting}
								>
									{submitting ? 'Đang gửi...' : 'Đăng ký tham dự'}
								</button>
							</div>
						)}
					</form>
				</>
			)}
		</PublicLayout>
	);
}
