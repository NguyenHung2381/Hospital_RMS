import { MailSvg } from '@/assets/icons';
import { DatePicker, FormField, TimePicker } from '@/shared/components';
import { toIsoDate } from '@/shared/utils/formatDate';
import { invitationApi } from '../api/ethicsApi';
import type { EthicsInvitation, InvitationFormData } from '../types/ethics.type';
import type { OpenFile } from './EthicsFileParts';
import { SingleFileFormModal } from './SingleFileFormModal';
import styles from '../pages/EthicsCouncil.module.css';

const toForm = (x: EthicsInvitation | null): InvitationFormData => ({
	meeting_date: toIsoDate(x?.meeting_date ?? null),
	meeting_time: x?.meeting_time ?? '',
	invitation_no: x?.invitation_no ?? '',
	content: x?.content ?? '',
	location: x?.location ?? '',
	note: x?.note ?? '',
});

/** Thêm / sửa thư mời họp Hội đồng Đạo đức, kèm file thư mời (không bắt buộc). */
export function InvitationFormModal({
	invitation,
	onClose,
	onSaved,
	onOpenFile,
}: {
	/** null = thêm mới */
	invitation: EthicsInvitation | null;
	onClose: () => void;
	onSaved: () => void;
	onOpenFile: OpenFile;
}) {
	return (
		<SingleFileFormModal
			item={invitation}
			api={invitationApi}
			initial={toForm(invitation)}
			validate={(f) => ({
				meeting_date: f.meeting_date ? undefined : 'Vui lòng chọn ngày họp',
				content: f.content.trim() ? undefined : 'Vui lòng nhập nội dung họp',
			})}
			icon={<MailSvg />}
			title={invitation ? 'Sửa thư mời họp' : 'Thêm thư mời họp'}
			subtitle={invitation?.invitation_no ?? 'Hội đồng Đạo đức'}
			confirmLabel={invitation ? 'Lưu thay đổi' : 'Thêm thư mời'}
			fileLabel='File thư mời'
			savedName={(x) => (x.invitation_no ? `thư mời ${x.invitation_no}` : 'thư mời họp')}
			onClose={onClose}
			onSaved={onSaved}
			onOpenFile={onOpenFile}
			renderFields={({ form, set, errors }) => (
				<>
					<FormField
						label='Ngày họp'
						required
						error={errors.meeting_date}
					>
						<DatePicker
							value={form.meeting_date}
							onChange={(v) => set('meeting_date', v)}
						/>
					</FormField>
					<FormField label='Giờ họp'>
						<TimePicker
							value={form.meeting_time}
							onChange={(v) => set('meeting_time', v)}
							placeholder='VD: 08:00'
						/>
					</FormField>
					<FormField label='Số thư mời'>
						<input
							className={styles.formInput}
							value={form.invitation_no}
							maxLength={100}
							placeholder='VD: 12/TM-HĐĐĐ'
							onChange={(e) => set('invitation_no', e.target.value)}
						/>
					</FormField>
					<FormField label='Địa điểm họp'>
						<input
							className={styles.formInput}
							value={form.location}
							maxLength={500}
							placeholder='VD: Phòng họp tầng 3, nhà A'
							onChange={(e) => set('location', e.target.value)}
						/>
					</FormField>
					<FormField
						label='Nội dung họp'
						required
						error={errors.content}
						style={{ gridColumn: '1 / -1' }}
					>
						<textarea
							className={styles.formTextarea}
							value={form.content}
							maxLength={4000}
							rows={3}
							placeholder='VD: Xét duyệt khía cạnh đạo đức của các đề cương nghiên cứu đợt 1/2026'
							onChange={(e) => set('content', e.target.value)}
						/>
					</FormField>
				</>
			)}
		/>
	);
}
