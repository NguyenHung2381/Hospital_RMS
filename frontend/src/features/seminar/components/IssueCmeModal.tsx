import { Modal, ModalActions } from '@/shared/components';
import { FormField } from '@/shared/components/Input/FormField';
import m from '@/shared/components/Modal/Modal.module.css';
import { useEffect, useState } from 'react';
import { AlertSvg, BadgeSvg } from '@/assets/icons';
import type { SeminarParticipant } from '../types/seminar.type';
import { getCmeStats } from '../api/seminarApi';
import { formatDateVN } from '@/shared/utils/formatDate';
import styles from '../pages/Seminar.module.css';

export function IssueCmeModal({
	targets,
	notEligible = 0,
	defaultYear,
	eventEndDate,
	loading,
	onClose,
	onConfirm,
}: {
	targets: SeminarParticipant[];
	/** Số người đã chọn nhưng chưa điểm danh / chưa làm bài kiểm tra — bị bỏ qua */
	notEligible?: number;
	defaultYear: number | null;
	/** Ngày kết thúc hội thảo — chưa qua thì cảnh báo (cấp CME trước khi diễn ra) */
	eventEndDate?: string | null;
	loading: boolean;
	onClose: () => void;
	onConfirm: (year: number) => void;
}) {
	const [year, setYear] = useState<string>(
		defaultYear ? String(defaultYear) : String(new Date().getFullYear()),
	);
	const pending = targets.filter((t) => t.cme_seq == null);
	// Số cuối của sổ năm đang nhập (dải dự kiến tiếp nối từ đó). undefined = đang tải / lỗi.
	const [lastSeq, setLastSeq] = useState<{ year: string; seq: number | null } | null>(null);
	const validYear = /^\d{4}$/.test(year);
	useEffect(() => {
		if (!validYear) return;
		let cancelled = false;
		getCmeStats(Number(year))
			.then((st) => !cancelled && setLastSeq({ year, seq: st.last_seq ?? 0 }))
			.catch(() => !cancelled && setLastSeq({ year, seq: null }));
		return () => {
			cancelled = true;
		};
	}, [year, validYear]);
	const seq = lastSeq?.year === year ? lastSeq.seq : undefined;
	const from = (seq ?? 0) + 1;
	const to = from + pending.length - 1;
	// So theo ngày (giờ VN) — hội thảo kết thúc hôm nay vẫn cấp bình thường
	const notEnded =
		!!eventEndDate && eventEndDate.slice(0, 10) > new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });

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
			{notEnded && pending.length > 0 && (
				<div className={`${styles.noticeBox} ${styles.noticeWarn}`}>
					<AlertSvg aria-hidden='true' />
					<span>
						Hội thảo chưa kết thúc (đến {formatDateVN(eventEndDate)}). Số quyết định CME thường chỉ cấp sau
						khi hội thảo diễn ra — kiểm tra lại trước khi cấp.
					</span>
				</div>
			)}
			{pending.length === 0 ? (
				<p className={`${m.deleteDesc} ${styles.muted}`}>
					Không có người nào cần / đủ điều kiện cấp số CME.
				</p>
			) : (
				<p className={m.deleteDesc}>
					Cấp cho <strong>{pending.length}</strong> người
					{validYear && seq !== null && (
						<>
							{' '}— dải số dự kiến{' '}
							<strong className={styles.mono}>
								{seq === undefined
									? '…'
									: [...new Set([from, to])].map((n) => String(n).padStart(4, '0')).join('–')}
							</strong>{' '}
							/ {year}
						</>
					)}
					.
				</p>
			)}
		</Modal>
	);
}
