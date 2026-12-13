import { useEffect, useRef, useState } from 'react';
import { CheckSvg, XSvg } from '@/assets/icons';
import { QrScanner } from '@/shared/components/QrScanner';
import UserLayout from '../../../layouts/UserLayout';
import { formatDateVN, formatTimeVN } from '@/shared/utils/formatDate';
import { checkInAttendance } from '../../course/api/courseApi';
import { checkInSeminar } from '../../seminar/api/seminarApi';
import styles from './AttendanceCheckIn.module.css';

type Kind = 'course' | 'seminar';

/**
 * Mã QR điểm danh là JWT do backend ký — buổi học mang session_id, hội thảo mang
 * seminar_id (courseAttendanceService / seminarParticipantService). Chỉ đọc phần
 * payload để biết gửi đến API nào; chữ ký và hạn dùng vẫn do backend kiểm tra.
 */
const kindOf = (token: string): Kind | null => {
	try {
		const part = token.trim().split('.')[1];
		if (!part) return null;
		const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
		const payload = JSON.parse(atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, '=')));
		if (payload?.session_id) return 'course';
		if (payload?.seminar_id) return 'seminar';
	} catch {
		/* không phải JWT */
	}
	return null;
};

const SUCCESS: Record<Kind, string> = {
	course: 'Điểm danh buổi học thành công!',
	seminar: 'Điểm danh hội thảo / hội nghị thành công!',
};

// Lượt quét thành công: tên người được ghi nhận + buổi / hội thảo — để người quét
// (hoặc người đứng cạnh) thấy ngay đúng tài khoản, đúng buổi
interface Success {
	type: 'success';
	msg: string;
	name: string | null;
	event: string | null;
	at: string | null;
}
type Result = Success | { type: 'error'; msg: string };

const joinParts = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' · ') || null;

export default function AttendanceCheckIn() {
	const [processing, setProcessing] = useState(false);
	const [result, setResult] = useState<Result | null>(null);
	// Hẹn giờ ẩn thông báo của lượt quét trước — hủy khi quét lượt mới, kẻo nó xóa
	// thông báo của lượt sau khi người dùng còn đang đọc
	const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	useEffect(() => () => clearTimeout(hideTimer.current), []);

	const handleScan = async (token: string) => {
		if (processing) return;
		clearTimeout(hideTimer.current);
		setProcessing(true);
		setResult(null);
		try {
			const kind = kindOf(token);
			if (!kind) throw new Error('Mã QR không phải mã điểm danh buổi học hoặc hội thảo.');
			if (kind === 'course') {
				const r = await checkInAttendance(token);
				setResult({
					type: 'success',
					msg: SUCCESS.course,
					name: r?.full_name ?? null,
					event: joinParts(
						r?.subject_name,
						r?.course_name,
						joinParts(formatDateVN(r?.session_date), r?.start_time),
					),
					at: r?.checked_in_at ?? null,
				});
			} else {
				const r = await checkInSeminar(token);
				setResult({
					type: 'success',
					msg: SUCCESS.seminar,
					name: r?.full_name ? `${r.title_prefix ? `${r.title_prefix} ` : ''}${r.full_name}` : null,
					event: r?.seminar_title ?? null,
					at: r?.checked_in_at ?? null,
				});
			}
			// Chỉ tự ẩn thông báo thành công; lỗi giữ tới lượt quét sau để kịp đọc (role=alert)
			hideTimer.current = setTimeout(() => setResult(null), 8000);
		} catch (err) {
			setResult({ type: 'error', msg: err instanceof Error ? err.message : 'Điểm danh thất bại' });
		} finally {
			setProcessing(false);
		}
	};

	return (
		<UserLayout
			pageTitle='Quét QR điểm danh'
			pageSubtitle='Quét mã QR trên màn hình lớp học hoặc hội trường — hệ thống tự nhận biết buổi học hay hội thảo'
		>
			<div className={styles.page}>
				{result?.type === 'error' && (
					<div
						className={`${styles.result} ${styles.resultError}`}
						role='alert'
					>
						<XSvg />
						{result.msg}
					</div>
				)}
				{result?.type === 'success' && (
					<div
						className={styles.success}
						role='status'
					>
						<span className={styles.successIcon}>
							<CheckSvg />
						</span>
						<div className={styles.successBody}>
							<div className={styles.successTitle}>{result.msg}</div>
							{result.name && <div className={styles.successName}>{result.name}</div>}
							{result.event && <div className={styles.successMeta}>{result.event}</div>}
							{result.at && <div className={styles.successMeta}>Giờ ghi nhận: {formatTimeVN(result.at)}</div>}
						</div>
					</div>
				)}

				<QrScanner
					onScan={handleScan}
					paused={processing}
				/>
			</div>
		</UserLayout>
	);
}
