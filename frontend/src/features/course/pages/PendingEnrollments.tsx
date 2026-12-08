import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CheckSvg, EyeSvg, XSvg, RefreshSvg } from '@/assets/icons';
import AdminLayout from '../../../layouts/AdminLayout';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { formatDateOr } from '@/shared/utils/formatDate';
import {
	Button,
	confirmDialog,
	EmptyState,
	promptDialog,
	RowAction,
	RowActions,
	SelectionCount,
	TableEmpty,
} from '@/shared/components';
import { SkeletonTable } from '@/shared/components/Loading';
import { Pagination } from '@/shared/components/Table/Pagination';
import { BulkButton, SelectCheckbox } from '@/shared/components/Table/RowSelect';
import sel from '@/shared/components/Table/RowSelect.module.css';
import tbl from '@/shared/components/Table/Table.module.css';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { usePermission } from '@/shared/hooks/usePermission';
import { useRowSelection } from '@/shared/hooks/useRowSelection';
import { showToast } from '@/shared/utils/feedback';
import { decideEnrollment, pendingEnrollmentsQuery, type PendingEnrollment } from '../api/courseApi';
import { courseReviewLink } from '../utils/courseLinks';
import { errorMessage } from '@/shared/utils/errorMessage';
import { foldText } from '@/shared/utils/helper';
import { SearchInput } from '@/shared/components/Table/TableToolbar';

type Decision = 'approved' | 'rejected';

/** Mở đúng phạm vi người duyệt cần: chương trình của đơn, tab Học viên, nhóm Chờ duyệt. */
const reviewLink = (row: PendingEnrollment) => courseReviewLink(row.course_id, row.program_id);

/** Khóa đã kết thúc / đã chốt sổ: không duyệt thêm (server cũng chặn). Từ chối vẫn được. */
const APPROVE_LOCKED_HINT = 'Khóa đã kết thúc — không duyệt thêm học viên';
const approveLocked = (row: PendingEnrollment) =>
	row.course_display_status === 'completed' || !!row.course_closed_at;


export default function PendingEnrollments() {
	const { data, isLoading, isError, refetch } = useQuery({
		...pendingEnrollmentsQuery,
		refetchOnMount: 'always',
	});
	useRealtimeUpdate('course_enrollment', () => {
		void refetch();
	});
	const navigate = useNavigate();
	const canApprove = usePermission().has('courses:approve');
	const [busy, setBusy] = useState(false);

	const all = useMemo(() => data ?? [], [data]);
	// Tìm theo học viên / khóa / chương trình (không phân biệt dấu) + lọc theo khóa
	const [search, setSearch] = useState('');
	// ?course=<id> từ "Việc của tôi" → mở sẵn bộ lọc theo khóa đó
	const [searchParams] = useSearchParams();
	const [courseId, setCourseId] = useState(() => searchParams.get('course') ?? '');
	const courses = useMemo(() => {
		const m = new Map<string, string>();
		for (const r of all) m.set(r.course_id, r.course_name);
		return [...m].sort((a, b) => a[1].localeCompare(b[1], 'vi'));
	}, [all]);
	const rows = useMemo(() => {
		const q = foldText(search.trim());
		return all.filter(
			(r) =>
				(!courseId || r.course_id === courseId) &&
				(!q || foldText(`${r.trainee_name} ${r.course_name} ${r.program_code ?? ''} ${r.program_name ?? ''}`).includes(q)),
		);
	}, [all, search, courseId]);
	const filtering = !!(search.trim() || courseId);
	const pg = useClientPaging(rows);
	const visibleIds = useMemo(() => pg.paged.map((r) => r.id), [pg.paged]);
	const rowSel = useRowSelection(visibleIds);
	const colCount = canApprove ? 7 : 6;

	/** Gọi tuần tự để backend xét sĩ số lớp đúng thứ tự; lỗi một đơn không chặn đơn còn lại. */
	const run = async (targets: PendingEnrollment[], status: Decision, note?: string) => {
		setBusy(true);
		const failed: string[] = [];
		const reasons: string[] = [];
		let waitlisted = 0;
		for (const r of targets) {
			try {
				const out = await decideEnrollment(r.id, status, note || undefined);
				if (out.status === 'waitlisted') waitlisted++;
			} catch (err) {
				failed.push(r.id);
				reasons.push(`${r.trainee_name}: ${errorMessage(err, 'Cập nhật thất bại')}`);
			}
		}
		const done = targets.length - failed.length;
		if (done) {
			const verb = status === 'approved' ? 'Đã duyệt' : 'Đã từ chối';
			const who = targets.length === 1 ? targets[0].trainee_name : `${done} đăng ký`;
			const wait = waitlisted
				? ` · ${waitlisted} người vào danh sách chờ vì lớp đã đủ sĩ số tối đa`
				: '';
			showToast(waitlisted ? 'info' : 'success', `${verb} ${who}${wait}`);
		}
		if (failed.length) {
			const more = reasons.length > 3 ? ` · … và ${reasons.length - 3} đăng ký khác` : '';
			showToast('error', `${reasons.slice(0, 3).join(' · ')}${more}`);
		}
		// Giữ lại các đơn lỗi trong lựa chọn để xử lý tiếp
		rowSel.clearSelection();
		failed.forEach(rowSel.toggleSelect);
		setBusy(false);
		void refetch();
	};

	/** Hỏi lý do từ chối — lý do đi kèm email báo học viên (trước: học viên chỉ nhận "bị từ chối", không biết vì sao). */
	const askRejectReason = (title: string, message: string) =>
		promptDialog({
			title,
			message,
			label: 'Lý do từ chối (gửi kèm email cho học viên)',
			placeholder: 'VD: Hồ sơ thiếu bằng cấp chuyên môn; khóa đã đủ chỉ tiêu…',
			multiline: true,
			maxLength: 500,
			confirmLabel: 'Từ chối',
			tone: 'danger',
		});

	const decideOne = async (row: PendingEnrollment, status: Decision) => {
		if (status === 'rejected') {
			const note = await askRejectReason(
				'Từ chối đăng ký?',
				`Từ chối đăng ký khóa "${row.course_name}" của ${row.trainee_name}? Học viên nhận email thông báo (nếu có email).`,
			);
			if (note === null) return;
			await run([row], status, note.trim());
			return;
		}
		await run([row], status);
	};

	const selected = rows.filter((r) => rowSel.selectedIds.has(r.id));
	// Duyệt hàng loạt bỏ qua đơn của khóa đã kết thúc
	const selectedApprovable = selected.filter((r) => !approveLocked(r));
	const skipped = selected.length - selectedApprovable.length;
	const decideSelected = async (status: Decision) => {
		if (status === 'rejected') {
			const note = await askRejectReason(
				`Từ chối ${selected.length} đăng ký đã chọn?`,
				`Cùng một lý do được gửi cho cả ${selected.length} học viên (nếu có email).`,
			);
			if (note !== null) await run(selected, status, note.trim());
			return;
		}
		const ok = await confirmDialog({
			title: `Duyệt ${selectedApprovable.length} đăng ký đã chọn?`,
			message: `Duyệt ${selectedApprovable.length} đăng ký đã chọn? Học viên nhận email thông báo (nếu có email).${
				skipped ? ` Bỏ qua ${skipped} đăng ký của khóa đã kết thúc.` : ''
			}`,
			confirmLabel: 'Duyệt',
		});
		if (ok) await run(selectedApprovable, status);
	};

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
							onClick={() => void refetch()} icon={<RefreshSvg />}
						>
							Thử lại
						</Button>
					}
				/>
			) : (
				<div className={tbl.tableCard}>
					<div className={tbl.tableHeader}>
						<div className={tbl.tableHeaderLeft}>
							<span className={tbl.tableTitle}>Danh sách đăng ký</span>
							<SelectionCount
								rowSel={rowSel}
								itemLabel='đăng ký'
								loading={busy}
								extraActions={
									canApprove && (
										<>
											<BulkButton
												tone='success'
												disabled={busy || selectedApprovable.length === 0}
												onClick={() => void decideSelected('approved')}
											>
												<CheckSvg /> Duyệt đã chọn
												{skipped > 0 && ` (${selectedApprovable.length})`}
											</BulkButton>
											<BulkButton
												danger
												disabled={busy}
												onClick={() => void decideSelected('rejected')}
											>
												<XSvg /> Từ chối đã chọn
											</BulkButton>
										</>
									)
								}
							>
								{filtering ? `${rows.length}/${all.length} đăng ký` : `${rows.length} đăng ký`}
							</SelectionCount>
						</div>
						<div className={tbl.tableControls}>
							<SearchInput
								aria-label='Tìm đăng ký'
								placeholder='Tìm học viên, khóa học, chương trình...'
								value={search}
								onChange={(v) => {
									setSearch(v);
									pg.setPage(1);
								}}
							/>
							{courses.length > 1 && (
								<select
									className={tbl.filterSelect}
									aria-label='Lọc theo khóa học'
									value={courseId}
									onChange={(e) => {
										setCourseId(e.target.value);
										pg.setPage(1);
									}}
								>
									<option value=''>Tất cả khóa học</option>
									{courses.map(([id, name]) => (
										<option key={id} value={id}>
											{name}
										</option>
									))}
								</select>
							)}
						</div>
					</div>
					<div className={tbl.tableWrap}>
						<table className={tbl.table}>
							<thead>
								<tr>
									{canApprove && (
										<th className={sel.checkCol}>
											<SelectCheckbox
												title='Chọn tất cả đăng ký đang hiển thị'
												checked={rowSel.allPageSelected}
												indeterminate={rowSel.somePageSelected}
												onChange={rowSel.toggleSelectAll}
											/>
										</th>
									)}
									<th className={`${tbl.th} ${tbl.thIdx}`}>STT</th>
									<th className={tbl.th}>Học viên</th>
									<th className={tbl.th}>Khóa học</th>
									<th className={tbl.th}>Chương trình</th>
									<th className={tbl.th}>Ngày đăng ký</th>
									<th className={`${tbl.th} ${tbl.thRight}`}>Thao tác</th>
								</tr>
							</thead>
							<tbody>
								{isLoading ? (
									<SkeletonTable
										rows={6}
										cols={colCount}
									/>
								) : rows.length === 0 ? (
									<TableEmpty
										colSpan={colCount}
										title={filtering ? 'Không tìm thấy đăng ký phù hợp' : 'Không có đăng ký chờ duyệt'}
										desc={filtering ? 'Thử đổi từ khóa hoặc chọn khóa học khác' : undefined}
									/>
								) : (
									pg.paged.map((row, idx) => (
										<tr
											key={row.id}
											className={`${tbl.tr} ${rowSel.isSelected(row.id) ? sel.rowSelected : ''}`}
										>
											{canApprove && (
												<td className={sel.checkCol}>
													<SelectCheckbox
														title={`Chọn ${row.trainee_name}`}
														checked={rowSel.isSelected(row.id)}
														onChange={() => rowSel.toggleSelect(row.id)}
													/>
												</td>
											)}
											<td className={`${tbl.td} ${tbl.tdIdx}`}>{pg.offset + idx + 1}</td>
											{/* Tên học viên không xuống dòng — cột chương trình dài từng ép tên vỡ 2 dòng */}
											<td
												className={tbl.td}
												style={{ whiteSpace: 'nowrap' }}
											>
												{row.trainee_name}
											</td>
											{/* minWidth: cột chương trình dài từng ép cột khóa học hẹp, dòng loại khóa vỡ 2 dòng */}
											<td
												className={tbl.td}
												style={{ minWidth: 180 }}
											>
												<Link to={reviewLink(row)}>{row.course_name}</Link>
												{row.training_type_name && <div className={tbl.cellSub}>{row.training_type_name}</div>}
												{/* Lý do nút Duyệt bị khóa — hiện rõ trên dòng, không chỉ trong tooltip */}
												{approveLocked(row) && (
													<div
														className={tbl.cellSub}
														style={{ color: 'var(--tone-amber-fg)' }}
													>
														{APPROVE_LOCKED_HINT}
													</div>
												)}
											</td>
											<td className={tbl.td}>
												{row.program_name ? (
													<>
														{row.program_code && <div className={tbl.cellCode}>{row.program_code}</div>}
														{row.program_name}
													</>
												) : (
													<span className={tbl.cellSub}>Chưa chọn chương trình</span>
												)}
											</td>
											<td className={tbl.td}>{formatDateOr(row.registered_at)}</td>
											<td className={`${tbl.td} ${tbl.tdActions}`}>
												<RowActions>
													<RowAction
														title='Xem hồ sơ trong khóa'
														onClick={() => navigate(reviewLink(row))}
													>
														<EyeSvg />
													</RowAction>
													{/* Xem hồ sơ trước, Duyệt (chính) cuối hàng — tránh bấm duyệt khi chưa mở hồ sơ */}
													{canApprove && (
														<>
															<RowAction
																title='Từ chối'
																danger
																disabled={busy}
																onClick={() => void decideOne(row, 'rejected')}
															>
																<XSvg />
															</RowAction>
															<RowAction
																title={approveLocked(row) ? APPROVE_LOCKED_HINT : 'Duyệt'}
																aria-label={
																	approveLocked(row) ? `Duyệt ${row.trainee_name} — ${APPROVE_LOCKED_HINT}` : undefined
																}
																disabled={busy || approveLocked(row)}
																onClick={() => void decideOne(row, 'approved')}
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
						itemLabel='đăng ký'
					/>
				</div>
			)}
		</AdminLayout>
	);
}
