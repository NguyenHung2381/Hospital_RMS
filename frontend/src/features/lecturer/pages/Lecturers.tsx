import { useState } from 'react';
import { ToolButton } from '@/shared/components/Table/TableTools';
import { avatarColor, getInitials } from '@/shared/utils';
import { SearchInput, SelectionCount, RowActions } from '@/shared/components/Table/TableToolbar';
import { PlusSvg, UserCheckSvg } from '@/assets/icons';
import AdminLayout from '../../../layouts/AdminLayout';
import { ExcelActions, type ExcelColumn } from '@/shared/components/Excel';
import { isYes } from '@/shared/components/Excel/excelHelpers';
import { createLecturer, getLecturers } from '../api/lecturerApi';
import type { Lecturer } from '../types/lecturer.type';
import { SkeletonTable } from '../../../shared/components/Loading';
import { Pagination } from '../../../shared/components/Table/Pagination';
import sel from '../../../shared/components/Table/RowSelect.module.css';
import { SelectCheckbox } from '../../../shared/components/Table/RowSelect';
import { useRowSelection } from '../../../shared/hooks/useRowSelection';
import { LecturerDeleteModal } from '../components/LecturerDeleteModal';
import { LecturerFormModal } from '../components/LecturerFormModal';
import { LecturerFromStaffModal } from '../components/LecturerFromStaffModal';
import { useLecturers } from '../hooks/useLecturers';
import styles from './Lecturers.module.css';
import tbl from '@/shared/components/Table/Table.module.css';
import { CustomValuesInline, useFormConfig } from '@/shared/formConfig';
import { TableEmpty } from '@/shared/components/EmptyState';
import { TableError } from '@/shared/components';

const EXCEL_COLS: ExcelColumn<Lecturer>[] = [
	{ header: 'Họ và tên', key: 'full_name', required: true, value: (x) => x.full_name },
	{ header: 'Chuyên môn', key: 'specialty', value: (x) => x.specialty },
	{ header: 'Mời ngoài', key: 'is_external', value: (x) => (x.is_external ? 'Có' : 'Không') },
	{ header: 'Số điện thoại', key: 'phone', value: (x) => x.phone },
	{ header: 'Email', key: 'email', value: (x) => x.email },
	{ header: 'Tài khoản', value: (x) => x.username },
	{ header: 'Trạng thái', value: (x) => (x.is_active ? 'Đang hoạt động' : 'Đã vô hiệu') },
];

export default function Lecturers() {
	const customCfg = useFormConfig('lecturer', 'admin');
	const d = useLecturers();
	const rowSel = useRowSelection(d.paged.map((x) => x.id));
	const [fromStaffOpen, setFromStaffOpen] = useState(false);

	const headerActions = (
		<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
			<ExcelActions
				fileName='giang-vien'
				itemLabel='giảng viên'
				columns={EXCEL_COLS}
				getRows={async () => (await getLecturers({ search: d.search || undefined })).data}
				importRow={(r) =>
					createLecturer({
						full_name: r.full_name,
						specialty: r.specialty,
						is_external: isYes(r.is_external),
						phone: r.phone,
						email: r.email,
					})
				}
				onImported={d.refreshData}
			/>
			<ToolButton
				label='Thêm từ nhân sự có CCHN'
				hint='Chọn nhân viên nội viện đã có chứng chỉ hành nghề làm giảng viên'
				icon={<UserCheckSvg />}
				onClick={() => setFromStaffOpen(true)}
			/>
			<button type='button'
				className={styles.btnAddHeader}
				onClick={() => d.setModal('add')}
			>
				<PlusSvg /> Thêm giảng viên
			</button>
		</div>
	);

	return (
		<AdminLayout
			pageTitle='Giảng viên'
			pageSubtitle='Danh sách giảng viên tham gia đào tạo (nội viện & mời ngoài)'
			breadcrumbs={[{ label: 'Đào tạo' }]}
			headerActions={headerActions}
		>
			<div className={styles.tableCard}>
				<div className={styles.tableHeader}>
					<div className={styles.tableHeaderLeft}>
						<span className={styles.tableTitle}>Danh sách giảng viên</span>
						<SelectionCount
							rowSel={rowSel}
							itemLabel='giảng viên'
							loading={d.loading}
							onBulkDelete={d.handleBulkDelete}
						>
							{d.total} giảng viên
						</SelectionCount>
					</div>
					<div className={styles.tableControls}>
						<SearchInput
							value={d.search}
							onChange={d.handleSearch}
							placeholder='Tìm theo tên, chuyên môn, email...'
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
							<th className={styles.th}>Giảng viên</th>
							<th className={styles.th}>Chuyên môn</th>
							<th className={styles.th}>Liên hệ</th>
							<th className={styles.th}>Loại</th>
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
								title={d.search ? 'Không tìm thấy giảng viên' : 'Chưa có giảng viên nào'}
								desc={d.search ? 'Thử thay đổi từ khóa tìm kiếm' : 'Thêm giảng viên hoặc nhập từ Excel để bắt đầu.'}
							/>
						) : (
							d.paged.map((l, i) => {
								const c = avatarColor(l.id);
								const rowNum = (d.safePage - 1) * (d.pageSize || d.total) + i + 1;
								return (
									<tr
										key={l.id}
										className={`${styles.tr} ${rowSel.isSelected(l.id) ? sel.rowSelected : ''}`}
									>
										<td className={sel.checkCol}>
											<SelectCheckbox
												title='Chọn giảng viên'
												checked={rowSel.isSelected(l.id)}
												onChange={() => rowSel.toggleSelect(l.id)}
											/>
										</td>
										<td className={`${styles.td} ${styles.tdIdx}`}>{rowNum}</td>
										<td className={styles.td}>
											<div className={styles.personCell}>
												<div
													className={styles.personAvatar}
													style={{ background: c.bg, color: c.color }}
												>
													{getInitials(l.full_name)}
												</div>
												<div>
													<div className={styles.personName}>{l.full_name}</div>
<CustomValuesInline
	cfg={customCfg}
	data={l.custom}
	className={styles.personSub}
/>
													{!l.is_active && (
														<div className={styles.personSub}>Đã vô hiệu hóa</div>
													)}
												</div>
											</div>
										</td>
										<td className={styles.td}>
											<span className={styles.descText}>{l.specialty ?? '—'}</span>
										</td>
										<td className={styles.td}>
											{l.phone || l.email ? (
												<>
													{l.phone && <div className={styles.descText}>{l.phone}</div>}
													{l.email && <div className={styles.descText}>{l.email}</div>}
												</>
											) : (
												<span className={styles.descText}>—</span>
											)}
										</td>
										<td className={styles.td}>
											<span
												className={`${styles.badge} ${l.is_external ? styles.badgeExternal : styles.badgeInternal}`}
											>
												{l.is_external ? 'Mời ngoài' : 'Nội viện'}
											</span>
										</td>
										<td className={`${styles.td} ${styles.tdActions}`}>
											<RowActions
												onEdit={() => {
													d.setEditingLecturer(l);
													d.setModal('edit');
												}}
												onDelete={() => {
													d.setDeletingLecturer(l);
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
					itemLabel='giảng viên'
					onRowsPerPageChange={d.handlePageSize}
				/>
			</div>


			{d.modal === 'add' && (
				<LecturerFormModal
					mode='add'
					onClose={() => d.setModal(null)}
					onSave={d.handleAdd}
					loading={d.loading}
				/>
			)}
			{d.modal === 'edit' && d.editingLecturer && (
				<LecturerFormModal
					mode='edit'
					lecturer={d.editingLecturer}
					onClose={() => {
						d.setModal(null);
						d.setEditingLecturer(null);
					}}
					onSave={d.handleEdit}
					loading={d.loading}
				/>
			)}
			{fromStaffOpen && (
				<LecturerFromStaffModal
					onClose={() => setFromStaffOpen(false)}
					onDone={d.refreshData}
				/>
			)}
			{d.modal === 'delete' && d.deletingLecturer && (
				<LecturerDeleteModal
					lecturer={d.deletingLecturer}
					onClose={() => {
						d.setModal(null);
						d.setDeletingLecturer(null);
					}}
					onConfirm={d.handleDelete}
					loading={d.loading}
				/>
			)}

		</AdminLayout>
	);
}
