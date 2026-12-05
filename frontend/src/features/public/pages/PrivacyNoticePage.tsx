import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertSvg } from '@/assets/icons';
import PublicLayout from '../../../layouts/PublicLayout';
import { getCourseRegistrationRules, type PrivacyNotice as Notice } from '../api/publicApi';
import { PrivacyNotice } from '../components/PrivacyNotice';
import styles from './PublicPortal.module.css';
import s from './CourseRegisterPublic.module.css';

// Thông báo xử lý dữ liệu cá nhân của form đăng ký khóa học — trang riêng để người đăng ký đọc lại
// bất cứ lúc nào (link ở trang Tra cứu đăng ký). Nội dung lấy từ máy chủ, đúng bản form đang dùng.
export default function PrivacyNoticePage() {
	const [notice, setNotice] = useState<Notice | null>(null);
	const [error, setError] = useState('');

	useEffect(() => {
		let alive = true;
		getCourseRegistrationRules()
			.then((r) => {
				if (!alive) return;
				if (r.consent.privacy_notice) setNotice(r.consent.privacy_notice);
				else setError('Chưa tải được thông báo, vui lòng thử lại sau.');
			})
			.catch((err) => alive && setError(err instanceof Error ? err.message : 'Chưa tải được thông báo, vui lòng thử lại sau.'));
		return () => {
			alive = false;
		};
	}, []);

	return (
		<PublicLayout
			title='Thông báo xử lý dữ liệu cá nhân'
			subtitle='Áp dụng cho đăng ký khóa đào tạo tại Bệnh viện Hữu nghị Đa khoa Nghệ An.'
		>
			{error && (
				<div
					className={`${styles.alertBox} ${styles.alertError}`}
					role='alert'
				>
					<AlertSvg /> {error}
				</div>
			)}
			{!notice && !error && <p className={s.muted}>Đang tải...</p>}
			{notice && <PrivacyNotice notice={notice} />}
			<p className={s.hint}>
				Muốn xem, sửa bản khai hoặc gửi yêu cầu về dữ liệu của bạn, vào trang{' '}
				<Link to='/tra-cuu-don-dang-ky'>Theo dõi đơn đăng ký</Link>.
			</p>
		</PublicLayout>
	);
}
