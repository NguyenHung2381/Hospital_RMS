import { SearchInput } from '@/shared/components/Table/TableToolbar';
import { DownloadSvg, KeySvg } from '@/assets/icons';
import { useState } from 'react';
import { showToast } from '@/shared/utils/feedback';
import { saveBlob } from '@/shared/utils/saveBlob';
import { createUser, exportUsersExcel } from '../api/userApi';
import { ExcelActions, type ExcelColumn } from '@/shared/components/Excel';
import { matchLabel, nameMap } from '@/shared/components/Excel/excelHelpers';
import { ErrorState, MultiSelect, ToolButton } from '@/shared/components';
import AdminLayout from '../../../layouts/AdminLayout';
import { ResetPasswordModal } from '../components/ResetPasswordModal';
import { UserDeleteModal } from '../components/UserDeleteModal';
import { UserModal } from '../components/UserModal';
import { UserStatsRow } from '../components/UserStatsRow';
import { UserTable } from '../components/UserTable';
import { useUserList } from '../hooks/useUserList';
import styles from './UserList.module.css';

// Chỉ nhập — xuất đã có endpoint riêng (/users/export-excel) ở nút bên cạnh.
const USER_IMPORT_COLS: ExcelColumn<unknown>[] = [
	{ header: 'Tên đăng nhập', key: 'username', required: true },
	{ header: 'Họ và tên', key: 'full_name', required: true },
	{ header: 'Mã nhân viên', key: 'staff_number' },
	{ header: 'Email', key: 'email' },
	{ header: 'Khoa/phòng', key: 'department' },
	{ header: 'Vai trò', key: 'role' },
];

export default function UserList() {
	const d = useUserList();
	const [exporting, setExporting] = useState(false);

	const handleExport = async () => {
		setExporting(true);
		try {
			const blob = await exportUsersExcel({
				search: d.search.trim() || undefined,
				department_id: d.deptFilters.join(',') || undefined,
				role_id: d.roleFilters.join(',') || undefined,
			});
			saveBlob(blob, 'danh-sach-nguoi-dung.xlsx');
		} catch (e) {
			showToast('error', e instanceof Error ? e.message : 'Xuất Excel thất bại');
		} finally {
			setExporting(false);
		}
	};

	const headerActions = (
		<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
			<ExcelActions
				fileName='tai-khoan'
				itemLabel='tài khoản'
				columns={USER_IMPORT_COLS}
				importHint='Không nhập mật khẩu qua Excel — tài khoản mới có mật khẩu = tên đăng nhập, bắt đổi ở lần đăng nhập đầu.'
				importRow={(r) =>
					createUser({
						username: r.username,
						full_name: r.full_name,
						staff_number: r.staff_number || undefined,
						email: r.email || undefined,
						department_id: matchLabel(nameMap(d.departments, (x) => x.name), r.department, 'Khoa/phòng'),
						role_id: matchLabel(nameMap(d.roles, (x) => x.name), r.role, 'Vai trò'),
					})
				}
				onImported={d.refreshData}
			/>
			<ToolButton
				label='Xuất Excel'
				hint='Xuất các tài khoản đang lọc'
				icon={<DownloadSvg />}
				onClick={handleExport}
				loading={exporting}
				disabled={d.totalCount === 0}
			/>
			<button
				type='button'
				className={styles.btnGrantHeader}
				onClick={() => d.setShowCreate(true)}
			>
				<KeySvg /> Cấp tài khoản
			</button>
		</div>
	);

	if (d.loadError) {
		return (
			<AdminLayout
				pageTitle='Người dùng'
				pageSubtitle='Quản lý tài khoản cán bộ, nhân viên'
				headerActions={headerActions}
			>
				<ErrorState
					desc={d.loadError}
					onRetry={d.refreshData}
					retrying={d.isLoadingData}
				/>
			</AdminLayout>
		);
	}

	return (
		<AdminLayout
			pageTitle='Người dùng'
			pageSubtitle='Quản lý tài khoản cán bộ, nhân viên'
			headerActions={headerActions}
		>
			{/* ── GLOBAL STATS ── */}
			<UserStatsRow
				total={d.globalStats.total}
				active={d.globalStats.active}
				inactive={d.globalStats.inactive}
				pwdWarn={d.globalStats.pwdWarn}
				loading={d.isLoadingData}
			/>

			{/* ── TABLE CARD ── */}
			<div className={styles.tableCard}>
				<div className={styles.tableHeader}>
					<div className={styles.tableHeaderLeft}>
						<span className={styles.tableTitle}>Danh sách người dùng</span>
						<span className={styles.tableCount}>{d.totalCount} tài khoản</span>
					</div>
					<div className={styles.tableControls}>
						<SearchInput
							value={d.search}
							onChange={d.setSearch}
							placeholder='Tìm tên, tài khoản…'
							aria-label='Tìm theo tên, tên đăng nhập, email'
						/>

						{/* Lọc theo vai trò (chọn nhiều) */}
						<MultiSelect
							aria-label='Lọc theo vai trò'
							placeholder='Vai trò'
							options={d.roles.map((r) => ({
								id: r.id,
								label: `${r.name} (${d.roleCounts[r.id] ?? 0})`,
							}))}
							selected={new Set(d.roleFilters)}
							onChange={(next) => {
								d.setRoleFilters([...next]);
								d.setCurrentPage(1);
							}}
						/>
						
						{/* Lọc theo khoa/phòng (chọn nhiều, có ô tìm vì danh sách dài) */}
						<MultiSelect
							aria-label='Lọc theo khoa/phòng'
							placeholder='Khoa/phòng'
							searchable
							options={d.departments.map((dept) => ({
								id: dept.id,
								label: `${dept.name} (${d.deptCounts[dept.id] ?? 0})`,
							}))}
							selected={new Set(d.deptFilters)}
							onChange={(next) => {
								d.setDeptFilters([...next]);
								d.setCurrentPage(1);
							}}
						/>
					</div>
				</div>

				{/* USER TABLE */}
				<UserTable
					users={d.users}
					totalCount={d.totalCount}
					currentPage={d.currentPage}
					pageSize={d.pageSize}
					totalPages={d.totalPages}
					search={d.search}
					roleFilters={d.roleFilters}
					deptFilters={d.deptFilters}
					getRoleName={d.getRoleName}
					getDeptName={d.getDeptName}
					setEditUser={d.setEditUser}
					setDeleteUser={d.setDeleteUser}
					setResetUser={d.setResetUser}
					setCurrentPage={d.setCurrentPage}
					setPageSize={d.setPageSize}
					handleToggleActive={d.handleToggleActive}
					setShowCreate={d.setShowCreate}
					loading={d.isLoadingData}
					departments={d.departments}
					roles={d.roles}
					handleBulkDelete={d.handleBulkDelete}
					handleBulkEdit={d.handleBulkEdit}
				/>
			</div>

			{/* ── MODALS ── */}
			{d.showCreate && (
				<UserModal
					mode='create'
					departments={d.departments}
					roles={d.roles}
					// Đang lọc đúng 1 khoa thì chọn sẵn khoa đó; còn lại để trống, bắt chọn (trước đây chọn sẵn khoa đầu danh sách ⇒ dễ gán nhầm)
					defaultDeptId={d.deptFilters.length === 1 ? d.deptFilters[0] : ''}
					onClose={() => d.setShowCreate(false)}
					onSave={d.handleCreate}
				/>
			)}
			{d.editUser && (
				<UserModal
					mode='edit'
					user={d.editUser}
					departments={d.departments}
					roles={d.roles}
					onClose={() => d.setEditUser(null)}
					onSave={d.handleEdit}
				/>
			)}
			{d.deleteUser && (
				<UserDeleteModal
					user={d.deleteUser}
					onClose={() => d.setDeleteUser(null)}
					onConfirm={d.handleDelete}
				/>
			)}
			{d.resetUser && (
				<ResetPasswordModal
					user={d.resetUser}
					onClose={() => d.setResetUser(null)}
					onConfirm={d.handleResetPassword}
				/>
			)}
		</AdminLayout>
	);
}
