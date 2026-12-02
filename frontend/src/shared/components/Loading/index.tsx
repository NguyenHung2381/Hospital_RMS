import { useState, type CSSProperties } from 'react';
import logo from '../../../assets/logo-spinner.png';
import styles from './Loading.module.css';

/** Màn chờ toàn trang (tải bundle / phiên đăng nhập) — chỉ báo không xác định, không có phần trăm giả. */
export default function PageLoading() {
	// Mở một trang, màn chờ được vẽ lại nhiều lần nối tiếp (App chờ phiên đăng nhập →
	// Suspense tải code → PageGate chờ cấu hình phân hệ → Suspense trang), mỗi lần là
	// phần tử mới nên vòng xoay về 0° → khựng, không bao giờ quay hết một vòng. Lùi
	// animation theo thời gian đã trôi từ lúc mở trang (CSS: animation-delay âm) để
	// mọi lần vẽ cùng pha với một đồng hồ chung → vòng quay nối tiếp liền mạch.
	const [elapsed] = useState(() => Math.round(performance.now()));
	return (
		<div
			className={styles.wrapper}
			role='status'
			aria-live='polite'
			style={{ '--loading-elapsed': elapsed } as CSSProperties}
		>
			<span className={styles.srOnly}>Đang tải…</span>
			<div
				className={styles.glowOrb}
				aria-hidden='true'
			/>
			<div
				className={styles.glowOrb}
				aria-hidden='true'
			/>

			<div
				className={styles.spinnerWrapper}
				aria-hidden='true'
			>
				<div className={styles.ringOuter} />
				<div className={styles.ringInner} />
				<img
					src={logo}
					alt=''
					className={styles.logoCircle}
					fetchPriority='high'
				/>
			</div>

			<div
				className={styles.progressTrack}
				aria-hidden='true'
			>
				<div className={styles.progressIndeterminate} />
			</div>
		</div>
	);
}

export {
	Skeleton,
	InlineLoading,
	SkeletonTable,
	SkeletonCard,
} from './Skeleton';
