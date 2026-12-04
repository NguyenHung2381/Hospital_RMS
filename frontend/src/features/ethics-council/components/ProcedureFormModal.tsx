import { ListChecksSvg } from '@/assets/icons';
import { DatePicker, FormField } from '@/shared/components';
import { toIsoDate } from '@/shared/utils/formatDate';
import { procedureApi } from '../api/ethicsApi';
import type { EthicsProcedure, ProcedureFormData } from '../types/ethics.type';
import type { OpenFile } from './EthicsFileParts';
import { SingleFileFormModal } from './SingleFileFormModal';
import styles from '../pages/EthicsCouncil.module.css';

const toForm = (x: EthicsProcedure | null): ProcedureFormData => ({
	code: x?.code ?? '',
	title: x?.title ?? '',
	version: x?.version ?? '',
	issue_date: toIsoDate(x?.issue_date ?? null),
	note: x?.note ?? '',
});

/**
 * Thêm / sửa quy trình Hội đồng Đạo đức, kèm file quy trình. `copyFrom`: ban hành phiên
 * bản mới — điền sẵn mã và tên của phiên bản trước.
 */
export function ProcedureFormModal({
	procedure,
	copyFrom,
	onClose,
	onSaved,
	onOpenFile,
}: {
	/** null = thêm mới */
	procedure: EthicsProcedure | null;
	copyFrom?: EthicsProcedure;
	onClose: () => void;
	onSaved: () => void;
	onOpenFile: OpenFile;
}) {
	const initial = procedure
		? toForm(procedure)
		: { ...toForm(null), ...(copyFrom ? { code: copyFrom.code, title: copyFrom.title } : {}) };
	return (
		<SingleFileFormModal
			item={procedure}
			api={procedureApi}
			initial={initial}
			validate={(f) => ({
				code: f.code.trim() ? undefined : 'Vui lòng nhập mã số quy trình',
				title: f.title.trim() ? undefined : 'Vui lòng nhập tên quy trình',
			})}
			icon={<ListChecksSvg />}
			title={procedure ? 'Sửa quy trình' : copyFrom ? 'Thêm phiên bản mới' : 'Thêm quy trình'}
			subtitle={
				procedure
					? procedure.code
					: copyFrom
						? `Đã điền sẵn mã và tên của ${copyFrom.code}${copyFrom.version ? ` phiên bản ${copyFrom.version}` : ''}`
						: 'Hội đồng Đạo đức'
			}
			confirmLabel={procedure ? 'Lưu thay đổi' : 'Thêm quy trình'}
			fileLabel='File quy trình'
			savedName={(x) => `quy trình ${x.code}${x.version ? ` phiên bản ${x.version}` : ''}`}
			onClose={onClose}
			onSaved={onSaved}
			onOpenFile={onOpenFile}
			renderFields={({ form, set, errors }) => (
				<>
					<FormField
						label='Mã số quy trình'
						required
						error={errors.code}
					>
						<input
							className={styles.formInput}
							value={form.code}
							maxLength={100}
							placeholder='VD: QT.HĐĐĐ.01'
							onChange={(e) => set('code', e.target.value)}
						/>
					</FormField>
					<FormField label='Số phiên bản'>
						<input
							className={styles.formInput}
							value={form.version}
							maxLength={50}
							placeholder='VD: 2.0'
							onChange={(e) => set('version', e.target.value)}
						/>
					</FormField>
					<FormField
						label='Tên quy trình'
						required
						error={errors.title}
						style={{ gridColumn: '1 / -1' }}
					>
						<textarea
							className={styles.formTextarea}
							value={form.title}
							maxLength={500}
							rows={2}
							placeholder='VD: Quy trình xét duyệt đạo đức đề cương nghiên cứu'
							onChange={(e) => set('title', e.target.value)}
						/>
					</FormField>
					<FormField label='Ngày ban hành'>
						<DatePicker
							value={form.issue_date}
							onChange={(v) => set('issue_date', v)}
						/>
					</FormField>
				</>
			)}
		/>
	);
}
