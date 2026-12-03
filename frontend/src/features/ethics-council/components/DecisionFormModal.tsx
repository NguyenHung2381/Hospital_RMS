import { useState } from 'react';
import { FileTextSvg } from '@/assets/icons';
import { DatePicker, FormField, Modal, ModalActions } from '@/shared/components';
import { showToast } from '@/shared/utils/feedback';
import { toIsoDate } from '@/shared/utils/formatDate';
import { createDecision, removeDecisionFile, updateDecision, uploadDecisionFile } from '../api/ethicsApi';
import {
	EMPTY_FILE_FIELD,
	type DecisionFormData,
	type EthicsDecision,
	type FileFieldValue,
} from '../types/ethics.type';
import { FileField, type OpenFile } from './EthicsFileParts';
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
	const initial = toForm(decision);
	const [form, setForm] = useState<DecisionFormData>(initial);
	const [fileField, setFileField] = useState<FileFieldValue>(EMPTY_FILE_FIELD);
	const [errors, setErrors] = useState<Partial<Record<keyof DecisionFormData, string>>>({});
	const [saving, setSaving] = useState(false);

	const set = (f: keyof DecisionFormData, v: string) => {
		setForm((x) => ({ ...x, [f]: v }));
		setErrors((e) => ({ ...e, [f]: undefined }));
	};
	const dirty = JSON.stringify(form) !== JSON.stringify(initial) || !!fileField.newFile || fileField.remove;

	const submit = async () => {
		const next: typeof errors = {};
		if (!form.decision_no.trim()) next.decision_no = 'Vui lòng nhập số quyết định';
		if (!form.title.trim()) next.title = 'Vui lòng nhập tên quyết định';
		setErrors(next);
		if (Object.keys(next).length) return;

		setSaving(true);
		let saved: EthicsDecision;
		try {
			saved = decision ? await updateDecision(decision.id, form) : await createDecision(form);
		} catch (err) {
			showToast('error', err instanceof Error ? err.message : 'Lưu thất bại');
			setSaving(false);
			return;
		}
		// Thông tin đã lưu; lỗi ở bước file thì báo riêng, vẫn đóng form (bản ghi đã có)
		try {
			if (fileField.newFile) await uploadDecisionFile(saved.id, fileField.newFile);
			else if (fileField.remove && decision?.file) await removeDecisionFile(saved.id);
			showToast('success', `Đã lưu quyết định ${saved.decision_no}`);
		} catch (err) {
			showToast(
				'error',
				`Đã lưu quyết định ${saved.decision_no} nhưng chưa cập nhật được file: ${
					err instanceof Error ? err.message : 'lỗi không xác định'
				}`,
			);
		}
		setSaving(false);
		onSaved();
		onClose();
	};

	return (
		<Modal
			open
			onClose={onClose}
			dirty={dirty}
			icon={<FileTextSvg />}
			title={decision ? 'Sửa quyết định Hội đồng' : 'Thêm quyết định Hội đồng'}
			subtitle={decision ? decision.decision_no : 'Hội đồng Đạo đức'}
			className={styles.modal}
			bodyClassName={styles.modalBody}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={() => void submit()}
					loading={saving}
					confirmLabel={decision ? 'Lưu thay đổi' : 'Thêm quyết định'}
				/>
			}
		>
			<div className={styles.formGrid2}>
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
				<FormField
					label='File quyết định'
					style={{ gridColumn: '1 / -1' }}
				>
					<FileField
						current={decision?.file ?? null}
						value={fileField}
						onChange={setFileField}
						onOpen={onOpenFile}
						disabled={saving}
					/>
				</FormField>
				<FormField
					label='Ghi chú'
					style={{ gridColumn: '1 / -1' }}
				>
					<input
						className={styles.formInput}
						value={form.note}
						maxLength={1000}
						onChange={(e) => set('note', e.target.value)}
					/>
				</FormField>
			</div>
		</Modal>
	);
}
