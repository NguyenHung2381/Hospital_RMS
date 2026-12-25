import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Can, Tabs } from '@/shared/components';
import { ToolButton } from '@/shared/components/Table/TableTools';
import { avatarColor, getInitials } from '@/shared/utils';
import { SearchInput, SelectionCount, RowActions } from '@/shared/components/Table/TableToolbar';
import { PlusSvg, UploadSvg, UserCheckSvg } from '@/assets/icons';
import AdminLayout from '../../../layouts/AdminLayout';
import { ExcelActions, type ExcelColumn } from '@/shared/components/Excel';
import { dateText, isYes } from '@/shared/components/Excel/excelHelpers';
import { genderLabel } from '@/shared/utils/gender';
import { createLecturerFromExcel, getLecturers, patchLecturer, type LecturerExcelFields } from '../api/lecturerApi';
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
import { usePracticeMentors } from '../hooks/usePracticeMentors';
import { MentorsTab } from '../components/MentorsTab';
import { TeachingHoursTab } from '../components/TeachingHoursTab';
import { MentorImportModal } from '../components/MentorImportModal';
import { getPracticeMentors } from '../api/mentorApi';
import type { PracticeMentor } from '../types/mentor.type';
import styles from './Lecturers.module.css';
import tbl from '@/shared/components/Table/Table.module.css';
import { CustomValuesInline, useFormConfig } from '@/shared/formConfig';
import { TableEmpty } from '@/shared/components/EmptyState';
import { TableError } from '@/shared/components';

// DATE 'YYYY-MM-DD' → dd/mm/yyyy (cắt chuỗi, không qua Date để khỏi lệch múi giờ)
const dmy = (d?: string | null) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');

/**
 * File "Xuất Excel" cũng là file để ĐIỀN THÔNG TIN rồi nhập lại: có cột Mã GV ⇒ nhập lại thì cập
 * nhật đúng giảng viên đó (không tạo trùng), chỉ ghi ô đã điền. Dòng không có Mã GV ⇒ tạo mới.
 * Cột không có key (Tài khoản, Trạng thái) chỉ để xem, nhập lại bỏ qua.
 */
const EXCEL_COLS: ExcelColumn<Lecturer>[] = [
	{ header: 'Mã GV', key: 'id', value: (x) => x.id },
	{ header: 'Họ và tên', key: 'full_name', required: true, value: (x) => x.full_name },
	{ header: 'Học hàm', key: 'academic_rank', value: (x) => x.academic_rank },
	{ header: 'Học vị', key: 'academic_degree', value: (x) => x.academic_degree },
	{ header: 'Ngày sinh', key: 'dob', value: (x) => dmy(x.dob) },
	{ header: 'Giới tính', key: 'gender', value: (x) => genderLabel(x.gender) },
	{ header: 'Chuyên môn', key: 'specialty', value: (x) => x.specialty },
	{ header: 'Mời ngoài', key: 'is_external', value: (x) => (x.is_external ? 'Có' : 'Không') },
	{ header: 'Số điện thoại', key: 'phone', value: (x) => x.phone },
	{ header: 'Email', key: 'email', value: (x) => x.email },
	{ header: 'Tài khoản', value: (x) => x.username },
	{ header: 'Trạng thái', value: (x) => (x.is_active ? 'Đang hoạt động' : 'Đã vô hiệu') },
];

/** Dòng Excel → trường gửi API; ô trống thì không gửi (không xóa dữ liệu đang có). */
const excelFields = (r: Record<string, string>): LecturerExcelFields => {
	const out: LecturerExcelFields = {};
	for (const k of ['full_name', 'specialty', 'phone', 'email', 'academic_rank', 'academic_degree', 'gender'] as const)
		if (r[k]) out[k] = r[k];
	if (r.dob) out.dob = dateText(r.dob, 'Ngày sinh');
	if (r.is_external) out.is_external = isYes(r.is_external);
	return out;
};

const importLecturerRow = (r: Record<string, string>) => {
	const data = excelFields(r);
	return r.id ? patchLecturer(r.id, data) : createLecturerFromExcel({ ...data, full_name: r.full_name });
};

// Xuất danh sách người hướng dẫn (theo bộ lọc đang chọn) — nhập lại dùng nút "Nhập Phụ lục 1"
const MENTOR_EXCEL_COLS: ExcelColumn<PracticeMentor>[] = [
	{ header: 'MNV', value: (x) => x.staff_number },
	{ header: 'Họ và tên', value: (x) => x.full_name },
	{ header: 'Khoa/phòng/TT', value: (x) => x.department_name },
	{ header: 'Khoa nhân sự', value: (x) => x.staff_department_name },
	{ header: 'Văn bằng chuyên môn', value: (x) => x.qualification },
	{ header: 'Số CCHN', value: (x) => x.license_no },
	{ header: 'Ngày cấp', value: (x) => dmy(x.issued_date) },
	{ header: 'Phạm vi hành nghề', value: (x) => x.adjusted_scope || x.practice_scope },
	{ header: 'Số năm kinh nghiệm', value: (x) => x.experience_years },
	{ header: 'Đang kèm (học viên)', value: (x) => x.load_today },
	{ header: 'Ghi chú', value: (x) => x.note },
];

type TabId = 'mentors' | 'teaching' | 'hours';

/**
 * Màn Giảng viên — 3 tab: Người hướng dẫn thực hành (practice_mentors, Phụ lục 1, theo khoa hướng dẫn),
 * Giảng viên giảng dạy (lecturers — dạy lý thuyết, gán buổi học / bài học) và Số tiết giảng dạy
 * (theo từng khóa đào tạo).
 */
export default function Lecturers() {
	const [params, setParams] = useSearchParams();
	const tabParam = params.get('tab');
	const tab: TabId = tabParam === 'teaching' || tabParam === 'hours' ? tabParam : 'mentors';
	const customCfg = useFormConfig('lecturer', 'admin');
	const d = useLecturers();
	const mentors = usePracticeMentors();
	const rowSel = useRowSelection(d.paged.map((x) => x.id));
	const [fromStaffOpen, setFromStaffOpen] = useState(false);
	const [mentorImportOpen, setMentorImportOpen] = useState(false);
	const [editingMentor, setEditingMentor] = useState<PracticeMentor | 'new' | null>(null);

	const mentorActions = (
		<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
			<Can permission='lecturers:update'>
				<ToolButton
					label='Nhập Phụ lục 1'
					hint='Nhập danh sách người hướng dẫn thực hành (Phụ lục 1): khoa hướng dẫn, số năm kinh nghiệm'
					icon={<UploadSvg />}
					onClick={() => setMentorImportOpen(true)}
				/>
			</Can>
			<ExcelActions
				fileName='nguoi-huong-dan-thuc-hanh'
				itemLabel='người hướng dẫn'
				columns={MENTOR_EXCEL_COLS}
				getRows={async () =>
					(
						await getPracticeMentors({
							page: 1,
							limit: 0,
							search: mentors.debouncedSearch || undefined,
							department_id: mentors.departmentId,
							issue: mentors.issue,
						})
					).data
				}
			/>
			<Can permission='lecturers:create'>
				<button type='button' className={styles.btnAddHeader} onClick={() => setEditingMentor('new')}>
					<PlusSvg /> Thêm người hướng dẫn
				</button>
			</Can>
		</div>
	);

	const teachingActions = (
		<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
			<ExcelActions
				fileName='giang-vien'
				itemLabel='giảng viên'
				columns={EXCEL_COLS}
				getRows={async () => (await getLecturers({ search: d.search || undefined })).data}
				importRow={importLecturerRow}
				importSubtitle='Dòng có Mã GV: cập nhật giảng viên đó · dòng không có Mã GV: thêm mới'
				importHint={
					<>
						Muốn điền bổ sung thông tin: bấm <b>Xuất Excel</b> để tải danh sách hiện tại (có cột Mã GV), điền
						rồi nhập lại file đó. Ô để trống giữ nguyên dữ liệu cũ.
					</>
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
			pageSubtitle='Người hướng dẫn thực hành tại các khoa và giảng viên giảng dạy (nội viện & mời ngoài)'
			breadcrumbs={[{ label: 'Đào tạo' }]}
			headerActions={tab === 'mentors' ? mentorActions : tab === 'teaching' ? teachingActions : undefined}
		>
			<Tabs
				items={[
					{ id: 'mentors', label: 'Người hướng dẫn thực hành', badge: mentors.total || undefined },
					{ id: 'teaching', label: 'Giảng viên giảng dạy', badge: d.total || undefined },
					{ id: 'hours', label: 'Số tiết giảng dạy' },
				]}
				value={tab}
				onChange={(id) => setParams(id === 'mentors' ? {} : { tab: id }, { replace: true })}
				aria-label='Nhóm giảng viên'
				idPrefix='lecturers'
			>
			{tab === 'mentors' ? (
				<MentorsTab d={mentors} editing={editingMentor} setEditing={setEditingMentor} />
			) : tab === 'hours' ? (
				<TeachingHoursTab />
			) : (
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
			)}
			</Tabs>


			{mentorImportOpen && (
				<MentorImportModal onClose={() => setMentorImportOpen(false)} onDone={mentors.refreshData} />
			)}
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
