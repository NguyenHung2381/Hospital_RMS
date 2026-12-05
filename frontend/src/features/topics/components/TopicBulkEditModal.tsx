import { FormField, Modal, ModalActions } from '@/shared/components';
import { useState } from 'react';
import styles from '../pages/Topic.module.css';
import type { SimpleItem } from '../api/topicApi';
import type { TopicBulkPatch } from '../hooks/useTopicPage';
import type { TopicStatus } from '../types/topic.type';
import { STATUS_CFG } from '../utils/topicHelpers';
import { useFormDirty } from '@/shared/hooks/useFormDirty';

export function TopicBulkEditModal({
	count,
	categories,
	departments,
	loading,
	onClose,
	onSave,
}: {
	count: number;
	categories: SimpleItem[];
	departments: SimpleItem[];
	loading: boolean;
	onClose: () => void;
	onSave: (patch: TopicBulkPatch) => void;
}) {
	const [status, setStatus] = useState<TopicStatus | ''>('');
	const [categoryId, setCategoryId] = useState('');
	const [departmentId, setDepartmentId] = useState('');
	// Esc / bấm nền / X / Hủy hỏi lại khi form đã sửa (Modal `dirty`)
	const dirty = useFormDirty(status, categoryId, departmentId);

	// Chỉ gửi trường được chọn — trường "Giữ nguyên" không đụng tới
	const patch: TopicBulkPatch = {
		...(status ? { status } : {}),
		...(categoryId ? { category_id: categoryId } : {}),
		...(departmentId ? { department_id: departmentId } : {}),
	};
	const hasChange = Object.keys(patch).length > 0;

	return (
		<Modal
			open
			dirty={dirty}
			onClose={onClose}
			title='Sửa đồng loạt'
			subtitle={<>{count} đề tài đã chọn</>}
			className={styles.modal}
			bodyClassName={styles.modalBody}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={() => onSave(patch)}
					loading={loading}
					disabled={!hasChange}
					confirmLabel={<>Áp dụng cho {count} đề tài</>}
				/>
			}
		>
			<div className={styles.formRow}>
				<FormField
					label='Trạng thái'
					help='Trường để "Giữ nguyên" sẽ không bị ghi đè.'
				>
					<select
						className={styles.formSelect}
						value={status}
						onChange={(e) => setStatus(e.target.value as TopicStatus | '')}
					>
						<option value=''>— Giữ nguyên —</option>
						{(Object.keys(STATUS_CFG) as TopicStatus[]).map((s) => (
							<option
								key={s}
								value={s}
							>
								{STATUS_CFG[s].label}
							</option>
						))}
					</select>
				</FormField>
				<FormField label='Phân loại'>
					<select
						className={styles.formSelect}
						value={categoryId}
						onChange={(e) => setCategoryId(e.target.value)}
					>
						<option value=''>— Giữ nguyên —</option>
						{categories.map((c) => (
							<option
								key={c.id}
								value={c.id}
							>
								{c.name}
							</option>
						))}
					</select>
				</FormField>
			</div>
			<FormField label='Khoa / Phòng'>
				<select
					className={styles.formSelect}
					value={departmentId}
					onChange={(e) => setDepartmentId(e.target.value)}
				>
					<option value=''>— Giữ nguyên —</option>
					{departments.map((dp) => (
						<option
							key={dp.id}
							value={dp.id}
						>
							{dp.name}
						</option>
					))}
				</select>
			</FormField>
		</Modal>
	);
}
