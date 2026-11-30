import { AlertSvg, SendSvg, XSvg } from '@/assets/icons';
import { Badge } from '@/shared/components';
import type { SimpleItem } from '../api/topicApi';
import type { PendingTopic } from '../types/topicregister.type';
import { ARTICLE_TYPE_CFG } from '../utils/topicRegisterHelpers';
import styles from '../pages/TopicRegister.module.css';

interface PendingTopicsCardProps {
	pendingTopics: PendingTopic[];
	rounds: SimpleItem[];
	removeTopicFromList: (localId: string) => void;
	submitError: string;
	submittingAll: boolean;
	submitAll: () => void;
	/** id để thanh quyết định dưới form cuộn tới danh sách */
	id?: string;
}

export function PendingTopicsCard({
	pendingTopics,
	rounds,
	removeTopicFromList,
	submitError,
	submittingAll,
	submitAll,
	id,
}: PendingTopicsCardProps) {
	return (
		<div
			id={id}
			className={styles.pendingCard}
		>
			<div className={styles.pendingHeader}>
				<span>Danh sách đăng ký chờ gửi</span>
				<span className={styles.pendingBadge}>{pendingTopics.length}</span>
			</div>
			<div className={styles.pendingList}>
				{pendingTopics.map((t, i) => {
					const roundName =
						rounds.find((r) => r.id === t.round_id)?.name ?? '—';
					return (
						<div
							key={t.localId}
							className={styles.pendingItem}
						>
							<div className={styles.pendingNum}>{i + 1}</div>
							<div className={styles.pendingInfo}>
								<div className={styles.pendingTitle}>
									<Badge
										tone={t.article_type === 'bai_bao' ? 'teal' : 'blue'}
										style={{ marginRight: 6 }}
									>
										{ARTICLE_TYPE_CFG[t.article_type].tabLabel}
									</Badge>
									{t.title}
								</div>
								<div className={styles.pendingMeta}>
									{t.createdId ? (
										// Đề tài đã tạo — số liệu dưới đây là phần còn chờ lưu
										<>
											Đã tạo mã {t.createdId}
											{t.members.length > 0 && ` · còn ${t.members.length} thành viên chưa lưu`}
											{t.attachments.length > 0 && ` · còn ${t.attachments.length} tệp chưa tải`}
										</>
									) : (
										<>
											{roundName} · {t.members.length} thành viên
											{t.attachments.length > 0 && ` · ${t.attachments.length} tệp`}
										</>
									)}
								</div>
								{t.lastError && (
									<div className={styles.pendingError} role='alert'>
										{t.lastError}
									</div>
								)}
							</div>
							<button
								type='button'
								className={styles.removeBtn}
								onClick={() => removeTopicFromList(t.localId)}
								title={t.createdId ? 'Bỏ khỏi danh sách (đề tài đã tạo vẫn giữ)' : 'Xóa'}
								aria-label={
									t.createdId
										? `Bỏ ${t.title} khỏi danh sách, không lưu tiếp phần còn thiếu — đề tài mã ${t.createdId} vẫn giữ`
										: `Xóa đề tài ${t.title} khỏi danh sách`
								}
							>
								<XSvg />
							</button>
						</div>
					);
				})}
			</div>
			<div className={styles.pendingFooter}>
				{submitError && (
					<div className={styles.saveError}>
						<AlertSvg /> {submitError}
					</div>
				)}
				<button
					type='button'
					className={styles.btnPrimary}
					onClick={submitAll}
					disabled={submittingAll}
				>
					{submittingAll ? <span className={styles.spinner} /> : null}
					<SendSvg />
					Gửi tất cả ({pendingTopics.length})
				</button>
			</div>
		</div>
	);
}
