import { formatDateVN } from '../../../shared/utils/formatDate';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ApproveSvg, ClipboardCheckSvg, SendSvg } from '@/assets/icons';
import { Badge, Button, Card, EmptyState, ErrorState, InlineLoading } from '@/shared/components';
import AdminLayout from '../../../layouts/AdminLayout';
import UserLayout from '../../../layouts/UserLayout';
import { canAccessAdminPanel } from '../../../shared/utils/permissions';
import { getStoredUser } from '../../../shared/utils/storage';
import { STATUS_CFG } from '../../topics/utils/topicHelpers';
import { getMyTasks, type MyTasks as MyTasksData } from '../api/myTasksApi';
import { signRequestBase } from '../../signing/utils/signRequestPaths';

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

	// Bấm vào 1 dòng là mở thẳng nơi xử lý việc đó (trang Phê duyệt chọn sẵn
	// đúng đề tài) — "Việc của tôi" là hộp thư, không lặp lại chức năng duyệt.

	return (
		<Layout
			pageTitle='Việc của tôi'
			pageSubtitle='Đề tài và văn bản đang chờ bạn xử lý'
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

			{data && data.total === 0 && (
				<EmptyState
					icon={<ApproveSvg />}
					title='Không có việc nào cần xử lý'
					desc='Mọi đề tài và văn bản đang chờ bạn đều đã được xử lý xong.'
				/>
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
