import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { CheckSvg, EyeSvg, RefreshSvg, TrashSvg, XSvg } from '@/assets/icons';
import AdminLayout from '../../../layouts/AdminLayout';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { formatDateOr } from '@/shared/utils/formatDate';
import { Badge, Button, EmptyState, promptDialog, RowAction, RowActions, TableEmpty } from '@/shared/components';
import { SkeletonTable } from '@/shared/components/Loading';
import { Pagination } from '@/shared/components/Table/Pagination';
import tbl from '@/shared/components/Table/Table.module.css';
import { SearchInput } from '@/shared/components/Table/TableToolbar';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { showToast } from '@/shared/utils/feedback';
import { errorMessage } from '@/shared/utils/errorMessage';
import { foldText } from '@/shared/utils/helper';
import {
	dataRequestsQuery,
	resolveDataRequest,
	type AdminDataRequest,
	type DataRequestStatusFilter,
} from '../api/courseApi';
import { courseReviewLink } from '../utils/courseLinks';

const FILTERS: { value: DataRequestStatusFilter; label: string }[] = [
	{ value: 'open', label: 'Đang chờ trả lời' },
	{ value: 'resolved', label: 'Đã trả lời' },
	{ value: 'all', label: 'Tất cả' },
];

/** Gợi ý việc cần làm theo loại yêu cầu — hiện trong hộp thoại trả lời */
const HINT: Record<string, string> = {
	withdraw_registration: 'Hủy lượt ghi danh ở tab Học viên của khóa (nếu chưa hủy) rồi ghi kết quả.',
	withdraw_consent: 'Dừng xét duyệt và dừng dùng dữ liệu; ghi rõ phần dữ liệu phải giữ theo luật (nếu có).',
	delete: 'Đã xóa thủ công thì ghi rõ phần đã xóa và phần phải giữ, kèm lý do. Muốn hệ thống tự xóa giấy tờ và ẩn danh hồ sơ, dùng nút "Xóa dữ liệu và đóng".',
	copy: 'Gửi bản sao qua email đã xác minh; ghi rõ đã gửi gì, lúc nào.',
	restrict: 'Ghi rõ việc xử lý đã dừng / giới hạn những gì.',
	other: 'Ghi rõ đã làm gì cho người đăng ký.',
};

const statusBadge = (row: AdminDataRequest) => {
	if (row.status === 'done') return <Badge tone='green'>Đã thực hiện</Badge>;
	if (row.status === 'rejected') return <Badge tone='gray'>Không chấp nhận</Badge>;
	return row.overdue ? <Badge tone='red'>Quá hạn</Badge> : <Badge tone='pink'>Chờ trả lời</Badge>;
};

// Yêu cầu của người đăng ký khóa học về dữ liệu cá nhân (rút đơn, rút lại sự đồng ý, xóa, bản sao,
// hạn chế xử lý...) gửi từ trang Tra cứu đăng ký — Luật BVDLCN 2025. Mỗi yêu cầu có hạn trả lời;
// trả lời xong người đăng ký nhận email + thấy kết quả ngay ở trang tra cứu.
export default function DataRequests() {
	const [filter, setFilter] = useState<DataRequestStatusFilter>('open');
	const { data, isLoading, isError, refetch } = useQuery({
		...dataRequestsQuery(filter),
		refetchOnMount: 'always',
	});
	useRealtimeUpdate('registration_data_request', () => {
		void refetch();
	});
	const navigate = useNavigate();
	const [busy, setBusy] = useState(false);
	const [search, setSearch] = useState('');

	const all = useMemo(() => data ?? [], [data]);
	const rows = useMemo(() => {
		const q = foldText(search.trim());
		if (!q) return all;
		return all.filter((r) =>
			foldText(`${r.full_name ?? ''} ${r.registration_code} ${r.course_name} ${r.type_label} ${r.content ?? ''}`).includes(q),
		);
	}, [all, search]);
	const pg = useClientPaging(rows);
	const overdue = all.filter((r) => r.overdue).length;
	const colCount = 7;

	/** Xóa giấy tờ + ẩn danh hồ sơ ngay rồi đóng yêu cầu (yêu cầu xóa / rút đồng ý / rút đơn) */
	const erase = async (row: AdminDataRequest) => {
		const resolution = await promptDialog({
			title: 'Xóa dữ liệu và đóng yêu cầu?',
			message: (
				<>
					<strong>{row.type_label}</strong> — {row.full_name ?? row.registration_code} ({row.course_name}). Hệ thống xóa
					giấy tờ đã nộp, xóa thông tin cá nhân khỏi bản khai, bản ghi xác nhận và lịch sử sửa; đơn còn chờ duyệt
					chuyển sang từ chối. Chỉ giữ mã đơn, khóa học, ngày và mã băm. <strong>Không hoàn tác được.</strong> Hồ sơ học
					viên do chính đơn này tạo ra (chưa có tài khoản, không ghi danh khóa nào khác) cũng bị xóa thông tin và ẩn
					khỏi danh sách; hồ sơ có sẵn hoặc còn dùng ở khóa khác thì giữ, giấy tờ còn dùng cho khóa khác cũng được giữ.{' '}
					{row.has_email
						? 'Nội dung trả lời được gửi cho người đăng ký qua email.'
						: 'Người đăng ký không có email đã xác minh nên sẽ không nhận được thông báo.'}
				</>
			),
			label: 'Kết quả gửi người đăng ký',
			defaultValue: 'Bệnh viện đã xóa giấy tờ và thông tin cá nhân trong bản đăng ký của bạn.',
			multiline: true,
			required: true,
			requiredMessage: 'Vui lòng ghi nội dung trả lời',
			maxLength: 1000,
			confirmLabel: 'Xóa và đóng yêu cầu',
			tone: 'danger',
		});
		if (resolution === null) return;
		setBusy(true);
		try {
			await resolveDataRequest(row.id, 'done', resolution.trim(), true);
			showToast('success', 'Đã xóa dữ liệu, ẩn danh hồ sơ và báo kết quả cho người đăng ký');
		} catch (err) {
			showToast('error', errorMessage(err, 'Xóa dữ liệu thất bại'));
		} finally {
			setBusy(false);
			void refetch();
		}
	};

	const answer = async (row: AdminDataRequest, status: 'done' | 'rejected') => {
		const resolution = await promptDialog({
			title: status === 'done' ? 'Đã thực hiện yêu cầu' : 'Không chấp nhận yêu cầu',
			message: (
				<>
					<strong>{row.type_label}</strong> — {row.full_name ?? row.registration_code} ({row.course_name}).{' '}
					{status === 'done' ? HINT[row.type] : 'Ghi rõ lý do và căn cứ (VD: dữ liệu pháp luật bắt buộc lưu).'}{' '}
					{row.has_email ? 'Nội dung này được gửi cho người đăng ký qua email.' : 'Người đăng ký không có email đã xác minh — họ xem kết quả ở trang tra cứu.'}
				</>
			),
			label: status === 'done' ? 'Kết quả đã thực hiện' : 'Lý do không chấp nhận',
			multiline: true,
			required: true,
			requiredMessage: 'Vui lòng ghi nội dung trả lời',
			maxLength: 1000,
			confirmLabel: status === 'done' ? 'Đóng yêu cầu' : 'Không chấp nhận',
			tone: status === 'rejected' ? 'danger' : undefined,
		});
		if (resolution === null) return;
		setBusy(true);
		try {
			await resolveDataRequest(row.id, status, resolution.trim());
			showToast('success', 'Đã trả lời yêu cầu và báo kết quả cho người đăng ký');
		} catch (err) {
			showToast('error', errorMessage(err, 'Trả lời yêu cầu thất bại'));
		} finally {
			setBusy(false);
			void refetch();
		}
	};

	return (
		<AdminLayout
			pageTitle='Yêu cầu về dữ liệu cá nhân'
			pageSubtitle={
				filter === 'open' && data
					? `${data.length} yêu cầu chờ trả lời${overdue ? ` · ${overdue} quá hạn` : ''} · hạn gần nhất lên đầu`
					: 'Người đăng ký khóa học gửi từ trang Tra cứu đăng ký: rút đơn, rút đồng ý, xóa, bản sao, hạn chế xử lý'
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
							icon={<RefreshSvg />}
						>
							Thử lại
						</Button>
					}
				/>
			) : (
				<div className={tbl.tableCard}>
					<div className={tbl.tableHeader}>
						<div className={tbl.tableHeaderLeft}>
							<span className={tbl.tableTitle}>Danh sách yêu cầu</span>
							<span className={tbl.tableCount}>{search.trim() ? `${rows.length}/${all.length}` : rows.length} yêu cầu</span>
						</div>
						<div className={tbl.tableControls}>
							<SearchInput
								aria-label='Tìm yêu cầu'
								placeholder='Tìm người đăng ký, mã đơn, khóa học...'
								value={search}
								onChange={(v) => {
									setSearch(v);
									pg.setPage(1);
								}}
							/>
							<select
								className={tbl.filterSelect}
								aria-label='Lọc theo trạng thái'
								value={filter}
								onChange={(e) => {
									setFilter(e.target.value as DataRequestStatusFilter);
									pg.setPage(1);
								}}
							>
								{FILTERS.map((f) => (
									<option
										key={f.value}
										value={f.value}
									>
										{f.label}
									</option>
								))}
							</select>
						</div>
					</div>
					<div className={tbl.tableWrap}>
						<table className={tbl.table}>
							<thead>
								<tr>
									<th className={`${tbl.th} ${tbl.thIdx}`}>STT</th>
									<th className={tbl.th}>Người đăng ký</th>
									<th className={tbl.th}>Yêu cầu</th>
									<th className={tbl.th}>Khóa học</th>
									<th className={tbl.th}>Gửi / hạn trả lời</th>
									<th className={tbl.th}>Trạng thái</th>
									<th className={`${tbl.th} ${tbl.thRight}`}>Thao tác</th>
								</tr>
							</thead>
							<tbody>
								{isLoading ? (
									<SkeletonTable
										rows={5}
										cols={colCount}
									/>
								) : rows.length === 0 ? (
									<TableEmpty
										colSpan={colCount}
										title={
											search.trim()
												? 'Không tìm thấy yêu cầu phù hợp'
												: filter === 'open'
													? 'Không có yêu cầu nào chờ trả lời'
													: 'Chưa có yêu cầu nào'
										}
									/>
								) : (
									pg.paged.map((row, idx) => (
										<tr
											key={row.id}
											className={tbl.tr}
										>
											<td className={`${tbl.td} ${tbl.tdIdx}`}>{pg.offset + idx + 1}</td>
											<td
												className={tbl.td}
												style={{ whiteSpace: 'nowrap' }}
											>
												{row.full_name ?? (row.anonymized ? <span className={tbl.cellSub}>Đã ẩn danh</span> : '—')}
												<div className={tbl.cellCode}>{row.registration_code}</div>
											</td>
											<td
												className={tbl.td}
												style={{ minWidth: 220 }}
											>
												<strong>{row.type_label}</strong>
												{row.content && <div className={tbl.cellSub}>{row.content}</div>}
												{row.resolution && (
													<div className={tbl.cellSub}>
														Trả lời{row.handled_by_name ? ` (${row.handled_by_name})` : ''}: {row.resolution}
													</div>
												)}
											</td>
											<td
												className={tbl.td}
												style={{ minWidth: 160 }}
											>
												<Link to={courseReviewLink(row.course_id, row.program_id)}>{row.course_name}</Link>
												{row.program_name && <div className={tbl.cellSub}>{row.program_name}</div>}
											</td>
											<td
												className={tbl.td}
												style={{ whiteSpace: 'nowrap' }}
											>
												{formatDateOr(row.created_at)}
												<div className={tbl.cellSub}>
													{row.status === 'open' ? `Hạn ${formatDateOr(row.due_at)}` : `Trả lời ${formatDateOr(row.handled_at)}`}
												</div>
											</td>
											<td className={tbl.td}>{statusBadge(row)}</td>
											<td className={`${tbl.td} ${tbl.tdActions}`}>
												<RowActions>
													<RowAction
														title='Xem đơn trong khóa'
														onClick={() => navigate(courseReviewLink(row.course_id, row.program_id))}
													>
														<EyeSvg />
													</RowAction>
													{row.status === 'open' && (
														<>
															{row.erasable && (
																<RowAction
																	title='Xóa dữ liệu và đóng'
																	danger
																	disabled={busy}
																	onClick={() => void erase(row)}
																>
																	<TrashSvg />
																</RowAction>
															)}
															<RowAction
																title='Không chấp nhận'
																danger
																disabled={busy}
																onClick={() => void answer(row, 'rejected')}
															>
																<XSvg />
															</RowAction>
															<RowAction
																title='Đã thực hiện'
																disabled={busy}
																onClick={() => void answer(row, 'done')}
															>
																<CheckSvg />
															</RowAction>
														</>
													)}
												</RowActions>
											</td>
										</tr>
									))
								)}
							</tbody>
						</table>
					</div>
					<Pagination
						{...pg.pagination}
						itemLabel='yêu cầu'
					/>
				</div>
			)}
		</AdminLayout>
	);
}
