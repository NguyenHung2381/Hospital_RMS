import { Badge, Modal, ModalActions } from '@/shared/components';
import { useRealtimeUpdate } from '@/layouts/hooks/useRealtime';
import { formatDateVN, formatTimeVN } from '../../../shared/utils/formatDate';
import { notify } from '../../../shared/utils/feedback';
import { useEffect, useState } from 'react';
import { ClipboardCheckSvg } from '@/assets/icons';
import { getAttendance, getAttendanceMethods, saveAttendance } from '../api/courseApi';
import type { AttendanceRow, AttendanceStatus, ClassSession } from '../types/course.type';
import { AttendanceQrDisplay } from './AttendanceQrDisplay';
import styles from '../pages/Courses.module.css';

// Nguồn điểm danh tự động (QR học viên tự quét / máy chấm công vân tay)
const METHOD_LABEL: Partial<Record<NonNullable<AttendanceRow['method']>, string>> = {
	qr: 'QR',
	device: 'Máy chấm công',
};

// Tải lại khi có học viên tự điểm danh: dòng QR / máy chấm công lấy theo server, dòng
// khác giữ lựa chọn giảng viên đang sửa dở.
const mergeRows = (prev: AttendanceRow[], fresh: AttendanceRow[]) =>
	fresh.map((row) => {
		const old = prev.find((p) => p.enrollment_id === row.enrollment_id);
		if (row.method && METHOD_LABEL[row.method]) return { ...row, status: row.status ?? 'present' };
		return { ...row, status: old?.status ?? row.status ?? 'present' };
	});

const ATT_OPTIONS: { value: AttendanceStatus; label: string; cls: string }[] = [
	{ value: 'present', label: 'Có mặt', cls: 'attRadioActivePresent' },
	{ value: 'late', label: 'Muộn', cls: 'attRadioActiveLate' },
	{ value: 'absent', label: 'Vắng', cls: 'attRadioActiveAbsent' },
];

export function AttendanceModal({ session, onClose }: { session: ClassSession; onClose: () => void }) {
	const [rows, setRows] = useState<AttendanceRow[]>([]);
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState('');
	const [showQr, setShowQr] = useState(false);
	// null = đang tải / lỗi ⇒ vẫn hiện nút (server tự chặn khi không nhận QR)
	const [qrAllowed, setQrAllowed] = useState<boolean | null>(null);

	useEffect(() => {
		let alive = true;
		getAttendanceMethods(session.id)
			.then((m) => alive && setQrAllowed(m.qr))
			.catch(() => {});
		return () => {
			alive = false;
		};
	}, [session.id]);

	useEffect(() => {
		let alive = true;
		getAttendance(session.id)
			.then((r) => alive && setRows(r.map((row) => ({ ...row, status: row.status ?? 'present' }))))
			.catch((err) => alive && setError(err instanceof Error ? err.message : 'Không thể tải điểm danh'))
			.finally(() => alive && setLoading(false));
		return () => {
			alive = false;
		};
	}, [session.id]);

	const setStatus = (enrollmentId: string, status: AttendanceStatus) =>
		setRows((prev) => prev.map((r) => (r.enrollment_id === enrollmentId ? { ...r, status } : r)));

	const refresh = () =>
		getAttendance(session.id)
			.then((r) => setRows((prev) => mergeRows(prev, r)))
			.catch(() => {});

	// Học viên quét QR / chấm vân tay ⇒ server phát sự kiện 'attendance' ⇒ cập nhật ngay
	useRealtimeUpdate('attendance', () => {
		if (!loading) refresh();
	});

	// Trong lúc hiện QR, học viên có thể tự quét bất kỳ lúc nào — tải lại danh
	// sách định kỳ (dự phòng khi mất kết nối sự kiện trực tiếp).
	useEffect(() => {
		if (!showQr) return;
		const poll = setInterval(refresh, 5000);
		return () => clearInterval(poll);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [showQr, session.id]);

	const handleSave = async () => {
		setSaving(true);
		setError('');
		try {
			await saveAttendance(
				session.id,
				rows.map((r) => ({ enrollment_id: r.enrollment_id, status: r.status ?? 'present' })),
			);
			notify.success('Đã lưu điểm danh');
			onClose();
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Lưu điểm danh thất bại');
		} finally {
			setSaving(false);
		}
	};

	return (
		<Modal
			open
			onClose={onClose}
			icon={<ClipboardCheckSvg />}
			title='Điểm danh buổi học'
			subtitle={<>{formatDateVN(session.session_date)} {session.start_time ? ` · ${session.start_time}-${session.end_time ?? ''}` : ''} {session.room ? ` · ${session.room}` : ''} {session.subject_name ? ` · ${session.subject_name}` : ''}</>}
			className={styles.modal}
			bodyClassName={styles.modalBody}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={handleSave}
					loading={saving}
					disabled={loading || rows.length === 0}
					confirmLabel='Lưu điểm danh'
				/>
			}
		>
			{qrAllowed === false ? (
				<div className={styles.subEmpty} style={{ textAlign: 'left', marginBottom: 8 }}>
					Khóa học này không điểm danh bằng mã QR (theo kiểu chấm công / phương thức của loại hình đào tạo hoặc
					Cấu hình hệ thống). Điểm danh tay bên dưới.
				</div>
			) : (
				<button
					type='button'
					onClick={() => setShowQr((v) => !v)}
					style={{
						alignSelf: 'flex-start',
						background: 'transparent',
						border: '1.5px solid var(--color-gray-200)',
						borderRadius: 8,
						padding: '6px 12px',
						fontSize: 13,
						fontWeight: 600,
						cursor: 'pointer',
						marginBottom: 8,
					}}
				>
					{showQr ? 'Ẩn mã QR điểm danh' : 'Hiện mã QR điểm danh'}
				</button>
			)}
			{showQr && qrAllowed !== false && <AttendanceQrDisplay sessionId={session.id} />}

			{error && <div className={styles.errorBanner}>{error}</div>}
			{loading ? (
				<div className={styles.subEmpty}>Đang tải...</div>
			) : rows.length === 0 ? (
				<div className={styles.subEmpty}>
					Buổi học này chưa có học viên. Chỉ học viên đã duyệt của lớp (chương trình) có bài học này,
					và lớp đã mở, mới có trong danh sách điểm danh.
				</div>
			) : (
				<div className={styles.subList}>
					{rows.map((r) => (
						<div
							key={r.enrollment_id}
							className={styles.subRow}
						>
							<div className={styles.subRowMain}>
								<div className={styles.subRowName}>{r.trainee_name}</div>
								{r.program_code || r.program_name ? (
									<div className={styles.subRowMeta}>
										{/* Chương trình mở thêm lớp: "ĐD01 · Lớp 2 · tên"; chỉ 1 lớp: "Lớp ĐD01 · tên" như cũ */}
										{r.class_no != null
											? `${r.program_code ?? r.program_name} · Lớp ${r.class_no}`
											: `Lớp ${r.program_code ?? r.program_name}`}
										{r.program_code && r.program_name ? ` · ${r.program_name}` : ''}
									</div>
								) : null}
								{r.method && METHOD_LABEL[r.method] && r.checked_in_at ? (
									<Badge
										tone='teal'
										className={styles.attMethodBadge}
										title='Học viên tự điểm danh — giờ chấm'
									>
										{METHOD_LABEL[r.method]} · {formatTimeVN(r.checked_in_at)}
									</Badge>
								) : null}
							</div>
							<div className={styles.attGrid}>
								{ATT_OPTIONS.map((opt) => (
									<label
										key={opt.value}
										className={`${styles.attRadio} ${r.status === opt.value ? styles[opt.cls as keyof typeof styles] : ''}`}
									>
										<input
											type='radio'
											name={`att-${r.enrollment_id}`}
											checked={r.status === opt.value}
											onChange={() => setStatus(r.enrollment_id, opt.value)}
										/>
										{opt.label}
									</label>
								))}
							</div>
						</div>
					))}
				</div>
			)}
		</Modal>
	);
}
