import { Badge, HelpTip, Modal, ModalActions } from '@/shared/components';
import { useRealtimeUpdate } from '@/layouts/hooks/useRealtime';
import { formatDateVN, formatTimeVN } from '../../../shared/utils/formatDate';
import { notify } from '../../../shared/utils/feedback';
import { useEffect, useState } from 'react';
import { ClipboardCheckSvg } from '@/assets/icons';
import { getAttendance, saveAttendance } from '../api/courseApi';
import type { AttendanceRow, AttendanceStatus, ClassSession } from '../types/course.type';
import styles from '../pages/Courses.module.css';

// Nguồn điểm danh không phải nhập tay: nhật ký trực tuyến, và dữ liệu cũ (quét QR / máy chấm công —
// nay máy chỉ tính công theo ca, không ghi vào buổi học)
const METHOD_LABEL: Partial<Record<NonNullable<AttendanceRow['method']>, string>> = {
	qr: 'QR',
	device: 'Máy chấm công',
	online: 'Trực tuyến',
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

	// Tải lại khi giảng viên khác lưu: mọi dòng lấy theo server,
	// dòng đã chọn tay vẫn hiện lựa chọn đó (edits phủ lên).
	const refresh = () =>
		getAttendance(session.id)
			.then(setRows)
			.catch(() => {});

	useRealtimeUpdate('attendance', () => {
		if (!loading) refresh();
	});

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
			{error && <div className={styles.errorBanner}>{error}</div>}
			{loading ? (
				<div className={styles.subEmpty}>Đang tải...</div>
			) : rows.length === 0 ? (
				<div className={styles.subEmpty}>
					Buổi học này chưa có học viên.
					<HelpTip>
						Chỉ học viên đã duyệt của lớp (chương trình) có bài học này, và lớp đã mở, mới có trong danh sách điểm
						danh.
					</HelpTip>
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
								{r.method && METHOD_LABEL[r.method] && (r.checked_in_at || r.method === 'online') ? (
									<Badge
										tone='teal'
										className={styles.attMethodBadge}
										title={r.method === 'online' ? (r.note ?? 'Nhật ký trực tuyến') : 'Giờ học viên tự điểm danh'}
									>
										{METHOD_LABEL[r.method]}
										{r.checked_in_at ? ` · ${formatTimeVN(r.checked_in_at)}` : ''}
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
