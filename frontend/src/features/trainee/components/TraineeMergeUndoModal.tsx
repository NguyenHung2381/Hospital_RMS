import { useEffect, useState } from 'react';
import { AlertSvg, HistorySvg, InfoSvg } from '@/assets/icons';
import { Modal, ModalActions } from '@/shared/components';
import { showToast } from '@/shared/utils/feedback';
import { formatDateVN } from '@/shared/utils/formatDate';
import { genderLabel } from '@/shared/utils/gender';
import { formatStamp } from '@/features/signing/utils/formatStamp';
import { previewUndoTraineeMerge, undoTraineeMerge } from '../api/traineeApi';
import type { TraineeMergeRestoreCounts, TraineeMergeUndoPreview, TraineeMergeUndoResult } from '../types/trainee.type';
import { DATE_FIELDS, FIELD_LABEL } from '../utils/mergeFields';
import styles from './TraineeMerge.module.css';

const ACCOUNT_LABEL: Record<string, string> = {
	user_id: 'Tài khoản đăng nhập',
	account_granted: 'Đã cấp tài khoản',
	account_granted_at: 'Ngày cấp tài khoản',
	staff_user_id: 'Tài khoản nhân viên',
	is_employee: 'Nhân viên bệnh viện',
	is_active: 'Đang hoạt động',
};
const fieldLabel = (f: string) => FIELD_LABEL[f] ?? ACCOUNT_LABEL[f] ?? f;

const errMsg = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

function valueText(field: string, v: string | number | boolean | null) {
	if (v == null || v === '') return 'Trống';
	if (typeof v === 'boolean') return v ? 'Có' : 'Không';
	if (DATE_FIELDS.has(field)) return formatDateVN(String(v));
	if (field === 'account_granted_at') return formatStamp(String(v));
	if (field === 'gender') return genderLabel(String(v)) || String(v);
	if (field === 'avatar_url') return 'Ảnh khác';
	return String(v);
}

function restoreParts(r: TraineeMergeRestoreCounts) {
	return [
		r.enrollments ? `${r.enrollments} ghi danh` : null,
		r.documents ? `${r.documents} hồ sơ PDF` : null,
		r.fingers ? `${r.fingers} vân tay` : null,
		r.punches ? `${r.punches} lượt chấm` : null,
		r.account ? 'tài khoản đăng nhập' : null,
	].filter(Boolean);
}

/**
 * Hoàn tác 1 lần gộp học viên: mở lại các hồ sơ bị gộp, chuyển ngược dữ liệu, hồ sơ giữ lại
 * trở về như trước khi gộp. Backend: GET rồi POST /trainees/merges/:id/undo.
 */
export function TraineeMergeUndoModal({
	logId,
	onClose,
	onUndone,
}: {
	logId: number;
	onClose: () => void;
	onUndone: (r: TraineeMergeUndoResult) => void;
}) {
	const [data, setData] = useState<TraineeMergeUndoPreview | null>(null);
	const [error, setError] = useState('');
	// Hoàn tác vì gộp nhầm ⇒ mặc định đánh dấu là những người khác nhau
	const [dismiss, setDismiss] = useState(true);
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		let stale = false;
		previewUndoTraineeMerge(logId)
			.then((r) => {
				if (!stale) setData(r);
			})
			.catch((e) => {
				if (!stale) setError(errMsg(e, 'Không tải được thông tin lần gộp'));
			});
		return () => {
			stale = true;
		};
	}, [logId]);

	const blocked = !!data?.blockers.length;

	const submit = async () => {
		if (!data || blocked) return;
		setSaving(true);
		try {
			const r = await undoTraineeMerge(logId, dismiss);
			showToast(
				'success',
				`Đã hoàn tác: mở lại ${r.restored_ids.length} hồ sơ (${r.restored_ids.join(', ')})`,
			);
			onUndone(r);
		} catch (e) {
			showToast('error', errMsg(e, 'Hoàn tác gộp thất bại'));
		} finally {
			setSaving(false);
		}
	};

	return (
		<Modal
			open
			onClose={onClose}
			size='lg'
			icon={<HistorySvg />}
			title='Hoàn tác gộp học viên'
			subtitle={data ? `Lần gộp lúc ${formatStamp(data.merged_at)}` : undefined}
			closeOnBackdrop={!saving}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={submit}
					loading={saving}
					disabled={!data || blocked}
					confirmIcon={<HistorySvg />}
					confirmLabel='Hoàn tác gộp'
				/>
			}
		>
			{error ? (
				<div className={styles.blocker}>
					<AlertSvg />
					<div>{error}</div>
				</div>
			) : !data ? (
				<div className={styles.loading}>Đang kiểm tra lần gộp…</div>
			) : (
				<div className={styles.body}>
					{data.blockers.length > 0 && (
						<div
							className={styles.blocker}
							role='alert'
						>
							<AlertSvg />
							<div>
								<strong>Chưa hoàn tác được</strong>
								<ul>
									{data.blockers.map((b) => (
										<li key={b}>{b}</li>
									))}
								</ul>
							</div>
						</div>
					)}
					{data.warnings.length > 0 && (
						<div className={styles.warning}>
							<AlertSvg />
							<div>
								<strong>Lưu ý</strong>
								<ul>
									{data.warnings.map((w) => (
										<li key={w}>{w}</li>
									))}
								</ul>
							</div>
						</div>
					)}

					<section>
						<h3 className={styles.sectionTitle}>Hồ sơ được mở lại</h3>
						<p className={styles.sectionHint}>
							Hiện lại trong danh sách và nhận lại dữ liệu đã chuyển sang {data.kept.full_name ?? data.kept.id} (
							{data.kept.id}).
						</p>
						<div className={styles.fieldList}>
							{data.merged.map((m) => {
								const parts = restoreParts(m.restore);
								return (
									<div
										key={m.id}
										className={styles.undoRow}
									>
										<div className={styles.groupMemberMain}>
											<span className={styles.memberName}>{m.full_name ?? m.id}</span>
											<span className={styles.memberId}>{m.id}</span>
										</div>
										<span className={styles.facts}>
											{parts.length ? `Trả lại ${parts.join(', ')}` : 'Không có dữ liệu đi theo'}
										</span>
									</div>
								);
							})}
						</div>
					</section>

					<section>
						<h3 className={styles.sectionTitle}>Hồ sơ giữ lại {data.kept.id}</h3>
						{data.kept_fields.length > 0 && (
							<p className={styles.sectionHint}>
								Đã sửa sau khi gộp nên giữ nguyên: {data.kept_fields.map(fieldLabel).join(', ')}.
							</p>
						)}
						{data.field_changes.length === 0 ? (
							<p className={styles.sectionHint}>Thông tin cá nhân không đổi.</p>
						) : (
							<>
								<p className={styles.sectionHint}>Trở về thông tin trước khi gộp:</p>
								<div className={styles.fieldList}>
									{data.field_changes.map((c) => (
										<div
											key={c.field}
											className={styles.undoRow}
										>
											<span className={styles.fieldLabel}>{fieldLabel(c.field)}</span>
											<span className={styles.facts}>
												<s className={styles.undoFrom}>{valueText(c.field, c.from)}</s>
												{' → '}
												<strong>{valueText(c.field, c.to)}</strong>
											</span>
										</div>
									))}
								</div>
							</>
						)}
					</section>

					<label className={styles.undoCheck}>
						<input
							type='checkbox'
							checked={dismiss}
							onChange={(e) => setDismiss(e.target.checked)}
						/>
						<span>
							Đây là những người khác nhau — không hiện lại trong danh sách Học viên trùng
						</span>
					</label>

					{!blocked && (
						<div className={styles.summary}>
							<InfoSvg />
							<div>
								Máy chấm công tự cập nhật: hồ sơ mở lại được đẩy xuống máy cùng vân tay, mã ghép tạm của lần gộp bị
								gỡ.
							</div>
						</div>
					)}
				</div>
			)}
		</Modal>
	);
}
