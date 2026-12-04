import { FileTextSvg } from '@/assets/icons';
import { DatePicker, FormField } from '@/shared/components';
import { toIsoDate } from '@/shared/utils/formatDate';
import { decisionApi } from '../api/ethicsApi';
import type { DecisionFormData, EthicsDecision } from '../types/ethics.type';
import type { OpenFile } from './EthicsFileParts';
import { SingleFileFormModal } from './SingleFileFormModal';
import styles from '../pages/EthicsCouncil.module.css';

const toForm = (d: EthicsDecision | null): DecisionFormData => ({
	decision_no: d?.decision_no ?? '',
	title: d?.title ?? '',
	issue_date: toIsoDate(d?.issue_date ?? null),
	note: d?.note ?? '',
});

/** Thêm / sửa quyết định Hội đồng Đạo đức, kèm file quyết định. */
export function DecisionFormModal({
	decision,
	onClose,
	onSaved,
	onOpenFile,
}: {
	/** null = thêm mới */
	decision: EthicsDecision | null;
	onClose: () => void;
	onSaved: () => void;
	onOpenFile: OpenFile;
}) {
	return (
		<SingleFileFormModal
			item={decision}
			api={decisionApi}
			initial={toForm(decision)}
			validate={(f) => ({
				decision_no: f.decision_no.trim() ? undefined : 'Vui lòng nhập số quyết định',
				title: f.title.trim() ? undefined : 'Vui lòng nhập tên quyết định',
			})}
			icon={<FileTextSvg />}
			title={decision ? 'Sửa quyết định Hội đồng' : 'Thêm quyết định Hội đồng'}
			subtitle={decision ? decision.decision_no : 'Hội đồng Đạo đức'}
			confirmLabel={decision ? 'Lưu thay đổi' : 'Thêm quyết định'}
			fileLabel='File quyết định'
			savedName={(d) => `quyết định ${d.decision_no}`}
			onClose={onClose}
			onSaved={onSaved}
			onOpenFile={onOpenFile}
			renderFields={({ form, set, errors }) => (
				<>
					<FormField
						label='Số quyết định'
						required
						error={errors.decision_no}
					>
						<input
							className={styles.formInput}
							value={form.decision_no}
							maxLength={100}
							placeholder='VD: 125/QĐ-BV'
							onChange={(e) => set('decision_no', e.target.value)}
						/>
					</FormField>
					<FormField label='Ngày cấp'>
						<DatePicker
							value={form.issue_date}
							onChange={(v) => set('issue_date', v)}
						/>
					</FormField>
					<FormField
						label='Tên quyết định'
						required
						error={errors.title}
						style={{ gridColumn: '1 / -1' }}
					>
						<textarea
							className={styles.formTextarea}
							value={form.title}
							maxLength={500}
							rows={2}
							placeholder='VD: Quyết định thành lập Hội đồng Đạo đức trong nghiên cứu y sinh học'
							onChange={(e) => set('title', e.target.value)}
						/>
					</FormField>
				</>
			)}
		/>
	);
}
