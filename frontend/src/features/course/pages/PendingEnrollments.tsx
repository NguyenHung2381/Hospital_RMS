import { useQuery } from '@tanstack/react-query';
import { Table } from 'antd';
import { Link } from 'react-router-dom';
import AdminLayout from '../../../layouts/AdminLayout';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { apiClient } from '@/shared/api/axios';
import { formatDateOr } from '@/shared/utils/formatDate';
import { Button, EmptyState } from '@/shared/components';

interface PendingEnrollment {
	id: string;
	course_id: string;
	course_name: string;
	trainee_name: string;
	program_id: string | null;
	program_code: string | null;
	program_name: string | null;
	registered_at: string | null;
	training_type_name: string | null;
}

/** Mở đúng phạm vi người duyệt cần: chương trình của đơn (khóa nhiều chương trình), tab
 *  Học viên, nhóm Chờ duyệt. Khóa 1 chương trình bỏ qua ?program= nên link vẫn đúng. */
const reviewLink = (row: PendingEnrollment) => {
	const q = new URLSearchParams({ tab: 'enrollments', list: 'pending' });
	if (row.program_id) q.set('program', row.program_id);
	return `/admin/courses/${encodeURIComponent(row.course_id)}?${q.toString()}`;
};

export default function PendingEnrollments() {
	const { data, isLoading, isError, refetch } = useQuery({
		queryKey: ['courses', 'pending-enrollments'],
		queryFn: () => apiClient.get<PendingEnrollment[]>('/courses/pending-enrollments'),
		refetchOnMount: 'always',
	});
	useRealtimeUpdate('course_enrollment', () => {
		void refetch();
	});

	return (
		<AdminLayout
			pageTitle='Đăng ký chờ duyệt'
			pageSubtitle={
				data
					? `${data.length} đơn đăng ký khóa học đang chờ duyệt ở mọi khóa · đơn cũ nhất lên đầu`
					: 'Đơn đăng ký khóa học đang chờ duyệt ở mọi khóa'
			}
			breadcrumbs={[{ label: 'Đào tạo' }]}
		>
			{isError ? (
				<EmptyState
					title='Không tải được danh sách'
					desc='Kiểm tra kết nối mạng rồi thử lại.'
					action={
						<Button
							variant='secondary'
							onClick={() => void refetch()}
						>
							Thử lại
						</Button>
					}
				/>
			) : (
				<Table<PendingEnrollment>
					rowKey='id'
					dataSource={data}
					loading={isLoading}
					pagination={{ pageSize: 20, hideOnSinglePage: true }}
					locale={{ emptyText: 'Không có đăng ký chờ duyệt' }}
					columns={[
						{ title: 'Học viên', dataIndex: 'trainee_name' },
						{
							title: 'Khóa học',
							render: (_, row) => (
								<>
									<Link to={reviewLink(row)}>{row.course_name}</Link>
									{row.training_type_name && (
										<div style={{ fontSize: 12, color: 'var(--color-gray-500)' }}>{row.training_type_name}</div>
									)}
								</>
							),
						},
						{
							title: 'Chương trình',
							render: (_, row) =>
								row.program_name
									? row.program_code
										? `${row.program_code} — ${row.program_name}`
										: row.program_name
									: 'Chưa chọn chương trình',
						},
						{
							title: 'Ngày đăng ký',
							width: 130,
							render: (_, row) => formatDateOr(row.registered_at),
						},
					]}
				/>
			)}
		</AdminLayout>
	);
}
