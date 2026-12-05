import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertSvg, CheckCircleSvg, ShieldSvg } from '@/assets/icons';
import { formatDateOr } from '../../../shared/utils/formatDate';
import {
	createRegistrationDataRequest,
	type DataRequestType,
	type RegistrationDataRequest,
	type RegistrationProof,
} from '../api/publicApi';
import { useCaptcha } from '../hooks/useCaptcha';
import styles from '../pages/PublicPortal.module.css';
import s from '../pages/CourseRegisterPublic.module.css';
import r from './RegistrationLookup.module.css';

const CONTENT_MAX = 1000;

const TYPES: { value: DataRequestType; title: string; text: string }[] = [
	{
		value: 'withdraw_registration',
		title: 'Rút đơn đăng ký',
		text: 'Không tham gia khóa học này nữa. Học phí đã nộp xử lý theo nội quy lớp học.',
	},
	{
		value: 'withdraw_consent',
		title: 'Rút lại sự đồng ý',
		text: 'Không đồng ý cho Bệnh viện tiếp tục xử lý dữ liệu của bạn. Đơn sẽ không được xét duyệt tiếp.',
	},
	{
		value: 'delete',
		title: 'Xóa dữ liệu cá nhân',
		text: 'Xóa bản khai và giấy tờ đã nộp, trừ phần pháp luật bắt buộc lưu.',
	},
	{
		value: 'copy',
		title: 'Nhận bản sao dữ liệu',
		text: 'Bệnh viện gửi bạn bản sao thông tin và giấy tờ đang lưu về bạn.',
	},
	{
		value: 'restrict',
		title: 'Hạn chế / phản đối xử lý',
		text: 'Chỉ dùng dữ liệu cho một số việc, hoặc phản đối một cách sử dụng cụ thể — ghi rõ bên dưới.',
	},
	{
		value: 'other',
		title: 'Yêu cầu khác',
		text: 'Sửa thông tin khi đơn đã được duyệt, khiếu nại về việc xử lý dữ liệu...',
	},
];

const STATUS_LABEL: Record<RegistrationDataRequest['status'], string> = {
	open: 'Đang chờ xử lý',
	done: 'Đã thực hiện',
	rejected: 'Không chấp nhận',
};

interface Props {
	code: string;
	/** Yếu tố đã dùng tra cứu (CCCD / download_token) */
	proof: RegistrationProof;
	requests: RegistrationDataRequest[];
	onSent: (list: RegistrationDataRequest[]) => void;
}

// Quyền của người đăng ký với dữ liệu cá nhân (Luật BVDLCN 2025): gửi yêu cầu rút đơn, rút lại sự
// đồng ý, xóa, nhận bản sao, hạn chế xử lý... ngay ở trang tra cứu; xem yêu cầu đã gửi + kết quả.
export function RegistrationDataRequests({ code, proof, requests, onSent }: Props) {
	const [open, setOpen] = useState(false);
	const [type, setType] = useState<DataRequestType | ''>('');
	const [content, setContent] = useState('');
	const [errors, setErrors] = useState<Record<string, string | undefined>>({});
	const [serverError, setServerError] = useState('');
	const [sending, setSending] = useState(false);
	const [sentDue, setSentDue] = useState<string | null>(null);
	const captcha = useCaptcha();

	const access = 'download_token' in proof ? { download_token: proof.download_token } : 'national_id' in proof ? { national_id: proof.national_id } : null;

	const reset = () => {
		setType('');
		setContent('');
		setErrors({});
		setServerError('');
	};

	const send = async () => {
		setServerError('');
		const e: Record<string, string | undefined> = {};
		if (!type) e.type = 'Vui lòng chọn loại yêu cầu';
		if (type === 'other' && !content.trim()) e.content = 'Vui lòng ghi rõ nội dung yêu cầu';
		if (!captcha.payload) e.captcha = 'Vui lòng tích ô xác nhận trước khi gửi';
		setErrors(e);
		if (Object.values(e).some(Boolean) || !type || !captcha.payload || !access) return;
		setSending(true);
		try {
			const res = await createRegistrationDataRequest(code, access, {
				type,
				content: content.trim() || undefined,
				...captcha.payload,
			});
			onSent(res.data_requests);
			setSentDue(res.request.due_at);
			reset();
			setOpen(false);
		} catch (err) {
			setServerError(err instanceof Error ? err.message : 'Gửi yêu cầu thất bại, vui lòng thử lại');
		} finally {
			captcha.reload();
			setSending(false);
		}
	};

	return (
		<>
			<h3 className={r.subTitle}>Dữ liệu cá nhân của bạn</h3>
			{sentDue && (
				<div
					className={`${styles.alertBox} ${styles.alertSuccess}`}
					role='status'
				>
					<CheckCircleSvg /> Đã gửi yêu cầu. Bệnh viện sẽ phản hồi chậm nhất ngày {formatDateOr(sentDue)}.
				</div>
			)}
			{requests.length > 0 && (
				<ul className={r.requestList}>
					{requests.map((q) => (
						<li key={q.id}>
							<div className={r.requestHead}>
								<span className={r.requestType}>{q.type_label}</span>
								<span className={q.status === 'open' ? r.requestOpen : r.requestDone}>{STATUS_LABEL[q.status]}</span>
							</div>
							<div className={r.requestMeta}>
								Gửi {formatDateOr(q.created_at)}
								{q.status === 'open' ? ` · hạn phản hồi ${formatDateOr(q.due_at)}` : q.handled_at ? ` · trả lời ${formatDateOr(q.handled_at)}` : ''}
							</div>
							{q.content && <p className={r.requestText}>{q.content}</p>}
							{q.resolution && (
								<p className={r.requestText}>
									<strong>Kết quả:</strong> {q.resolution}
								</p>
							)}
						</li>
					))}
				</ul>
			)}

			{!open ? (
				<div className={r.amendCta}>
					<p className={s.hint}>
						Bạn có quyền rút đơn, rút lại sự đồng ý, yêu cầu xóa, nhận bản sao hoặc hạn chế xử lý dữ liệu cá nhân. Xem{' '}
						<Link
							to='/chinh-sach-du-lieu-dang-ky'
							target='_blank'
							rel='noopener'
						>
							Thông báo xử lý dữ liệu cá nhân
						</Link>
						.
					</p>
					<button
						type='button'
						className={s.ghostBtn}
						onClick={() => {
							setSentDue(null);
							setOpen(true);
						}}
						disabled={!access}
					>
						<ShieldSvg /> Gửi yêu cầu về dữ liệu cá nhân
					</button>
				</div>
			) : (
				<section
					className={r.amend}
					aria-labelledby='data-req-title'
				>
					<h4
						id='data-req-title'
						className={r.amendTitle}
					>
						<ShieldSvg aria-hidden='true' /> Gửi yêu cầu về dữ liệu cá nhân
					</h4>
					<fieldset
						id='f-type'
						className={s.fieldset}
					>
						<legend className={styles.label}>
							Loại yêu cầu <span className={styles.required}>*</span>
						</legend>
						<div className={r.requestChoices}>
							{TYPES.map((t) => (
								<label
									key={t.value}
									className={`${s.choice} ${type === t.value ? s.choiceOn : ''}`}
								>
									<input
										type='radio'
										name='data-request-type'
										className={s.choiceRadio}
										value={t.value}
										checked={type === t.value}
										onChange={() => {
											setType(t.value);
											setErrors((x) => ({ ...x, type: undefined }));
										}}
									/>
									<span className={s.choiceBody}>
										<span className={s.choiceTitle}>{t.title}</span>
										<span className={s.choiceText}>{t.text}</span>
									</span>
								</label>
							))}
						</div>
						{errors.type && (
							<span
								className={s.fieldError}
								role='alert'
							>
								{errors.type}
							</span>
						)}
					</fieldset>

					<div className={r.amendBlock}>
						<label
							className={styles.label}
							htmlFor='f-content'
						>
							Nội dung {type === 'other' ? <span className={styles.required}>*</span> : '(không bắt buộc)'}
						</label>
						<textarea
							id='f-content'
							className={styles.textarea}
							rows={3}
							maxLength={CONTENT_MAX}
							value={content}
							onChange={(e) => {
								setContent(e.target.value);
								setErrors((x) => ({ ...x, content: undefined }));
							}}
							placeholder='Ghi thêm nếu cần: lý do, phần dữ liệu muốn xóa / hạn chế, nơi nhận bản sao...'
							aria-invalid={errors.content ? true : undefined}
						/>
						{errors.content && (
							<span
								className={s.fieldError}
								role='alert'
							>
								{errors.content}
							</span>
						)}
					</div>

					<div
						id='f-captcha'
						className={r.amendBlock}
					>
						{captcha.field}
						{errors.captcha && (
							<span
								className={s.fieldError}
								role='alert'
							>
								{errors.captcha}
							</span>
						)}
					</div>
					<p className={s.hint}>
						Kết quả được gửi tới email bạn đã xác minh khi đăng ký và hiện ngay tại trang này. Bệnh viện có thể liên hệ để xác
						minh trước khi xóa hoặc gửi bản sao.
					</p>

					{serverError && (
						<div
							className={`${styles.alertBox} ${styles.alertError} ${r.amendError}`}
							role='alert'
						>
							<AlertSvg /> {serverError}
						</div>
					)}
					<div className={r.amendActions}>
						<button
							type='button'
							className={s.ghostBtn}
							onClick={() => {
								reset();
								setOpen(false);
							}}
							disabled={sending}
						>
							Hủy
						</button>
						<button
							type='button'
							className={s.submitBtn}
							onClick={() => void send()}
							disabled={sending}
						>
							{sending ? 'Đang gửi...' : 'Gửi yêu cầu'}
						</button>
					</div>
				</section>
			)}
		</>
	);
}
