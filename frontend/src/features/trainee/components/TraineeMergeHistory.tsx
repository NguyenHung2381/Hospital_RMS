import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { HistorySvg } from '@/assets/icons';
import { Badge, Button } from '@/shared/components';
import { getTraineeMerges } from '../api/traineeApi';
import type { TraineeMergeLog } from '../types/trainee.type';
import { TraineeMergeUndoModal } from './TraineeMergeUndoModal';
import styles from './TraineeMerge.module.css';
import { errorMessage } from '@/shared/utils/errorMessage';
import { formatStamp } from '@/shared/utils/formatDate';
import { traineeDetailState } from '../utils/detailNav';


/**
 * Các lần gộp học viên gần đây (GET /trainees/merges), mới nhất trước; nút Hoàn tác mở
 * TraineeMergeUndoModal. refreshKey đổi ⇒ tải lại.
 */
export function TraineeMergeHistory({
	refreshKey,
	canUndo,
	onUndone,
}: {
	refreshKey: number;
	canUndo: boolean;
	onUndone: () => void;
}) {
	const [logs, setLogs] = useState<TraineeMergeLog[] | null>(null);
	const [error, setError] = useState('');
	const [reload, setReload] = useState(0);
	const [undoId, setUndoId] = useState<number | null>(null);

	useEffect(() => {
		let stale = false;
		getTraineeMerges()
			.then((r) => {
				if (stale) return;
				setLogs(r);
				setError('');
			})
			.catch((e) => {
				if (!stale) setError(errorMessage(e, 'Không tải được lịch sử gộp'));
			});
		return () => {
			stale = true;
		};
	}, [refreshKey, reload]);

	if (error) return <div className={styles.blocker}>{error}</div>;
	if (!logs) return <div className={styles.loading}>Đang tải lịch sử gộp…</div>;
	if (!logs.length) return <div className={styles.empty}>Chưa gộp học viên nào.</div>;

	return (
		<>
			<div className={styles.groupList}>
				{logs.map((l) => (
					<section
						key={l.id}
						className={styles.group}
						aria-label={`Lần gộp vào ${l.kept_name ?? l.kept_id}`}
					>
						<div className={styles.groupHead}>
							<div className={styles.groupMemberMain}>
								<span>
									Gộp vào{' '}
									<Link
										to={`/admin/trainees/${l.kept_id}?tab=info`}
										state={traineeDetailState('Về danh bạ học viên')}
										className={styles.groupMemberName}
									>
										{l.kept_name ?? l.kept_id}
									</Link>{' '}
									<span className={styles.memberId}>{l.kept_id}</span>
								</span>
								<span className={styles.dataLine}>
									{formatStamp(l.merged_at)}
									{l.merged_by_name ? ` · ${l.merged_by_name}` : ''}
								</span>
							</div>
							{l.undone_at ? (
								<Badge
									tone='gray'
									title={l.undone_by_name ? `Hoàn tác bởi ${l.undone_by_name}` : undefined}
								>
									Đã hoàn tác {formatStamp(l.undone_at)}
								</Badge>
							) : (
								canUndo && (
									<Button
										variant='secondary'
										size='sm'
										icon={<HistorySvg />}
										onClick={() => setUndoId(l.id)}
									>
										Hoàn tác
									</Button>
								)
							)}
						</div>
						{l.merged.map((m) => (
							<div
								key={m.id}
								className={styles.groupMember}
							>
								<div className={styles.groupMemberMain}>
									<span className={`${styles.memberName} ${l.undone_at ? '' : styles.mergedName}`}>
										{m.full_name ?? m.id}
									</span>
									<span className={styles.memberId}>{m.id}</span>
								</div>
								<span className={styles.facts}>
									{l.undone_at ? 'Đã mở lại' : 'Đã ẩn, dữ liệu chuyển sang hồ sơ giữ lại'}
								</span>
							</div>
						))}
					</section>
				))}
			</div>
			{undoId != null && (
				<TraineeMergeUndoModal
					logId={undoId}
					onClose={() => setUndoId(null)}
					onUndone={() => {
						setUndoId(null);
						setReload((k) => k + 1);
						onUndone();
					}}
				/>
			)}
		</>
	);
}
