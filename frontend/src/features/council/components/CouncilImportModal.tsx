import { useId, useState } from 'react';
import { CheckSvg, UploadSvg } from '@/assets/icons';
import { FileDropzone, HelpTip, Modal, ModalActions, ModalCancelButton } from '@/shared/components';
import m from '@/shared/components/Modal/Modal.module.css';
import { ImportTemplateNote } from '@/shared/components/Excel/ImportTemplateNote';
import {
	downloadCouncilImportTemplate,
	importCouncilsExcel,
	type ImportExcelResult,
} from '../api/councilApi';
import type { ResearchRound } from '../../round/types/round.type';
import { SEAT_ROLE_LABELS, SESSION_LABELS } from '../types/council.type';
import styles from '../pages/Council.module.css';
import { useAsyncAction } from '@/shared/hooks/useAsyncAction';

// Nhập hội đồng từ file Excel lịch bảo vệ (format chuẩn bệnh viện): chọn đợt +
// file → dry-run xem trước từng hội đồng/ghế/đề tài match được → xác nhận nhập.
export function CouncilImportModal({
	rounds,
	onClose,
	onDone,
}: {
	rounds: ResearchRound[];
	onClose: () => void;
	onDone: () => void;
}) {
	const uid = useId();
	const [roundId, setRoundId] = useState(rounds[0]?.id ?? '');
	const [file, setFile] = useState<File | null>(null);
	const { loading, run } = useAsyncAction();
	const [error, setError] = useState('');
	const [preview, setPreview] = useState<ImportExcelResult | null>(null);
	const [result, setResult] = useState<ImportExcelResult | null>(null);

	const runDryRun = async (f: File, rid: string) => {
		setError('');
		setPreview(null);
		await run(async () => {
			setPreview(await importCouncilsExcel(rid, f, true));
		}, 'Đọc file thất bại', setError);
	};

	const onPickFile = (f: File | null) => {
		setFile(f);
		setResult(null);
		if (f && roundId) runDryRun(f, roundId);
	};

	const onChangeRound = (rid: string) => {
		setRoundId(rid);
		setResult(null);
		if (file && rid) runDryRun(file, rid);
	};

	// Hội đồng không còn đề tài nào thực sự gán thì bị bỏ qua khi nhập; bộ 5 người
	// trùng hội đồng đã có thì bổ sung đề tài vào hội đồng đó thay vì tạo mới.
	const willAssign = preview?.councils?.filter((c) => c.topics_to_assign > 0) ?? [];
	const toCreate = willAssign.filter((c) => !c.duplicate).length;
	const toExtend = willAssign.length - toCreate;
	const commitLabel =
		toCreate || !toExtend
			? `Nhập ${toCreate} hội đồng${toExtend ? `, bổ sung ${toExtend} hội đồng có sẵn` : ''}`
			: `Bổ sung ${toExtend} hội đồng có sẵn`;

	const commit = async () => {
		if (!file || !roundId) return;
		setError('');
		await run(async () => {
			setResult(await importCouncilsExcel(roundId, file, false));
			onDone();
		}, 'Nhập hội đồng thất bại', setError);
	};

	return (
		<Modal
			open
			onClose={onClose}
			title='Nhập hội đồng từ Excel'
			icon={<UploadSvg />}
			size='lg'
			bodyClassName={styles.modalBody}
			footer={
				result ? (
					<ModalCancelButton onClick={onClose}>Đóng</ModalCancelButton>
				) : (
					<ModalActions
						onCancel={onClose}
						onConfirm={commit}
						loading={loading}
						disabled={!preview || willAssign.length === 0}
						confirmLabel={commitLabel}
					/>
				)
			}
		>
			{!result && (
				<>
					<div className={styles.formGroup}>
						<span className={m.formLabelRow}>
							<label
								htmlFor={`${uid}-f1`}
								className={styles.formLabel}
							>
								Đợt nghiên cứu
							</label>
							<HelpTip>Hội đồng tạo ra ở trạng thái Nháp — rà lại trước khi chốt.</HelpTip>
						</span>
						<select
							id={`${uid}-f1`}
							className={styles.formInput}
							value={roundId}
							onChange={(e) => onChangeRound(e.target.value)}
						>
							{rounds.map((r) => (
								<option key={r.id} value={r.id}>
									{r.name} ({r.year})
								</option>
							))}
						</select>
					</div>
					<ImportTemplateNote
						download={() => downloadCouncilImportTemplate(roundId)}
						fileName='mau-nhap-hoi-dong.xlsx'
						onError={setError}
						disabled={!roundId}
					>
						Mỗi dòng là 1 đề tài kèm họ tên 5 người trong hội đồng. File mẫu đã điền sẵn các đề tài chưa có hội
						đồng của đợt đang chọn.
					</ImportTemplateNote>
					<div className={styles.formGroup}>
						<label htmlFor={`${uid}-f2`} className={styles.formLabel}>File Excel (.xlsx)</label>
						<FileDropzone
							id={`${uid}-f2`}
							value={file}
							onChange={onPickFile}
							accept='.xlsx'
							disabled={loading}
						/>
					</div>
					{loading && (
						<div className={styles.modalSub}>
							<span className={styles.spinner} /> Đang đọc file…
						</div>
					)}
					{error && (
						<div
							className={styles.fieldError}
							role='alert'
						>
							{error}
						</div>
					)}

					{preview?.councils && (
						<>
							<div className={styles.warnBox}>
								<CheckSvg />
								<span>
									Đọc được {preview.councils.length} hội đồng,{' '}
									{preview.topics_matched}/{preview.topics_total} đề tài
									sẽ được gán hoặc bổ sung vào hội đồng.
								</span>
							</div>
							{preview.warnings.length > 0 && (
								<ul className={styles.deleteDesc}>
									{preview.warnings.map((w, i) => (
										<li key={i}>{w}</li>
									))}
								</ul>
							)}
							<div className={styles.createdCouncilsSection}>
								{preview.councils.map((c) => (
									<div key={c.name} className={styles.createdCouncilCard}>
										<div className={styles.createdCouncilHeader}>
											<span className={styles.createdCouncilName}>
												{c.name}
												{c.duplicate
													? c.topics_to_assign > 0
														? ` — trùng hội đồng ${c.duplicate_of ?? ''}, sẽ bổ sung đề tài`
														: ' — trùng, sẽ bỏ qua'
													: c.topics_to_assign > 0
														? ''
														: ' — không có đề tài để gán, sẽ bỏ qua'}
											</span>
											<span className={styles.createdCouncilGroup}>
												{[c.specialty_group, c.location]
													.filter(Boolean)
													.join(' · ')}
											</span>
										</div>
										<div className={styles.createdCouncilMembers}>
											{c.seats.map((s) => (
												<div key={s.role} className={styles.createdMemberRow}>
													<span className={styles.createdMemberRole}>
														{SEAT_ROLE_LABELS[s.role]}
													</span>
													{s.matched ? (
														<>
															<span
																className={styles.createdMemberName}
																title={s.raw_name}
															>
																{s.matched.full_name}
																{s.matched.type === 'external'
																	? ' (ngoài viện)'
																	: ''}
															</span>
															<span className={styles.createdMemberDept}>
																{s.matched.department_name || ''}
															</span>
														</>
													) : (
														<span
															className={`${styles.createdMemberName} ${styles.memberError}`}
															title={s.error}
														>
															{s.raw_name} — {s.error}
														</span>
													)}
												</div>
											))}
										</div>
										<div className={`${styles.modalSub} ${styles.councilFoot}`}>
											{c.topics_to_assign}/{c.topics.length} đề tài sẽ được{' '}
											{c.duplicate ? 'bổ sung' : 'gán'}
											{c.topics.some((t) => t.session) &&
												` (${c.topics.filter((t) => t.session === 'morning').length} ${SESSION_LABELS.morning.toLowerCase()}, ${c.topics.filter((t) => t.session === 'afternoon').length} ${SESSION_LABELS.afternoon.toLowerCase()})`}
											{(() => {
												const n = c.topics.reduce(
													(s, t) => s + t.substitutes.length,
													0,
												);
												return n > 0 ? ` · ${n} ghế thay thế theo đề tài` : '';
											})()}
										</div>
									</div>
								))}
							</div>
						</>
					)}
				</>
			)}

			{result && (
				<>
					<div className={styles.warnBox}>
						<CheckSvg />
						<span>
							Đã nhập {result.councils_created} hội đồng
							{result.councils_extended
								? `, bổ sung đề tài cho ${result.councils_extended} hội đồng có sẵn`
								: ''}
							, gán {result.topics_assigned} đề tài.
						</span>
					</div>
					{result.warnings.length > 0 && (
						<ul className={styles.deleteDesc}>
							{result.warnings.map((w, i) => (
								<li key={i}>{w}</li>
							))}
						</ul>
					)}
				</>
			)}
		</Modal>
	);
}
