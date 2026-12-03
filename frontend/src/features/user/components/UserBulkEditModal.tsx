import { Modal } from '@/shared/components';
import { useId, useState } from 'react';
import { CheckSvg, ChevDSvg, EditSvg } from '@/assets/icons';
import type { SimpleItem, UpdateUserPayload } from '../api/userApi';
import styles from '../pages/UserList.module.css';
import { useFormDirty } from '@/shared/hooks/useFormDirty';

export function UserBulkEditModal({
	count,
	departments,
	roles,
	onClose,
	onSave,
	loading,
}: {
	count: number;
	departments: SimpleItem[];
	roles: SimpleItem[];
	onClose: () => void;
	onSave: (payload: UpdateUserPayload) => void;
	loading: boolean;
}) {
	const uid = useId();
	const [departmentId, setDepartmentId] = useState('');
	const [roleId, setRoleId] = useState('');
	const [activeState, setActiveState] = useState<'' | 'active' | 'locked'>('');
	// Esc / bấm nền / X / Hủy hỏi lại khi form đã sửa (Modal `dirty`)
	const dirty = useFormDirty(departmentId, roleId, activeState);

	// Chỉ gửi trường được chọn — "Giữ nguyên" thì không đụng tới
	const payload: UpdateUserPayload = {
		...(departmentId ? { department_id: departmentId } : {}),
		...(roleId ? { role_id: roleId } : {}),
		...(activeState ? { is_active: activeState === 'active' } : {}),
	};
	const hasChange = Object.keys(payload).length > 0;

	return (
		<Modal
			open
			dirty={dirty}
			onClose={onClose}
			icon={<EditSvg />}
			title='Sửa đồng loạt'
			subtitle={<>{count} tài khoản đã chọn</>}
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
						className={styles.btnConfirmBlue}
						onClick={() => onSave(payload)}
						disabled={loading || !hasChange}
					>
						{loading ? (
							<span className={styles.spinner} />
						) : (
							<CheckSvg />
						)}
						Áp dụng cho {count} tài khoản
					</button>
				</>
			}
		>
			<div className={styles.formRow}>
				<div className={styles.formGroup}>
					<label
						className={styles.formLabel}
						htmlFor={`${uid}-role`}
					>
						Vai trò
					</label>
					<div className={styles.selectWrapper}>
						<select
							id={`${uid}-role`}
							className={styles.formSelect}
							value={roleId}
							onChange={(e) => setRoleId(e.target.value)}
						>
							<option value=''>— Giữ nguyên —</option>
							{roles.map((r) => (
								<option
									key={r.id}
									value={r.id}
								>
									{r.name}
								</option>
							))}
						</select>
						<ChevDSvg />
					</div>
				</div>
				<div className={styles.formGroup}>
					<label
						className={styles.formLabel}
						htmlFor={`${uid}-status`}
					>
						Trạng thái
					</label>
					<div className={styles.selectWrapper}>
						<select
							id={`${uid}-status`}
							className={styles.formSelect}
							value={activeState}
							onChange={(e) =>
								setActiveState(e.target.value as '' | 'active' | 'locked')
							}
						>
							<option value=''>— Giữ nguyên —</option>
							<option value='active'>Kích hoạt</option>
							<option value='locked'>Khóa</option>
						</select>
						<ChevDSvg />
					</div>
				</div>
			</div>
			<div className={styles.formRow}>
				<div className={styles.formGroup}>
					<label
						className={styles.formLabel}
						htmlFor={`${uid}-dept`}
					>
						Khoa/phòng
					</label>
					<div className={styles.selectWrapper}>
						<select
							id={`${uid}-dept`}
							className={styles.formSelect}
							value={departmentId}
							onChange={(e) => setDepartmentId(e.target.value)}
						>
							<option value=''>— Giữ nguyên —</option>
							{departments.map((d) => (
								<option
									key={d.id}
									value={d.id}
								>
									{d.name}
								</option>
							))}
						</select>
						<ChevDSvg />
					</div>
				</div>
				<div className={styles.formGroup} />
			</div>
		</Modal>
	);
}
