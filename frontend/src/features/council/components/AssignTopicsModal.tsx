import { useCallback, useEffect, useState } from 'react';
import { DocPlusSvg } from '@/assets/icons';
import { getUnassignedTopics } from '../api/councilApi';
import type { Council, CouncilTopic } from '../types/council.type';
import { InlineLoading, Modal, ModalActions } from '@/shared/components';
import styles from '../pages/Council.module.css';

export function AssignTopicsModal({
	council,
	onClose,
	onSave,
	loading,
}: {
	council: Council;
	onClose: () => void;
	// Ném lỗi khi gán không được (vd đề tài vừa được người khác gán) — modal tự báo
	onSave: (topicIds: string[]) => Promise<void>;
	loading: boolean;
}) {
	const [topics, setTopics] = useState<CouncilTopic[]>([]);
	const [isLoading, setIsLoading] = useState(true);
	const [selected, setSelected] = useState<Set<string>>(new Set());
	const [error, setError] = useState('');

	// Tải (lại) danh sách đề tài chưa gán; bỏ chọn đề tài không còn trong danh sách
	const loadTopics = useCallback(
		() =>
			getUnassignedTopics(council.round_id).then((list) => {
				setTopics(list);
				const free = new Set(list.map((t) => t.id));
				setSelected((prev) => new Set([...prev].filter((id) => free.has(id))));
			}),
		[council.round_id],
	);

	useEffect(() => {
		loadTopics()
			.catch(() => setError('Không thể tải danh sách đề tài'))
			.finally(() => setIsLoading(false));
	}, [loadTopics]);

	const toggle = (id: string) => {
		// Đã chọn lại thì bỏ lỗi "chọn ít nhất một đề tài" của lần bấm trước
		setError((e) => (e === 'Vui lòng chọn ít nhất một đề tài' ? '' : e));
		setSelected((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	};

	const handleSave = async () => {
		if (selected.size === 0) {
			setError('Vui lòng chọn ít nhất một đề tài');
			return;
		}
		setError('');
		try {
			await onSave([...selected]);
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Gán đề tài thất bại');
			// Danh sách có thể đã cũ (người khác vừa gán) — tải lại để chọn lại
			loadTopics().catch(() => {});
		}
	};

	return (
		<Modal
			open
			onClose={onClose}
			icon={<DocPlusSvg />}
			title='Gán đề tài vào hội đồng'
			subtitle={council.name}
			className={styles.modal}
			bodyClassName={styles.modalBody}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={handleSave}
					loading={loading}
					disabled={topics.length === 0}
					confirmLabel={<>Gán {selected.size > 0 ? `(${selected.size})` : ''}</>}
				/>
			}
		>
			{isLoading ? (
				<InlineLoading label='Đang tải…' />
			) : topics.length === 0 ? (
				<div className={styles.emptyState}>
					<div className={styles.emptyDesc}>
						Không còn đề tài nào chưa gán trong đợt này.
					</div>
				</div>
			) : (
				<div className={styles.checkList}>
					{topics.map((t) => (
						<label
							key={t.id}
							className={styles.checkRow}
						>
							<input
								type='checkbox'
								checked={selected.has(t.id)}
								onChange={() => toggle(t.id)}
							/>
							<div style={{ minWidth: 0 }}>
								<div className={styles.topicTitle}>{t.title}</div>
								{t.department_name && <div className={styles.topicDept}>{t.department_name}</div>}
							</div>
						</label>
					))}
				</div>
			)}
			{error && <div className={styles.fieldError}>{error}</div>}
		</Modal>
	);
}
