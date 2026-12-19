import { useNavigate } from 'react-router-dom';
import { ErrorState, InlineLoading } from '@/shared/components';
import TraineeLayout from '../../../layouts/TraineeLayout';
import { MyCourseTabs } from '../../portal/components/MyCourseTabs';
import { useMyTraining } from '../hooks/useMyTraining';

/**
 * Khóa học của học viên: đang học / đã hoàn thành / đang mở đăng ký. Bấm 1 khóa đang mở ⇒ sang
 * form đăng ký đầy đủ (chọn sẵn khóa + ngoại viện): bản khai, nội quy, hồ sơ đính kèm — cùng
 * đường với người chưa có tài khoản, phòng Đào tạo duyệt trên cùng một bản khai.
 */
export default function TraineeCourses() {
	const { data, error, reload } = useMyTraining();
	const navigate = useNavigate();

	return (
		<TraineeLayout
			pageTitle='Khóa học của tôi'
			pageSubtitle='Bấm vào một khóa để xem bài học, tài liệu và làm bài kiểm tra'
		>
			{error && !data && (
				<ErrorState
					desc={error}
					onRetry={reload}
				/>
			)}
			{!data && !error && <InlineLoading />}
			{data && (
				<MyCourseTabs
					data={data}
					onOpenCourse={(c) =>
						navigate(`/dang-ky-khoa-hoc?${new URLSearchParams({ khoa: c.id, 'doi-tuong': 'ngoai-vien' })}`)
					}
				/>
			)}
		</TraineeLayout>
	);
}
