import { useId, useState } from 'react';
import { MailSvg } from '@/assets/icons';
import { Modal, ModalActions } from '@/shared/components';
import { FormField } from '@/shared/components/Input/FormField';
import m from '@/shared/components/Modal/Modal.module.css';
import { showToast } from '@/shared/utils/feedback';
import { notifyEnrollments } from '../api/enrollmentBulkApi';
import type { Enrollment } from '../types/course.type';
import n from './EnrollmentsTab.module.css';

const SUBJECT_MAX = 150;
const MESSAGE_MAX = 3000;

/**
 * Gửi email thông báo cho học viên đã chọn ở tab Học viên (đổi phòng học, nhắc mang giấy tờ,
 * lịch thi…). Thư dùng mẫu thông báo chung của hệ thống, cuối thư tự ghi tên khóa / chương trình.
 */
export function EnrollmentNotifyModal({
	courseId,
	recipients,
	onClose,
	onSent,
}: {
	courseId: string;
	recipients: Enrollment[];
	onClose: () => void;
	onSent: () => void;
}) {
	const uid = useId();
	const [subject, setSubject] = useState('');
	const [message, setMessage] = useState('');
	const [errors, setErrors] = useState<{ subject?: string; message?: string }>({});
	const [busy, setBusy] = useState(false);
	const withEmail = recipients.filter((r) => r.trainee_email);
	const noEmail = recipients.length - withEmail.length;
	const dirty = !!subject.trim() || !!message.trim();

	const send = async () => {
		const errs = {
			subject: subject.trim() ? undefined : 'Nhập tiêu đề thông báo',
			message: message.trim() ? undefined : 'Nhập nội dung thông báo',
		};
		setErrors(errs);
		if (errs.subject || errs.message) return;
		setBusy(true);
		try {
			const r = await notifyEnrollments(
				courseId,
				recipients.map((x) => x.id),
				subject.trim(),
				message.trim(),
			);
			showToast(
				'success',
				`Đã gửi thông báo tới ${r.sent} học viên${r.no_email.length ? ` · ${r.no_email.length} người không có email` : ''}`,
			);
			onSent();
			onClose();
		} catch (err) {
			showToast('error', err instanceof Error ? err.message : 'Gửi thông báo thất bại');
		} finally {
			setBusy(false);
		}
	};

	return (
		<Modal
			open
			dirty={dirty}
			onClose={onClose}
			icon={<MailSvg />}
			title='Gửi thông báo cho học viên'
			subtitle={`${recipients.length} học viên đã chọn${noEmail ? ` · ${noEmail} người chưa có email sẽ không nhận được` : ''}`}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={() => void send()}
					loading={busy}
					disabled={withEmail.length === 0}
					confirmLabel={`Gửi tới ${withEmail.length} người`}
				/>
			}
		>
			<div className={n.notifyForm}>
				<FormField
					label='Tiêu đề'
					required
					htmlFor={`${uid}-subject`}
					error={errors.subject}
				>
					<input
						id={`${uid}-subject`}
						className={m.formInput}
						value={subject}
						maxLength={SUBJECT_MAX}
						disabled={busy}
						placeholder='VD: Đổi phòng học buổi 12/12'
						aria-invalid={!!errors.subject || undefined}
						onChange={(e) => {
							setSubject(e.target.value);
							setErrors((x) => ({ ...x, subject: undefined }));
						}}
					/>
				</FormField>
				<FormField
					label='Nội dung'
					required
					htmlFor={`${uid}-message`}
					error={errors.message}
					hint={`${message.length}/${MESSAGE_MAX} ký tự. Cuối thư tự ghi tên khóa và chương trình của từng người.`}
				>
					<textarea
						id={`${uid}-message`}
						className={m.formInput}
						rows={7}
						value={message}
						maxLength={MESSAGE_MAX}
						disabled={busy}
						aria-invalid={!!errors.message || undefined}
						onChange={(e) => {
							setMessage(e.target.value);
							setErrors((x) => ({ ...x, message: undefined }));
						}}
					/>
				</FormField>
				{withEmail.length === 0 && (
					<p className={n.notifyWarn}>Không ai trong số học viên đã chọn có email — không gửi được.</p>
				)}
			</div>
		</Modal>
	);
}
