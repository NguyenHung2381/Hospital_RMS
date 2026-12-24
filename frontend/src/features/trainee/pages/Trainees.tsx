import { avatarColor, getInitials } from '@/shared/utils';
import { SearchInput, RowAction, RowActions } from '@/shared/components/Table/TableToolbar';
import { Fragment, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
	FingerprintSvg,
	KeySvg,
	LayersSvg,
	PlusSvg,
	TrashSvg,
	UploadSvg,
	UserPlusSvg,
	UsersSvg,
} from '@/assets/icons';
import { Badge, confirmDialog, TableEmpty, ToolButton } from '@/shared/components';
import { usePermission } from '@/shared/hooks/usePermission';
import AdminLayout from '../../../layouts/AdminLayout';
import { SkeletonTable } from '../../../shared/components/Loading';
import { Pagination } from '../../../shared/components/Table/Pagination';
import sel from '../../../shared/components/Table/RowSelect.module.css';
import { BulkButton, BulkDeleteModal, SelectCheckbox } from '../../../shared/components/Table/RowSelect';
import { useRowSelection } from '../../../shared/hooks/useRowSelection';
import { GrantedAccountsModal } from '@/shared/components/GrantedAccountsModal';
import { TraineeDeleteModal } from '../components/TraineeDeleteModal';
import { TraineeFormModal } from '../components/TraineeFormModal';
import { TraineeImportModal } from '../components/TraineeImportModal';
import { QuickAddExternalTraineeModal } from '../components/QuickAddExternalTraineeModal';
import { TraineeDuplicatesModal } from '../components/TraineeDuplicatesModal';
import { TraineeMergeModal } from '../components/TraineeMergeModal';
import { getTrainee, getTraineeDuplicates } from '../api/traineeApi';
import { showToast } from '@/shared/utils/feedback';
import { errorMessage } from '@/shared/utils/errorMessage';
import { TraineeDocStateBadge } from '../components/TraineeDocState';
import { TraineeRefineFilters, TraineeScopeFilters, TraineeTypeTabs } from '../components/TraineeFilters';
import { DOC_STATE_META } from '../utils/docState';
import { enrollmentStatusOf, statusOfEnrollment } from '../utils/enrollmentStatus';
import { useTrainees, type TraineeListView } from '../hooks/useTrainees';
import { traineeDetailState } from '../utils/detailNav';
import { useRememberListView, useSavedListView } from '@/shared/hooks/useListViewMemory';
import { useTraineeFilters } from '../hooks/useTraineeFilters';
import { formatDate } from '../../../shared/utils/formatDate';
import styles from './Trainees.module.css';
import { ExcelActions, type ExcelColumn } from '@/shared/components/Excel';
import { formatDateVN } from '@/shared/utils/formatDate';
import { genderLabel } from '@/shared/utils/gender';
import type { Trainee } from '../types/trainee.type';
import { TRAINING_TYPE } from '../../course/types/course.type';
import tbl from '@/shared/components/Table/Table.module.css';
import { CustomValuesInline, useFormConfig } from '@/shared/formConfig';
import { usePushToDevices } from '../../attendance-device/hooks/usePushToDevices';

// Tiêu đề trùng cột nhận diện của "Nhập từ Excel" để file xuất ra nhập lại được.
const EXCEL_COLS: ExcelColumn<Trainee>[] = [
	{ header: 'Họ và tên', value: (x) => x.full_name },
	{ header: 'Ngày sinh', value: (x) => formatDateVN(x.dob) },
	{ header: 'Giới tính', value: (x) => genderLabel(x.gender) },
	{ header: 'CCCD', value: (x) => x.national_id },
	{ header: 'SĐT', value: (x) => x.phone },
	{ header: 'Email', value: (x) => x.email },
	{ header: 'Địa chỉ', value: (x) => x.address },
	{ header: 'Đối tượng học viên', value: (x) => x.trainee_type_name },
	{ header: 'Khoa/phòng', value: (x) => x.department_name },
	{ header: 'Trình độ', value: (x) => x.qualification },
	{ header: 'Trường đào tạo', value: (x) => x.graduated_school },
	{ header: 'Năm tốt nghiệp', value: (x) => x.graduated_year },
	{ header: 'Nơi công tác', value: (x) => x.workplace },
	{ header: 'Chức vụ', value: (x) => x.position },
	{ header: 'Ghi chú', value: (x) => x.notes },
	{
		header: 'Tài khoản',
		// Nội viện đăng nhập bằng tài khoản nhân viên
		value: (x) => (x.account_granted ? (x.account_username ?? 'Đã cấp') : (x.staff_username ?? '')),
	},
	{
		header: 'Trạng thái tài khoản',
		value: (x) =>
			!x.account_granted || x.account_active == null ? '' : x.account_active ? 'Đang hoạt động' : 'Đã khóa',
	},
	{ header: 'Hồ sơ PDF', value: (x) => DOC_STATE_META[x.doc_state ?? 'missing'].label },
];

// Thêm khi đang lọc theo khóa: lượt ghi danh khớp bộ lọc của từng học viên
const ENROLLMENT_EXCEL_COLS: ExcelColumn<Trainee>[] = [
	{ header: 'Khóa / đợt', value: (x) => x.course_name },
	{ header: 'Chương trình', value: (x) => x.program_name },
	{ header: 'Mã thực hành', value: (x) => x.practice_code },
	{ header: 'Bắt đầu', value: (x) => formatDateVN(x.enrollment_start_date) },
	{ header: 'Kết thúc', value: (x) => formatDateVN(x.enrollment_end_date) },
	{ header: 'Trạng thái', value: (x) => enrollmentStatusOf(x)?.label },
	{ header: 'Số khóa khớp bộ lọc', value: (x) => x.matched_enrollment_count },
];

function EnrollmentStatusBadge({ t }: { t: Trainee }) {
	const s = enrollmentStatusOf(t);
	return s ? <Badge tone={s.tone}>{s.label}</Badge> : <>—</>;
}

// Khớp tên mục menu "Học viên …" của từng loại đào tạo
const LIST_SUFFIX: Record<string, string> = {
	[TRAINING_TYPE.DTLT]: 'đào tạo liên tục',
	[TRAINING_TYPE.GPHN]: 'GPHN',
	[TRAINING_TYPE.CTCV]: 'cầm tay chỉ việc',
};

const TYPE_NAME: Record<string, string> = {
	[TRAINING_TYPE.DTLT]: 'khóa đào tạo liên tục',
	[TRAINING_TYPE.GPHN]: 'đợt thực hành GPHN',
	[TRAINING_TYPE.CTCV]: 'khóa cầm tay chỉ việc',
};

/**
 * typeId bỏ trống = "Tất cả học viên" (danh bạ chung, thêm / nhập học viên ở đây; lọc theo
 * loại hình bằng tab, theo đợt/khóa, năm, trạng thái... bằng thanh lọc — lưu trên URL);
 * có typeId = tab Học viên của 1 loại đào tạo: loại hình cố định, chỉ người đã ghi danh loại đó.
 */
export default function Trainees({ typeId: lockedTypeId = '' }: { typeId?: string }) {
	const customCfg = useFormConfig('trainee', 'admin');
	const f = useTraineeFilters(lockedTypeId);
	const typeId = f.typeId;
	// Quay lại từ hồ sơ học viên: hiện lại đúng ô tìm, lọc hồ sơ, trang và vị trí cuộn
	const savedView = useSavedListView<TraineeListView>('trainees');
	const d = useTrainees(f.query, savedView?.view);
	useRememberListView<TraineeListView>(
		'trainees',
		{ search: d.search, docFilter: d.docFilter, page: d.page, pageSize: d.pageSize },
		savedView,
		!d.isLoadingData,
	);
	const navigate = useNavigate();
	// Nhãn nút quay lại ở trang hồ sơ — gọi đúng tên trang danh sách đang mở
	const detailState = traineeDetailState(
		lockedTypeId ? `Về danh sách học viên ${LIST_SUFFIX[lockedTypeId] ?? ''}`.trim() : 'Về danh bạ học viên',
	);
	const openDetail = (t: Trainee, tab = 'info') =>
		navigate(`/admin/trainees/${t.id}?tab=${tab}`, { state: detailState });
	// Danh sách là bản gọn ⇒ tải hồ sơ đủ trường trước khi mở form sửa
	const openEdit = async (t: Trainee) => {
		try {
			d.setEditingTrainee(await getTrainee(t.id));
			d.setModal('edit');
		} catch (err) {
			showToast('error', errorMessage(err, 'Không tải được hồ sơ học viên'));
		}
	};
	const isGphn = typeId === TRAINING_TYPE.GPHN;
	// Lọc theo khóa: thay cột Liên hệ / Đối tượng / Khoa bằng lượt ghi danh khớp bộ lọc.
	const byEnrollment = f.byEnrollment;
	// Mã học viên chỉ có ở danh bạ chung; tab theo loại đào tạo giữ các cột cũ
	const showCode = !lockedTypeId;
	// Chọn · STT · (Mã học viên) · Học viên · 3 cột theo chế độ (lọc theo khóa: 2) · Hồ sơ PDF · Thao tác
	const colCount = 5 + (showCode ? 1 : 0) + (byEnrollment && !isGphn ? 2 : 3);
	// Người có nhiều lượt ghi danh khớp bộ lọc: dòng phụ liệt kê từng khóa + trạng thái
	const [openEnr, setOpenEnr] = useState<ReadonlySet<string>>(new Set());
	const toggleEnr = (id: string) =>
		setOpenEnr((prev) => {
			const next = new Set(prev);
			if (!next.delete(id)) next.add(id);
			return next;
		});
	/** Nút "Xem cả N lượt ghi danh" — chỉ khi khớp từ 2 lượt (1 lượt thì ô khóa + trạng thái đã đủ). */
	const moreEnrollments = (t: Trainee) => {
		const n = t.matched_enrollment_count ?? 0;
		if (n < 2) return null;
		const list = !!t.matched_enrollments?.length;
		const open = list && openEnr.has(t.id);
		return (
			<button
				type='button'
				className={styles.moreLink}
				aria-expanded={list ? open : undefined}
				aria-controls={open ? `enr-${t.id}` : undefined}
				onClick={() => (list ? toggleEnr(t.id) : openDetail(t, 'courses'))}
			>
				{open ? 'Thu gọn' : `Xem cả ${n} lượt ghi danh`}
			</button>
		);
	};
	const rowSel = useRowSelection(d.paged.map((x) => x.id));
	// Đẩy tay học viên xuống máy chấm công vân tay
	const devices = usePushToDevices();
	const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
	const [showImport, setShowImport] = useState(false);
	const [showQuickAdd, setShowQuickAdd] = useState(false);
	const [refineOpen, setRefineOpen] = useState(false);
	const refineCount = f.refineCount + (d.docFilter ? 1 : 0);
	const showRefine = refineOpen || refineCount > 0;
	const hasFilters = f.hasFilters || !!d.docFilter || !!d.search.trim();
	// Gộp học viên trùng — hồ sơ bị gộp bị ẩn như khi xóa ⇒ cần quyền xóa
	const canMerge = usePermission().has('trainees:delete') && !lockedTypeId;
	const [dupOpen, setDupOpen] = useState(false);
	const [dupCount, setDupCount] = useState(0);
	const [dupRefresh, setDupRefresh] = useState(0);
	const [mergeIds, setMergeIds] = useState<string[] | null>(null);
	const canMergeSelected = canMerge && rowSel.selectedCount >= 2 && rowSel.selectedCount <= 10;
	useEffect(() => {
		// Hộp danh sách đang mở thì nó tự cập nhật số (onChanged)
		if (!canMerge || dupOpen) return;
		let stale = false;
		getTraineeDuplicates()
			.then((r) => {
				if (!stale) setDupCount(r.total);
			})
			.catch(() => {});
		return () => {
			stale = true;
		};
	}, [canMerge, dupOpen, dupRefresh]);

	const clearFilters = () => {
		f.clearFilters();
		d.setDocFilter('');
		d.setPage(1);
	};

	const headerActions = (
		<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
			{canMerge && (
				<ToolButton
					label={
						dupCount > 0
							? `Rà soát hồ sơ nghi trùng — ${dupCount} nhóm cần đối chiếu`
							: 'Rà soát hồ sơ nghi trùng'
					}
					hint='Hồ sơ cùng tên và cùng ngày sinh / điện thoại / email — đối chiếu từng nhóm rồi mới quyết định gộp'
					icon={<UsersSvg />}
					dot={dupCount > 0}
					onClick={() => setDupOpen(true)}
				/>
			)}
			{/* Thêm mới ở danh bạ chung — tab theo loại chỉ hiện người đã ghi danh nên thêm ở đó sẽ không thấy */}
			{!lockedTypeId && (
				<ToolButton
					label='Nhập từ Excel'
					hint='Thêm học viên hàng loạt từ file Excel'
					icon={<UploadSvg />}
					onClick={() => setShowImport(true)}
				/>
			)}
			<ExcelActions
				fileName='hoc-vien'
				itemLabel='học viên'
				columns={byEnrollment ? [...EXCEL_COLS, ...ENROLLMENT_EXCEL_COLS] : EXCEL_COLS}
				getRows={d.getExportRows}
			/>
			{!lockedTypeId && (
				<>
					<ToolButton
						label='Thêm nhanh ngoại viện'
						hint='Nhập nhanh thông tin cơ bản của học viên ngoài bệnh viện'
						icon={<UserPlusSvg />}
						onClick={() => setShowQuickAdd(true)}
					/>
					<button
						type='button'
						className={styles.btnAddHeader}
						onClick={() => d.setModal('add')}
					>
						<PlusSvg /> Thêm học viên
					</button>
				</>
			)}
		</div>
	);

	return (
		<AdminLayout
			pageTitle={lockedTypeId ? 'Học viên' : 'Tất cả học viên'}
			pageSubtitle={
				lockedTypeId
					? `Học viên đã ghi danh ${TYPE_NAME[lockedTypeId] ?? 'loại đào tạo này'} — lọc theo đợt / khóa, năm; ghi danh thêm trong trang của từng khóa`
					: 'Danh bạ học viên chung — lọc theo loại hình, đợt / khóa, năm; thêm, nhập Excel và cấp tài khoản tại đây'
			}
			breadcrumbs={[{ label: 'Đào tạo' }]}
			headerActions={headerActions}
		>
			<div className={styles.tableCard}>
				<div className={styles.tableHeader}>
					<div className={styles.tableHeaderLeft}>
						<span className={styles.tableTitle}>Danh sách học viên</span>
						{rowSel.selectedCount > 0 ? (
							<span className={styles.tableCount}>
								Đã chọn {rowSel.selectedCount}
								<BulkButton
									disabled={d.granting}
									onClick={async () => {
										const ids = [...rowSel.selectedIds];
										const ok = await confirmDialog({
											title: `Cấp tài khoản cho ${ids.length} học viên?`,
											message:
												'Học viên chưa có tài khoản sẽ được tạo tài khoản đăng nhập kèm mật khẩu tạm (chỉ hiện một lần sau khi cấp). Người đã có tài khoản được bỏ qua.',
											confirmLabel: 'Cấp tài khoản',
										});
										if (ok) void d.handleGrantAccounts(ids);
									}}
								>
									<KeySvg /> Cấp tài khoản
								</BulkButton>
								{canMergeSelected && (
									<BulkButton onClick={() => setMergeIds([...rowSel.selectedIds])}>
										<LayersSvg /> Gộp học viên
									</BulkButton>
								)}
								{devices.canPush && (
									<BulkButton
										disabled={devices.pushing}
										onClick={async () => {
											if (await devices.push([...rowSel.selectedIds])) rowSel.clearSelection();
										}}
									>
										<FingerprintSvg /> Đẩy xuống máy chấm công
									</BulkButton>
								)}
								<BulkButton
									danger
									onClick={() => setConfirmBulkDelete(true)}
								>
									<TrashSvg /> Xóa đã chọn
								</BulkButton>
								<button
									type='button'
									className={styles.clearSelectionBtn}
									onClick={rowSel.clearSelection}
								>
									Bỏ chọn
								</button>
							</span>
						) : (
							<span className={styles.tableCount}>
								{d.filtered.length} học viên
							</span>
						)}
					</div>
					<div className={styles.tableControls}>
						<SearchInput
							value={d.search}
							onChange={d.handleSearch}
							placeholder='Tìm tên, mã, CCCD, SĐT…'
							aria-label='Tìm theo tên, mã học viên, CCCD, điện thoại, email'
						/>
						<TraineeScopeFilters
							f={f}
							refineOpen={showRefine}
							refineCount={refineCount}
							onToggleRefine={() => setRefineOpen((o) => !o)}
						/>
					</div>
				</div>

				{showRefine && (
					<TraineeRefineFilters
						f={f}
						traineeTypes={d.traineeTypes}
						departments={d.departments}
						docFilter={d.docFilter}
						onDocFilter={(v) => {
							d.setDocFilter(v);
							d.setPage(1);
						}}
						docCounts={d.docCounts}
						docTotal={d.trainees.length}
						onClear={clearFilters}
					/>
				)}

				{!lockedTypeId && (
					<TraineeTypeTabs
						f={f}
						counts={d.typeCounts}
					/>
				)}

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
							{showCode && <th className={styles.th}>Mã học viên</th>}
							<th className={styles.th}>Học viên</th>
							{isGphn ? (
								<>
									<th className={styles.th}>Mã thực hành</th>
									<th className={styles.th}>Chương trình · Thời gian</th>
									<th className={styles.th}>Khoa đang học</th>
								</>
							) : byEnrollment ? (
								<>
									<th className={styles.th}>Khóa / đợt</th>
									<th className={styles.th}>Trạng thái</th>
								</>
							) : (
								<>
									<th className={styles.th}>Liên hệ</th>
									<th className={styles.th}>Đối tượng</th>
									<th className={styles.th}>Khoa / Đơn vị</th>
								</>
							)}
							<th
								className={styles.th}
								title='Bấm trạng thái để xem giấy tờ của học viên'
							>
								Hồ sơ PDF
							</th>
							<th className={`${styles.th} ${styles.thRight}`}>Thao tác</th>
						</tr>
					</thead>
					<tbody>
						{d.isLoadingData ? (
							<SkeletonTable
								rows={d.pageSize || 8}
								cols={colCount}
							/>
						) : d.filtered.length === 0 ? (
							<TableEmpty
								colSpan={colCount}
								title='Không tìm thấy học viên'
								desc={hasFilters ? 'Thử đổi từ khóa hoặc bộ lọc' : 'Chưa có học viên nào'}
							/>
						) : (
							d.paged.map((t, i) => {
								const c = avatarColor(t.id);
								const rowNum = (d.safePage - 1) * (d.pageSize || d.filtered.length) + i + 1;
								// 4 số cuối CCCD dưới tên để phân biệt người trùng tên; số đầy đủ ở trang chi tiết
								const nid = t.national_id ? `CCCD …${t.national_id.slice(-4)}` : null;
								const sub = [t.dob && formatDate(t.dob), nid].filter(Boolean).join(' · ');
								const enrOpen = openEnr.has(t.id) && !!t.matched_enrollments?.length;
								return (
									<Fragment key={t.id}>
									<tr
										className={`${styles.tr} ${rowSel.isSelected(t.id) ? sel.rowSelected : ''}`}
									>
										<td className={sel.checkCol}>
											<SelectCheckbox
												title='Chọn học viên'
												checked={rowSel.isSelected(t.id)}
												onChange={() => rowSel.toggleSelect(t.id)}
											/>
										</td>
										<td className={`${styles.td} ${styles.tdIdx}`}>{rowNum}</td>
										{showCode && (
											<td className={styles.td}>
												<div className={`${styles.descText} ${styles.mono}`}>{t.id}</div>
												{t.legacy_code && <div className={styles.personSub}>Mã cũ {t.legacy_code}</div>}
											</td>
										)}
										<td className={styles.td}>
											<div
												className={`${styles.personCell} ${styles.personCellLink}`}
												style={{ cursor: 'pointer' }}
												title='Xem chi tiết học viên'
											>
												<div
													className={styles.personAvatar}
													style={{ background: c.bg, color: c.color }}
												>
													{getInitials(t.full_name)}
												</div>
												<div>
													<div
														className={styles.personName}
														style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '2px 6px' }}
													>
														<Link
															to={`/admin/trainees/${t.id}?tab=info`}
															state={detailState}
															className={styles.rowLink}
														>
															{t.full_name}
														</Link>
														{(t.account_granted || !!t.staff_user_id) && (
															<Badge
																tone='green'
																dot
																title={
																	t.account_granted
																		? 'Đã cấp tài khoản học viên'
																		: 'Nội viện — đăng nhập bằng tài khoản nhân viên'
																}
															>
																{/* "TK" trơn khó hiểu — ghi rõ loại tài khoản */}
																{t.account_granted ? 'Có tài khoản' : 'TK nhân viên'}
															</Badge>
														)}
													</div>
													{sub && <div className={styles.personSub} style={{ whiteSpace: 'nowrap' }}>{sub}</div>}
													<CustomValuesInline
														cfg={customCfg}
														data={t.custom}
														className={styles.personSub}
													/>
												</div>
											</div>
										</td>
										{isGphn ? (
											<>
												<td className={styles.td}>
													<div className={`${styles.descText} ${styles.mono}`}>{t.practice_code ?? '—'}</div>
													<div style={{ marginTop: 4 }}>
														<EnrollmentStatusBadge t={t} />
													</div>
												</td>
												<td className={styles.td}>
													<div className={styles.descText}>{t.program_name ?? t.course_name ?? '—'}</div>
													{(t.enrollment_start_date || t.enrollment_end_date) && (
														<div className={styles.personSub}>
															{formatDate(t.enrollment_start_date) ?? '—'} — {formatDate(t.enrollment_end_date) ?? '—'}
														</div>
													)}
													{moreEnrollments(t)}
												</td>
												<td className={styles.td}>
													<span className={styles.descText}>{t.current_department ?? '—'}</span>
												</td>
											</>
										) : byEnrollment ? (
											<>
												<td className={styles.td}>
													<div className={styles.descText}>{t.course_name ?? '—'}</div>
													{t.program_name && <div className={styles.personSub}>{t.program_name}</div>}
													{moreEnrollments(t)}
												</td>
												<td className={styles.td}>
													<EnrollmentStatusBadge t={t} />
													{(t.matched_enrollment_count ?? 0) > 1 && (
														<div className={styles.personSub}>Của lượt mới nhất</div>
													)}
												</td>
											</>
										) : (
											<>
												<td className={styles.td}>
													<span className={styles.descText}>{t.phone ?? t.email ?? '—'}</span>
												</td>
												<td className={styles.td}>
													{t.trainee_type_name ? (
														<span className={styles.badge}>{t.trainee_type_name}</span>
													) : (
														'—'
													)}
												</td>
												<td className={styles.td}>
													{/* Nội viện: khoa/phòng; ngoại viện: đơn vị công tác — trước chỉ đọc khoa nên ngoại viện luôn "—" */}
													<span className={styles.descText}>{t.department_name || t.workplace || '—'}</span>
												</td>
											</>
										)}
										<td className={styles.td}>
											<TraineeDocStateBadge
												state={t.doc_state}
												onClick={() => openDetail(t, 'documents')}
											/>
										</td>
										<td className={`${styles.td} ${styles.tdActions}`}>
											{/* Trên dòng chỉ để Sửa; Đẩy xuống máy (ít dùng) và Xóa vào menu "…" cho khỏi bấm nhầm */}
											<RowActions
												itemName={t.full_name}
												onEdit={() => void openEdit(t)}
											>
												{devices.canPush && (
													<RowAction
														menu
														title='Đẩy xuống máy chấm công'
														aria-label='Đẩy xuống máy chấm công (để học viên đăng ký vân tay)'
														onClick={() => devices.push([t.id])}
													>
														<FingerprintSvg />
													</RowAction>
												)}
												<RowAction
													menu
													danger
													title='Xóa'
													aria-label={`Xóa: ${t.full_name}`}
													onClick={() => {
														d.setDeletingTrainee(t);
														d.setModal('delete');
													}}
												>
													<TrashSvg />
												</RowAction>
											</RowActions>
										</td>
									</tr>
									{enrOpen && (
										<tr
											id={`enr-${t.id}`}
											className={styles.enrRow}
										>
											<td colSpan={colCount}>
												<div className={styles.enrPanel}>
													<div className={styles.enrHead}>
														{t.matched_enrollments!.length} lượt ghi danh khớp bộ lọc của {t.full_name}
													</div>
													<ul className={styles.enrList}>
														{t.matched_enrollments!.map((e) => {
															const st = statusOfEnrollment(e.status, e.progress_status);
															return (
																<li
																	key={e.id}
																	className={styles.enrItem}
																>
																	<span className={styles.enrCourse}>
																		{e.course_name}
																		{e.program_name && (
																			<span className={styles.enrProgram}> · {e.program_name}</span>
																		)}
																	</span>
																	<Badge tone={st.tone}>{st.label}</Badge>
																</li>
															);
														})}
													</ul>
													<button
														type='button'
														className={styles.moreLink}
														onClick={() => openDetail(t, 'courses')}
													>
														Mở mọi khóa đã đăng ký của học viên
													</button>
												</div>
											</td>
										</tr>
									)}
									</Fragment>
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
					itemLabel='học viên'
					onRowsPerPageChange={d.handlePageSize}
				/>
			</div>

			<BulkDeleteModal
				open={confirmBulkDelete}
				count={rowSel.selectedCount}
				itemLabel='học viên'
				loading={d.loading}
				onClose={() => setConfirmBulkDelete(false)}
				onConfirm={async () => {
					await d.handleBulkDelete([...rowSel.selectedIds]);
					rowSel.clearSelection();
					setConfirmBulkDelete(false);
				}}
			/>

			{dupOpen && (
				<TraineeDuplicatesModal
					refreshKey={dupRefresh}
					canMerge={canMerge}
					onClose={() => setDupOpen(false)}
					onMerge={setMergeIds}
					onChanged={setDupCount}
					onUndone={() => {
						d.refreshData();
						setDupRefresh((k) => k + 1);
					}}
				/>
			)}
			{mergeIds && (
				<TraineeMergeModal
					traineeIds={mergeIds}
					onClose={() => setMergeIds(null)}
					onMerged={() => {
						setMergeIds(null);
						rowSel.clearSelection();
						d.refreshData();
						setDupRefresh((k) => k + 1);
					}}
				/>
			)}

			{showImport && (
				<TraineeImportModal
					onClose={() => setShowImport(false)}
					onDone={d.refreshData}
				/>
			)}

			{showQuickAdd && (
				<QuickAddExternalTraineeModal
					onClose={() => setShowQuickAdd(false)}
					onCreated={d.prependTrainee}
				/>
			)}

			{d.grantedAccounts.length > 0 && (
				<GrantedAccountsModal
					accounts={d.grantedAccounts}
					audience='trainee'
					onClose={() => {
						d.setGrantedAccounts([]);
						rowSel.clearSelection();
					}}
				/>
			)}

			{d.modal === 'add' && (
				<TraineeFormModal
					mode='add'
					traineeTypes={d.traineeTypes}
					departments={d.departments}
					onClose={() => d.setModal(null)}
					onSave={d.handleAdd}
					loading={d.loading}
				/>
			)}
			{d.modal === 'edit' && d.editingTrainee && (
				<TraineeFormModal
					mode='edit'
					trainee={d.editingTrainee}
					traineeTypes={d.traineeTypes}
					departments={d.departments}
					onClose={() => {
						d.setModal(null);
						d.setEditingTrainee(null);
					}}
					onSave={d.handleEdit}
					loading={d.loading}
				/>
			)}
			{d.modal === 'delete' && d.deletingTrainee && (
				<TraineeDeleteModal
					trainee={d.deletingTrainee}
					onClose={() => {
						d.setModal(null);
						d.setDeletingTrainee(null);
					}}
					onConfirm={d.handleDelete}
					loading={d.loading}
				/>
			)}


		</AdminLayout>
	);
}
