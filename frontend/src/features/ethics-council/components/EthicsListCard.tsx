import type { ReactNode } from 'react';
import { Pagination, TableEmpty } from '@/shared/components';
import { SkeletonTable } from '@/shared/components/Loading';
import tbl from '@/shared/components/Table/Table.module.css';
import { SearchInput } from '@/shared/components/Table/TableToolbar';
import type { EthicsList } from '../hooks/useEthicsList';
import styles from '../pages/EthicsCouncil.module.css';

export interface EthicsColumn {
	label: string;
	className?: string;
}

/**
 * Thẻ bảng của 1 danh mục Hội đồng Đạo đức: tiêu đề + đếm, ô tìm / lọc năm / lọc thiếu
 * file, bảng (cột STT và Thao tác tự thêm), trạng thái tải / rỗng, phân trang.
 */
export function EthicsListCard<T extends { id: string }>({
	list,
	title,
	itemLabel,
	addLabel,
	searchPlaceholder,
	yearLabel,
	columns,
	renderCells,
	tableClassName,
}: {
	list: EthicsList<T>;
	title: string;
	/** Tên đơn vị đếm, vd "quyết định" */
	itemLabel: string;
	/** Nhãn nút thêm (cho lời nhắc khi bảng trống), vd "Thêm quyết định" */
	addLabel: string;
	searchPlaceholder: string;
	yearLabel: string;
	/** Các cột giữa STT và Thao tác */
	columns: EthicsColumn[];
	/** Các ô <td> của 1 dòng: đúng thứ tự `columns`, rồi ô Thao tác */
	renderCells: (item: T) => ReactNode;
	tableClassName?: string;
}) {
	const colCount = columns.length + 2;
	const filtered = !!(list.search || list.year || list.file);
	return (
		<div className={styles.tableCard}>
			<div className={styles.tableHeader}>
				<div className={styles.tableHeaderLeft}>
					<span className={styles.tableTitle}>{title}</span>
					<span className={styles.tableCount}>
						{list.total} {itemLabel}
					</span>
				</div>
				<div className={styles.tableControls}>
					<SearchInput
						value={list.search}
						onChange={list.setSearch}
						placeholder={searchPlaceholder}
					/>
					<select
						className={styles.filterSelect}
						aria-label={yearLabel}
						value={list.year}
						onChange={(e) => list.setYear(e.target.value)}
					>
						<option value=''>Mọi năm</option>
						{list.years.map((y) => (
							<option
								key={y}
								value={y}
							>
								Năm {y}
							</option>
						))}
					</select>
					<select
						className={styles.filterSelect}
						aria-label='Lọc theo file đính kèm'
						value={list.file}
						onChange={(e) => list.setFile(e.target.value)}
					>
						<option value=''>Mọi tình trạng file</option>
						<option value='missing'>Còn thiếu file</option>
					</select>
				</div>
			</div>
			<div className={styles.tableWrap}>
				<table className={tableClassName ? `${styles.table} ${tableClassName}` : styles.table}>
					<thead>
						<tr>
							<th className={`${styles.th} ${tbl.thIdx}`}>STT</th>
							{columns.map((c) => (
								<th
									key={c.label}
									className={c.className ? `${styles.th} ${c.className}` : styles.th}
								>
									{c.label}
								</th>
							))}
							<th className={`${styles.th} ${styles.thRight}`}>Thao tác</th>
						</tr>
					</thead>
					<tbody>
						{list.isLoading ? (
							<SkeletonTable
								rows={Math.min(list.pageSize, 10)}
								cols={colCount}
							/>
						) : list.total === 0 ? (
							<TableEmpty
								colSpan={colCount}
								title={filtered ? `Không có ${itemLabel} phù hợp` : `Chưa có ${itemLabel} nào`}
								desc={filtered ? 'Thử đổi từ khóa hoặc bộ lọc' : `Bấm "${addLabel}" để nhập ${itemLabel} đầu tiên`}
							/>
						) : (
							list.items.map((item, i) => (
								<tr
									key={item.id}
									className={styles.tr}
								>
									<td className={`${styles.td} ${tbl.tdIdx}`}>{(list.page - 1) * list.pageSize + i + 1}</td>
									{renderCells(item)}
								</tr>
							))
						)}
					</tbody>
				</table>
			</div>
			<Pagination
				page={list.page}
				totalPages={list.totalPages}
				total={list.total}
				rowsPerPage={list.pageSize}
				onPageChange={list.setPage}
				onRowsPerPageChange={list.setPageSize}
				itemLabel={itemLabel}
			/>
		</div>
	);
}
