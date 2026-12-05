import { formatDateVN } from '../../../shared/utils/formatDate';
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ApproveSvg, ClipboardCheckSvg, SendSvg, UserPlusSvg } from '@/assets/icons';
import { usePermission } from '@/shared/hooks/usePermission';
import { useModules } from '@/shared/hooks/useModules';
import { Badge, Button, Card, EmptyState, ErrorState, InlineLoading } from '@/shared/components';
import AdminLayout from '../../../layouts/AdminLayout';
import UserLayout from '../../../layouts/UserLayout';
import { canAccessAdminPanel } from '../../../shared/utils/permissions';
import { getStoredUser } from '../../../shared/utils/storage';
import { STATUS_CFG } from '../../topics/utils/topicHelpers';
import { getMyTasks, type MyTasks as MyTasksData } from '../api/myTasksApi';
import { signRequestBase } from '../../signing/utils/signRequestPaths';
import { pendingEnrollmentsQuery } from '../../course/api/courseApi';

const ROW_STYLE: CSSProperties = {
	display: 'flex',
	justifyContent: 'space-between',
	alignItems: 'center',
	padding: '10px 12px',
	border: '1px solid var(--color-gray-100)',
	borderRadius: 10,
	gap: 12,
};

/** Một dòng việc: có đích đến thì là liên kết thật (bàn phím Tab + Enter), không thì là khối thường. */
function TaskRow({ to, children }: { to?: string; children: ReactNode }) {
	if (!to) return <div style={ROW_STYLE}>{children}</div>;
	return (
		<Link
			to={to}
			style={{ ...ROW_STYLE, cursor: 'pointer', color: 'inherit', textDecoration: 'none' }}
		>
			{children}
		</Link>
	);
}

export default function MyTasks() {
	const navigate = useNavigate();
	const [data, setData] = useState<MyTasksData | null>(null);
	const [error, setError] = useState('');
	const [reloadKey, setReloadKey] = useState(0);

	useEffect(() => {
		getMyTasks()
			.then((d) => {
				setData(d);
				setError('');
			})
			.catch((err) => setError(err instanceof Error ? err.message : 'Không thể tải danh sách việc cần làm'));
	}, [reloadKey]);

	const isAdmin = canAccessAdminPanel(getStoredUser());
	// Trang dùng chung cho 2 cổng: vào từ /admin/... thì giữ layout admin,
	// tránh bị "nhảy" sang giao diện người dùng khi bấm từ sidebar admin.
	const { pathname } = useLocation();
	const Layout = pathname.startsWith('/admin') ? AdminLayout : UserLayout;
	const signBase = signRequestBase(pathname);

	// Đơn đăng ký khóa học chờ duyệt cũng là "việc chờ bạn" (bảng điều khiển đã
	// đếm vào "N việc đang chờ bạn") — thiếu ở đây thì 2 màn nói ngược nhau.
	// Trang duyệt chỉ có ở cổng quản trị.
	const { has } = usePermission();
	const modules = useModules();
	const canApproveEnrollments = isAdmin && has('courses:approve') && modules.training !== false;
	const { data: pendingEnrollments } = useQuery({
		...pendingEnrollmentsQuery,
		enabled: canApproveEnrollments,
		staleTime: 30_000,
	});
	const enrollmentGroups = useMemo(() => {
		const m = new Map<string, { course_id: string; course_name: string; count: number }>();
		for (const e of canApproveEnrollments ? (pendingEnrollments ?? []) : []) {
			const g = m.get(e.course_id) ?? { course_id: e.course_id, course_name: e.course_name, count: 0 };
			g.count += 1;
			m.set(e.course_id, g);
		}
		return [...m.values()].sort((a, b) => b.count - a.count);
	}, [canApproveEnrollments, pendingEnrollments]);
	const enrollmentTotal = enrollmentGroups.reduce((a, g) => a + g.count, 0);
	const nothingToDo = !!data && data.total === 0 && enrollmentTotal === 0;

	// Bấm vào 1 dòng là mở thẳng nơi xử lý việc đó (trang Phê duyệt chọn sẵn
	// đúng đề tài) — "Việc của tôi" là hộp thư, không lặp lại chức năng duyệt.

	return (
		<Layout
			pageTitle='Việc của tôi'
			pageSubtitle={
				canApproveEnrollments
					? 'Đề tài, văn bản và đơn đăng ký khóa học đang chờ bạn xử lý'
					: 'Đề tài và văn bản đang chờ bạn xử lý'
			}
		>
			{error && !data && (
				<ErrorState
					desc={error}
					onRetry={() => {
						setError('');
						setReloadKey((k) => k + 1);
					}}
				/>
			)}

			{!data && !error && <InlineLoading />}

			{nothingToDo && (
				<EmptyState
					icon={<ApproveSvg />}
					title='Không có việc nào cần xử lý'
					desc='Mọi việc đang chờ bạn đều đã được xử lý xong.'
				/>
			)}

			{data && enrollmentTotal > 0 && (
				<div style={{ marginBottom: 20 }}>
					<Card>
						<Card.Header
							icon={<UserPlusSvg />}
							title='Đăng ký khóa học chờ bạn duyệt'
							sub={`${enrollmentTotal} đơn · ${enrollmentGroups.length} khóa`}
							actions={
								<Button
									variant='secondary'
									size='sm'
									onClick={() => navigate('/admin/courses/pending-enrollments')}
								>
									Duyệt đăng ký
								</Button>
							}
						/>
						<Card.Body>
							<div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
								{enrollmentGroups.map((g) => (
									<TaskRow
										key={g.course_id}
										to={`/admin/courses/pending-enrollments?course=${encodeURIComponent(g.course_id)}`}
									>
										<div style={{ fontWeight: 600, fontSize: 13 }}>{g.course_name}</div>
										<Badge tone='pink'>{g.count} đơn chờ duyệt</Badge>
									</TaskRow>
								))}
							</div>
						</Card.Body>
					</Card>
				</div>
			)}

			{data && !!data.sign_requests?.length && (
				<Card>
					<Card.Header
						icon={<SendSvg />}
						title='Văn bản chờ bạn ký số'
						sub={`${data.sign_requests.length} hồ sơ`}
					/>
					<Card.Body>
						<div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
							{data.sign_requests.map((r) => (
								<TaskRow
									key={r.id}
									to={`${signBase}/${r.id}`}
								>
									<div>
										<div style={{ fontWeight: 600, fontSize: 13 }}>{r.title}</div>
										<div style={{ fontSize: 12, color: 'var(--color-gray-500)', marginTop: 2 }}>
											{r.creator_name} · {r.doc_count} văn bản
											{r.due_date ? ` · Hạn ${formatDateVN(r.due_date)}` : ''}
										</div>
									</div>
									<Badge tone='pink'>Chờ bạn ký</Badge>
								</TaskRow>
							))}
						</div>
					</Card.Body>
				</Card>
			)}

			{data && data.approvals.length > 0 && (
				<div style={{ marginBottom: 20 }}>
					<Card>
						<Card.Header
							icon={<ApproveSvg />}
							title='Đề tài chờ bạn phê duyệt'
							sub={`${data.approvals.length} đề tài`}
							actions={
								isAdmin && (
									<button
										type='button'
										onClick={() => navigate('/admin/approvals')}
										style={{
											background: 'transparent',
											border: '1px solid var(--color-gray-200)',
											borderRadius: 8,
											padding: '6px 12px',
											fontSize: 13,
											cursor: 'pointer',
										}}
									>
										Đi tới trang Phê duyệt
									</button>
								)
							}
						/>
						<Card.Body>
							<div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
								{data.approvals.map((t) => {
									const cfg = STATUS_CFG[t.status as keyof typeof STATUS_CFG];
									return (
										<TaskRow
											key={t.id}
											to={
												isAdmin
													? `/admin/approvals?topic=${encodeURIComponent(t.id)}`
													: undefined
											}
										>
											<div>
												<div style={{ fontWeight: 600, fontSize: 13 }}>{t.title}</div>
												<div style={{ fontSize: 12, color: 'var(--color-gray-500)', marginTop: 2 }}>
													{t.department_name ?? '—'} · {t.round_name ?? '—'}
												</div>
											</div>
											{cfg && (
												<Badge
													tone={cfg.tone}
													dot
												>
													{cfg.label}
												</Badge>
											)}
										</TaskRow>
									);
								})}
							</div>
						</Card.Body>
					</Card>
				</div>
			)}

			{data && data.progress_reviews.length > 0 && (
				<Card>
					<Card.Header
						icon={<ClipboardCheckSvg />}
						title='Đề tài chờ bạn chấm tiến độ'
						sub={`${data.progress_reviews.length} đề tài`}
						actions={
							// Bàn chấm chỉ có ở cổng cá nhân (chế độ tập trung) — ghi rõ để người dùng
							// từ cổng quản trị không bất ngờ khi giao diện đổi
							<Button
								variant='secondary'
								size='sm'
								onClick={() => navigate('/user/council-progress')}
								title='Mở bàn chấm tiến độ ở cổng nhân viên'
							>
								Mở bàn chấm tiến độ
							</Button>
						}
					/>
					<Card.Body>
						<div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
							{data.progress_reviews.map((t) => (
								<TaskRow
									key={t.id}
									to='/user/council-progress'
								>
									<div>
										<div style={{ fontWeight: 600, fontSize: 13 }}>{t.title}</div>
										<div style={{ fontSize: 12, color: 'var(--color-gray-500)', marginTop: 2 }}>
											{t.council_name} · {t.department_name ?? '—'}
											{t.defense_date ? ` · Bảo vệ ${formatDateVN(t.defense_date)}` : ''}
										</div>
									</div>
									<Badge tone='blue'>{t.my_role}</Badge>
								</TaskRow>
							))}
						</div>
					</Card.Body>
				</Card>
			)}
		</Layout>
	);
}
