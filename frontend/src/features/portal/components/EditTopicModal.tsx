import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { useId } from 'react';
import { useFormDirty } from '@/shared/hooks/useFormDirty';
import type { SimpleItem } from '../../topics/api/topicApi';
import { HelpTip, InlineLoading, Modal } from '@/shared/components';
import m from '@/shared/components/Modal/Modal.module.css';
import styles from '../pages/MyTopics.module.css';
import { CustomFields } from '@/shared/formConfig/CustomFields';
import { CustomFieldsView } from '@/shared/formConfig/CustomFieldsView';
import type { CustomValues } from '@/shared/formConfig/types';
import type { FormConfig } from '@/shared/formConfig/useFormConfig';

interface EditForm {
	title: string;
	description: string;
	category_id: string;
	level_id: string;
	department_id: string;
}

interface EditTopicModalProps {
	editLoading: boolean;
	editError: string;
	editForm: EditForm;
	setEditForm: Dispatch<SetStateAction<EditForm>>;
	canEditTitle: boolean;
	canEditInfo: boolean;
	refData: {
		categories: SimpleItem[];
		levels: SimpleItem[];
		depts: SimpleItem[];
	} | null;
	refDataLoading: boolean;
	/** Cấu hình form (trang Cấu hình form) */
	cfg: FormConfig;
	errors: Record<string, string>;
	custom: CustomValues;
	setCustom: (next: CustomValues) => void;
	onClose: () => void;
	onSave: () => void;
	/** Phần sửa thành viên (hiện khi mốc cho phép). */
	children?: ReactNode;
}

export function EditTopicModal({
	editLoading,
	editError,
	editForm,
	setEditForm,
	canEditTitle,
	canEditInfo,
	refData,
	refDataLoading,
	cfg,
	errors,
	custom,
	setCustom,
	onClose,
	onSave,
	children,
}: EditTopicModalProps) {
	const uid = useId();
	const dirty = useFormDirty(editForm, custom);
	const { label: lbl, placeholder: ph } = cfg;
	const star = (k: string, def = false) => (cfg.required(k, def) ? ' *' : '');
	// Nhãn + icon "?" mang ghi chú cấu hình của trường (cfg.hint)
	const labelRow = (k: string, htmlFor: string, text: ReactNode) => (
		<span className={m.formLabelRow}>
			<label
				htmlFor={htmlFor}
				className={styles.editLabel}
			>
				{text}
			</label>
			{cfg.hint(k) && <HelpTip>{cfg.hint(k)}</HelpTip>}
		</span>
	);
	const below = (k: string) => errors[k] && <div className={styles.editFieldError}>{errors[k]}</div>;
	// Đang lưu thì không cho đóng (Esc, bấm nền, nút X).
	const requestClose = () => {
		if (!editLoading) onClose();
	};
	return (
		<Modal
			open
			onClose={requestClose}
			dirty={dirty}
			title='Chỉnh sửa thông tin đề tài'
			size='md'
			closeOnBackdrop={!editLoading}
			bodyClassName={styles.editModalBody}
			footer={
				<>
					<button
						type='button'
						className={styles.btnSecondary}
						onClick={onClose}
						disabled={editLoading}
					>
						Hủy
					</button>
					<button
						type='button'
						className={styles.btnPrimary}
						onClick={onSave}
						disabled={editLoading || !editForm.title.trim() || refDataLoading}
					>
						{editLoading ? 'Đang lưu...' : 'Lưu thay đổi'}
					</button>
				</>
			}
		>
			{refDataLoading ? (
				<InlineLoading label='Đang tải dữ liệu…' />
			) : (
				<>
					<div className={styles.editField}>
						{labelRow('title', `${uid}-f1`, <>{lbl('title', 'Tiêu đề đề tài')} *</>)}
						<input
							id={`${uid}-f1`}
							className={styles.editInput}
							value={editForm.title}
							onChange={(e) =>
								setEditForm((f) => ({ ...f, title: e.target.value }))
							}
							placeholder={ph('title', 'Nhập tiêu đề đề tài')}
							maxLength={cfg.maxLength('title')}
							disabled={editLoading || !canEditTitle}
						/>
						{below('title')}
					</div>

					{cfg.visible('description') && (
						<div className={styles.editField}>
							{labelRow(
								'description',
								`${uid}-f2`,
								<>
									{lbl('description', 'Mô tả / Tóm tắt')}
									{star('description')}
								</>,
							)}
							<textarea
								id={`${uid}-f2`}
								className={styles.editTextarea}
								value={editForm.description}
								onChange={(e) =>
									setEditForm((f) => ({ ...f, description: e.target.value }))
								}
								placeholder={ph('description', 'Nhập mô tả đề tài')}
								maxLength={cfg.maxLength('description')}
								rows={4}
								disabled={editLoading || !canEditInfo}
							/>
							{below('description')}
						</div>
					)}

					<div className={styles.editFieldRow}>
						<div className={styles.editField}>
							{labelRow('category_id', `${uid}-f3`, lbl('category_id', 'Danh mục'))}
							<select
								id={`${uid}-f3`}
								className={styles.editSelect}
								value={editForm.category_id}
								onChange={(e) =>
									setEditForm((f) => ({
										...f,
										category_id: e.target.value,
									}))
								}
								disabled={editLoading || !canEditInfo}
							>
								<option value=''>-- Chọn danh mục --</option>
								{refData?.categories.map((c) => (
									<option
										key={c.id}
										value={c.id}
									>
										{c.name}
									</option>
								))}
							</select>
							{below('category_id')}
						</div>
						<div className={styles.editField}>
							{/* Cấp độ lấy theo đợt — chỉ hiển thị, đổi ở cấu hình đợt */}
							<label htmlFor={`${uid}-f4`} className={styles.editLabel}>Cấp độ (theo đợt)</label>
							<select
								id={`${uid}-f4`}
								className={styles.editSelect}
								value={editForm.level_id}
								disabled
							>
								<option value=''>-- Chọn cấp độ --</option>
								{refData?.levels.map((l) => (
									<option
										key={l.id}
										value={l.id}
									>
										{l.name}
									</option>
								))}
							</select>
						</div>
					</div>

					<div className={styles.editField}>
						{labelRow(
							'department_id',
							`${uid}-f5`,
							<>
								{lbl('department_id', 'Khoa/phòng')}
								{star('department_id', true)}
							</>,
						)}
						<select
							id={`${uid}-f5`}
							className={styles.editSelect}
							value={editForm.department_id}
							onChange={(e) =>
								setEditForm((f) => ({
									...f,
									department_id: e.target.value,
								}))
							}
							disabled={editLoading || !canEditInfo}
						>
							<option value=''>-- Chọn phòng ban --</option>
							{refData?.depts.map((d) => (
								<option
									key={d.id}
									value={d.id}
								>
									{d.name}
								</option>
							))}
						</select>
						{below('department_id')}
					</div>

					{canEditInfo ? (
						<CustomFields
							cfg={cfg}
							value={custom}
							onChange={setCustom}
							errors={errors}
							sectionClassName={styles.editLabel}
							inputClassName={styles.editInput}
						/>
					) : (
						<CustomFieldsView
							cfg={cfg}
							data={custom}
							itemClassName={styles.editField}
							labelClassName={styles.editLabel}
						/>
					)}

					{editError && <div className={styles.editError}>{editError}</div>}

					{children}
				</>
			)}
		</Modal>
	);
}
