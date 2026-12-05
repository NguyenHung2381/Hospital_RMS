import { Modal, ModalActions } from '@/shared/components';
import { FormField } from '@/shared/components/Input/FormField';
import m from '@/shared/components/Modal/Modal.module.css';
import { useState } from 'react';
import { BadgeSvg } from '@/assets/icons';
import type { SeminarParticipant } from '../types/seminar.type';
import styles from '../pages/Seminar.module.css';

export function IssueCmeModal({
	targets,
	notEligible = 0,
	defaultYear,
	registerLastSeq,
	loading,
	onClose,
	onConfirm,
}: {
	targets: SeminarParticipant[];
	/** Số người đã chọn nhưng chưa điểm danh / chưa làm bài kiểm tra — bị bỏ qua */
	notEligible?: number;
	defaultYear: number | null;
	registerLastSeq: number | null;
	loading: boolean;
	onClose: () => void;
	onConfirm: (year: number) => void;
}) {
	const [year, setYear] = useState<string>(
		defaultYear ? String(defaultYear) : String(new Date().getFullYear()),
	);
	const pending = targets.filter((t) => t.cme_seq == null);
	const from = (registerLastSeq ?? 0) + 1;
	const to = from + pending.length - 1;

	return (
		<Modal
			open
			onClose={onClose}
			icon={<BadgeSvg />}
			title='Cấp số quyết định CME'
			className={`${styles.modal} ${styles.modalSm}`}
			bodyClassName={`${styles.modalBody} ${m.stack}`}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={() => onConfirm(Number(year))}
					loading={loading}
					disabled={pending.length === 0 || !/^\d{4}$/.test(year)}
					confirmLabel={`Cấp ${pending.length || ''} số`}
				/>
			}
		>
			<FormField
				label='Năm chu trình CME'
				help='Số chạy liên tục theo năm, không tự dồn khi thu hồi.'
			>
				<input
					className={styles.formInput}
					value={year}
					onChange={(e) => setYear(e.target.value)}
					inputMode='numeric'
				/>
			</FormField>
			{notEligible > 0 && (
				<p className={`${m.deleteDesc} ${styles.muted}`}>
					Bỏ qua {notEligible} người tự đăng ký chưa điểm danh, chưa làm bài kiểm tra hoặc chưa đạt điểm.
				</p>
			)}
			{pending.length === 0 ? (
				<p className={`${m.deleteDesc} ${styles.muted}`}>
					Không có người nào cần / đủ điều kiện cấp số CME.
				</p>
			) : (
				<p className={m.deleteDesc}>
					Cấp cho <strong>{pending.length}</strong> người — dải số dự kiến{' '}
					<strong className={styles.mono}>
						{String(from).padStart(4, '0')}–{String(to).padStart(4, '0')}
					</strong>{' '}
					/ {year}.
				</p>
			)}
		</Modal>
	);
}
