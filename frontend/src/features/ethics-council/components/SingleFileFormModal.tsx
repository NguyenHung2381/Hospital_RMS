import { useState, type ReactNode } from 'react';
import { FormField, Modal, ModalActions } from '@/shared/components';
import { showToast } from '@/shared/utils/feedback';
import type { SingleFileCatalogApi } from '../api/ethicsApi';
import { EMPTY_FILE_FIELD, type EthicsFile, type FileFieldValue } from '../types/ethics.type';
import { FileField, type OpenFile } from './EthicsFileParts';
import styles from '../pages/EthicsCouncil.module.css';

export type FormErrors<F> = Partial<Record<keyof F, string>>;

export interface FieldsApi<F> {
	form: F;
	set: (field: keyof F, value: string) => void;
	errors: FormErrors<F>;
}

/**
 * Khung form thêm / sửa cho danh mục chỉ có 1 file đính kèm (quyết định, thư mời họp,
 * quy trình): lưu thông tin trước, rồi tải lên / bỏ file. Lỗi ở bước file báo riêng và vẫn
 * đóng form vì bản ghi đã lưu.
 */
export function SingleFileFormModal<T extends { id: string; file: EthicsFile | null }, F extends { note: string }>({
	item,
	api,
	initial,
	validate,
	renderFields,
	icon,
	title,
	subtitle,
	confirmLabel,
	fileLabel,
	savedName,
	wide,
	onClose,
	onSaved,
	onOpenFile,
}: {
	/** null = thêm mới */
	item: T | null;
	api: SingleFileCatalogApi<T, F>;
	initial: F;
	validate: (form: F) => FormErrors<F>;
	renderFields: (f: FieldsApi<F>) => ReactNode;
	icon: ReactNode;
	title: string;
	subtitle: string;
	confirmLabel: string;
	/** Nhãn ô file, vd "File quyết định" */
	fileLabel: string;
	/** Tên bản ghi trong thông báo, vd "quyết định 12/QĐ-BV" */
	savedName: (saved: T) => string;
	wide?: boolean;
	onClose: () => void;
	onSaved: () => void;
	onOpenFile: OpenFile;
}) {
	const [start] = useState(initial);
	const [form, setForm] = useState<F>(initial);
	const [fileField, setFileField] = useState<FileFieldValue>(EMPTY_FILE_FIELD);
	const [errors, setErrors] = useState<FormErrors<F>>({});
	const [saving, setSaving] = useState(false);

	const set = (f: keyof F, v: string) => {
		setForm((x) => ({ ...x, [f]: v }));
		setErrors((e) => ({ ...e, [f]: undefined }));
	};
	const dirty = JSON.stringify(form) !== JSON.stringify(start) || !!fileField.newFile || fileField.remove;

	const submit = async () => {
		const next = validate(form);
		setErrors(next);
		if (Object.values(next).some(Boolean)) return;

		setSaving(true);
		let saved: T;
		try {
			saved = item ? await api.update(item.id, form) : await api.create(form);
		} catch (err) {
			showToast('error', err instanceof Error ? err.message : 'Lưu thất bại');
			setSaving(false);
			return;
		}
		const name = savedName(saved);
		try {
			if (fileField.newFile) await api.uploadFile(saved.id, fileField.newFile);
			else if (fileField.remove && item?.file) await api.removeFile(saved.id);
			showToast('success', `Đã lưu ${name}`);
		} catch (err) {
			showToast(
				'error',
				`Đã lưu ${name} nhưng chưa cập nhật được file: ${err instanceof Error ? err.message : 'lỗi không xác định'}`,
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
			icon={icon}
			title={title}
			subtitle={subtitle}
			className={wide ? `${styles.modal} ${styles.modalWide}` : styles.modal}
			bodyClassName={styles.modalBody}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={() => void submit()}
					loading={saving}
					confirmLabel={confirmLabel}
				/>
			}
		>
			<div className={styles.formGrid2}>
				{renderFields({ form, set, errors })}
				<FormField
					label={fileLabel}
					style={{ gridColumn: '1 / -1' }}
				>
					<FileField
						current={item?.file ?? null}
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
