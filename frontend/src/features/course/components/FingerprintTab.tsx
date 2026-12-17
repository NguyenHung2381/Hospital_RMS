import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { FingerprintSvg, RefreshSvg } from '@/assets/icons';
import { Badge, Button, EmptyState, ErrorState, TableEmpty } from '@/shared/components';
import { SkeletonTable } from '@/shared/components/Loading';
import { Pagination } from '@/shared/components/Table/Pagination';
import tbl from '@/shared/components/Table/Table.module.css';
import { SearchInput } from '@/shared/components/Table/TableToolbar';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { usePermission } from '@/shared/hooks/usePermission';
import { formatDateTimeVN } from '@/shared/utils/formatDate';
import { foldText } from '@/shared/utils/helper';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { getCourseFingerprints, type CourseFingerprints } from '../api/courseApi';
import styles from '../pages/Courses.module.css';

type Filter = 'all' | 'missing' | 'registered';

// Tab "Vân tay": học viên đã duyệt của khóa đã / chưa đăng ký vân tay trên máy chấm công.
// Chỉ có số ngón và tên máy (máy chủ không bao giờ trả mẫu vân tay).
export function FingerprintTab({ courseId, programId }: { courseId: string; programId?: string }) {
	const { has } = usePermission();
	const [data, setData] = useState<CourseFingerprints | null>(null);
	const [error, setError] = useState('');
	const [filter, setFilter] = useState<Filter>('all');
	const [search, setSearch] = useState('');

	const load = useCallback(() => {
		getCourseFingerprints(courseId, programId)
			.then((d) => {
				setData(d);
				setError('');
			})
			.catch((e) => setError(e instanceof Error ? e.message : 'Không tải được danh sách vân tay'));
	}, [courseId, programId]);
	useEffect(load, [load]);
	// Máy gửi vân tay / lượt chấm lên ⇒ tải lại
	useRealtimeUpdate('attendance_device', load);
	useRealtimeUpdate('attendance_punch', load);

	const rows = useMemo(() => {
		const q = foldText(search.trim());
		return (data?.items ?? []).filter(
			(x) =>
				(filter === 'all' || (filter === 'registered') === x.registered) &&
				(!q || foldText(`${x.full_name} ${x.trainee_id} ${x.program_name ?? ''}`).includes(q)),
		);
	}, [data, filter, search]);
	const pg = useClientPaging(rows);

	if (error && !data)
		return (
			<ErrorState
				title='Không tải được danh sách vân tay'
				desc={error}
				onRetry={() => {
					setError('');
					load();
				}}
			/>
		);
	if (data && !data.total)
		return (
			<EmptyState
				icon={<FingerprintSvg />}
				title='Chưa có học viên được duyệt'
				desc='Danh sách vân tay gồm các học viên đã được duyệt vào khóa.'
			/>
		);

	const colCount = programId ? 5 : 6;
	const notice = !data
		? null
		: !data.device_method
			? 'Khóa học này không điểm danh bằng máy chấm công vân tay (công tắc ở Cấu hình hệ thống hoặc loại hình đào tạo) — danh sách chỉ để tham khảo.'
			: !data.training_devices
				? 'Chưa có máy chấm công nào đang hoạt động cho đào tạo — học viên chưa đăng ký vân tay được.'
				: null;

	return (
		<>
			{data && (
				<p className={styles.tabSummary}>
					Đã có vân tay <b>{data.registered}</b>/{data.total} học viên
					{data.missing > 0 && (
						<>
							{' '}· <b>{data.missing}</b> học viên chưa có — ra máy chấm công đăng ký vân tay theo cột "Mã trên máy"
						</>
					)}
					{has('attendance_devices:read') && (
						<>
							{' '}· <Link to='/admin/attendance-devices'>Máy chấm công</Link>
						</>
					)}
					.
				</p>
			)}
			{notice && <div className={styles.errorBanner}>{notice}</div>}
			<div className={tbl.tableCard}>
				<div className={tbl.tableHeader}>
					<div className={tbl.tableHeaderLeft}>
						<span className={tbl.tableTitle}>Vân tay học viên</span>
						<span className={tbl.tableCount}>
							{data ? `${rows.length}/${data.total}` : '…'} học viên
						</span>
					</div>
					<div className={tbl.tableControls}>
						<SearchInput
							aria-label='Tìm học viên'
							placeholder='Tìm họ tên, mã học viên...'
							value={search}
							onChange={(v) => {
								setSearch(v);
								pg.setPage(1);
							}}
						/>
						<select
							className={tbl.filterSelect}
							aria-label='Lọc theo vân tay'
							value={filter}
							onChange={(e) => {
								setFilter(e.target.value as Filter);
								pg.setPage(1);
							}}
						>
							<option value='all'>Tất cả ({data?.total ?? 0})</option>
							<option value='missing'>Chưa có vân tay ({data?.missing ?? 0})</option>
							<option value='registered'>Đã có vân tay ({data?.registered ?? 0})</option>
						</select>
						<Button
							size='sm'
							variant='secondary'
							icon={<RefreshSvg />}
							onClick={load}
						>
							Tải lại
						</Button>
					</div>
				</div>
				<div className={tbl.tableWrap}>
					<table className={tbl.table}>
						<thead>
							<tr>
								<th className={`${tbl.th} ${tbl.thIdx}`}>STT</th>
								<th className={tbl.th}>Học viên</th>
								{!programId && <th className={tbl.th}>Chương trình</th>}
								<th className={tbl.th}>Mã trên máy</th>
								<th className={tbl.th}>Vân tay</th>
								<th className={tbl.th}>Lần chấm gần nhất</th>
							</tr>
						</thead>
						<tbody>
							{!data ? (
								<SkeletonTable
									rows={5}
									cols={colCount}
								/>
							) : rows.length === 0 ? (
								<TableEmpty
									colSpan={colCount}
									title={
										search.trim()
											? 'Không tìm thấy học viên phù hợp'
											: filter === 'missing'
												? 'Mọi học viên đều đã có vân tay'
												: 'Chưa học viên nào có vân tay'
									}
								/>
							) : (
								pg.paged.map((x, idx) => (
									<tr
										key={x.enrollment_id}
										className={tbl.tr}
									>
										<td className={`${tbl.td} ${tbl.tdIdx}`}>{pg.offset + idx + 1}</td>
										<td className={tbl.td}>
											{x.full_name}
											<div className={tbl.cellSub}>
												{x.trainee_id}
												{x.internal ? ' · Nội viện' : ''}
											</div>
										</td>
										{!programId && <td className={tbl.td}>{x.program_name ?? '—'}</td>}
										<td className={tbl.td}>
											{x.pin ? <span className={tbl.cellCode}>{x.pin}</span> : <span className={tbl.cellSub}>Không đưa lên máy được</span>}
										</td>
										<td className={tbl.td}>
											{x.registered ? (
												<>
													<Badge tone='green'>Đã có · {x.fingers} ngón</Badge>
													{x.devices.length > 0 && <div className={tbl.cellSub}>{x.devices.join(', ')}</div>}
												</>
											) : (
												<>
													<Badge tone='amber'>Chưa có</Badge>
													<div className={tbl.cellSub}>
														{x.on_device ? 'Đã có tên trên máy, chưa lấy vân tay' : 'Chưa có tên trên máy'}
													</div>
												</>
											)}
										</td>
										<td
											className={tbl.td}
											style={{ whiteSpace: 'nowrap' }}
										>
											{x.last_punch_at ? formatDateTimeVN(x.last_punch_at) : '—'}
										</td>
									</tr>
								))
							)}
						</tbody>
					</table>
				</div>
				<Pagination
					{...pg.pagination}
					itemLabel='học viên'
				/>
			</div>
		</>
	);
}
