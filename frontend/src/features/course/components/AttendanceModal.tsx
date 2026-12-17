import { Badge, Button, HelpTip, Modal, ModalActions, promptDialog } from '@/shared/components';
import m from '@/shared/components/Modal/Modal.module.css';
import { useModules } from '@/shared/hooks/useModules';
import { useRealtimeUpdate } from '@/layouts/hooks/useRealtime';
import { formatDateVN, formatTimeVN, parseVnWall, toIsoDate } from '../../../shared/utils/formatDate';
import { notify } from '../../../shared/utils/feedback';
import { useEffect, useRef, useState } from 'react';
import { ClipboardCheckSvg, FingerprintSvg } from '@/assets/icons';
import { getAttendance, getAttendanceMethods, getCourseTt32, importOnlineAttendance, saveAttendance } from '../api/courseApi';
import type { AttendanceRow, AttendanceStatus, ClassSession, DeviceWindow } from '../types/course.type';
import { AttendanceQrDisplay } from './AttendanceQrDisplay';
import styles from '../pages/Courses.module.css';
import att from './AttendanceModal.module.css';

// Nguồn điểm danh tự động (QR học viên tự quét / máy chấm công vân tay)
const METHOD_LABEL: Partial<Record<NonNullable<AttendanceRow['method']>, string>> = {
	qr: 'QR',
	device: 'Máy chấm công',
	online: 'Trực tuyến',
};

// Máy chấm công: mỗi buổi chấm 2 lần — VÀO đầu buổi, RA cuối buổi (punchMatcher ở backend).
// Dòng hiện 2 lượt khi máy đã ghi giờ (dòng QR chỉ có giờ quét ⇒ nhãn QR như cũ).
const showsPunches = (r: AttendanceRow) => r.method === 'device' || !!r.checked_out_at;

/** Hết khung chấm ra của buổi chưa (giờ VN) — chưa hết thì "chưa chấm ra" chỉ là đang học */
const outWindowClosed = (session: ClassSession, w: DeviceWindow) => {
	const day = toIsoDate(session.session_date);
	return !!day && Date.now() > parseVnWall(day, w.out_to).getTime();
};

function PunchStrip({ row, win: w, closed }: { row: AttendanceRow; win: DeviceWindow; closed: boolean }) {
	const inAt = row.checked_in_at;
	const outAt = row.checked_out_at;
	return (
		<div className={att.punches}>
			{inAt ? (
				<Badge
					tone='green'
					className={att.punch}
					title='Lượt vào trên máy chấm công'
				>
					<FingerprintSvg aria-hidden='true' />
					Vào {formatTimeVN(inAt)}
				</Badge>
			) : (
				<Badge
					tone='red'
					className={att.punch}
					title={`Không chấm vào trong khung ${w.in_from}–${w.out_from}`}
				>
					<FingerprintSvg aria-hidden='true' />
					Thiếu lượt vào
				</Badge>
			)}
			{outAt ? (
				<Badge
					tone='green'
					className={att.punch}
					title='Lượt ra trên máy chấm công'
				>
					<FingerprintSvg aria-hidden='true' />
					Ra {formatTimeVN(outAt)}
				</Badge>
			) : (
				<Badge
					tone={!w.require_out ? 'gray' : closed ? 'red' : 'amber'}
					className={`${att.punch} ${att.punchMissing}`}
					title={
						w.require_out
							? `Chấm ra trong khung ${w.out_from}–${w.out_to} — chấm ra rồi mới tính Có mặt / Muộn`
							: `Chấm ra trong khung ${w.out_from}–${w.out_to} (không bắt buộc)`
					}
				>
					<FingerprintSvg aria-hidden='true' />
					{closed ? 'Thiếu lượt ra' : 'Chưa chấm ra'}
				</Badge>
			)}
		</div>
	);
}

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
	// Khung giờ chấm vào / ra của máy chấm công; null = khóa không chấm bằng máy
	const [deviceWindow, setDeviceWindow] = useState<DeviceWindow | null>(null);
	// Khóa "trực tiếp kết hợp trực tuyến" (TT 32 Điều 4 khoản 1 điểm c) ⇒ nhập nhật ký Zoom / Teams
	const [blended, setBlended] = useState(false);
	const [importing, setImporting] = useState(false);
	const logInput = useRef<HTMLInputElement>(null);
	// Công tắc Thông tư 32 tắt ⇒ không nhập nhật ký trực tuyến (API cũng chặn)
	const tt32On = useModules().tt32;

	useEffect(() => {
		if (!tt32On) return;
		let alive = true;
		getCourseTt32(session.course_id)
			.then((i) => alive && setBlended(i.delivery_mode === 'blended'))
			.catch(() => {});
		return () => {
			alive = false;
		};
	}, [session.course_id, tt32On]);

	useEffect(() => {
		let alive = true;
		getAttendanceMethods(session.id)
			.then((m) => {
				if (!alive) return;
				setQrAllowed(m.qr);
				setDeviceWindow(m.device_window ?? null);
			})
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

	const importLog = async (file: File) => {
		const raw = await promptDialog({
			title: 'Nhập nhật ký tham dự trực tuyến',
			label: 'Số phút tham dự tối thiểu để tính có mặt (để trống = không giới hạn)',
			placeholder: 'VD: 45',
			validate: (v) => (v.trim() && !/^\d+$/.test(v.trim()) ? 'Nhập số phút' : null),
			confirmLabel: 'Nhập',
		});
		if (raw === null) return;
		const min = Number(raw.trim());
		setImporting(true);
		try {
			const r = await importOnlineAttendance(session.id, file, Number.isFinite(min) && min > 0 ? min : undefined);
			const parts = [`Đã điểm danh trực tuyến ${r.marked} học viên`];
			if (r.already_present) parts.push(`${r.already_present} đã có mặt sẵn`);
			if (r.too_short.length) parts.push(`${r.too_short.length} tham dự chưa đủ thời gian`);
			if (r.unmatched.length) parts.push(`${r.unmatched.length} email không khớp học viên của buổi`);
			notify.info(parts.join(' · '));
			await refresh();
		} catch (err) {
			notify.error(err instanceof Error ? err.message : 'Nhập nhật ký thất bại');
		} finally {
			setImporting(false);
		}
	};

	// Tóm tắt lượt chấm máy của buổi: đủ 2 lượt / chờ chấm ra / thiếu lượt vào / chưa chấm
	const outClosed = deviceWindow ? outWindowClosed(session, deviceWindow) : false;
	const punchStats = deviceWindow
		? rows.reduce(
				(acc, r) => {
					if (r.checked_in_at && r.checked_out_at) acc.full += 1;
					else if (r.checked_out_at) acc.noIn += 1;
					else if (r.checked_in_at && r.method !== 'qr') acc.noOut += 1;
					else if (!r.checked_in_at && r.status == null) acc.none += 1;
					return acc;
				},
				{ full: 0, noOut: 0, noIn: 0, none: 0 },
			)
		: null;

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
				<div className={`${m.formLabelRow} ${m.formHint}`}>
					Khóa học này không điểm danh bằng mã QR — điểm danh tay bên dưới.
					<HelpTip>Theo kiểu chấm công / phương thức của loại hình đào tạo hoặc Cấu hình hệ thống.</HelpTip>
				</div>
			) : (
				<Button
					variant='secondary'
					size='sm'
					onClick={() => setShowQr((v) => !v)}
					style={{ alignSelf: 'flex-start' }}
				>
					{showQr ? 'Ẩn mã QR điểm danh' : 'Hiện mã QR điểm danh'}
				</Button>
			)}
			{showQr && qrAllowed !== false && <AttendanceQrDisplay sessionId={session.id} />}
			{tt32On && blended && (
				<div className={styles.attOnline}>
					<button
						type='button'
						className={styles.attOnlineBtn}
						disabled={importing}
						onClick={() => logInput.current?.click()}
					>
						{importing ? 'Đang nhập...' : 'Nhập nhật ký tham dự trực tuyến'}
					</button>
					<span className={styles.attOnlineHint}>File .xlsx / .csv xuất từ Zoom, Teams, Meet: cột email và số phút.</span>
					<input
						ref={logInput}
						type='file'
						hidden
						accept='.xlsx,.csv'
						onChange={(e) => {
							const f = e.target.files?.[0];
							e.target.value = '';
							if (f) importLog(f);
						}}
					/>
				</div>
			)}

			{deviceWindow && punchStats && rows.length > 0 && (
				<div className={att.deviceSummary}>
					<FingerprintSvg aria-hidden='true' />
					<span>
						Máy chấm công: <b>{punchStats.full}</b> đủ 2 lượt
						{punchStats.noOut > 0 && (
							<>
								{' '}· <b>{punchStats.noOut}</b> {outClosed ? 'thiếu lượt ra' : 'chờ chấm ra'}
							</>
						)}
						{punchStats.noIn > 0 && (
							<>
								{' '}· <b>{punchStats.noIn}</b> thiếu lượt vào
							</>
						)}
						{punchStats.none > 0 && (
							<>
								{' '}· <b>{punchStats.none}</b> chưa chấm
							</>
						)}
					</span>
					<HelpTip>
						Chấm vào từ {deviceWindow.in_from}, sau {deviceWindow.late_after} tính Muộn. Chấm ra từ{' '}
						{deviceWindow.out_from} đến {deviceWindow.out_to}.{' '}
						{deviceWindow.require_out
							? 'Bắt buộc chấm ra: thiếu lượt vào hoặc lượt ra đều tính Vắng — chấm ra xong tự chuyển Có mặt / Muộn theo giờ vào.'
							: 'Lượt ra chỉ ghi giờ để xem, có lượt vào là đủ.'}{' '}
						Đổi ở Cấu hình hệ thống → Đào tạo → Máy chấm công vân tay. Điểm danh tay ở đây thì máy không ghi đè.
					</HelpTip>
				</div>
			)}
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
								{deviceWindow && showsPunches(r) ? (
									<PunchStrip
										row={r}
										win={deviceWindow}
										closed={outClosed}
									/>
								) : r.method && METHOD_LABEL[r.method] && (r.checked_in_at || r.method === 'online') ? (
									<Badge
										tone='teal'
										className={styles.attMethodBadge}
										title={r.method === 'online' ? (r.note ?? 'Nhật ký trực tuyến') : 'Học viên tự điểm danh — giờ chấm'}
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
