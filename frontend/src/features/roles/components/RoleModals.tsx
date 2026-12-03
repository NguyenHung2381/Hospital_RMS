import { FormField } from '@/shared/components/Input/FormField';
import { ConfirmDeleteModal, Modal } from '@/shared/components';
import React, { useState } from 'react';
import { ShieldSvg } from '@/assets/icons';
import { EMPTY_FORM, type Role, type RoleFormData } from '../types/role.type';
import styles from '../pages/Roles.module.css';
import { useFormDirty } from '@/shared/hooks/useFormDirty';

interface RoleFormModalProps {
	/** 'clone': tạo vai trò mới mang đúng quyền của `role` (vai trò nguồn) */
	mode: 'add' | 'edit' | 'clone';
	role?: Role;
	onClose: () => void;
	onSave: (data: RoleFormData) => void;
	loading: boolean;
}

export function RoleFormModal({
	mode,
	role,
	onClose,
	onSave,
	loading,
}: RoleFormModalProps) {
	const [form, setForm] = useState<RoleFormData>(
		role
			? {
					name: mode === 'clone' ? `${role.name} (bản sao)` : role.name,
					description: role.description ?? '',
				}
			: EMPTY_FORM,
	);
	const [errors, setErrors] = useState<Partial<RoleFormData>>({});
	// Esc / bấm nền / X / Hủy hỏi lại khi form đã sửa (Modal `dirty`)
	const dirty = useFormDirty(form);

	const set =
		(k: keyof RoleFormData) =>
		(e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
			setForm((f) => ({ ...f, [k]: e.target.value }));
			setErrors((er) => ({ ...er, [k]: '' }));
		};

	const validate = () => {
		const err: Partial<RoleFormData> = {};
		if (!form.name.trim()) err.name = 'Vui lòng nhập tên vai trò';
		else if (form.name.trim().length < 2)
			err.name = 'Tên vai trò ít nhất 2 ký tự';
		setErrors(err);
		return Object.keys(err).length === 0;
	};

	return (
		<Modal
			open
			dirty={dirty}
			onClose={onClose}
			icon={<ShieldSvg />}
			title={mode === 'add' ? 'Thêm vai trò mới' : mode === 'clone' ? 'Nhân bản vai trò' : 'Chỉnh sửa vai trò'}
			subtitle={mode === 'add' ? 'Tạo vai trò mới để phân quyền người dùng' : mode === 'clone' ? `Vai trò mới mang đúng quyền & phạm vi của "${role?.name}"` : `Cập nhật vai trò "${role?.name}"`}
			className={styles.modal}
			bodyClassName={styles.modalBody}
			footer={
				<>
					<button
						type='button'
						className={styles.btnCancel}
						onClick={onClose}
						disabled={loading}
					>
						Hủy
					</button>
					<button
						type='button'
						className={styles.btnSave}
						onClick={() => validate() && onSave(form)}
						disabled={loading}
					>
						{loading && <span className={styles.spinner} />}
						{mode === 'add' ? 'Thêm vai trò' : mode === 'clone' ? 'Nhân bản' : 'Lưu thay đổi'}
					</button>
				</>
			}
		>
			<FormField
				label='Tên vai trò'
				required
				error={errors.name}
			>
				<input
					className={`${styles.formInput} ${errors.name ? styles.inputError : ''}`}
					value={form.name}
					onChange={set('name')}
					placeholder='VD: Bác sĩ điều trị, Trưởng khoa...'
					autoFocus
				/>
			</FormField>

			<FormField label='Mô tả'>
				<textarea
					className={styles.formTextarea}
					value={form.description}
					onChange={set('description')}
					rows={3}
					placeholder='Mô tả ngắn về vai trò và trách nhiệm...'
				/>
			</FormField>
		</Modal>
	);
}

interface RoleDeleteModalProps {
	role: Role;
	onClose: () => void;
	onConfirm: () => void;
	loading: boolean;
}

export function RoleDeleteModal({
	role,
	onClose,
	onConfirm,
	loading,
}: RoleDeleteModalProps) {
	return (
		<ConfirmDeleteModal
			title='Xóa vai trò'
			subtitle={role.name}
			onClose={onClose}
			onConfirm={onConfirm}
			loading={loading}
			warning={
				(role.user_count ?? 0) > 0 ? (
					<>
						Có <strong>{role.user_count} người dùng</strong> đang dùng vai trò này và sẽ mất vai trò sau khi xóa.
					</>
				) : undefined
			}
		>
			Xóa vai trò <strong>{role.name}</strong> sẽ xóa luôn các phân quyền gắn với nó. Không thể hoàn tác.
		</ConfirmDeleteModal>
	);
}
