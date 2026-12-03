import { useState } from 'react';
import { RowActions } from '@/shared/components/Table/TableToolbar';
import { PlusSvg } from '@/assets/icons';
import AdminLayout from '../../../layouts/AdminLayout';
import { SkeletonTable } from '../../../shared/components/Loading';
import { workflowApi } from '../api/workflowApi';
import { showToast } from '@/shared/utils/feedback';
import { Button } from '@/shared/components';
import { WorkflowDeleteModal } from '../components/WorkflowDeleteModal';
import { WorkflowFormModal } from '../components/WorkflowFormModal';
import { useWorkflow } from '../hooks/useWorkflow';
import styles from './Workflow.module.css';
import tbl from '@/shared/components/Table/Table.module.css';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { Pagination } from '@/shared/components/Table/Pagination';
import { TableEmpty } from '@/shared/components/EmptyState';
import { TableError } from '@/shared/components';

export default function Workflow() {
	const d = useWorkflow();
	const pg = useClientPaging(d.items);
	const [openingId, setOpeningId] = useState<string | null>(null);

	const headerActions = (
		<button
			className={styles.btnAddHeader}
			onClick={() => d.setModal('add')}
		>
			<PlusSvg /> Tạo quy trình
		</button>
	);

	return (
		<AdminLayout
			pageTitle='Quy trình duyệt'
			pageSubtitle='Cấu hình quy trình duyệt nhiều bước — mặc định tắt, đề tài vẫn duyệt 1 bước như hiện tại trừ khi bật'
			breadcrumbs={[{ label: 'Hệ thống' }]}
			headerActions={headerActions}
		>
			<div className={styles.tableCard}>
				<div className={styles.tableHeader}>
					<div className={styles.tableHeaderLeft}>
						<span className={styles.tableTitle}>Danh sách quy trình duyệt</span>
						<span className={styles.tableCount}>{d.items.length} quy trình</span>
					</div>
				</div>

				<div className={styles.tableWrap}>
					<table className={styles.table}>
						<thead>
							<tr>
								<th className={`${styles.th} ${tbl.thIdx}`}>STT</th>
								<th className={styles.th}>Tên quy trình</th>
								<th className={styles.th}>Áp dụng cho</th>
								<th className={styles.th}>Số bước</th>
								<th className={styles.th}>Trạng thái</th>
								<th className={`${styles.th} ${styles.thRight}`}>Thao tác</th>
							</tr>
						</thead>
						<tbody>
							{d.isLoadingData ? (
								<SkeletonTable
									rows={5}
									cols={6}
								/>
							) : d.loadFailed ? (
								<TableError
									colSpan={6}
									desc='Không tải được danh sách quy trình duyệt.'
									onRetry={d.refreshData}
								/>
							) : d.items.length === 0 ? (
								<TableEmpty
									colSpan={6}
									title='Chưa có quy trình duyệt nào'
									desc='Đề tài đang duyệt theo quy trình mặc định 1 bước. Tạo quy trình duyệt để chuyển sang duyệt nhiều bước.'
									action={
										<Button
											variant='primary'
											icon={<PlusSvg />}
											onClick={() => d.setModal('add')}
										>
											Tạo quy trình
										</Button>
									}
								/>
							) : (
								pg.paged.map((w, i) => (
									<tr
										key={w.id}
										className={styles.tr}
									>
										<td className={`${styles.td} ${styles.tdIdx}`}>{pg.offset + i + 1}</td>
										<td className={styles.td}>
											<div className={styles.itemName}>{w.name}</div>
										</td>
										<td className={styles.td}>{w.resource === 'topics' ? 'Đề tài NCKH' : w.resource}</td>
										<td className={styles.td}>{w.step_count}</td>
										<td className={styles.td}>
											<span
												className={`${styles.statusBadge} ${w.is_active ? styles.statusActive : styles.statusDraft}`}
											>
												{w.is_active ? 'Đang bật' : 'Tắt'}
											</span>
										</td>
										<td className={`${styles.td} ${styles.tdActions}`}>
											<RowActions
												editLabel={openingId === w.id ? 'Đang mở…' : 'Chỉnh sửa'}
												onEdit={async () => {
													// Tải chi tiết trước khi mở: nút đổi nhãn "Đang mở…", chặn bấm đúp, báo lỗi nếu hỏng
													if (openingId) return;
													setOpeningId(w.id);
													try {
														const full = await workflowApi.getById(w.id);
														d.setEditingItem(full);
														d.setModal('edit');
													} catch (e) {
														showToast('error', e instanceof Error ? e.message : 'Không mở được quy trình');
													} finally {
														setOpeningId(null);
													}
												}}
												onDelete={() => {
													d.setDeletingItem(w);
													d.setModal('delete');
												}}
											/>
										</td>
									</tr>
								))
							)}
						</tbody>
					</table>
				</div>
				<Pagination
					{...pg.pagination}
					itemLabel='quy trình duyệt'
				/>
			</div>

			{d.modal === 'add' && (
				<WorkflowFormModal
					mode='add'
					roles={d.roles}
					onClose={() => d.setModal(null)}
					onSave={d.handleAdd}
					loading={d.loading}
				/>
			)}
			{d.modal === 'edit' && d.editingItem && (
				<WorkflowFormModal
					mode='edit'
					item={d.editingItem}
					roles={d.roles}
					onClose={() => {
						d.setModal(null);
						d.setEditingItem(null);
					}}
					onSave={d.handleEdit}
					loading={d.loading}
				/>
			)}
			{d.modal === 'delete' && d.deletingItem && (
				<WorkflowDeleteModal
					item={d.deletingItem}
					onClose={() => {
						d.setModal(null);
						d.setDeletingItem(null);
					}}
					onConfirm={d.handleDelete}
					loading={d.loading}
				/>
			)}

		</AdminLayout>
	);
}
