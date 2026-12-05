import { HelpTip, Modal, ModalActions } from '@/shared/components';
import m from '@/shared/components/Modal/Modal.module.css';
import { useId, useState } from 'react';
import { EditSvg } from '@/assets/icons';
import { SPECIALTY_GROUPS } from '../../department/types/department.type';
import type { ExternalReviewerPatch } from '../api/externalReviewerApi';
import styles from '../pages/Council.module.css';

export function ExternalReviewerBulkEditModal({
	count,
	onClose,
	onSave,
	loading,
}: {
	count: number;
	onClose: () => void;
	onSave: (patch: ExternalReviewerPatch) => void;
	loading: boolean;
}) {
	const uid = useId();
	const [organization, setOrganization] = useState('');
	const [specialtyGroup, setSpecialtyGroup] = useState('');

	// Chỉ gửi trường được điền — trường bỏ trống giữ nguyên giá trị cũ
	const patch: ExternalReviewerPatch = {
		...(organization.trim() ? { organization: organization.trim() } : {}),
		...(specialtyGroup ? { specialty_group: specialtyGroup } : {}),
	};
	const hasChange = Object.keys(patch).length > 0;

	return (
		<Modal
			open
			onClose={onClose}
			icon={<EditSvg />}
			title='Sửa đồng loạt'
			subtitle={<>{count} người đã chọn</>}
			className={`${styles.modal} ${styles.modalSm}`}
			bodyClassName={styles.modalBody}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={() => onSave(patch)}
					loading={loading}
					disabled={!hasChange}
					confirmLabel={<>Áp dụng cho {count} người</>}
				/>
			}
		>
			<div className={styles.formGrid2}>
				<div className={styles.formGroup}>
					<span className={m.formLabelRow}>
						<label
							htmlFor={`${uid}-f1`}
							className={styles.formLabel}
						>
							Hệ chuyên môn
						</label>
						<HelpTip>Trường bỏ trống sẽ được giữ nguyên, không bị ghi đè.</HelpTip>
					</span>
					<select
						id={`${uid}-f1`}
						className={styles.formInput}
						value={specialtyGroup}
						onChange={(e) => setSpecialtyGroup(e.target.value)}
					>
						<option value=''>-- Giữ nguyên --</option>
						{SPECIALTY_GROUPS.map((g) => (
							<option
								key={g}
								value={g}
							>
								{g}
							</option>
						))}
					</select>
				</div>
				<div className={styles.formGroup}>
					<label htmlFor={`${uid}-f2`} className={styles.formLabel}>Đơn vị công tác</label>
					<input
						id={`${uid}-f2`}
						className={styles.formInput}
						value={organization}
						onChange={(e) => setOrganization(e.target.value)}
						placeholder='Giữ nguyên'
					/>
				</div>
			</div>
		</Modal>
	);
}
