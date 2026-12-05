import { useState } from 'react';
import { ToolButton } from '@/shared/components/Table/TableTools';
import { PlusSvg, UploadSvg } from '@/assets/icons';
import AdminLayout from '@/layouts/AdminLayout';
import { Badge, Can, ConfirmDeleteModal, Pagination, SearchableSelect, TableEmpty, TableError } from '@/shared/components';
import { SkeletonTable } from '@/shared/components/Loading';
import tbl from '@/shared/components/Table/Table.module.css';
import { RowActions, SearchInput } from '@/shared/components/Table/TableToolbar';
import { usePermission } from '@/shared/hooks/usePermission';
import { formatDateOr } from '@/shared/utils';
import { StaffLicenseFormModal } from '../components/StaffLicenseFormModal';
import { StaffLicenseImportModal } from '../components/StaffLicenseImportModal';
import { useStaffLicenses } from '../hooks/useStaffLicenses';
import { FIELD_LABELS, LICENSE_FIELDS, type LicenseField, type StaffLicense } from '../types/staffLicense.type';
import { getStaffLicenses } from '../api/staffLicenseApi';
import { ExcelActions, type ExcelColumn } from '@/shared/components/Excel';
import { formatDateVN } from '@/shared/utils/formatDate';
import styles from './StaffLicenses.module.css';
import { PRACTITIONER_TITLES } from '@/features/seminar/api/cmeRequirementApi';

const DATE_FIELDS = new Set<LicenseField>(['issued_date', 'scope_adjusted_date']);
const EXCEL_COLS: ExcelColumn<StaffLicense>[] = [
	{ header: 'Mã nhân viên', value: (x) => x.staff_number },
	{ header: 'Họ và tên', value: (x) => x.user_full_name },
	{ header: 'Khoa/phòng', value: (x) => x.department_name },
	{ header: 'NHD đủ điều kiện', value: (x) => (x.mentor_eligible ? 'Có' : '') },
	{
		header: 'Chức danh hành nghề',
		value: (x) => (x.practitioner_title ? PRACTITIONER_TITLES[x.practitioner_title] : ''),
	},
	...LICENSE_FIELDS.map((f) => ({
		header: FIELD_LABELS[f],
		value: (x: StaffLicense) => (DATE_FIELDS.has(f) ? formatDateVN(x[f] as string | null) : x[f]),
	})),
];

export default function StaffLicenses() {
	const d = useStaffLicenses();
	const { has } = usePermission();
	// undefined = đóng, null = thêm mới
	const [editing, setEditing] = useState<StaffLicense | null | undefined>(undefined);
	const [deleting, setDeleting] = useState<StaffLicense | null>(null);
	const [showImport, setShowImport] = useState(false);

	const hasFilter = !!(d.search || d.departmentId || d.hasLicense || d.mentorEligible);

	const headerActions = (
		<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
			<Can permission='staff_licenses:update'>
				<ToolButton
					label='Cập nhật từ Excel'
					hint='Cập nhật hồ sơ CCHN hàng loạt từ file Excel'
					icon={<UploadSvg />}
					onClick={() => setShowImport(true)}
				/>
			</Can>
			<ExcelActions
				fileName='chung-chi-hanh-nghe'
				itemLabel='hồ sơ'
				columns={EXCEL_COLS}
				getRows={async () => {
					// API giới hạn 100 dòng/trang → lấy lần lượt đến hết
					const all: StaffLicense[] = [];
					for (let page = 1; ; page++) {
						const res = await getStaffLicenses({
							page,
							limit: 100,
							search: d.search,
							department_id: d.departmentId,
							has_license: d.hasLicense,
							mentor_eligible: d.mentorEligible,
						});
						all.push(...res.data);
						if (all.length >= res.pagination.total || !res.data.length) return all;
					}
				}}
			/>
			<Can permission='staff_licenses:create'>
				<button type='button' className={styles.btnAddHeader} onClick={() => setEditing(null)}>
					<PlusSvg /> Thêm CCHN
				</button>
			</Can>
		</div>
	);

	return (
		<AdminLayout
			pageTitle='Hồ sơ hành nghề cán bộ'
			pageSubtitle='Hồ sơ CCHN & phạm vi hoạt động chuyên môn của nhân sự'
			breadcrumbs={[{ label: 'Hành chính' }]}
			headerActions={headerActions}
		>
			<div className={styles.tableCard}>
				<div className={styles.tableHeader}>
					<div className={styles.tableHeaderLeft}>
						<span className={styles.tableTitle}>Danh sách người hành nghề</span>
						<span className={styles.tableCount}>{d.total} hồ sơ</span>
					</div>
					<div className={`${styles.tableControls} ${styles.controls}`}>
						<SearchInput value={d.search} onChange={d.setSearch} placeholder='Tìm theo tên, MNV, số CCHN, phạm vi...' />
						<div className={styles.deptFilter}>
							<SearchableSelect
								options={[{ id: '', name: 'Mọi khoa/phòng' }, ...d.departments]}
								value={d.departmentId}
								onChange={d.setDepartmentId}
								placeholder='Mọi khoa/phòng'
								aria-label='Lọc theo khoa/phòng'
								size='sm'
							/>
						</div>
						<select
							className={styles.filterSelect}
							aria-label='Lọc theo tình trạng CCHN'
							value={d.hasLicense}
							onChange={(e) => d.setHasLicense(e.target.value)}
						>
							{/* Cùng mẫu "Nhãn: giá trị" và độ dài gần nhau với ô NHD ⇒ 2 ô lọc cân nhau */}
							<option value=''>Số CCHN</option>
							<option value='1'>Số CCHN: đã ghi nhận</option>
							<option value='0'>Số CCHN: chưa ghi nhận</option>
						</select>
						<select
							className={styles.filterSelect}
							aria-label='Lọc theo danh sách người hướng dẫn thực hành đủ điều kiện'
							value={d.mentorEligible}
							onChange={(e) => d.setMentorEligible(e.target.value)}
						>
							<option value=''>NHD: tất cả</option>
							<option value='1'>NHD: đủ điều kiện</option>
							<option value='0'>NHD: ngoài danh sách</option>
						</select>
					</div>
				</div>

				<div className={styles.tableWrap}>
					<table className={styles.table}>
						<thead>
							<tr>
								<th className={`${styles.th} ${tbl.thIdx}`}>STT</th>
								<th className={styles.th}>Nhân sự</th>
								<th className={styles.th}>Số CCHN</th>
								<th className={styles.th}>Phạm vi hành nghề</th>
								<th className={styles.th}>Văn bằng chuyên môn</th>
								<th className={`${styles.th} ${styles.thRight}`}>Thao tác</th>
							</tr>
						</thead>
						<tbody>
							{d.isLoadingData ? (
								<SkeletonTable rows={d.pageSize} cols={6} />
							) : d.loadFailed && d.items.length === 0 ? (
								<TableError
									colSpan={6}
									desc='Không tải được danh sách hồ sơ CCHN.'
									onRetry={d.refreshData}
								/>
							) : d.total === 0 ? (
								<TableEmpty
									colSpan={6}
									title={hasFilter ? 'Không tìm thấy hồ sơ CCHN' : 'Chưa có hồ sơ CCHN nào'}
									desc={hasFilter ? 'Thử thay đổi từ khóa hoặc bộ lọc' : 'Thêm hồ sơ hoặc cập nhật hàng loạt từ Excel.'}
								/>
							) : (
								d.items.map((l, i) => (
									<tr key={l.id} className={styles.tr}>
										<td className={`${styles.td} ${tbl.tdIdx}`}>{(d.page - 1) * d.pageSize + i + 1}</td>
										<td className={styles.td}>
											<div className={tbl.cellTitle}>{l.user_full_name}</div>
											<div className={tbl.cellSub}>
												{l.staff_number ? `MNV ${l.staff_number}` : 'Chưa có MNV'}
												{l.department_name ? ` · ${l.department_name}` : ''}
												{l.experience_years != null ? ` · ${l.experience_years} năm kinh nghiệm` : ''}
												{` · ${l.practitioner_title ? PRACTITIONER_TITLES[l.practitioner_title] : 'Chưa khai chức danh'}`}
											</div>
											{l.mentor_eligible && (
												<Badge
													tone='teal'
													title='Có trong danh sách người hướng dẫn thực hành đủ điều kiện (Phụ lục 1)'
												>
													NHD đủ điều kiện
												</Badge>
											)}
										</td>
										<td className={styles.td}>
											{l.license_no ? (
												<>
													<div className={styles.licenseNo}>{l.license_no}</div>
													<div className={`${tbl.cellSub} ${styles.nowrap}`}>Cấp ngày {formatDateOr(l.issued_date)}</div>
												</>
											) : (
												// Chỉ biết hồ sơ chưa có số để hiện — không có nghĩa nhân sự chưa được cấp CCHN
												<span
													className={tbl.cellSub}
													title='Hồ sơ chưa nhập số CCHN — cần đối chiếu với giấy phép thực tế'
												>
													Chưa ghi nhận số
												</span>
											)}
										</td>
										<td className={`${styles.td} ${styles.scopeCell}`}>
											{l.adjusted_scope ? (
												// Có điều chỉnh: phạm vi sau điều chỉnh là phạm vi hiện hành ⇒ hiện trước, phạm vi gốc xuống dòng phụ
												<>
													<div className={styles.scopeLabel}>
														{l.scope_adjusted_date
															? `Hiện hành · điều chỉnh ngày ${formatDateOr(l.scope_adjusted_date)}`
															: 'Hiện hành · đã điều chỉnh'}
													</div>
													<div>{l.adjusted_scope}</div>
													<div className={`${tbl.cellSub} ${styles.scopeOriginal}`}>
														Phạm vi ban đầu: {l.practice_scope ?? '—'}
													</div>
												</>
											) : (
												<div>{l.practice_scope ?? '—'}</div>
											)}
										</td>
										<td className={styles.td}>
											<span className={tbl.cellSub}>{l.qualification ?? '—'}</span>
										</td>
										<td className={`${styles.td} ${styles.tdActions}`}>
											<RowActions
												onEdit={has('staff_licenses:update') ? () => setEditing(l) : undefined}
												onDelete={has('staff_licenses:delete') ? () => setDeleting(l) : undefined}
											/>
										</td>
									</tr>
								))
							)}
						</tbody>
					</table>
				</div>

				<Pagination
					page={d.page}
					totalPages={d.totalPages}
					total={d.total}
					rowsPerPage={d.pageSize}
					onPageChange={d.setPage}
					onRowsPerPageChange={d.setPageSize}
					itemLabel='hồ sơ'
				/>
			</div>

			{editing !== undefined && (
				<StaffLicenseFormModal
					license={editing}
					loading={d.loading}
					onClose={() => setEditing(undefined)}
					onSave={async (form) => {
						if (await d.save(form, editing)) setEditing(undefined);
					}}
				/>
			)}
			{deleting && (
				<ConfirmDeleteModal
					title='Xóa hồ sơ CCHN'
					subtitle={deleting.user_full_name}
					onClose={() => setDeleting(null)}
					onConfirm={async () => {
						await d.remove(deleting);
						setDeleting(null);
					}}
				>
					Xóa toàn bộ thông tin chứng chỉ hành nghề của <strong>{deleting.user_full_name}</strong>? Tài khoản nhân sự
					không bị ảnh hưởng.
				</ConfirmDeleteModal>
			)}
			{showImport && <StaffLicenseImportModal onClose={() => setShowImport(false)} onDone={d.refreshData} />}
		</AdminLayout>
	);
}
