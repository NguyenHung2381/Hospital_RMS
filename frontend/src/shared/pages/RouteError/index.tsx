import { useNavigate, useRouteError } from 'react-router-dom';
import { defaultPath, hasToken } from '../../../app/router/authHelpers';
import { Button } from '../../components/Button';
import { AlertSvg } from '@/assets/icons';
import styles from '../NotFound/NotFound.module.css';

// Lỗi tải chunk sau khi triển khai bản mới (file JS cũ không còn trên máy chủ)
const isChunkError = (err: unknown) =>
	err instanceof Error &&
	/Failed to fetch dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk/i.test(
		err.message,
	);

// errorElement gốc của router: một màn hình lỗi khi render (thay cho trang lỗi mặc định
// của React Router — lộ stack trace, không có lối ra). Không lazy: phải hiện được cả khi
// lỗi chính là do tải chunk.
export default function RouteError() {
	const error = useRouteError();
	const navigate = useNavigate();
	const home = hasToken() ? defaultPath() : '/login';
	const chunk = isChunkError(error);

	if (import.meta.env.DEV) console.error(error);

	return (
		<div className={styles.wrapper}>
			<div
				className={styles.content}
				role='alert'
			>
				<div
					className={styles.icon}
					aria-hidden='true'
				>
					<AlertSvg
						width={26}
						height={26}
					/>
				</div>
				<h1 className={styles.title}>{chunk ? 'Đã có phiên bản mới' : 'Màn hình này gặp lỗi'}</h1>
				<p className={styles.desc}>
					{chunk
						? 'Ứng dụng vừa được cập nhật. Tải lại trang để dùng phiên bản mới.'
						: 'Đã xảy ra lỗi không mong muốn khi hiển thị trang. Bạn có thể quay lại trang trước, hoặc tải lại trang. Nếu lỗi lặp lại, vui lòng báo quản trị hệ thống.'}
				</p>
				<div className={styles.actions}>
					{!chunk && (
						<Button
							variant='secondary'
							onClick={() => ((window.history.state?.idx ?? 0) > 0 ? navigate(-1) : navigate(home))}
						>
							Quay lại
						</Button>
					)}
					<Button
						variant={chunk ? undefined : 'secondary'}
						onClick={() => window.location.reload()}
					>
						Tải lại trang
					</Button>
					{!chunk && <Button onClick={() => navigate(home)}>Về trang chủ</Button>}
				</div>
			</div>
		</div>
	);
}
