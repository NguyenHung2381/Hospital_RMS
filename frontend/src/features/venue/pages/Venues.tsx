import { ConfirmDeleteModal, TableEmpty, TableError } from '@/shared/components';
import { RowAction, RowActions, SearchInput } from '@/shared/components/Table/TableToolbar';
import { showToast } from '@/shared/utils/feedback';
import { useMemo, useState } from 'react';
import { BuildingSvg, EditSvg, PlusSvg, TrashSvg } from '@/assets/icons';
import AdminLayout from '../../../layouts/AdminLayout';
import { ExcelActions, type ExcelColumn } from '@/shared/components/Excel';
import { isYes, matchLabel, numText } from '@/shared/components/Excel/excelHelpers';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { Badge } from '../../../shared/components';
import { SkeletonTable } from '../../../shared/components/Loading';
import { Pagination } from '../../../shared/components/Table/Pagination';
import { usePermission } from '../../../shared/hooks/usePermission';
import base from '@/shared/components/Table/CrudPage.module.css';
import { venueApi } from '../api/venueApi';
import { VenueFormModal } from '../components/VenueFormModal';
import type { Venue, VenueFormData, VenueScope } from '../types/venue.type';
import { SCOPE_LABEL } from '../utils/venueScope';
import styles from './Venues.module.css';
import tbl from '@/shared/components/Table/Table.module.css';
import { useAsyncAction } from '@/shared/hooks/useAsyncAction';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { useLoadedData } from '@/shared/hooks/useLoadedData';

const SCOPE_TEXT = Object.fromEntries(
	Object.entries(SCOPE_LABEL).map(([k, v]) => [k, v.label]),
) as Record<VenueScope, string>;

const EXCEL_COLS: ExcelColumn<Venue>[] = [
	{ header: 'Tên địa điểm', key: 'name', required: true, value: (x) => x.name },
	{ header: 'Địa chỉ', key: 'address', value: (x) => x.address },
	{ header: 'Sức chứa', key: 'capacity', value: (x) => x.capacity },
	{ header: 'Phạm vi dùng', key: 'usage_scope', value: (x) => SCOPE_TEXT[x.usage_scope] },
	{ header: 'Đang dùng', key: 'is_active', value: (x) => (x.is_active ? 'Có' : 'Không') },
	{ header: 'Mô tả', key: 'description', value: (x) => x.description },
];

export default function Venues() {
	const { has } = usePermission();
	const canCreate = has('venues:create');
	const canUpdate = has('venues:update');
	const canDelete = has('venues:delete');

	const [search, setSearch] = useState('');
	const [scopeFilter, setScopeFilter] = useState<VenueScope | ''>('');
	const [editing, setEditing] = useState<Venue | 'new' | null>(null);
	const [deleting, setDeleting] = useState<Venue | null>(null);
	const { loading, run } = useAsyncAction();

	const {
		data: items,
		setData: setItems,
		isLoadingData,
		loadFailed,
		refreshData,
	} = useLoadedData<Venue[]>({
		load: async () => (await venueApi.list()).data,
		initial: [],
		loadError: 'Không thể tải danh sách địa điểm',
	});
	useRealtimeUpdate('venue', refreshData);

	const filtered = useMemo(() => {
		const q = search.trim().toLowerCase();
		return items
			.filter((v) => !scopeFilter || v.usage_scope === scopeFilter)
			.filter(
				(v) =>
					!q ||
					v.name.toLowerCase().includes(q) ||
					(v.address ?? '').toLowerCase().includes(q) ||
					(v.description ?? '').toLowerCase().includes(q),
			)
			.sort((a, b) => a.name.localeCompare(b.name, 'vi'));
	}, [items, search, scopeFilter]);

	const { setPage, pageSize, handlePageSize, totalPages, safePage, paged } = useClientPaging(filtered);

	const handleSave = (form: VenueFormData) =>
		run(async () => {
			if (editing && editing !== 'new') {
				const updated = await venueApi.update(editing.id, form);
				setItems((prev) => prev.map((v) => (v.id === updated.id ? updated : v)));
				showToast('success', `Đã cập nhật "${updated.name}"`);
			} else {
				const created = await venueApi.create(form);
				setItems((prev) => [created, ...prev]);
				showToast('success', `Đã thêm "${created.name}"`);
			}
			setEditing(null);
		}, 'Lưu thất bại');

	const showActions = canUpdate || canDelete;
	const colCount = showActions ? 7 : 6;

	return (
		<AdminLayout
			pageTitle='Địa điểm'
			pageSubtitle='Phòng họp bảo vệ đề cương, hội trường và phòng học dùng khi xếp lịch'
			breadcrumbs={[{ label: 'Hệ thống' }]}
			headerActions={
				<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
					<ExcelActions
						fileName='dia-diem'
						itemLabel='địa điểm'
						columns={EXCEL_COLS}
						getRows={() => filtered}
						importRow={
							canCreate
								? (r) =>
										venueApi.create({
											name: r.name,
											address: r.address,
											capacity: numText(r.capacity),
											usage_scope: matchLabel(SCOPE_TEXT, r.usage_scope, 'Phạm vi dùng') ?? 'both',
											is_active: isYes(r.is_active, true),
											description: r.description,
										})
								: undefined
						}
						onImported={refreshData}
					/>
					{canCreate && (
						<button
							type='button'
							className={base.btnAddHeader}
							onClick={() => setEditing('new')}
						>
							<PlusSvg /> Thêm địa điểm
						</button>
					)}
				</div>
			}
		>
			<div className={base.tableCard}>
				<div className={base.tableHeader}>
					<div className={base.tableHeaderLeft}>
						<span className={base.tableTitle}>Danh sách địa điểm</span>
						<span className={base.tableCount}>{filtered.length} địa điểm</span>
					</div>
					<div className={base.tableControls}>
						<SearchInput
							aria-label='Tìm địa điểm'
							placeholder='Tìm theo tên, vị trí...'
							value={search}
							onChange={(v) => {
								setSearch(v);
								setPage(1);
							}}
						/>
						<select
							className={base.pageSizeSelect}
							aria-label='Lọc theo mục đích sử dụng'
							value={scopeFilter}
							onChange={(e) => {
								setScopeFilter(e.target.value as VenueScope | '');
								setPage(1);
							}}
						>
							<option value=''>Tất cả mục đích</option>
							{(Object.keys(SCOPE_LABEL) as VenueScope[]).map((s) => (
								<option
									key={s}
									value={s}
								>
									{SCOPE_LABEL[s].label}
								</option>
							))}
						</select>
					</div>
				</div>

				<div className={base.tableWrap}>
					<table className={base.table}>
						<thead>
							<tr>
								<th className={`${base.th} ${tbl.thIdx}`}>STT</th>
								<th className={base.th}>Địa điểm</th>
								<th className={base.th}>Vị trí</th>
								<th className={`${base.th} ${base.thRight}`}>Sức chứa</th>
								<th className={base.th}>Dùng cho</th>
								<th className={base.th}>Trạng thái</th>
								{showActions && <th className={`${base.th} ${base.thRight}`}>Thao tác</th>}
							</tr>
						</thead>
						<tbody>
							{isLoadingData ? (
								<SkeletonTable
									rows={pageSize || 8}
									cols={colCount}
								/>
							) : loadFailed ? (
								<TableError
									colSpan={colCount}
									desc='Không tải được danh sách địa điểm.'
									onRetry={refreshData}
								/>
							) : filtered.length === 0 ? (
								<TableEmpty
									colSpan={colCount}
									title={search || scopeFilter ? 'Không tìm thấy địa điểm' : 'Chưa có địa điểm nào'}
									desc={search || scopeFilter ? 'Thử thay đổi từ khóa hoặc bộ lọc' : 'Thêm phòng họp, hội trường hoặc phòng học để dùng khi xếp lịch.'}
								/>
							) : (
								paged.map((v, i) => (
									<tr
										key={v.id}
										className={base.tr}
									>
										<td className={`${base.td} ${base.tdIdx}`}>
											{(safePage - 1) * (pageSize || filtered.length) + i + 1}
										</td>
										<td className={base.td}>
											<div className={base.itemCell}>
												<div className={`${base.itemAvatar} ${styles.venueIcon}`}>
													<BuildingSvg />
												</div>
												<div>
													<div className={base.itemName}>{v.name}</div>
													{v.description && <div className={styles.subText}>{v.description}</div>}
												</div>
											</div>
										</td>
										<td className={base.td}>
											<span className={base.descText}>{v.address ?? '—'}</span>
										</td>
										<td className={`${base.td} ${styles.tdNum}`}>{v.capacity ?? '—'}</td>
										<td className={base.td}>
											<Badge tone={SCOPE_LABEL[v.usage_scope].tone}>
												{SCOPE_LABEL[v.usage_scope].label}
											</Badge>
										</td>
										<td className={base.td}>
											<Badge
												tone={v.is_active ? 'green' : 'gray'}
												dot
											>
												{v.is_active ? 'Đang sử dụng' : 'Ngừng sử dụng'}
											</Badge>
										</td>
										{showActions && (
											<td className={`${base.td} ${base.tdActions}`}>
												<RowActions>
													{canUpdate && (
														<RowAction
															title='Chỉnh sửa'
															aria-label={`Chỉnh sửa địa điểm ${v.name}`}
															onClick={() => setEditing(v)}
														>
															<EditSvg />
														</RowAction>
													)}
													{canDelete && (
														<RowAction
															title='Xóa'
															aria-label={`Xóa địa điểm ${v.name}`}
															danger
															onClick={() => setDeleting(v)}
														>
															<TrashSvg />
														</RowAction>
													)}
												</RowActions>
											</td>
										)}
									</tr>
								))
							)}
						</tbody>
					</table>
				</div>

								<Pagination
					page={safePage}
					totalPages={totalPages}
					total={filtered.length}
					rowsPerPage={pageSize}
					onPageChange={setPage}
					onRowsPerPageChange={handlePageSize}
					itemLabel='địa điểm'
				/>
			</div>

			{editing && (
				<VenueFormModal
					item={editing === 'new' ? undefined : editing}
					onClose={() => setEditing(null)}
					onSave={handleSave}
					loading={loading}
				/>
			)}

			{deleting && (
				<ConfirmDeleteModal
					title='Xóa địa điểm'
					subtitle={deleting.name}
					onClose={() => setDeleting(null)}
					// Lỗi xóa hiện ngay trong hộp (không chỉ toast)
					onConfirm={async () => {
						await venueApi.remove(deleting.id);
						setItems((prev) => prev.filter((v) => v.id !== deleting.id));
						showToast('success', `Đã xóa "${deleting.name}"`);
						setDeleting(null);
					}}
				>
					Xóa <strong>{deleting.name}</strong> khỏi danh mục? Hội đồng / buổi học đã xếp ở địa điểm này vẫn giữ nguyên
					tên địa điểm. Nếu chỉ tạm không dùng, hãy chuyển sang <strong>Ngừng sử dụng</strong> thay vì xóa.
				</ConfirmDeleteModal>
			)}

		</AdminLayout>
	);
}
