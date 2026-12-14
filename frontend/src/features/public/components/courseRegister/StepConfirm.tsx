import type { ReactNode } from 'react';
import { ShieldSvg } from '@/assets/icons';
import type { RegistrationConsentText } from '../../api/publicApi';
import type { RegForm } from '../../utils/courseRegisterFields';
import { PrivacyNotice } from '../PrivacyNotice';
import s from '../../pages/CourseRegisterPublic.module.css';

interface Props {
	form: RegForm;
	/** Ô captcha trước khi gửi đăng ký */
	captchaField: ReactNode;
	/** Nguyên văn câu cam kết từ máy chủ (null = chưa tải được nội quy) */
	consent: RegistrationConsentText | null;
	onChange: (patch: Partial<Pick<RegForm, 'declared_true' | 'data_consent' | 'sensitive_consent'>>) => void;
	errors: Record<string, string | undefined>;
	/** Bản khai có dữ liệu nhạy cảm (Dân tộc — đã gõ hoặc máy chủ sẽ tự điền từ hồ sơ) ⇒ hỏi đồng ý riêng */
	sensitiveAsked?: boolean;
}

// Mục cuối của trang: 2 cam kết (thông tin đúng sự thật, đồng ý xử lý dữ liệu cá nhân — kèm Thông
// báo xử lý dữ liệu để đọc trước), đồng ý riêng cho dữ liệu nhạy cảm (chỉ khi bản khai có Dân tộc,
// không bắt buộc), captcha. Câu cam kết lấy nguyên văn từ máy chủ — đúng câu sẽ lưu vào bản ghi
// xác nhận điện tử. Không còn xác minh email / gõ lại họ tên để ký (bỏ 2026-12): người học ký tay
// đơn giấy nộp ngày khai giảng.
export function StepConfirm({ form, captchaField, consent, onChange, errors, sensitiveAsked = false }: Props) {
	return (
		<>
			<Agree
				id='f-declared_true'
				checked={form.declared_true}
				onChange={(v) => onChange({ declared_true: v })}
				text={consent?.commitments.declared ?? 'Tôi cam đoan các thông tin đã khai là đúng sự thật.'}
				error={errors.declared_true}
			/>
			<Agree
				id='f-data_consent'
				checked={form.data_consent}
				onChange={(v) => onChange({ data_consent: v })}
				text={consent?.commitments.data ?? 'Tôi đồng ý để Bệnh viện xử lý dữ liệu cá nhân đã khai để xét duyệt đăng ký.'}
				error={errors.data_consent}
			/>
			{consent?.privacy_notice && (
				<PrivacyNotice
					notice={consent.privacy_notice}
					collapsible
				/>
			)}
			{sensitiveAsked && consent?.commitments.sensitive && (
				<>
					<Agree
						id='f-sensitive_consent'
						checked={form.sensitive_consent}
						onChange={(v) => onChange({ sensitive_consent: v })}
						text={`${consent.commitments.sensitive} (Không bắt buộc)`}
					/>
					{!form.sensitive_consent && (
						<p className={s.sensitiveNote}>Không tích ô này thì thông tin Dân tộc sẽ không được lưu vào bản đăng ký.</p>
					)}
				</>
			)}

			{consent?.signature_note && <p className={s.signNote}>{consent.signature_note}</p>}

			<section
				id='f-captcha'
				className={`${s.finalBlock} ${errors.captcha ? s.finalBlockError : ''}`}
				aria-labelledby='final-title'
			>
				<div className={s.finalText}>
					<h3
						id='final-title'
						className={s.signTitle}
					>
						<ShieldSvg aria-hidden='true' /> Bước cuối
					</h3>
					<p className={s.finalHint}>
						Tích ô xác minh &quot;Tôi không phải người máy&quot;, rồi bấm <strong>Gửi đăng ký</strong>.
					</p>
					{errors.captcha && (
						<span
							className={s.fieldError}
							role='alert'
						>
							{errors.captcha}
						</span>
					)}
				</div>
				<div className={s.finalCaptcha}>{captchaField}</div>
			</section>
		</>
	);
}

interface AgreeProps {
	id: string;
	checked: boolean;
	onChange: (v: boolean) => void;
	text: string;
	error?: string;
}

function Agree({ id, checked, onChange, text, error }: AgreeProps) {
	return (
		<>
			<label
				id={id}
				className={s.agreeRow}
			>
				<input
					type='checkbox'
					className={s.agreeBox}
					checked={checked}
					onChange={(e) => onChange(e.target.checked)}
					aria-invalid={error ? true : undefined}
				/>
				<span>{text}</span>
			</label>
			{error && (
				<div
					className={s.fieldError}
					role='alert'
				>
					{error}
				</div>
			)}
		</>
	);
}
