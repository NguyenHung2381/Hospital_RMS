import { RowActions } from '@/shared/components/Table/TableToolbar';
import { ToolButton } from '@/shared/components/Table/TableTools';
import { Fragment } from 'react';
import {
	BellSvg,
	CheckCircleSvg,
	ChevDSvg,
	RefreshSvg,
	SearchSvg,
	WarnSvg,
} from '@/assets/icons';
import type { AdminNotification, NotificationRecipient } from '../api/notificationApi';
import { NOTIF_TYPES } from '../types/notification.type';
import { NOTIF_TYPE_MAP } from '../utils/notifUtils';
import { relativeStamp } from '../../../shared/utils/formatDate';
import {
	BulkBar,
	EmptyState,
	ErrorState,
	Pagination,
	SelectCheckbox,
} from '@/shared/components';
import sel from '@/shared/components/Table/RowSelect.module.css';
import { useRowSelection } from '@/shared/hooks/useRowSelection';
import styles from '../pages/AdminNotifications.module.css';
import tbl from '@/shared/components/Table/Table.module.css';

interface NotificationHistoryTableProps {
	total: number;
	rows: AdminNotification[];
	page: number;
	setPage: (updater: (p: number) => number) => void;
	totalPages: number;
	pageSize: number;
	onPageSizeChange: (n: number) => void;
	search: string;
	setSearch: (v: string) => void;
	filterType: string;
	setFilterType: (v: string) => void;
	loading: boolean;
	/** Lỗi tải trang lịch sử — hiện khối lỗi + Thử lại thay vì "Chưa có thông báo nào". */
	loadError?: string;
	expandedBatch: string | null;
	recipientsByBatch: Record<string, NotificationRecipient[]>;
	loadingRecipients: string | null;
	onToggleExpand: (batchKey: string) => void;
	onRefresh: () => void;
	onDeleteRequest: (row: AdminNotification) => void;
	onBulkDelete: (batchKeys: string[]) => Promise<void> | void;
	onFilterChange: () => void;
}

export function NotificationHistoryTable({
	total,
	rows,
	page,
	setPage,
	totalPages,
	pageSize,
	onPageSizeChange,
	search,
	setSearch,
	filterType,
	setFilterType,
	loading,
	loadError,
	expandedBatch,
	recipientsByBatch,
	loadingRecipients,
	onToggleExpand,
	onRefresh,
	onDeleteRequest,
	onBulkDelete,
	onFilterChange,
}: NotificationHistoryTableProps) {
	const typeLabel = (t: string) => NOTIF_TYPES.find((x) => x.value === t)?.label ?? t;
	const rowSel = useRowSelection(rows.map((r) => r.batch_key));

	return (
		<div className={styles.tableCard}>
			<div className={styles.tableHeader}>
				<div className={styles.tableHeaderLeft}>
					<span className={styles.tableTitle}>Lịch sử thông báo</span>
					<span className={styles.tableCount}>{total} thông báo</span>
				</div>
				<div className={styles.tableControls}>
					<div className={styles.searchBox}>
						<SearchSvg className={styles.searchIcon} />
						<input
							className={styles.searchInput}
							aria-label='Tìm thông báo theo tiêu đề'
							placeholder='Tìm tiêu đề...'
							value={search}
							onChange={(e) => {
								setSearch(e.target.value);
								onFilterChange();
							}}
						/>
					</div>
					<select
						className={styles.filterSelect}
						aria-label='Lọc theo loại thông báo'
						value={filterType}
						onChange={(e) => {
							setFilterType(e.target.value);
							onFilterChange();
						}}
					>
						<option value=''>Tất cả loại</option>
						{NOTIF_TYPES.map((t) => (
							<option
								key={t.value}
								value={t.value}
							>
								{t.label}
							</option>
						))}
					</select>
					<ToolButton
						label='Làm mới'
						icon={<RefreshSvg />}
						onClick={onRefresh}
					/>
				</div>
			</div>

			{loading ? (
				<div className={styles.loadingWrap}>
					<span className={styles.spinnerDark} />
				</div>
			) : loadError && rows.length === 0 ? (
				<ErrorState
					desc={loadError}
					onRetry={onRefresh}
				/>
			) : rows.length === 0 ? (
				<EmptyState
					icon={<BellSvg />}
					title={search.trim() || filterType ? 'Không có thông báo phù hợp bộ lọc' : 'Chưa có thông báo nào'}
				/>
			) : (
				<div className={styles.tableWrap}>
					<BulkBar
						rowSel={rowSel}
						itemLabel='thông báo'
						loading={loading}
						onBulkDelete={onBulkDelete}
						deleteNote='Toàn bộ bản ghi thông báo tới người nhận trong các lô này sẽ bị xóa.'
					/>
					<table className={styles.table}>
						<thead>
							<tr>
								<th className={sel.checkCol}>
									<SelectCheckbox
										title='Chọn tất cả'
										checked={rowSel.allPageSelected}
										indeterminate={rowSel.somePageSelected}
										onChange={rowSel.toggleSelectAll}
									/>
								</th>
								<th className={`${styles.th} ${tbl.thIdx}`}>STT</th>
								<th className={styles.th} />
								<th className={styles.th}>Loại</th>
								<th className={styles.th}>Tiêu đề / Nội dung</th>
								<th className={styles.th}>Người nhận</th>
								<th className={styles.th}>Đã đọc</th>
								<th className={styles.th}>Thời gian</th>
								<th className={styles.th} />
							</tr>
						</thead>
						<tbody>
							{rows.map((row, i) => {
								const category = NOTIF_TYPE_MAP[row.type] ?? 'system';
								const isExpanded = expandedBatch === row.batch_key;
								const allRead = row.read_count >= row.recipient_count;
								const recipients = recipientsByBatch[row.batch_key];
								return (
									<Fragment key={row.batch_key}>
										<tr
											className={`${styles.tr} ${rowSel.isSelected(row.batch_key) ? sel.rowSelected : ''}`}
										>
											<td className={sel.checkCol}>
												<SelectCheckbox
													title='Chọn thông báo'
													checked={rowSel.isSelected(row.batch_key)}
													onChange={() => rowSel.toggleSelect(row.batch_key)}
												/>
											</td>
											<td className={`${styles.td} ${tbl.tdIdx}`}>
												{(page - 1) * pageSize + i + 1}
											</td>
											<td className={styles.td}>
												<button
													type='button'
													className={styles.expandBtn}
													onClick={() => onToggleExpand(row.batch_key)}
													title={isExpanded ? 'Thu gọn' : 'Xem người nhận'}
													aria-label={`${isExpanded ? 'Thu gọn' : 'Xem người nhận'} của thông báo ${row.title}`}
													aria-expanded={isExpanded}
												>
													<ChevDSvg
														style={{
															width: 12,
															height: 12,
															transition: 'transform 180ms',
															transform: isExpanded ? 'none' : 'rotate(-90deg)',
														}}
													/>
												</button>
											</td>
											<td className={styles.td}>
												<span
													className={`${styles.typeBadge} ${styles[`type_${row.type}`] ?? styles[`type_${category}`]}`}
												>
													{typeLabel(row.type)}
												</span>
											</td>
											<td className={styles.td}>
												<div className={styles.rowTitle}>{row.title}</div>
												{row.message && <div className={styles.rowMsg}>{row.message}</div>}
											</td>
											<td className={styles.td}>
												<div className={styles.recipientName}>
													{row.recipient_count} người
												</div>
											</td>
											<td className={styles.td}>
												{allRead ? (
													<span className={styles.readBadge}>
														<CheckCircleSvg style={{ width: 12, height: 12 }} />
														{row.read_count}/{row.recipient_count}
													</span>
												) : (
													<span className={styles.unreadBadge}>
														<WarnSvg style={{ width: 12, height: 12 }} />
														{row.read_count}/{row.recipient_count}
													</span>
												)}
											</td>
											<td className={styles.td}>
												<div className={styles.timeText}>{relativeStamp(row.created_at)}</div>
											</td>
											<td className={styles.td}>
												<RowActions
													itemName={`thông báo ${row.title}`}
													onDelete={() => onDeleteRequest(row)}
												/>
											</td>
										</tr>
										{isExpanded && (
											<tr className={styles.recipientsRow}>
												<td
													className={styles.td}
													colSpan={9}
												>
													{loadingRecipients === row.batch_key ? (
														<div className={styles.recipientsLoading}>
															<span className={styles.spinnerDark} />
														</div>
													) : (
														<div className={styles.recipientsList}>
															{(recipients ?? []).map((r) => (
																<div
																	key={r.user_id}
																	className={styles.userNode}
																>
																	<span className={styles.userNodeName}>
																		{r.full_name}
																	</span>
																	<span className={styles.userNodeSub}>{r.username}</span>
																	{r.is_read ? (
																		<span className={styles.readBadge}>
																			<CheckCircleSvg style={{ width: 12, height: 12 }} />
																			Đã đọc
																		</span>
																	) : (
																		<span className={styles.unreadBadge}>
																			<WarnSvg style={{ width: 12, height: 12 }} />
																			Chưa đọc
																		</span>
																	)}
																</div>
															))}
														</div>
													)}
												</td>
											</tr>
										)}
									</Fragment>
								);
							})}
						</tbody>
					</table>
				</div>
			)}

						<Pagination
				page={page}
				totalPages={totalPages}
				total={total}
				rowsPerPage={pageSize}
				onPageChange={(p) => setPage(() => p)}
				onRowsPerPageChange={onPageSizeChange}
				itemLabel='thông báo'
			/>
		</div>
	);
}
