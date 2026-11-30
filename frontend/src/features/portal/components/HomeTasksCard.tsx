import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ApproveSvg, ChevRSvg, ClipboardCheckSvg, SendSvg } from '@/assets/icons';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { getMyTasks, type MyTasks } from '../../my-tasks/api/myTasksApi';
import { signRequestBase } from '../../signing/utils/signRequestPaths';
import { canAccessAdminPanel } from '../../../shared/utils/permissions';
import { getStoredUser } from '../../../shared/utils/storage';
import styles from '../pages/UserHome.module.css';

const MAX_ROWS = 5;
const TASKS_PATH = '/user/viec-cua-toi';

interface Row {
	key: string;
	kind: string;
	title: string;
	to: string;
	icon: ReactNode;
}

/** Ghép việc đang chờ thành danh sách: tới lượt ký trước, rồi chấm tiến độ, rồi đề tài chờ duyệt. */
function rowsOf(t: MyTasks): Row[] {
	const sign = signRequestBase('/user');
	const isAdmin = canAccessAdminPanel(getStoredUser());
	return [
		...(t.sign_requests ?? []).map((r) => ({
			key: `sign-${r.id}`,
			kind: 'Tới lượt bạn ký',
			title: r.title,
			to: `${sign}/${r.id}`,
			icon: <SendSvg />,
		})),
		...t.progress_reviews.map((r) => ({
			key: `review-${r.id}-${r.council_id}`,
			kind: 'Đánh giá tiến độ',
			title: r.title,
			to: '/user/council-progress',
			icon: <ClipboardCheckSvg />,
		})),
		// Duyệt đề tài ở trang Phê duyệt (quản trị, chọn sẵn đề tài); không vào được quản trị thì về Việc của tôi
		...t.approvals.map((r) => ({
			key: `approval-${r.id}`,
			kind: 'Đề tài chờ bạn duyệt',
			title: r.title,
			to: isAdmin ? `/admin/approvals?topic=${encodeURIComponent(r.id)}` : TASKS_PATH,
			icon: <ApproveSvg />,
		})),
	];
}

/**
 * Đầu trang chủ cổng nhân viên: việc đang chờ chính người dùng (giống badge "Việc của tôi").
 * Không có việc nào thì không chiếm chỗ.
 */
export function HomeTasksCard() {
	const [tasks, setTasks] = useState<MyTasks | null>(null);
	const load = useCallback(() => {
		getMyTasks()
			.then(setTasks)
			.catch(() => setTasks(null));
	}, []);
	useEffect(load, [load]);
	useRealtimeUpdate('topic', load);

	if (!tasks) return null;
	const rows = rowsOf(tasks);
	const total = Math.max(tasks.total ?? 0, rows.length);
	if (total === 0) return null;

	return (
		<section
			className={`${styles.card} ${styles.tasksCard}`}
			aria-labelledby='home-tasks-title'
		>
			<div className={styles.cardHeader}>
				<div className={styles.cardTitleWrap}>
					<h2
						id='home-tasks-title'
						className={styles.cardTitle}
					>
						Việc cần bạn xử lý
					</h2>
					<span className={styles.tasksCount}>{total}</span>
				</div>
				<Link
					to={TASKS_PATH}
					className={styles.cardLink}
				>
					Xem tất cả <ChevRSvg />
				</Link>
			</div>
			<ul className={styles.tasksList}>
				{rows.slice(0, MAX_ROWS).map((r) => (
					<li key={r.key}>
						<Link
							to={r.to}
							className={styles.taskRow}
						>
							<span className={styles.taskIcon}>{r.icon}</span>
							<span className={styles.taskText}>
								<span className={styles.taskKind}>{r.kind}</span>
								<span className={styles.taskTitle}>{r.title}</span>
							</span>
							<ChevRSvg className={styles.taskArrow} />
						</Link>
					</li>
				))}
			</ul>
			{rows.length > MAX_ROWS && (
				<div className={styles.tasksMore}>
					<Link to={TASKS_PATH}>Còn {rows.length - MAX_ROWS} việc khác — xem trong Việc của tôi</Link>
				</div>
			)}
		</section>
	);
}
