import { useId, useState } from 'react';
import type { SimpleItem } from '../api/topicApi';
import { exportTopicsExcel } from '../api/topicApi';
import styles from '../pages/Topic.module.css';
import { AlertSvg as IcAlert } from '@/assets/icons';
import { HelpTip, Modal, ModalActions } from '@/shared/components';
import m from '@/shared/components/Modal/Modal.module.css';
import { useAsyncAction } from '@/shared/hooks/useAsyncAction';

interface ExportExcelModalProps {
	totalCount: number;
	filteredCount: number;
	/** Lấy id theo phạm vi ngay lúc xuất — không giữ cả bảng trong bộ nhớ */
	fetchExportIds: (scope: 'filtered' | 'all') => Promise<string[]>;
	categories: SimpleItem[];
	levels: SimpleItem[];
	rounds: SimpleItem[];
	departments: SimpleItem[];
	onClose: () => void;
}

export function ExportExcelModal({
	totalCount,
	filteredCount,
	fetchExportIds,
	onClose,
}: ExportExcelModalProps) {
	const currentYear = new Date().getFullYear();
	const year = String(currentYear);

	const [scope, setScope] = useState<'filtered' | 'all'>('filtered');
	const [fileName, setFileName] = useState(`lich-bao-ve-de-tai-${year}`);
	const [refNumber, setRefNumber] = useState('');
	const [refDate, setRefDate] = useState('');
	const { loading, run } = useAsyncAction();
	const [error, setError] = useState('');
	const [customTitle, setCustomTitle] = useState(
		`LỊCH BẢO VỆ ĐỀ CƯƠNG SÁNG KIẾN, ĐỀ TÀI NGHIÊN CỨU KHOA HỌC CẤP CƠ SỞ NĂM ${year}`,
	);
	const [customSubtitle, setCustomSubtitle] = useState(
		`(Danh sách đề tài nghiên cứu khoa học cấp cơ sở năm ${year})`,
	);

	const uid = useId();
	const exportCount = scope === 'all' ? totalCount : filteredCount;

	const handleExport = async () => {
		setError('');
		await run(async () => {
			const ids = await fetchExportIds(scope);
			const blob = await exportTopicsExcel({
				ids,
				fileName: fileName.trim() || `lich-bao-ve-de-tai-${year}`,
				customTitle,
				customSubtitle,
				refNumber,
				refDate,
			});
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = `${fileName.trim() || `lich-bao-ve-de-tai-${year}`}.xlsx`;
			document.body.appendChild(a);
			a.click();
			document.body.removeChild(a);
			URL.revokeObjectURL(url);
			onClose();
		}, 'Lỗi xuất file Excel', setError);
	};

	// Đang xuất thì không cho đóng (Esc, bấm nền, nút X).
	const requestClose = () => {
		if (!loading) onClose();
	};

	return (
		<Modal
			open
			onClose={requestClose}
			title='Xuất Excel'
			subtitle='Lịch bảo vệ đề tài — theo mẫu bệnh viện'
			closeOnBackdrop={!loading}
			bodyClassName={styles.modalBody}
			footer={
				<>
					{error && (
						<span
							role='alert'
							className={styles.footerError}
						>
							<IcAlert /> {error}
						</span>
					)}
					<ModalActions
						onCancel={onClose}
						onConfirm={() => void handleExport()}
						loading={loading}
						disabled={exportCount === 0}
						confirmLabel={loading ? 'Đang xuất...' : `Tải xuống ${exportCount} đề tài`}
					/>
				</>
			}
		>
			{/* ── TIÊU ĐỀ TÙY CHỈNH ── */}
			<div className={styles.exportSection}>
				<div className={styles.formSection}>Tiêu đề văn bản</div>
				<div className={styles.formGroup}>
					<label
						className={styles.formLabel}
						htmlFor={`${uid}-title`}
					>
						Dòng tiêu đề chính
					</label>
					<textarea
						id={`${uid}-title`}
						className={`${styles.formInput} ${styles.exportTextarea}`}
						value={customTitle}
						onChange={(e) => setCustomTitle(e.target.value)}
						rows={2}
					/>
				</div>
				<div className={styles.formGroup}>
					<span className={m.formLabelRow}>
						<label
							className={styles.formLabel}
							htmlFor={`${uid}-f1`}
						>
							Dòng phụ đề
						</label>
						<HelpTip>In nghiêng bên dưới dòng tiêu đề chính.</HelpTip>
					</span>
					<textarea
						id={`${uid}-f1`}
						className={`${styles.formInput} ${styles.exportTextarea}`}
						value={customSubtitle}
						onChange={(e) => setCustomSubtitle(e.target.value)}
						rows={2}
					/>
				</div>
			</div>

			{/* ── THÔNG TIN VĂN BẢN ── */}
			<div className={styles.exportSection}>
				<div className={styles.formSection}>Thông tin văn bản (tùy chọn)</div>
				<div className={styles.formRow}>
					<div className={styles.formGroup}>
						<label
							className={styles.formLabel}
							htmlFor={`${uid}-f2`}
						>
							Số thông báo
						</label>
						<input
							id={`${uid}-f2`}
							className={styles.formInput}
							value={refNumber}
							onChange={(e) => setRefNumber(e.target.value)}
							placeholder='Ví dụ: 38'
						/>
					</div>
					<div className={styles.formGroup}>
						<label
							className={styles.formLabel}
							htmlFor={`${uid}-f3`}
						>
							Ngày thông báo
						</label>
						<input
							id={`${uid}-f3`}
							className={styles.formInput}
							value={refDate}
							onChange={(e) => setRefDate(e.target.value)}
							placeholder='Ví dụ: 16/01/2026'
						/>
					</div>
				</div>
			</div>

			{/* ── PHẠM VI ── */}
			<div className={styles.exportSection}>
				<div
					id={`${uid}-scope`}
					className={styles.formSection}
				>
					Phạm vi xuất
				</div>
				<div
					className={styles.exportScope}
					role='radiogroup'
					aria-labelledby={`${uid}-scope`}
				>
					{(
						[
							{
								value: 'filtered',
								label: 'Danh sách đang lọc',
								count: filteredCount,
							},
							{ value: 'all', label: 'Tất cả đề tài', count: totalCount },
						] as const
					).map((opt) => (
						<button
							key={opt.value}
							type='button'
							role='radio'
							aria-checked={scope === opt.value}
							className={`${styles.exportScopeOpt} ${scope === opt.value ? styles.exportScopeOptOn : ''}`}
							onClick={() => setScope(opt.value)}
						>
							<span className={styles.exportScopeLabel}>{opt.label}</span>
							<span className={styles.exportScopeCount}>{opt.count} đề tài</span>
						</button>
					))}
				</div>
			</div>

			{/* ── TÊN FILE ── */}
			<div className={styles.exportSection}>
				<label
					className={styles.formSection}
					htmlFor={`${uid}-file`}
				>
					Tên file
				</label>
				<div className={styles.exportFileRow}>
					<input
						id={`${uid}-file`}
						className={styles.formInput}
						value={fileName}
						onChange={(e) => setFileName(e.target.value)}
						maxLength={80}
					/>
					<span className={styles.exportFileExt}>.xlsx</span>
				</div>
			</div>
		</Modal>
	);
}
