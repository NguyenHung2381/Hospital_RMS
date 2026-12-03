import { SearchInput, SelectionCount, RowActions } from '@/shared/components/Table/TableToolbar';
import {
	BookOpenSvg,
	PlusSvg,
	UsersSvg,
} from '@/assets/icons';
import AdminLayout from '../../../layouts/AdminLayout';
import { ExcelActions, type ExcelColumn } from '@/shared/components/Excel';
import { createDepartment, getDepartments } from '../api/departmentApi';
import type { Department } from '../types/department.type';
import { SkeletonTable } from '../../../shared/components/Loading';
import { Pagination } from '../../../shared/components/Table/Pagination';
import sel from '../../../shared/components/Table/RowSelect.module.css';
import { SelectCheckbox } from '../../../shared/components/Table/RowSelect';
import { useRowSelection } from '../../../shared/hooks/useRowSelection';
import { DeptDeleteModal } from '../components/DeptDeleteModal';
import { DeptFormModal } from '../components/DeptFormModal';
import { useDepartments } from '../hooks/useDepartments';
import styles from './Departments.module.css';
import tbl from '@/shared/components/Table/Table.module.css';
import { TableEmpty } from '@/shared/components/EmptyState';
import { TableError } from '@/shared/components';

const DEPT_COLORS = [
	{ bg: 'var(--tone-green-bg)', color: 'var(--tone-green-fg)' },
	{ bg: 'var(--tone-blue-bg)', color: 'var(--tone-blue-fg)' },
	{ bg: 'var(--tone-teal-bg)', color: 'var(--tone-teal-fg)' },
	{ bg: 'var(--tone-amber-bg)', color: 'var(--tone-amber-fg)' },
	{ bg: 'var(--tone-gray-bg)', color: 'var(--tone-gray-fg)' },
];
function getDeptColor(id: string) {
	let hash = 0;
	for (let i = 0; i < id.length; i++)
		hash = id.charCodeAt(i) + ((hash << 5) - hash);
	return DEPT_COLORS[Math.abs(hash) % DEPT_COLORS.length];
}
function getInitials(s: string) {
	const parts = s.trim().split(/\s+/);
	if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
	return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const EXCEL_COLS: ExcelColumn<Department>[] = [
	{ header: 'Tên khoa phòng', key: 'name', required: true, value: (x) => x.name },
	{ header: 'Mã', key: 'code', required: true, value: (x) => x.code },
	{ header: 'Viết tắt', key: 'abbreviation', value: (x) => x.abbreviation },
	{ header: 'Hệ chuyên môn', key: 'specialty_group', value: (x) => x.specialty_group },
	{ header: 'Mô tả', key: 'description', value: (x) => x.description },
	{ header: 'Nhân sự', value: (x) => x.user_count ?? 0 },
	{ header: 'Đề tài', value: (x) => x.topic_count ?? 0 },
];

export default function Departments() {
	const d = useDepartments();
	const rowSel = useRowSelection(d.paged.map((x) => x.id));

	const headerActions = (
		<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
			<ExcelActions
				fileName='khoa-phong'
				itemLabel='khoa/phòng'
				columns={EXCEL_COLS}
				getRows={async () => (await getDepartments({ search: d.search || undefined })).data}
				importRow={(r) =>
					createDepartment({
						name: r.name,
						code: r.code,
						abbreviation: r.abbreviation,
						description: r.description,
						specialty_group: r.specialty_group,
					})
				}
				onImported={d.refreshData}
			/>
			<button
				type='button'
				className={styles.btnAddHeader}
				onClick={() => d.setModal('add')}
			>
				<PlusSvg /> Thêm khoa/phòng
			</button>
		</div>
	);

	return (
		<AdminLayout
			pageTitle='Khoa / Phòng ban'
			pageSubtitle='Danh sách khoa/phòng và đơn vị trong bệnh viện'
			headerActions={headerActions}
		>
			{/* ── TABLE CARD ── */}
			<div className={styles.tableCard}>
				<div className={styles.tableHeader}>
					<div className={styles.tableHeaderLeft}>
						<span className={styles.tableTitle}>Danh sách khoa/phòng</span>
						<SelectionCount
							rowSel={rowSel}
							itemLabel='khoa/phòng'
							loading={d.loading}
							onBulkDelete={d.handleBulkDelete}
						>
							{d.total} khoa/phòng
						</SelectionCount>
					</div>
					<div className={styles.tableControls}>
						<SearchInput
							value={d.search}
							onChange={d.handleSearch}
							placeholder='Tìm theo tên, mã, viết tắt...'
						/>
					</div>
				</div>

				<div className={styles.tableWrap}>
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
								<th className={styles.th}>Khoa phòng</th>
								<th className={styles.th}>Mã</th>
								<th className={styles.th}>Nhân sự</th>
								<th className={styles.th}>Đề tài</th>
								<th className={`${styles.th} ${styles.thRight}`}>Thao tác</th>
							</tr>
						</thead>
						<tbody>
							{d.isLoadingData ? (
								<SkeletonTable
									rows={d.pageSize || 8}
									cols={7}
								/>
							) : d.error && d.total === 0 ? (
								<TableError
									colSpan={7}
									desc={d.error}
									onRetry={d.refreshData}
								/>
							) : d.total === 0 ? (
								<TableEmpty
									colSpan={7}
									title={d.search ? 'Không tìm thấy khoa/phòng' : 'Chưa có khoa/phòng nào'}
									desc={d.search ? 'Thử thay đổi từ khóa tìm kiếm' : 'Thêm khoa/phòng hoặc nhập từ Excel để bắt đầu.'}
								/>
							) : (
								d.paged.map((dept, i) => {
									const c = getDeptColor(dept.id);
									const rowNum =
										(d.safePage - 1) * (d.pageSize || d.total) + i + 1;
									return (
										<tr
											key={dept.id}
											className={`${styles.tr} ${rowSel.isSelected(dept.id) ? sel.rowSelected : ''}`}
										>
											<td className={sel.checkCol}>
												<SelectCheckbox
													title='Chọn khoa/phòng'
													checked={rowSel.isSelected(dept.id)}
													onChange={() => rowSel.toggleSelect(dept.id)}
												/>
											</td>
											<td className={`${styles.td} ${styles.tdIdx}`}>{rowNum}</td>
											<td className={styles.td}>
												<div className={styles.deptCell}>
													<div
														className={styles.deptAvatar}
														style={{ background: c.bg, color: c.color }}
													>
														{getInitials(dept.abbreviation || dept.name)}
													</div>
													<span className={styles.deptName}>{dept.name}</span>
												</div>
											</td>
											<td className={styles.td}>
												<span className={styles.codeTag}>{dept.code}</span>
											</td>
											<td className={styles.td}>
												<div className={styles.statCell}>
													<UsersSvg />
													{dept.user_count ?? 0}
												</div>
											</td>
											<td className={styles.td}>
												<div className={styles.statCell}>
													<BookOpenSvg />
													{dept.topic_count ?? 0}
												</div>
											</td>
											<td className={`${styles.td} ${styles.tdActions}`}>
												<RowActions
													onEdit={() => {
														d.setEditingDept(dept);
														d.setModal('edit');
													}}
													onDelete={() => {
														d.setDeletingDept(dept);
														d.setModal('delete');
													}}
												/>
											</td>
										</tr>
									);
								})
							)}
						</tbody>
					</table>
				</div>

				<Pagination
					page={d.safePage}
					totalPages={d.totalPages}
					total={d.total}
					rowsPerPage={d.pageSize}
					onPageChange={d.setPage}
					itemLabel='khoa/phòng'
					onRowsPerPageChange={d.handlePageSize}
				/>
			</div>


			{/* ── MODALS ── */}
			{d.modal === 'add' && (
				<DeptFormModal
					mode='add'
					onClose={() => d.setModal(null)}
					onSave={d.handleAdd}
					loading={d.loading}
				/>
			)}
			{d.modal === 'edit' && d.editingDept && (
				<DeptFormModal
					mode='edit'
					dept={d.editingDept}
					onClose={() => {
						d.setModal(null);
						d.setEditingDept(null);
					}}
					onSave={d.handleEdit}
					loading={d.loading}
				/>
			)}
			{d.modal === 'delete' && d.deletingDept && (
				<DeptDeleteModal
					dept={d.deletingDept}
					onClose={() => {
						d.setModal(null);
						d.setDeletingDept(null);
					}}
					onConfirm={d.handleDelete}
					loading={d.loading}
				/>
			)}

		</AdminLayout>
	);
}
