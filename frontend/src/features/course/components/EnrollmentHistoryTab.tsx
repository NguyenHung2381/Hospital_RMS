import { useQuery } from '@tanstack/react-query';
import { formatStamp } from '@/shared/utils/formatDate';
import { getEnrollmentEvents } from '../api/enrollmentBulkApi';
import {
	ENROLLMENT_STATUS_CFG,
	PROGRESS_LABEL,
	type EnrollmentEvent,
	type EnrollmentStatus,
	type ProgressStatus,
} from '../types/course.type';
import styles from '../pages/Courses.module.css';
import n from './EnrollmentsTab.module.css';

const statusLabel = (v: string | null) => (v ? (ENROLLMENT_STATUS_CFG[v as EnrollmentStatus]?.label ?? v) : '—');
const progressLabel = (v: string | null) => (v ? (PROGRESS_LABEL[v as ProgressStatus] ?? v) : '—');

/** Câu mô tả 1 sự kiện — tiếng Việt, theo loại. */
const describe = (ev: EnrollmentEvent): string => {
	switch (ev.kind) {
		case 'registered':
			return ev.to_value === 'form' ? 'Tự đăng ký qua form công khai' : 'Được cán bộ ghi danh';
		case 'decide':
			if (ev.from_value === 'approved' && ev.to_value === 'rejected') return 'Hủy duyệt';
			if (ev.from_value === ev.to_value) return `Cập nhật ghi chú (${statusLabel(ev.to_value)})`;
			return `${statusLabel(ev.from_value)} → ${statusLabel(ev.to_value)}`;
		case 'progress':
			return `Tiến độ: ${progressLabel(ev.from_value)} → ${progressLabel(ev.to_value)}`;
		case 'program':
			return `Đổi chương trình: ${ev.from_value ?? 'chưa chọn'} → ${ev.to_value ?? 'chưa chọn'}`;
		case 'class':
			return `Chuyển sang ${ev.to_value ?? 'lớp khác'}`;
		case 'transfer':
			return `Chuyển khóa: ${ev.from_value ?? '—'} → ${ev.to_value ?? '—'}`;
		case 'notify':
			return 'Nhận email thông báo';
		case 'remind':
			return 'Được nhắc nộp bổ sung hồ sơ (email)';
		default:
			return ev.kind;
	}
};

/**
 * Tab "Lịch sử" của hồ sơ ghi danh: đăng ký, duyệt / từ chối / hủy duyệt, đổi tiến độ, chương trình,
 * lớp, chuyển khóa và email đã gửi — ai làm, lúc nào. Sự kiện trước khi có bảng lịch sử không hiện.
 */
export function EnrollmentHistoryTab({ enrollmentId }: { enrollmentId: string }) {
	const q = useQuery({
		queryKey: ['enrollment-events', enrollmentId],
		queryFn: () => getEnrollmentEvents(enrollmentId),
	});
	if (q.isLoading) return <div className={styles.subEmpty}>Đang tải lịch sử…</div>;
	if (q.isError) return <div className={styles.errorBanner}>Không tải được lịch sử ghi danh.</div>;
	const events = q.data ?? [];
	return (
		<>
			<ol className={n.history}>
				{events.map((ev) => (
					<li
						key={ev.id}
						className={n.historyItem}
					>
						<div className={n.historyWhat}>{describe(ev)}</div>
						{ev.note && <div className={n.historyNote}>{ev.note}</div>}
						<div className={n.historyMeta}>
							{formatStamp(ev.created_at)}
							{ev.actor_name ? ` · ${ev.actor_name}` : ''}
						</div>
					</li>
				))}
			</ol>
			<p className={styles.hint}>Thao tác trước khi có tính năng lịch sử không được ghi lại.</p>
		</>
	);
}
