import { Link, type NavigateFunction } from 'react-router-dom';
import { ChevRSvg, HelpSvg } from '@/assets/icons';
import { Badge } from '@/shared/components';
import type { MyTopic } from '../types/topicregister.type';
import {
	BADGE_TONE,
	GUIDE_STEPS,
	STATUS_CFG,
} from '../utils/topicRegisterHelpers';
import styles from '../pages/TopicRegister.module.css';
import { formatDateVN } from '@/shared/utils/formatDate';

interface RegisterSidePanelProps {
	myTopics: MyTopic[];
	navigate: NavigateFunction;
	/** Mặc định: hướng dẫn đăng ký đề tài. */
	guideTitle?: string;
	guideSteps?: { title: string; desc: string }[];
}

export function RegisterSidePanel({
	myTopics,
	navigate,
	guideTitle = 'Hướng dẫn đăng ký',
	guideSteps = GUIDE_STEPS,
}: RegisterSidePanelProps) {
	return (
		<div className={styles.sidePanel}>
			<div className={styles.sideCard}>
				<div className={styles.sideCardHeader}>
					<span>{guideTitle}</span>
					<HelpSvg
						width={15}
						height={15}
					/>
				</div>
				<div className={styles.sideCardBody}>
					{guideSteps.map((s, i) => (
						<div
							key={i}
							className={styles.guideStep}
						>
							<div className={styles.guideNum}>{i + 1}</div>
							<div className={styles.guideText}>
								<span className={styles.guideTextBold}>{s.title}.</span>{' '}
								{s.desc}
							</div>
						</div>
					))}
				</div>
			</div>

			<div className={styles.sideCard}>
				<div className={styles.sideCardHeader}>
					<span>Đề tài của tôi</span>
					<button
						type='button'
						style={{
							background: 'none',
							border: 'none',
							cursor: 'pointer',
							color: 'var(--tone-blue-fg)',
							fontSize: 12,
							fontWeight: 600,
							display: 'inline-flex',
							alignItems: 'center',
							gap: 3,
						}}
						onClick={() => navigate('/user/my-topics')}
					>
						Xem tất cả{' '}
						<ChevRSvg
							width={12}
							height={12}
						/>
					</button>
				</div>
				<div className={styles.sideCardBody}>
					{myTopics.length === 0 ? (
						<div
							style={{
								textAlign: 'center',
								padding: '24px 0',
								color: 'var(--color-gray-400)',
								fontSize: 13,
							}}
						>
							Bạn chưa có đề tài nào
						</div>
					) : (
						myTopics.slice(0, 5).map((t) => (
							<Link
								key={t.id}
								to='/user/my-topics'
								className={styles.myTopicItem}
							>
								<div className={styles.myTopicTitle}>{t.title}</div>
								<div className={styles.myTopicMeta}>
									<span>{formatDateVN(t.created_at)}</span>
									<Badge
										tone={BADGE_TONE[t.status]}
										dot
									>
										{STATUS_CFG[t.status].label}
									</Badge>
								</div>
							</Link>
						))
					)}
				</div>
			</div>
		</div>
	);
}
