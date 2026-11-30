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

const ATT_OPTIONS: { value: AttendanceStatus; label: string; cls: string }[] = [
	{ value: 'present', label: 'Có mặt', cls: 'attRadioActivePresent' },
	{ value: 'late', label: 'Muộn', cls: 'attRadioActiveLate' },
	{ value: 'absent', label: 'Vắng', cls: 'attRadioActiveAbsent' },
];

export function AttendanceModal({ session, onClose }: { session: ClassSession; onClose: () => void }) {
	// rows = dữ liệu server (tải lại thì thay hết); edits = trạng thái giảng viên đã chọn tay ở
	// modal này. Chỉ dòng trong edits được gửi khi lưu — 2 giảng viên sửa 2 học viên khác nhau
	// không đè kết quả của nhau.
	const [rows, setRows] = useState<AttendanceRow[]>([]);
	const [edits, setEdits] = useState<Record<string, AttendanceStatus>>({});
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
			.then((r) => alive && setRows(r))
			.catch((err) => alive && setError(err instanceof Error ? err.message : 'Không thể tải điểm danh'))
			.finally(() => alive && setLoading(false));
		return () => {
			alive = false;
		};
	}, [session.id]);

	const setStatus = (enrollmentId: string, status: AttendanceStatus) =>
		setEdits((prev) => ({ ...prev, [enrollmentId]: status }));

	// Trạng thái đang hiển thị: lựa chọn tay > server > mặc định "Có mặt" (chưa điểm danh)
	const statusOf = (r: AttendanceRow): AttendanceStatus => edits[r.enrollment_id] ?? r.status ?? 'present';

	// Tải lại khi có học viên tự điểm danh / giảng viên khác lưu: mọi dòng lấy theo server,
	// dòng đã chọn tay vẫn hiện lựa chọn đó (edits phủ lên).
	const refresh = () =>
		getAttendance(session.id)
			.then(setRows)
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
			// Không gửi note ⇒ server giữ ghi chú cũ. Dòng chưa điểm danh mà không chọn tay vẫn lưu
			// "Có mặt" mặc định, nhưng if_missing: ai đó vừa điểm danh dòng này thì giữ của họ.
			const records = rows.flatMap<Parameters<typeof saveAttendance>[1][number]>((r) => {
				const edited = edits[r.enrollment_id];
				if (edited) return [{ enrollment_id: r.enrollment_id, status: edited }];
				if (r.status == null)
					return [{ enrollment_id: r.enrollment_id, status: 'present', if_missing: true }];
				return [];
			});
			const res = await saveAttendance(session.id, records);
			if (res?.warning) notify.info(res.warning);
			else notify.success('Đã lưu điểm danh');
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
										className={`${styles.attRadio} ${statusOf(r) === opt.value ? styles[opt.cls as keyof typeof styles] : ''}`}
									>
										<input
											type='radio'
											name={`att-${r.enrollment_id}`}
											checked={statusOf(r) === opt.value}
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
