import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { SearchInput, TableEmpty, TableError } from '@/shared/components';
import { ExcelActions, type ExcelColumn } from '@/shared/components/Excel';
import { SkeletonTable } from '@/shared/components/Loading';
import { Pagination } from '@/shared/components/Table/Pagination';
import tbl from '@/shared/components/Table/Table.module.css';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { formatDateVN } from '@/shared/utils/formatDate';
import { foldText } from '@/shared/utils/helper';
import { getTeachingHours } from '../api/lecturerApi';
import type { TeachingHoursRow } from '../types/lecturer.type';
import { groupTeachingHours, type LecturerHours } from '../utils/teachingHours';
import styles from '../pages/Lecturers.module.css';

const COLS = 5;
const fmt = (n: number) => n.toLocaleString('vi-VN');

// Mỗi dòng 1 giảng viên × 1 khóa; cột "Tổng" chỉ ghi ở dòng đầu của mỗi người để cộng cả cột không bị lặp
type ExportRow = TeachingHoursRow & { total?: LecturerHours };
const EXCEL_COLS: ExcelColumn<ExportRow>[] = [
	{ header: 'MNV', value: (x) => x.staff_number },
	{ header: 'Giảng viên', value: (x) => x.lecturer_name },
	{ header: 'Khóa đào tạo', value: (x) => x.course_name },
	{ header: 'Từ ngày', value: (x) => (x.start_date ? formatDateVN(x.start_date) : '') },
	{ header: 'Đến ngày', value: (x) => (x.end_date ? formatDateVN(x.end_date) : '') },
	{ header: 'Số tiết đã dạy', value: (x) => x.taught_hours },
	{ header: 'Số tiết cả kế hoạch', value: (x) => x.planned_hours },
	{ header: 'Tổng tiết đã dạy của giảng viên', value: (x) => x.total?.taught },
	{ header: 'Tổng tiết kế hoạch của giảng viên', value: (x) => x.total?.planned },
];

/** Tab "Số tiết giảng dạy" của màn Giảng viên: tổng số tiết từng người và chi tiết theo khóa. */
export function TeachingHoursTab() {
	const { data, isLoading, isError, refetch } = useQuery({
		queryKey: ['lecturer-teaching-hours'],
		queryFn: getTeachingHours,
		refetchOnMount: 'always',
	});
	const [search, setSearch] = useState('');
	const [year, setYear] = useState('');

	const years = useMemo(
		() => [...new Set((data ?? []).map((r) => r.course_year))].sort((a, b) => b - a),
		[data],
	);
	const lecturers = useMemo(() => {
		const q = foldText(search.trim());
		return groupTeachingHours(
			(data ?? []).filter(
				(r) =>
					(!year || r.course_year === Number(year)) &&
					(!q || foldText(`${r.lecturer_name} ${r.staff_number ?? ''} ${r.course_name}`).includes(q)),
			),
		);
	}, [data, search, year]);
	const pg = useClientPaging(lecturers);

	return (
		<div className={styles.tableCard}>
			<div className={styles.tableHeader}>
				<div className={styles.tableHeaderLeft}>
					<span className={styles.tableTitle}>Số tiết giảng dạy</span>
					<span className={tbl.cellSub}>{lecturers.length} giảng viên</span>
				</div>
				<div className={styles.tableControls}>
					<SearchInput
						value={search}
						onChange={(v) => {
							setSearch(v);
							pg.setPage(1);
						}}
						placeholder='Tìm theo tên, MNV, khóa...'
					/>
					<select
						className={styles.filterSelect}
						aria-label='Lọc theo năm bắt đầu khóa'
						value={year}
						onChange={(e) => {
							setYear(e.target.value);
							pg.setPage(1);
						}}
					>
						<option value=''>Mọi năm</option>
						{years.map((y) => (
							<option key={y} value={y}>
								Khóa năm {y}
							</option>
						))}
					</select>
					<ExcelActions
						fileName='so-tiet-giang-day'
						itemLabel='số tiết giảng dạy'
						columns={EXCEL_COLS}
						getRows={() =>
							lecturers.flatMap((l) => l.courses.map((c, i) => (i ? c : { ...c, total: l })))
						}
					/>
				</div>
			</div>
			<p className={styles.hoursNote}>
				Chỉ tính giảng viên chính; trợ giảng không tính tiết. “Đã dạy” tính theo các buổi đã diễn ra trên lịch
				học, “Cả kế hoạch” tính mọi buổi đã xếp.
			</p>

			<div className={styles.tableWrap}>
				<table className={styles.table}>
					<thead>
						<tr>
							<th className={`${styles.th} ${tbl.thIdx}`}>STT</th>
							<th className={styles.th}>Giảng viên</th>
							<th className={styles.th}>Khóa đào tạo (đã dạy / cả kế hoạch)</th>
							<th className={`${styles.th} ${styles.thRight}`}>Tổng đã dạy</th>
							<th className={`${styles.th} ${styles.thRight}`}>Tổng cả kế hoạch</th>
						</tr>
					</thead>
					<tbody>
						{isLoading ? (
							<SkeletonTable rows={8} cols={COLS} />
						) : isError ? (
							<TableError
								colSpan={COLS}
								desc='Không thể tải số tiết giảng dạy'
								onRetry={() => void refetch()}
							/>
						) : lecturers.length === 0 ? (
							<TableEmpty
								colSpan={COLS}
								title={search || year ? 'Không có giảng viên khớp bộ lọc' : 'Chưa có số tiết giảng dạy'}
								desc={
									search || year
										? 'Thử đổi từ khóa hoặc năm'
										: 'Xếp lịch học và gán giảng viên cho các buổi của khóa để có số tiết.'
								}
							/>
						) : (
							pg.paged.map((l, i) => (
								<tr key={l.id} className={styles.tr}>
									<td className={`${styles.td} ${styles.tdIdx}`}>{pg.offset + i + 1}</td>
									<td className={styles.td}>
										<div className={styles.personName}>{l.name}</div>
										<div className={styles.personSub}>
											{l.staff_number != null ? `MNV ${l.staff_number}` : l.is_external ? 'Mời ngoài' : 'Chưa có MNV'}
										</div>
									</td>
									<td className={styles.td}>
										{l.courses.map((c) => (
											<div key={c.course_id} className={styles.descText}>
												{c.course_name}: <b>{fmt(c.taught_hours)}</b> / {fmt(c.planned_hours)} tiết
											</div>
										))}
									</td>
									<td className={`${styles.td} ${styles.tdHours}`}>
										<b>{fmt(l.taught)}</b> tiết
									</td>
									<td className={`${styles.td} ${styles.tdHours}`}>{fmt(l.planned)} tiết</td>
								</tr>
							))
						)}
					</tbody>
				</table>
			</div>
			<Pagination {...pg.pagination} itemLabel='giảng viên' />
		</div>
	);
}
