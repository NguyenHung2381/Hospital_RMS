import { useCallback, useEffect, useState } from 'react';
import { BadgeSvg, HistorySvg, KeySvg, LockSvg, RefreshSvg, TrashSvg } from '@/assets/icons';
import { Modal } from '@/shared/components/Modal';
import {
	Button,
	confirmDialog,
	DatePicker,
	ErrorState,
	HelpTip,
	InlineLoading,
	promptDialog,
	RowAction,
	ToolButton,
} from '@/shared/components';
import { usePermission } from '@/shared/hooks/usePermission';
import { showToast } from '@/shared/utils/feedback';
import { formatDateVN, formatStamp } from '@/shared/utils/formatDate';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import {
	getGradeHistory,
	getGradebook,
	issueCertificatesBulk,
	lockGrades,
	retakeGrade,
	saveGradesBulk,
	syncCourseCme,
	unlockGrades,
	type CourseCmeSyncResult,
} from '../api/courseApi';
import type { useCourseDetail } from '../hooks/useCourseDetail';
import {
	GRADE_FLAG_LABEL,
	type GradePart,
	type Gradebook,
	type GradebookRow,
	type GradeHistoryItem,
} from '../types/course.type';
import { hasAnyScore } from '../utils/gradeStatus';
import { GradebookTable } from './GradebookTable';
import styles from '../pages/Courses.module.css';
import { traineeDetailState } from '../../trainee/utils/detailNav';

const PART_LABEL: Record<GradePart, string> = { theory: 'LT', practice: 'TH' };

const cmeSyncMessage = (r: CourseCmeSyncResult) => {
	const parts = [
		r.trainees == null
			? 'học viên: công tắc đang tắt'
			: `${r.trainees} học viên${r.trainees_pending ? ' (chờ người quản lý CME duyệt)' : ''}`,
		r.lecturers == null
			? `giảng viên: ${r.lecturer_enabled ? 'điểm chưa khóa' : 'công tắc đang tắt'}`
			: `${r.lecturers} giảng viên${r.lecturers_pending ? ' (chờ người quản lý CME duyệt)' : ''}`,
	];
	if (r.trainees_withdrawn) parts.push(`từ chối ${r.trainees_withdrawn} dòng CME của giấy đã thu hồi`);
	return `Đã ghi lại CME — ${parts.join(', ')}`;
};
const SOURCE_LABEL: Record<GradeHistoryItem['source'], string> = {
	manual: 'Nhập tay',
	exam: 'Bài thi',
	import: 'Nhập Excel',
	retake: 'Mở thi lại',
	unlock: 'Mở khóa',
};

/** Bước cuối: nhập điểm Lý thuyết + Thực hành → khóa điểm → cấp giấy chứng nhận cho người Đạt.
 *  `programId`: đang làm việc trong 1 chương trình — bảng điểm chỉ học viên của chương trình đó;
 *  khóa điểm / cấp giấy chứng nhận / ghi CME vẫn áp dụng cả khóa (backend tính theo khóa). */
export function ResultsTab({
	courseId,
	d,
	programId,
}: {
	courseId: string;
	d: ReturnType<typeof useCourseDetail>;
	programId?: string;
}) {
	const { has } = usePermission();
	const [book, setBook] = useState<Gradebook | null>(null);
	const [error, setError] = useState('');
	const [busy, setBusy] = useState(false);
	const [certExpiry, setCertExpiry] = useState('');
	const [historyOf, setHistoryOf] = useState<GradebookRow | null>(null);
	const [history, setHistory] = useState<GradeHistoryItem[]>([]);

	const load = useCallback(
		() =>
			getGradebook(courseId)
				.then((b) => {
					setBook(b);
					setError('');
				})
				.catch((err) => setError(err instanceof Error ? err.message : 'Không tải được bảng điểm')),
		[courseId],
	);
	useEffect(() => {
		void load();
	}, [load]);
	useRealtimeUpdate(['grade', 'certificate', 'attendance'], load);

	const run = async (fn: () => Promise<unknown>, ok?: string) => {
		setBusy(true);
		try {
			await fn();
			if (ok) showToast('success', ok);
			await Promise.all([load(), d.reload()]);
		} catch (err) {
			showToast('error', err instanceof Error ? err.message : 'Thao tác thất bại');
		} finally {
			setBusy(false);
		}
	};

	useEffect(() => {
		if (!historyOf) return;
		getGradeHistory(historyOf.enrollment_id)
			.then(setHistory)
			.catch(() => setHistory([]));
	}, [historyOf]);

	// Tải lại (realtime) lỗi thì giữ bảng: gỡ bảng là mất điểm đang gõ
	if (error && !book) return <ErrorState desc={error} onRetry={() => void load()} />;
	if (!book) return <InlineLoading label='Đang tải bảng điểm…' />;

	// Khóa điểm / cấp GCN tính trên cả khóa; bảng + số liệu hiển thị theo chương trình đang chọn.
	const toIssue = book.rows.filter((r) => r.computed.result === 'pass' && !r.certificate_id).length;
	const shown = programId ? { ...book, rows: book.rows.filter((r) => r.program_id === programId) } : book;
	const passed = shown.rows.filter((r) => r.computed.result === 'pass');
	const certOf = (row: GradebookRow) => d.certificates.find((c) => c.enrollment_id === row.enrollment_id);
	const toolbar = (
		<>
			{!book.locked ? (
				// Khóa điểm cả khóa là bước chốt quan trọng ⇒ nút có chữ, không chỉ icon ổ khóa
				<Button
					variant='secondary'
					icon={<LockSvg />}
					title='Khóa điểm cả khóa — sau khi khóa không ai sửa được, trừ người có quyền mở khóa'
					disabled={busy || !book.rows.length}
					onClick={async () => {
						const missing = book.rows.filter((r) => r.computed.result == null).length;
						const msg = missing
							? `Còn ${missing} học viên chưa đủ điểm. Vẫn khóa điểm?`
							: 'Khóa điểm cả khóa? Sau khi khóa chỉ người có quyền mở khóa mới sửa được.';
						const ok = await confirmDialog({ title: 'Khóa điểm cả khóa?', message: msg, confirmLabel: 'Khóa điểm' });
						if (ok) void run(() => lockGrades(courseId), 'Đã khóa điểm');
					}}
				>
					Khóa điểm
				</Button>
			) : (
				has('grades:unlock') && (
					<ToolButton
						label='Mở khóa điểm'
						hint='Điểm đang khóa — mở để sửa (cần ghi lý do)'
						icon={<KeySvg />}
						disabled={busy}
						onClick={async () => {
							const reason = await promptDialog({
								title: 'Mở khóa điểm',
								label: 'Lý do mở khóa điểm (ghi nhật ký)',
								multiline: true,
								confirmLabel: 'Mở khóa',
							});
							if (reason !== null) void run(() => unlockGrades(courseId, reason), 'Đã mở khóa điểm');
						}}
					/>
				)
			)}
			{book.locked && has('courses:approve') && (
				<ToolButton
					label='Ghi lại CME'
					hint='Tự cộng tín chỉ CME: học viên nội viện đã có giấy chứng nhận + giảng viên theo số tiết (Cài đặt hệ thống → Đào tạo)'
					icon={<RefreshSvg />}
					disabled={busy}
					onClick={() => {
						setBusy(true);
						syncCourseCme(courseId)
							.then((r) => showToast('success', cmeSyncMessage(r)))
							.catch((err) => showToast('error', err instanceof Error ? err.message : 'Ghi CME thất bại'))
							.finally(() => setBusy(false));
					}}
				/>
			)}
			{book.locked && has('courses:approve') && toIssue > 0 && (
				<>
					<DatePicker
						style={{ maxWidth: 170 }}
						placeholder='Không thời hạn'
						value={certExpiry}
						onChange={setCertExpiry}
					/>
					<button type='button'
						className={styles.btnPrimary}
						disabled={busy}
						onClick={() => {
							setBusy(true);
							issueCertificatesBulk(courseId, certExpiry || undefined)
								.then((r) => {
									showToast('success', `Đã cấp giấy chứng nhận cho ${r.issued} học viên đạt`);
									if (r.cme_failed > 0)
										showToast('error', `${r.cme_failed} giấy chưa ghi được tín chỉ CME — bấm "Ghi lại CME" để chạy lại.`);
								})
								.catch((err) => showToast('error', err instanceof Error ? err.message : 'Thao tác thất bại'))
								.finally(() => {
									setBusy(false);
									void Promise.all([load(), d.reload()]);
								});
						}}
					>
						<BadgeSvg /> Cấp giấy chứng nhận ({toIssue} người đạt{programId ? ' cả khóa' : ''})
					</button>
				</>
			)}
		</>
	);

	const rowActions = (row: GradebookRow) => {
		const cert = certOf(row);
		const retakeBtns = (['theory', 'practice'] as GradePart[])
			.filter(
				(p) =>
					!row.locked_at &&
					row.computed[p].passed === false &&
					row[`${p}_attempt`] < 1 + book.rules.maxRetakes,
			)
			.map((p) => (
				<RowAction
					key={p}
					title={`Thi lại ${PART_LABEL[p]}`}
					aria-label={`Mở lượt thi lại phần ${PART_LABEL[p]} cho ${row.trainee_name} (điểm cũ lưu ở lịch sử)`}
					tone='warn'
					disabled={busy}
					onClick={async () => {
						const ok = await confirmDialog({
							title: 'Mở lượt thi lại?',
							message: `Mở thi lại phần ${PART_LABEL[p]} cho ${row.trainee_name}?`,
							confirmLabel: 'Mở thi lại',
						});
						if (ok) void run(() => retakeGrade(row.enrollment_id, p), 'Đã mở lượt thi lại');
					}}
				>
					<RefreshSvg />
				</RowAction>
			));
		return (
			<>
				{retakeBtns}
				<RowAction
					title='Lịch sử điểm'
					aria-label={`Lịch sử điểm của ${row.trainee_name}`}
					onClick={() => setHistoryOf(row)}
				>
					<HistorySvg />
				</RowAction>
				{cert && (
					<>
						<span
							className={styles.certBadge}
							style={cert.status === 'revoked' ? { background: 'var(--tone-red-bg)', color: 'var(--tone-red-fg)' } : undefined}
							title={`Cấp ngày ${formatDateVN(cert.issue_date)}${cert.expiry_date ? ` · Hạn ${formatDateVN(cert.expiry_date)}` : ''}`}
						>
							{cert.cert_no} · {cert.status === 'revoked' ? 'Đã thu hồi' : 'Đã cấp'}
						</span>
						{has('courses:approve') &&
							(cert.status === 'active' ? (
								<button type='button'
									className={styles.actionBtn}
									title='Thu hồi giấy chứng nhận'
									aria-label={`Thu hồi giấy chứng nhận ${cert.cert_no}`}
									disabled={busy}
									onClick={async () => {
										// Hủy hộp thoại = không thu hồi (trước đây bấm Hủy vẫn thu hồi)
										const reason = await promptDialog({
											title: 'Thu hồi giấy chứng nhận',
											label: 'Lý do thu hồi (không bắt buộc)',
											multiline: true,
											confirmLabel: 'Thu hồi',
											tone: 'danger',
										});
										if (reason === null) return;
										void d.revokeCertificate(cert.id, reason || undefined).then(load);
									}}
								>
									<TrashSvg />
								</button>
							) : (
								<button type='button'
									className={styles.actionBtn}
									title='Xóa hẳn giấy chứng nhận'
									aria-label={`Xóa hẳn giấy chứng nhận ${cert.cert_no}`}
									disabled={busy}
									onClick={async () => {
										const ok = await confirmDialog({
											title: 'Xóa hẳn giấy chứng nhận?',
											message: `Giấy chứng nhận số ${cert.cert_no} sẽ bị xóa vĩnh viễn (không chỉ thu hồi) và không khôi phục được.`,
											confirmLabel: 'Xóa hẳn',
											tone: 'danger',
										});
										if (ok) void d.removeCertificate(cert.id).then(load);
									}}
								>
									<TrashSvg />
								</button>
							))}
					</>
				)}
			</>
		);
	};

	return (
		<>
			{/* Kết quả là thông tin chính của tab ⇒ số rõ, Đạt xanh / Chưa đạt đỏ, không phải 1 dòng chữ xám nhỏ */}
			<div className={styles.resultStats}>
				<span>
					<b>{shown.rows.length}</b> học viên
				</span>
				<span className={styles.resultPass}>
					Đạt <b>{passed.length}</b>
				</span>
				<span className={styles.resultFail}>
					Chưa đạt <b>{shown.rows.filter((r) => r.computed.result === 'fail').length}</b>
				</span>
				<span>
					Chưa đủ điểm <b>{shown.rows.filter((r) => r.computed.result == null && hasAnyScore(r)).length}</b>
				</span>
				<span>
					Chưa có điểm <b>{shown.rows.filter((r) => r.computed.result == null && !hasAnyScore(r)).length}</b>
				</span>
				{/* Giải thích cách nhập điểm: rê chuột vào (?) mới hiện */}
				<HelpTip label='Cách nhập điểm'>
					Điểm bài thi trên hệ thống tự điền vào cột LT/TH (quy về thang 10). Giảng viên nhập phần mình được phân ở
					cổng nhân viên.
					{programId && ' Khóa điểm và cấp giấy chứng nhận áp dụng cho cả khóa (mọi chương trình).'}
				</HelpTip>
			</div>
			<GradebookTable
				book={shown}
				fileName='bang-diem'
				toolbar={toolbar}
				rowActions={rowActions}
				traineeHref={has('trainees:read') ? (r) => `/admin/trainees/${r.trainee_id}?tab=results` : undefined}
				traineeLinkState={traineeDetailState('Về kết quả của khóa')}
				onSave={async (rows, source) => {
					const r = await saveGradesBulk(courseId, rows, source);
					showToast('success', `Đã lưu điểm ${r.saved} học viên`);
					await load();
				}}
			/>
			<Modal
				open={!!historyOf}
				onClose={() => setHistoryOf(null)}
				icon={<HistorySvg />}
				title='Lịch sử điểm'
				subtitle={historyOf?.trainee_name}
			>
				{history.length === 0 ? (
					<div className={styles.subEmpty}>Chưa có thay đổi nào.</div>
				) : (
					<div className={styles.subList}>
						{history.map((h) => (
							<div
								key={h.id}
								className={styles.subRow}
							>
								<div className={styles.subRowMain}>
									<div className={styles.subRowName}>
										{PART_LABEL[h.part]} lần {h.attempt_no}:{' '}
										{h.flag ? GRADE_FLAG_LABEL[h.flag] : h.score != null ? String(h.score).replace('.', ',') : '—'}
									</div>
									<div className={styles.subRowMeta}>
										{SOURCE_LABEL[h.source] ?? h.source} · {h.changed_by_name ?? '—'} ·{' '}
										{formatStamp(h.changed_at)}
										{h.note ? ` · ${h.note}` : ''}
									</div>
								</div>
							</div>
						))}
					</div>
				)}
			</Modal>
		</>
	);
}
