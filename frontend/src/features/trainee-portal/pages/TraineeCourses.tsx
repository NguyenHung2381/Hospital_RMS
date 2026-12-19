import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ErrorState, InlineLoading } from '@/shared/components';
import TraineeLayout from '../../../layouts/TraineeLayout';
import type { OpenCourse } from '../../portal/api/meApi';
import { MyCourseTabs, OpenCourseDetail } from '../../portal/components/MyCourseTabs';
import { useMyTraining } from '../hooks/useMyTraining';

/** Khóa học của học viên: đang học / đã hoàn thành / đang mở đăng ký (đăng ký ngay tại đây). */
export default function TraineeCourses() {
	const { data, error, reload } = useMyTraining();
	const [, setParams] = useSearchParams();
	const [opening, setOpening] = useState<OpenCourse | null>(null);

	if (opening) {
		return (
			<TraineeLayout
				pageTitle='Đăng ký khóa học'
				pageSubtitle='Chọn chương trình phù hợp rồi gửi đăng ký — phòng Đào tạo sẽ xét duyệt'
			>
				<OpenCourseDetail
					key={opening.id}
					course={opening}
					onBack={() => setOpening(null)}
					onDone={() => {
						setOpening(null);
						// Đăng ký xong ⇒ về nhóm "Đang học" (khóa vừa đăng ký hiện ở đó, chờ duyệt)
						setParams({}, { replace: true });
						reload();
					}}
				/>
			</TraineeLayout>
		);
	}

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
					onOpenCourse={(c) => {
						setOpening(c);
						window.scrollTo({ top: 0 });
					}}
				/>
			)}
		</TraineeLayout>
	);
}
