import { SearchInput, SelectionCount, RowAction, RowActions } from '@/shared/components/Table/TableToolbar';
import { ToolButton } from '@/shared/components/Table/TableTools';
import { ListSvg, PlusSvg, UploadSvg, XSvg } from '@/assets/icons';
import AdminLayout from '../../../layouts/AdminLayout';
import { ExcelActions, type ExcelColumn } from '@/shared/components/Excel';
import { matchLabel, nameMap, numText } from '@/shared/components/Excel/excelHelpers';
import { createTrainingProgram } from '../api/trainingProgramApi';
import type { TrainingProgram } from '../types/trainingProgram.type';
import { Badge } from '../../../shared/components';
import { SkeletonTable } from '../../../shared/components/Loading';
import { Pagination } from '../../../shared/components/Table/Pagination';
import sel from '../../../shared/components/Table/RowSelect.module.css';
import { SelectCheckbox } from '../../../shared/components/Table/RowSelect';
import { useRowSelection } from '../../../shared/hooks/useRowSelection';
import { useModules } from '../../../shared/hooks/useModules';
import { TrainingProgramDeleteModal } from '../components/TrainingProgramDeleteModal';
import { TrainingProgramDetailModal } from '../components/TrainingProgramDetailModal';
import { TrainingProgramFormModal } from '../components/TrainingProgramFormModal';
import { ProgramCatalogImportModal } from '../components/ProgramCatalogImportModal';
import { useTrainingPrograms } from '../hooks/useTrainingPrograms';
import {
	DOCUMENT_FILTER_LABELS,
	durationDays,
	EMPTY_FORM,
	formatDuration,
	getProgramStatus,
	PROGRAM_STATUS_LABELS,
	type DocumentFilter,
	type ProgramRotation,
	type ProgramStatusFilter,
} from '../types/trainingProgram.type';
import {
	getLessonState,
	LESSON_STATE_LABELS,
	lessonStateBadges,
	lessonStateText,
	lessonStateTitle,
	type LessonState,
	type LessonStateFilter,
} from '../utils/lessonState';
import styles from './TrainingPrograms.module.css';
import tbl from '@/shared/components/Table/Table.module.css';
import { CustomValuesInline, useFormConfig } from '@/shared/formConfig';
import { TableEmpty } from '@/shared/components/EmptyState';

// Chương trình GPHN: học viên luân phiên nhiều khoa, mỗi khoa thời lượng khác nhau.
// Mỗi vòng là 1 nhóm khoa (VD "Nội khoa" gồm 11 khoa) — ô bảng chỉ hiện tên vòng, khoa cụ thể ở tooltip.
const rotationText = (r: ProgramRotation) =>
	[r.title || r.department_names, formatDuration(r.duration_value, r.duration_unit)].filter(Boolean).join(' · ');
const ROTATIONS_SHOWN = 3;
function RotationDepts({ rotations }: { rotations: ProgramRotation[] }) {
	const shown = rotations.length > ROTATIONS_SHOWN + 1 ? rotations.slice(0, ROTATIONS_SHOWN) : rotations;
	const rest = rotations.length - shown.length;
	const totalDays = rotations.reduce((s, r) => s + (durationDays(r.duration_value, r.duration_unit) ?? 0), 0);
	return (
		<div
			className={styles.rotationCell}
			title={rotations
				.map((r, i) => `Vòng ${i + 1}: ${rotationText(r)}${r.department_names ? `\n   ${r.department_names}` : ''}`)
				.join('\n')}
		>
			{rotations.length > 1 && (
				<span className={styles.rotationSummary}>
					{rotations.length} vòng luân khoa
					{totalDays > 0 && ` · ≈ ${formatDuration(Math.round(totalDays / 3) / 10, 'month')}`}
				</span>
			)}
			<div className={styles.rotationChips}>
				{shown.map((r) => (
					<span
						key={r.link_id}
						className={styles.rotationChip}
					>
						{r.title || r.department_names}
						{r.duration_value != null && (
							<b className={styles.rotationChipDur}>{formatDuration(r.duration_value, r.duration_unit)}</b>
						)}
					</span>
				))}
				{rest > 0 && <span className={styles.rotationChipMore}>+{rest}</span>}
			</div>
		</div>
	);
}

// Đối tượng học viên: mỗi đối tượng 1 nhãn, tối đa 3 nhãn + "+N" (rê chuột xem đủ).
const MAX_TYPE_CHIPS = 3;
function TraineeTypeChips({ names }: { names: string | null }) {
	const list = names ? names.split(', ').filter(Boolean) : [];
	if (!list.length) return <span className={styles.descText}>—</span>;
	const rest = list.length - MAX_TYPE_CHIPS;
	return (
		<div
			className={styles.typeChips}
			title={list.join(', ')}
		>
			{list.slice(0, MAX_TYPE_CHIPS).map((n) => (
				<span
					key={n}
					className={styles.typeChip}
				>
					{n}
				</span>
			))}
			{rest > 0 && <span className={styles.typeChipMore}>+{rest}</span>}
		</div>
	);
}

export default function TrainingPrograms() {
	const customCfg = useFormConfig('training_program', 'admin');
	const tuitionOn = useModules().tuition;
	const d = useTrainingPrograms();
	const rowSel = useRowSelection(d.paged.map((x) => x.id));

	const deptNames = nameMap(d.departments, (x) => x.name);
	const typeNames = nameMap(d.traineeTypes, (x) => x.name);
	const excelCols: ExcelColumn<TrainingProgram>[] = [
		{ header: 'Mã chương trình', key: 'code', value: (x) => x.code },
		{ header: 'Tên chương trình', key: 'name', required: true, value: (x) => x.name },
		{ header: 'Loại hình', value: (x) => x.training_type_name },
		{ header: 'Lý thuyết', value: (x) => x.theory_hours },
		{ header: 'Thực hành', value: (x) => x.practice_hours },
		{ header: 'Tổng số tiết', value: (x) => x.total_hours || null },
		{ header: 'Số giờ tín chỉ', value: (x) => x.credit_hours },
		{ header: 'Thời lượng', key: 'duration', value: (x) => x.duration },
		{ header: 'Đối tượng (ghi chú)', value: (x) => x.target_audience },
		// Thu học phí tắt ⇒ không xuất cột học phí
		...(tuitionOn ? [{ header: 'Học phí', value: (x: TrainingProgram) => x.tuition_fee }] : []),
		{ header: 'Khoa phòng', key: 'department', value: (x) => x.department_name ?? x.department_note },
		{
			header: 'Vòng thực hành',
			value: (x) =>
				(x.rotations ?? [])
					.map((r) => `${rotationText(r)}${r.department_names ? ` (${r.department_names})` : ''}`)
					.join('; ') || null,
		},
		{ header: 'Đối tượng học viên', key: 'trainee_type', value: (x) => x.trainee_type_name },
		{ header: 'Sĩ số tối thiểu', key: 'min_capacity', value: (x) => x.min_capacity },
		{ header: 'Sĩ số tối đa', key: 'max_capacity', value: (x) => x.max_capacity },
		{ header: 'Thứ tự', key: 'display_order', value: (x) => x.display_order },
		{ header: 'Mô tả', key: 'description', value: (x) => x.description },
		{ header: 'Số bài học', value: (x) => x.lesson_count ?? 0 },
		// Chỉ xuất (không có key ⇒ không dùng khi nhập)
		{
			header: 'Tình trạng bài học',
			value: (x) => lessonStateText(getLessonState(x)),
		},
		{
			header: 'Số tiết bài học (LT/TH)',
			value: (x) => `${x.lesson_theory_hours ?? 0}/${x.lesson_practice_hours ?? 0}`,
		},
		{ header: 'Số khóa học', value: (x) => x.course_count ?? 0 },
	];

	const headerActions = (
		<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
			<ExcelActions
				fileName='chuong-trinh-dao-tao'
				itemLabel='chương trình'
				columns={excelCols}
				getRows={() => d.filtered}
				importRow={(r) =>
					createTrainingProgram({
						...EMPTY_FORM,
						name: r.name,
						code: r.code,
						duration: r.duration,
						department_id: matchLabel(deptNames, r.department, 'Khoa phòng') ?? '',
						// Ô "Đối tượng học viên" có thể ghi nhiều tên, cách nhau dấu phẩy.
						trainee_type_ids: String(r.trainee_type ?? '')
							.split(/[,;]/)
							.map((s) => matchLabel(typeNames, s, 'Đối tượng học viên'))
							.filter((x): x is string => !!x),
						min_capacity: numText(r.min_capacity),
						max_capacity: numText(r.max_capacity),
						display_order: numText(r.display_order),
						description: r.description,
					})
				}
				onImported={d.refreshData}
			/>
			<ToolButton
				label='Nhập danh mục chương trình'
				hint='Nhập danh mục chương trình + vòng thực hành từ file Excel (sheet "Mã CT" và "Bài học")'
				icon={<UploadSvg />}
				onClick={() => d.setModal('import')}
			/>
			<button type='button'
				className={styles.btnAddHeader}
				onClick={() => d.setModal('add')}
			>
				<PlusSvg /> Thêm chương trình
			</button>
		</div>
	);

	return (
		<AdminLayout
			pageTitle='Chương trình Đào tạo'
			pageSubtitle='Khung nội dung đào tạo: mỗi chương trình gồm các bài học, được áp dụng cho các khóa học'
			breadcrumbs={[{ label: 'Đào tạo' }]}
			headerActions={headerActions}
		>
			<div className={styles.tableCard}>
				<div className={styles.tableHeader}>
					<div className={styles.tableHeaderLeft}>
						<span className={styles.tableTitle}>Danh sách chương trình</span>
						<SelectionCount
							rowSel={rowSel}
							itemLabel='chương trình'
							loading={d.loading}
							onBulkDelete={d.handleBulkDelete}
						>
							{d.filtered.length} chương trình
						</SelectionCount>
					</div>
					<div className={styles.tableControls}>
						<SearchInput
							value={d.search}
							onChange={d.handleSearch}
							placeholder='Tìm theo mã, tên chương trình...'
						/>
						<select
							aria-label='Lọc theo loại hình'
							className={`${styles.filterSelect} ${d.trainingTypeFilter !== 'all' ? styles.filterActive : ''}`}
							data-active={d.trainingTypeFilter !== 'all' ? 'true' : undefined}
							value={d.trainingTypeFilter}
							onChange={(e) => d.handleTrainingTypeFilter(e.target.value)}
						>
							<option value='all'>Loại hình</option>
							{d.trainingTypes.map((t) => (
								<option
									key={t.id}
									value={t.id}
								>
									{t.name}
								</option>
							))}
							<option value='none'>Chưa gán loại hình</option>
						</select>
						<select
							aria-label='Lọc theo khoa / phòng'
							className={`${styles.filterSelect} ${d.departmentFilter !== 'all' ? styles.filterActive : ''}`}
							data-active={d.departmentFilter !== 'all' ? 'true' : undefined}
							value={d.departmentFilter}
							onChange={(e) => d.handleDepartmentFilter(e.target.value)}
						>
							<option value='all'>Khoa / phòng</option>
							{d.departmentOptions.map((dep) => (
								<option
									key={dep.id}
									value={dep.id}
								>
									{dep.name}
								</option>
							))}
							<option value='none'>Chưa gán khoa</option>
						</select>
						<select
							aria-label='Lọc theo đối tượng học viên'
							className={`${styles.filterSelect} ${d.traineeTypeFilter !== 'all' ? styles.filterActive : ''}`}
							data-active={d.traineeTypeFilter !== 'all' ? 'true' : undefined}
							value={d.traineeTypeFilter}
							onChange={(e) => d.handleTraineeTypeFilter(e.target.value)}
						>
							<option value='all'>Đối tượng</option>
							{d.traineeTypes.map((t) => (
								<option
									key={t.id}
									value={t.id}
								>
									{t.name}
								</option>
							))}
							<option value='none'>Chưa gán đối tượng</option>
						</select>
						<select
							aria-label='Lọc theo trạng thái'
							className={`${styles.filterSelect} ${d.statusFilter !== 'all' ? styles.filterActive : ''}`}
							data-active={d.statusFilter !== 'all' ? 'true' : undefined}
							value={d.statusFilter}
							onChange={(e) => d.handleStatusFilter(e.target.value as ProgramStatusFilter)}
						>
							<option value='all'>Trạng thái</option>
							{Object.entries(PROGRAM_STATUS_LABELS).map(([v, label]) => (
								<option
									key={v}
									value={v}
								>
									{label}
								</option>
							))}
						</select>
						<select
							className={`${styles.filterSelect} ${d.lessonFilter !== 'all' ? styles.filterActive : ''}`}
							data-active={d.lessonFilter !== 'all' ? 'true' : undefined}
							value={d.lessonFilter}
							aria-label='Lọc theo trạng thái bài học'
							onChange={(e) => d.handleLessonFilter(e.target.value as LessonStateFilter)}
						>
							<option value='all'>Tất cả bài học</option>
							{(Object.keys(LESSON_STATE_LABELS) as LessonState[]).map((v) => (
								<option
									key={v}
									value={v}
								>
									{LESSON_STATE_LABELS[v]}
								</option>
							))}
						</select>
						<select
							className={`${styles.filterSelect} ${d.documentFilter !== 'all' ? styles.filterActive : ''}`}
							data-active={d.documentFilter !== 'all' ? 'true' : undefined}
							value={d.documentFilter}
							aria-label='Lọc theo tài liệu'
							onChange={(e) => d.handleDocumentFilter(e.target.value as DocumentFilter)}
						>
							<option value='all'>Tài liệu</option>
							{(Object.keys(DOCUMENT_FILTER_LABELS) as Exclude<DocumentFilter, 'all'>[]).map((v) => (
								<option
									key={v}
									value={v}
								>
									{DOCUMENT_FILTER_LABELS[v]}
								</option>
							))}
						</select>
						{d.hasActiveFilter && (
							<button
								type='button'
								className={styles.clearSelectionBtn}
								onClick={d.clearFilters}
							>
								<span className='icon-label'><XSvg aria-hidden='true' />Xóa lọc</span></button>
						)}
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
							<th className={`${styles.th} ${styles.thProgram}`}>Chương trình</th>
							<th className={styles.th}>Khoa / Phòng</th>
							<th className={styles.th}>Đối tượng</th>
							<th className={styles.th}>Bài học</th>
							<th className={styles.th}>Trạng thái</th>
							<th className={`${styles.th} ${styles.thRight}`}>Thao tác</th>
						</tr>
					</thead>
					<tbody>
						{d.isLoadingData ? (
							<SkeletonTable
								rows={d.pageSize || 8}
								cols={8}
							/>
						) : d.filtered.length === 0 ? (
							<TableEmpty
								colSpan={8}
								title='Không tìm thấy chương trình đào tạo'
								desc={d.hasActiveFilter ? 'Thử thay đổi từ khóa hoặc bộ lọc' : 'Chưa có chương trình nào'}
							/>
						) : (
							d.paged.map((p, i) => {
								const rowNum = (d.safePage - 1) * (d.pageSize || d.filtered.length) + i + 1;
								return (
									<tr
										key={p.id}
										className={`${styles.tr} ${rowSel.isSelected(p.id) ? sel.rowSelected : ''}`}
									>
										<td className={sel.checkCol}>
											<SelectCheckbox
												title='Chọn chương trình'
												checked={rowSel.isSelected(p.id)}
												onChange={() => rowSel.toggleSelect(p.id)}
											/>
										</td>
										<td className={`${styles.td} ${styles.tdIdx}`}>{rowNum}</td>
										<td className={styles.td}>
											{/* Tên rộng 1 cột, mã + loại + thời lượng gom 1 dòng phụ */}
											<span
												className={tbl.cellLink}
												role='link'
												tabIndex={0}
												onClick={() => d.openDetail(p, 'info')}
												onKeyDown={(e) => e.key === 'Enter' && d.openDetail(p, 'info')}
											>
												{p.name}
											</span>
											<div className={styles.descText}>
												{[p.code, p.training_type_name, p.duration].filter(Boolean).join(' · ')}
											</div>
											<CustomValuesInline
												cfg={customCfg}
												data={p.custom}
												className={styles.descText}
											/>
										</td>
										<td className={styles.td}>
											{p.rotations?.length ? (
												<RotationDepts rotations={p.rotations} />
											) : (
												<span className={styles.descText}>{p.department_name ?? p.department_note ?? '—'}</span>
											)}
										</td>
										<td className={styles.td}>
											<TraineeTypeChips names={p.trainee_type_name} />
										</td>
										<td className={styles.td}>
											{(() => {
												const ls = getLessonState(p);
												const warnClass = {
													none: styles.lessonWarnNone,
													short: styles.lessonWarnShort,
													over: styles.lessonWarnOver,
												};
												return (
													<div
														className={styles.lessonCell}
														title={lessonStateTitle(p, ls)}
													>
														<span>{p.lesson_count ?? 0} bài</span>
														{lessonStateBadges(ls).map((b) => (
															<span
																key={b.kind}
																className={warnClass[b.kind]}
															>
																{b.text}
															</span>
														))}
													</div>
												);
											})()}
										</td>
										<td className={styles.td}>
											{getProgramStatus(p) === 'active' ? (
												<div className={styles.statusCell}>
													<Badge
														tone='green'
														dot
													>
														{PROGRAM_STATUS_LABELS.active}
													</Badge>
													<span className={styles.statusSub}>{p.course_count} khóa</span>
												</div>
											) : (
												<Badge
													tone='gray'
													dot
												>
													{PROGRAM_STATUS_LABELS.unused}
												</Badge>
											)}
										</td>
										<td className={`${styles.td} ${styles.tdActions}`}>
											<RowActions
												onEdit={() => {
													d.setEditingProgram(p);
													d.setModal('edit');
												}}
												onDelete={() => {
													d.setDeletingProgram(p);
													d.setModal('delete');
												}}
											>
												<RowAction
													title='Bài học'
													onClick={() => d.openDetail(p, 'lessons')}
												>
													<ListSvg />
												</RowAction>
											</RowActions>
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
					total={d.filtered.length}
					rowsPerPage={d.pageSize}
					onPageChange={d.setPage}
					itemLabel='chương trình'
					onRowsPerPageChange={d.handlePageSize}
				/>
			</div>


			{d.modal === 'import' && (
				<ProgramCatalogImportModal
					onClose={() => d.setModal(null)}
					onImported={d.refreshData}
				/>
			)}
			{d.modal === 'add' && (
				<TrainingProgramFormModal
					mode='add'
					departments={d.departments}
					traineeTypes={d.traineeTypes}
					trainingTypes={d.trainingTypes}
					onClose={() => d.setModal(null)}
					onSave={d.handleAdd}
					loading={d.loading}
				/>
			)}
			{d.modal === 'edit' && d.editingProgram && (
				<TrainingProgramFormModal
					mode='edit'
					program={d.editingProgram}
					departments={d.departments}
					traineeTypes={d.traineeTypes}
					trainingTypes={d.trainingTypes}
					onClose={() => {
						d.setModal(null);
						d.setEditingProgram(null);
					}}
					onSave={d.handleEdit}
					loading={d.loading}
				/>
			)}
			{d.modal === 'delete' && d.deletingProgram && (
				<TrainingProgramDeleteModal
					program={d.deletingProgram}
					onClose={() => {
						d.setModal(null);
						d.setDeletingProgram(null);
					}}
					onConfirm={d.handleDelete}
					loading={d.loading}
				/>
			)}

			{d.detailProgram && (
				<TrainingProgramDetailModal
					program={d.detailProgram}
					programs={d.programs}
					initialTab={d.detailTab}
					onClose={() => d.setDetailProgram(null)}
					onEdit={() => {
						d.setEditingProgram(d.detailProgram);
						d.setDetailProgram(null);
						d.setModal('edit');
					}}
				/>
			)}

		</AdminLayout>
	);
}
