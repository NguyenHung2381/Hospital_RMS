import { FormField } from '@/shared/components/Input/FormField';
import { Modal, ModalActions } from '@/shared/components';
import { useState } from 'react';
import { PlusSvg, TrashSvg, ChevDSvg } from '@/assets/icons';
import type { SimpleRole } from '../api/workflowApi';
import type { StepFormData, WorkflowDefinition, WorkflowFormData } from '../types/workflow.type';
import { EMPTY_FORM } from '../hooks/useWorkflow';
import styles from '../pages/Workflow.module.css';
import { nextTempId } from '@/shared/utils/helper';

const RESOURCE_OPTIONS = [{ value: 'topics', label: 'Đề tài NCKH (Phê duyệt)' }];


function toForm(item?: WorkflowDefinition): WorkflowFormData {
	if (!item) return EMPTY_FORM;
	return {
		resource: item.resource,
		name: item.name,
		is_active: item.is_active,
		steps: (item.steps ?? []).map((s) => ({
			tempId: s.id,
			name: s.name,
			approver_role_id: s.approver_role_id ?? '',
			sla_days: s.sla_days ? String(s.sla_days) : '',
		})),
	};
}

export function WorkflowFormModal({
	mode,
	item,
	roles,
	onClose,
	onSave,
	loading,
}: {
	mode: 'add' | 'edit';
	item?: WorkflowDefinition;
	roles: SimpleRole[];
	onClose: () => void;
	onSave: (d: WorkflowFormData) => void;
	loading: boolean;
}) {
	const [form, setForm] = useState<WorkflowFormData>(toForm(item));
	// Ảnh chụp ban đầu để biết còn thay đổi chưa lưu khi đóng (Esc, bấm nền, nút X).
	const [initialForm] = useState(form);
	const [errors, setErrors] = useState<Partial<Record<'name' | 'steps', string>>>({});
	const [stepErrors, setStepErrors] = useState<Set<string>>(new Set());

	const setField = <K extends keyof WorkflowFormData>(k: K, val: WorkflowFormData[K]) => {
		setForm((f) => ({ ...f, [k]: val }));
		setErrors((er) => ({ ...er, [k as string]: '' }));
	};

	const addStep = () =>
		setForm((f) => ({
			...f,
			steps: [...f.steps, { tempId: nextTempId(), name: '', approver_role_id: '', sla_days: '' }],
		}));

	const removeStep = (tempId: string) => setForm((f) => ({ ...f, steps: f.steps.filter((s) => s.tempId !== tempId) }));

	const updateStep = (tempId: string, patch: Partial<StepFormData>) =>
		setForm((f) => ({ ...f, steps: f.steps.map((s) => (s.tempId === tempId ? { ...s, ...patch } : s)) }));

	const moveStep = (index: number, dir: -1 | 1) =>
		setForm((f) => {
			const steps = [...f.steps];
			const target = index + dir;
			if (target < 0 || target >= steps.length) return f;
			[steps[index], steps[target]] = [steps[target], steps[index]];
			return { ...f, steps };
		});

	const validate = () => {
		const err: Partial<Record<'name' | 'steps', string>> = {};
		if (!form.name.trim()) err.name = 'Vui lòng nhập tên quy trình';
		// Quy trình đang bật phải có ít nhất 1 bước; mọi bước phải có tên
		const blank = new Set(form.steps.filter((s) => !s.name.trim()).map((s) => s.tempId));
		if (form.is_active && form.steps.length === 0) err.steps = 'Quy trình đang bật cần ít nhất 1 bước duyệt';
		else if (blank.size) err.steps = 'Nhập tên cho mọi bước duyệt';
		setErrors(err);
		setStepErrors(blank);
		return Object.keys(err).length === 0;
	};

	const handleSave = () => {
		if (!validate()) return;
		onSave(form);
	};

	return (
		<Modal
			open
			onClose={onClose}
			dirty={JSON.stringify(form) !== JSON.stringify(initialForm)}
			title={mode === 'add' ? 'Tạo quy trình duyệt' : 'Chỉnh sửa quy trình duyệt'}
			subtitle={mode === 'add' ? 'Thiết lập quy trình duyệt nhiều bước' : `Cập nhật — ${item?.name}`}
			className={`${styles.modal} ${styles.modalLg}`}
			bodyClassName={styles.modalBody}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={handleSave}
					loading={loading}
					confirmLabel={mode === 'add' ? 'Tạo quy trình' : 'Lưu thay đổi'}
				/>
			}
		>
			<FormField
				label='Tên quy trình'
				required
				error={errors.name}
			>
				<input
					className={`${styles.formInput} ${errors.name ? styles.inputError : ''}`}
					value={form.name}
					onChange={(e) => setField('name', e.target.value)}
					placeholder='VD: Duyệt đề tài 2 cấp (Khoa → Phòng NCKH)'
				/>
			</FormField>

			<div className={styles.formRow}>
				<FormField label='Áp dụng cho'>
					<select
						className={styles.formInput}
						value={form.resource}
						onChange={(e) => setField('resource', e.target.value)}
					>
						{RESOURCE_OPTIONS.map((r) => (
							<option
								key={r.value}
								value={r.value}
							>
								{r.label}
							</option>
						))}
					</select>
				</FormField>
				<FormField label='Trạng thái'>
					<label
						style={{
							display: 'flex',
							alignItems: 'center',
							gap: 8,
							height: 38,
							fontSize: 13,
							cursor: 'pointer',
						}}
					>
						<input
							type='checkbox'
							checked={form.is_active}
							onChange={(e) => setField('is_active', e.target.checked)}
						/>
						Bật (thay thế mọi workflow khác đang bật cho cùng loại đối tượng)
					</label>
				</FormField>
			</div>

			<div className={styles.itemsSection}>
				<div className={styles.itemsSectionHeader}>
					<div className={styles.formLabel}>Các bước duyệt (theo thứ tự)</div>
				</div>
				{form.steps.length === 0 && <div className={styles.emptyItems}>Chưa có bước nào</div>}
				{errors.steps && (
					<div
						className={styles.fieldError}
						role='alert'
					>
						{errors.steps}
					</div>
				)}
				{form.steps.map((s, i) => (
					<div
						key={s.tempId}
						className={styles.questionCard}
					>
						<div className={styles.questionHeadRow}>
							<input
								className={`${styles.formInput} ${stepErrors.has(s.tempId) && !s.name.trim() ? styles.inputError : ''}`}
								aria-label={`Tên bước ${i + 1}`}
								aria-invalid={stepErrors.has(s.tempId) && !s.name.trim() ? true : undefined}
								placeholder={`Bước ${i + 1}: tên bước`}
								value={s.name}
								onChange={(e) => updateStep(s.tempId, { name: e.target.value })}
							/>
							<select
								className={styles.formInput}
								aria-label={`Vai trò duyệt của bước ${i + 1}`}
								value={s.approver_role_id}
								onChange={(e) => updateStep(s.tempId, { approver_role_id: e.target.value })}
							>
								<option value=''>— Bất kỳ ai có quyền duyệt —</option>
								{roles.map((r) => (
									<option
										key={r.id}
										value={r.id}
									>
										{r.name}
									</option>
								))}
							</select>
							<div style={{ display: 'flex', gap: 4 }}>
								<button
									type='button'
									className={styles.itemRemoveBtn}
									onClick={() => moveStep(i, -1)}
									disabled={i === 0}
									title='Lên'
									aria-label={`Chuyển bước ${i + 1} lên trên`}
								>
									<ChevDSvg className='icon-glyph' aria-hidden='true' style={{ transform: 'rotate(180deg)' }} />
								</button>
								<button
									type='button'
									className={styles.itemRemoveBtn}
									onClick={() => moveStep(i, 1)}
									disabled={i === form.steps.length - 1}
									title='Xuống'
									aria-label={`Chuyển bước ${i + 1} xuống dưới`}
								>
									<ChevDSvg className='icon-glyph' aria-hidden='true' />
								</button>
								<button
									type='button'
									className={styles.itemRemoveBtn}
									onClick={() => removeStep(s.tempId)}
									title='Xóa bước'
									aria-label={`Xóa bước ${i + 1}`}
								>
									<TrashSvg />
								</button>
							</div>
						</div>
					</div>
				))}
				<button
					type='button'
					className={styles.addItemBtn}
					onClick={addStep}
				>
					<PlusSvg /> Thêm bước
				</button>
			</div>
		</Modal>
	);
}
