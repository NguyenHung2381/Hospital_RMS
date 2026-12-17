import { RowAction, RowActions, SearchInput } from '@/shared/components/Table/TableToolbar';
import { showToast } from '@/shared/utils/feedback';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckSvg, DownloadSvg, TrashSvg, UsersSvg, XSvg } from '@/assets/icons';
import { saveBlob } from '@/shared/utils/saveBlob';
import AdminLayout from '../../../layouts/AdminLayout';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { Badge, Button, Modal, TableEmpty, confirmDialog, promptDialog } from '@/shared/components';
import { SkeletonTable } from '../../../shared/components/Loading';
import { Pagination } from '../../../shared/components/Table/Pagination';
import sel from '../../../shared/components/Table/RowSelect.module.css';
import {
	BulkButton,
	SelectCheckbox,
	SelectionBar,
} from '../../../shared/components/Table/RowSelect';
import { useRowSelection } from '../../../shared/hooks/useRowSelection';
import {
	bulkCmeStatus,
	deleteCmeRevocations,
	exportCmeRegisterExcel,
	getCmeRegister,
	getCmeStats,
	revokeCme,
	updateCmeRegisterSeq,
} from '../api/seminarApi';
import { useSeminarPerms } from '../utils/perms';
import {
	CME_STATUS_LABELS,
	PARTICIPATION_LABELS,
	SOURCE_LABELS,
	type CmeRegister as CmeRegisterT,
	type ParticipantSource,
	type CmeRegisterEntry,
	type CmeRevokedEntry,
	type CmeStats,
} from '../types/seminar.type';
import styles from './Seminar.module.css';
import m from '@/shared/components/Modal/Modal.module.css';
import tbl from '@/shared/components/Table/Table.module.css';
import { DEFAULT_PAGE_SIZE } from '@/shared/utils/constants';
import { fmtDate } from '../components/detail/detailUtils';
import { useDebouncedValue } from '@/shared/hooks/useDebouncedValue';

const THIS_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: 8 }, (_, i) => THIS_YEAR + 1 - i);
// Sổ chia 2 tab như file Excel xuất ra: nội viện theo khoa/phòng, ngoại viện theo đơn vị
const SOURCE_TABS: ParticipantSource[] = ['internal', 'external'];

export default function CmeRegister() {
	const perms = useSeminarPerms();
	const navigate = useNavigate();
	const yearId = useId();
	const confirmId = useId();
	const [year, setYear] = useState(THIS_YEAR);
	const [reg, setReg] = useState<CmeRegisterT | null>(null);
	const [stats, setStats] = useState<CmeStats | null>(null);
	const [loading, setLoading] = useState(true);
	const [seqDraft, setSeqDraft] = useState('');
	const [savingSeq, setSavingSeq] = useState(false);
	const [revokingId, setRevokingId] = useState<string | null>(null);
	const [bulkBusy, setBulkBusy] = useState(false);
	const [revokeAllOpen, setRevokeAllOpen] = useState(false);
	const [revokeAllBusy, setRevokeAllBusy] = useState(false);
	const [revokeAllDone, setRevokeAllDone] = useState(0);
	const [confirmText, setConfirmText] = useState('');
	const [refreshKey, setRefreshKey] = useState(0);
	const [exporting, setExporting] = useState(false);
	const [deletingRev, setDeletingRev] = useState(false);

	const [search, setSearch] = useState('');
	const [source, setSource] = useState<ParticipantSource>('internal');
	const [page, setPage] = useState(1);
	const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);

	// id → entry, gom dần theo từng trang đã tải — cần vì bulk-action (đánh dấu
	// ký nhận/thu hồi) cần seminar_id của dòng, mà lựa chọn có thể trải qua nhiều
	// trang trong khi server giờ chỉ trả về đúng 1 trang mỗi lần (xem useRowSelection).
	const entryMapRef = useRef<Map<string, CmeRegisterEntry>>(new Map());

	const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);
	useRealtimeUpdate('seminar', refresh);

	// Gõ xong 300ms mới gọi API
	const debouncedSearch = useDebouncedValue(search);

	// Năm mà dữ liệu đang hiển thị thuộc về. Chỉ hiện skeleton khi tải lần đầu
	// hoặc khi đổi năm — các lần refetch nền (thu hồi / lưu số / realtime) giữ
	// nguyên bảng để không bị nháy mỗi lần refreshKey tăng.
	const loadedYearRef = useRef<number | null>(null);

	useEffect(() => {
		if (loadedYearRef.current !== null && loadedYearRef.current !== year) {
			entryMapRef.current = new Map();
		}
		let alive = true;
		const load = () => {
			if (loadedYearRef.current !== year) setLoading(true);
			Promise.all([
				getCmeRegister(year, { page, limit: pageSize, search: debouncedSearch || undefined, source }),
				getCmeStats(year),
			])
				.then(([r, s]) => {
					if (!alive) return;
					loadedYearRef.current = year;
					r.entries.forEach((e) => entryMapRef.current.set(e.id, e));
					setReg(r);
					setStats(s);
					setSeqDraft(String(r.last_seq));
				})
				.catch(() => alive && showToast('error', 'Không tải được sổ cấp CME'))
				.finally(() => alive && setLoading(false));
		};
		load();
		return () => {
			alive = false;
		};
	}, [year, page, pageSize, debouncedSearch, source, refreshKey]);

	// Đổi năm / từ khóa (đã debounce) / tab thì quay về trang đầu (điều chỉnh khi
	// render, không dùng effect, để tránh 1 lượt fetch thừa ở trang cũ)
	const filterKey = `${year}|${debouncedSearch}|${source}`;
	const [pageResetKey, setPageResetKey] = useState(filterKey);
	if (pageResetKey !== filterKey) {
		setPageResetKey(filterKey);
		setPage(1);
	}

	const saveSeq = async () => {
		const n = Number(seqDraft);
		if (!Number.isInteger(n) || n < 0) return;
		setSavingSeq(true);
		try {
			await updateCmeRegisterSeq(year, n);
			showToast('success', 'Đã cập nhật số cuối đã cấp');
			refresh();
		} catch (e) {
			showToast('error', e instanceof Error ? e.message : 'Cập nhật thất bại');
		} finally {
			setSavingSeq(false);
		}
	};

	// File gồm 2 sheet: nội viện xếp theo khoa/phòng, ngoại viện xếp theo đơn vị (theo ô tìm kiếm)
	const handleExport = async () => {
		setExporting(true);
		try {
			saveBlob(await exportCmeRegisterExcel(year, debouncedSearch.trim()), `so-cap-cme-${year}.xlsx`);
		} catch (e) {
			showToast('error', e instanceof Error ? e.message : 'Xuất Excel thất bại');
		} finally {
			setExporting(false);
		}
	};

	// Xoá hẳn số đã thu hồi chưa trao giấy (chưa ký nhận). Số đã trao chỉ thu hồi, giữ trong sổ.
	const handleDeleteRevoked = async (list: CmeRevokedEntry[]) => {
		const ids = list.filter((r) => r.deletable).map((r) => r.id);
		if (!ids.length) return;
		const one = list.length === 1 ? list[0] : null;
		const ok = await confirmDialog({
			title: one ? `Xoá số ${one.cme_certificate_no} khỏi sổ?` : `Xoá ${ids.length} số chưa trao khỏi sổ?`,
			message: one
				? `Số ${one.cme_certificate_no} của ${one.full_name || 'người dự'} chưa trao giấy chứng nhận — xoá hẳn khỏi mục “Số đã thu hồi”, không thể hoàn tác. Số cuối đã cấp không lùi lại.`
				: `Các số đã thu hồi mà chưa trao giấy chứng nhận (chưa ký nhận) sẽ bị xoá hẳn khỏi sổ, không thể hoàn tác. Số đã trao vẫn giữ lại. Số cuối đã cấp không lùi lại.`,
			confirmLabel: 'Xoá khỏi sổ',
			tone: 'danger',
		});
		if (!ok) return;
		setDeletingRev(true);
		try {
			const r = await deleteCmeRevocations(ids);
			showToast(
				'success',
				r.kept ? `Đã xoá ${r.deleted} số; giữ ${r.kept} số đã trao giấy` : `Đã xoá ${r.deleted} số đã thu hồi`,
			);
			refresh();
		} catch (e) {
			showToast('error', e instanceof Error ? e.message : 'Xoá thất bại');
		} finally {
			setDeletingRev(false);
		}
	};

	const handleRevoke = async (seminarId: string, pid: string, seq: number) => {
		const reason = await promptDialog({
			title: `Thu hồi số quyết định ${seq}?`,
			label: 'Lý do thu hồi (số chuyển sang mục "Đã thu hồi", không được cấp lại)',
			required: true,
			multiline: true,
			confirmLabel: 'Thu hồi',
		});
		if (reason === null) return;
		setRevokingId(pid);
		try {
			await revokeCme(seminarId, pid, reason.trim());
			showToast('success', 'Đã thu hồi số CME');
			refresh();
		} catch (e) {
			showToast('error', e instanceof Error ? e.message : 'Thu hồi thất bại');
		} finally {
			setRevokingId(null);
		}
	};

	// Server đã lọc + cắt trang theo debouncedSearch/page — không lọc lại ở client
	const paged = reg?.entries ?? [];
	const total = reg?.pagination.total ?? 0;
	const totalPages = Math.max(1, Math.ceil(total / pageSize));
	const safePage = Math.min(page, totalPages);

	const rowSel = useRowSelection(paged.map((e) => e.id));
	const deletableRevoked = (reg?.revoked ?? []).filter((r) => r.deletable);
	// Lựa chọn có thể trải qua nhiều trang — tra theo cache thay vì mảng trang hiện
	// tại. Chỉ gọi trong handler (không phải lúc render) vì đọc ref.current.
	const getSelectedEntries = useCallback(
		() =>
			[...rowSel.selectedIds]
				.map((id) => entryMapRef.current.get(id))
				.filter((e): e is CmeRegisterEntry => !!e),
		[rowSel.selectedIds],
	);

	// Đổi năm / từ khóa / tab thì bỏ chọn (điều chỉnh khi render, đồng bộ với reset trang ở trên).
	const [selResetKey, setSelResetKey] = useState(filterKey);
	if (selResetKey !== filterKey && !revokeAllBusy) {
		setSelResetKey(filterKey);
		rowSel.clearSelection();
		setRevokeAllOpen(false);
		setConfirmText('');
	}

	// Gom các dòng đã chọn theo hội nghị vì API cấp/thu hồi CME chạy theo từng seminar.
	const groupBySeminar = (entries: CmeRegisterEntry[]) => {
		const map = new Map<string, CmeRegisterEntry[]>();
		for (const e of entries) {
			const list = map.get(e.seminar_id);
			if (list) list.push(e);
			else map.set(e.seminar_id, [e]);
		}
		return [...map.entries()];
	};

	const bulkMarkSigned = async () => {
		const targets = getSelectedEntries().filter((e) => e.cme_status !== 'signed');
		if (targets.length === 0) {
			showToast('error', 'Các dòng đã chọn đều đã ký nhận');
			return;
		}
		setBulkBusy(true);
		try {
			for (const [seminarId, list] of groupBySeminar(targets))
				await bulkCmeStatus(seminarId, list.map((e) => e.id), 'signed');
			showToast('success', `Đã đánh dấu ký nhận ${targets.length} lượt cấp`);
			rowSel.clearSelection();
			refresh();
		} catch (e) {
			showToast('error', e instanceof Error ? e.message : 'Thao tác thất bại');
		} finally {
			setBulkBusy(false);
		}
	};

	const bulkRevoke = async () => {
		const targets = getSelectedEntries();
		const n = targets.length;
		if (n === 0) return;
		const reason = await promptDialog({
			title: `Thu hồi số quyết định của ${n} lượt cấp đã chọn?`,
			label: 'Lý do thu hồi (áp cho mọi số đã chọn, các số này không được cấp lại)',
			required: true,
			multiline: true,
			confirmLabel: 'Thu hồi',
		});
		if (reason === null) return;
		setBulkBusy(true);
		try {
			for (const [seminarId, list] of groupBySeminar(targets))
				for (const e of list) await revokeCme(seminarId, e.id, reason.trim());
			showToast('success', `Đã thu hồi ${n} số CME`);
			rowSel.clearSelection();
			refresh();
		} catch (e) {
			showToast('error', e instanceof Error ? e.message : 'Thu hồi thất bại');
		} finally {
			setBulkBusy(false);
		}
	};

	// Thu hồi TẤT CẢ lượt cấp đang khớp bộ lọc (năm + tab + từ khóa), kể cả trang chưa
	// hiển thị — tải riêng toàn bộ tập khớp bộ lọc ngay lúc thực hiện (server giờ
	// chỉ trả về đúng 1 trang cho phần hiển thị), tránh xóa nhầm/thiếu do dữ liệu cũ.
	const handleRevokeAll = async () => {
		if (confirmText.trim() !== String(total)) return;
		setRevokeAllBusy(true);
		setRevokeAllDone(0);
		let done = 0;
		try {
			const full = await getCmeRegister(year, { search: debouncedSearch || undefined, source, limit: 0 });
			const targets = full.entries;
			for (const [seminarId, list] of groupBySeminar(targets))
				for (const e of list) {
					await revokeCme(seminarId, e.id, `Thu hồi toàn bộ sổ CME năm ${year}`);
					done += 1;
					setRevokeAllDone(done);
				}
			showToast('success', `Đã thu hồi ${done} số CME`);
		} catch (e) {
			const msg = e instanceof Error ? e.message : 'Thu hồi thất bại';
			showToast('error', `${msg} (đã thu hồi ${done}/${total})`);
		} finally {
			setRevokeAllBusy(false);
			setRevokeAllOpen(false);
			setConfirmText('');
			rowSel.clearSelection();
			refresh();
		}
	};

	return (
		<AdminLayout
			pageTitle='Sổ cấp chứng nhận'
			pageSubtitle='Số quyết định chạy liên tục theo năm, hết năm bắt đầu chu trình mới'
		>
			<div className={styles.regHead}>
				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={yearId}>Năm chu trình</label>
					<select
						id={yearId}
						className={styles.filterSelect}
						value={year}
						onChange={(e) => setYear(Number(e.target.value))}
					>
						{YEARS.map((y) => (
							<option key={y} value={y}>
								{y}
							</option>
						))}
					</select>
				</div>

				<div className={styles.seqBox}>
					<span className={styles.infoLabel}>Số cuối đã cấp</span>
					{perms.canCme ? (
						<>
							<input
								className={styles.seqInput}
								aria-label='Số cuối đã cấp'
								value={seqDraft}
								onChange={(e) => setSeqDraft(e.target.value.replace(/\D/g, ''))}
							/>
							<button
								type='button'
								className={styles.btnGhost}
								onClick={saveSeq}
								disabled={savingSeq || seqDraft === String(reg?.last_seq ?? '')}
							>
								{savingSeq ? <span className={styles.spinner} /> : <CheckSvg />} Lưu
							</button>
						</>
					) : (
						<strong className={styles.mono}>{reg?.last_seq ?? 0}</strong>
					)}
				</div>
			</div>

			{stats && (
				<div className={styles.statsRow}>
					<Stat label='Tổng lượt cấp' value={stats.total} />
					<Stat label='Đại biểu' value={stats.attendees} />
					<Stat label='Báo cáo viên' value={stats.speakers} />
					<Stat label='Nội viện' value={stats.internal_count} />
					<Stat label='Ngoại viện' value={stats.external_count} />
					<Stat label='Đã ký nhận' value={stats.signed_count} />
					<Stat label='Tổng tín chỉ' value={stats.total_credits} />
				</div>
			)}

			<div className={styles.tableCard}>
				<div className={styles.tableHeader}>
					<div className={styles.tableHeaderLeft}>
						<span className={styles.tableTitle}>Danh sách lượt cấp</span>
						<span className={styles.tableCount}>
							{(reg?.source_counts?.internal ?? 0) + (reg?.source_counts?.external ?? 0)} lượt cấp
						</span>
					</div>
					<div className={styles.tableControls}>
						<SearchInput
							value={search}
							onChange={setSearch}
							placeholder='Tìm theo SQĐ, họ tên, đơn vị, hội nghị...'
						/>
						{perms.canExport && total > 0 && (
							<Button
								variant='secondary'
								size='sm'
								icon={<DownloadSvg />}
								loading={exporting}
								onClick={() => void handleExport()}
								title='Một file 2 sheet: nội viện xếp theo khoa/phòng, ngoại viện xếp theo đơn vị'
							>
								Xuất Excel{search ? ' (theo lọc)' : ''}
							</Button>
						)}
						{perms.canCme && total > 0 && (
							<Button
								variant='danger'
								size='sm'
								icon={<TrashSvg />}
								onClick={() => {
									setConfirmText('');
									setRevokeAllOpen(true);
								}}
							>
								Thu hồi tất cả {SOURCE_LABELS[source].toLowerCase()}
								{search ? ' (theo lọc)' : ''}
							</Button>
						)}
					</div>
				</div>

				<div
					className={tbl.tabsRow}
					role='tablist'
					aria-label='Nội viện / ngoại viện'
				>
					{SOURCE_TABS.map((t) => (
						<button
							key={t}
							type='button'
							role='tab'
							aria-selected={source === t}
							className={`${tbl.tab} ${source === t ? tbl.tabActive : ''}`}
							onClick={() => setSource(t)}
						>
							{SOURCE_LABELS[t]}
							<span className={tbl.tabBadge}>{reg?.source_counts?.[t] ?? 0}</span>
						</button>
					))}
				</div>

				<div className={styles.tableWrap}>
				{perms.canCme && (
					<SelectionBar
						count={rowSel.selectedCount}
						onClear={rowSel.clearSelection}
						itemLabel='lượt cấp'
						actions={
							<>
								<BulkButton onClick={bulkMarkSigned} disabled={bulkBusy}>
									<CheckSvg /> Đánh dấu đã ký
								</BulkButton>
								<BulkButton danger onClick={bulkRevoke} disabled={bulkBusy}>
									<XSvg /> Thu hồi số CME
								</BulkButton>
							</>
						}
					/>
				)}
				<table className={styles.table}>
					<thead>
						<tr>
							{perms.canCme && (
								<th className={sel.checkCol}>
									<SelectCheckbox
										title='Chọn tất cả'
										checked={rowSel.allPageSelected}
										indeterminate={rowSel.somePageSelected && !rowSel.allPageSelected}
										onChange={rowSel.toggleSelectAll}
									/>
								</th>
							)}
							<th className={tbl.thIdx}>STT</th>
							<th>SQĐ</th>
							<th>Họ và tên</th>
							<th>{source === 'internal' ? 'Khoa/phòng' : 'Đơn vị'}</th>
							<th>Vai trò</th>
							<th>Tín chỉ</th>
							<th>Trạng thái</th>
							<th>Hội nghị</th>
							<th className={styles.thRight}>Thao tác</th>
						</tr>
					</thead>
					<tbody>
						{loading ? (
							<SkeletonTable
								rows={8}
								cols={perms.canCme ? 10 : 9}
							/>
						) : total === 0 ? (
							<TableEmpty
								colSpan={perms.canCme ? 10 : 9}
								title={
									search
										? 'Không tìm thấy lượt cấp nào'
										: `Chưa cấp số CME nào cho ${SOURCE_LABELS[source].toLowerCase()} trong năm ${year}`
								}
								desc={search ? 'Thử đổi từ khóa tìm kiếm' : 'Sổ sẽ tự ghi khi cấp CME từ danh sách đại biểu của hội nghị'}
							/>
						) : (
							paged.map((e, i) => (
								<tr
									key={e.id}
									className={rowSel.isSelected(e.id) ? sel.rowSelected : undefined}
								>
									{perms.canCme && (
										<td className={sel.checkCol}>
											<SelectCheckbox
												title='Chọn lượt cấp'
												checked={rowSel.isSelected(e.id)}
												onChange={() => rowSel.toggleSelect(e.id)}
											/>
										</td>
									)}
									<td className={tbl.tdIdx}>{(safePage - 1) * pageSize + i + 1}</td>
									<td className={styles.mono}>{e.cme_certificate_no}</td>
									<td>
										<div className={tbl.cellTitle}>
											{e.title_prefix ? `${e.title_prefix} ` : ''}
											{e.full_name}
										</div>
										{(e.dob_text || e.dob) && (
											<div className={tbl.cellSub}>Sinh {e.dob_text || fmtDate(e.dob)}</div>
										)}
									</td>
									<td>{e.organization || <span className={styles.muted}>—</span>}</td>
									<td className={styles.cmeNowrap}>{PARTICIPATION_LABELS[e.participation_type]}</td>
									<td>{e.cme_credits ?? <span className={styles.muted}>—</span>}</td>
									<td>
										<Badge
											tone={
												e.cme_status === 'signed'
													? 'green'
													: e.cme_status === 'issued'
														? 'blue'
														: 'gray'
											}
										>
											{CME_STATUS_LABELS[e.cme_status]}
										</Badge>
									</td>
									<td className={tbl.cellSub}>{e.seminar_title}</td>
									<td className={styles.tdRight}>
										<RowActions>
											<RowAction
												title='Mở hội nghị'
												aria-label={`Mở hội nghị ${e.seminar_title}`}
												onClick={() => navigate(`/admin/seminars/${e.seminar_id}`)}
											>
												<UsersSvg />
											</RowAction>
											{perms.canCme && (
												<RowAction
													title='Thu hồi số CME'
													aria-label={`Thu hồi số CME ${e.cme_certificate_no} của ${e.full_name}`}
													danger
													disabled={revokingId !== null}
													onClick={() => handleRevoke(e.seminar_id, e.id, e.cme_seq)}
												>
													<XSvg />
												</RowAction>
											)}
										</RowActions>
									</td>
								</tr>
							))
						)}
					</tbody>
				</table>
				</div>

								<Pagination
					page={safePage}
					totalPages={totalPages}
					total={total}
					rowsPerPage={pageSize}
					onPageChange={setPage}
					onRowsPerPageChange={(n) => {
						setPageSize(n);
						setPage(1);
					}}
					itemLabel='lượt cấp'
				/>
			</div>

			{(reg?.revoked?.length ?? 0) > 0 && (
				<div className={styles.tableCard}>
					<div className={styles.tableHeader}>
						<div className={styles.tableHeaderLeft}>
							<span className={styles.tableTitle}>Số đã thu hồi</span>
							<span className={styles.tableCount}>
								{reg?.revoked?.length} số · không cấp lại
							</span>
						</div>
						{perms.canCme && deletableRevoked.length > 0 && (
							<div className={styles.tableControls}>
								<Button
									variant='danger'
									size='sm'
									icon={<TrashSvg />}
									loading={deletingRev}
									onClick={() => void handleDeleteRevoked(deletableRevoked)}
									title='Xoá hẳn các số đã thu hồi mà chưa trao giấy chứng nhận (chưa ký nhận)'
								>
									Xoá số chưa trao ({deletableRevoked.length})
								</Button>
							</div>
						)}
					</div>
					<div className={styles.tableWrap}>
						<table className={styles.table}>
							<thead>
								<tr>
									<th>SQĐ</th>
									<th>Họ và tên</th>
									<th>Đơn vị</th>
									<th>Vai trò</th>
									<th>Tín chỉ</th>
									<th>Ngày cấp</th>
									<th>Thu hồi lúc</th>
									<th>Người thu hồi</th>
									<th>Lý do</th>
									<th>Hội nghị</th>
									<th>Giấy chứng nhận</th>
									{perms.canCme && <th className={styles.tdRight}>Thao tác</th>}
								</tr>
							</thead>
							<tbody>
								{reg?.revoked?.map((r) => (
									<tr key={r.id}>
										<td className={styles.mono}>{r.cme_certificate_no}</td>
										<td>
											<span className={tbl.cellTitle}>{r.full_name || '—'}</span>
										</td>
										<td>{r.organization || <span className={styles.muted}>—</span>}</td>
										<td>
											{(r.participation_type &&
												PARTICIPATION_LABELS[
													r.participation_type as keyof typeof PARTICIPATION_LABELS
												]) || <span className={styles.muted}>—</span>}
										</td>
										<td>{r.cme_credits ?? <span className={styles.muted}>—</span>}</td>
										<td>{fmtDate(r.cme_issued_date) || <span className={styles.muted}>—</span>}</td>
										<td>{fmtDate(r.revoked_at)}</td>
										<td>{r.revoked_by_name || <span className={styles.muted}>—</span>}</td>
										<td>{r.reason || <span className={styles.muted}>—</span>}</td>
										<td className={styles.muted}>{r.seminar_title || 'Hội nghị đã xóa'}</td>
										<td>
											{r.cme_status === 'signed' ? (
												<Badge tone='green'>Đã trao</Badge>
											) : r.cme_status ? (
												<Badge tone='gray'>Chưa trao</Badge>
											) : (
												<span
													className={styles.muted}
													title='Thu hồi trước khi hệ thống ghi trạng thái ký nhận — vẫn xoá được'
												>
													Không rõ
												</span>
											)}
										</td>
										{perms.canCme && (
											<td className={styles.tdRight}>
												{r.deletable ? (
													<RowActions>
														<RowAction
															title='Xoá khỏi sổ (chưa trao giấy)'
															aria-label={`Xoá số ${r.cme_certificate_no} của ${r.full_name ?? ''} khỏi sổ`}
															danger
															disabled={deletingRev}
															onClick={() => void handleDeleteRevoked([r])}
														>
															<TrashSvg />
														</RowAction>
													</RowActions>
												) : (
													<span
														className={styles.muted}
														title='Đã trao giấy chứng nhận (đã ký nhận) — chỉ thu hồi, không xoá'
													>
														Chỉ thu hồi
													</span>
												)}
											</td>
										)}
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</div>
			)}

			<Modal
				open={revokeAllOpen}
				onClose={() => !revokeAllBusy && setRevokeAllOpen(false)}
				title='Thu hồi tất cả số CME'
				size='sm'
				closeOnBackdrop={!revokeAllBusy}
				bodyClassName={m.stack}
				footer={
					<>
						<Button
							variant='ghost'
							onClick={() => setRevokeAllOpen(false)}
							disabled={revokeAllBusy}
						>
							Hủy
						</Button>
						<Button
							variant='danger'
							onClick={handleRevokeAll}
							loading={revokeAllBusy}
							disabled={confirmText.trim() !== String(total)}
						>
							Thu hồi {total} lượt cấp
						</Button>
					</>
				}
			>
				<p className={m.deleteDesc}>
					Sẽ thu hồi số quyết định của{' '}
					<strong>
						toàn bộ {total} lượt cấp {SOURCE_LABELS[source].toLowerCase()}
					</strong>{' '}
					{search ? (
						<>
							đang khớp từ khóa “<strong>{search}</strong>”
						</>
					) : (
						<>trong năm {year}</>
					)}
					. Các số này chuyển sang mục “Số đã thu hồi”, không được cấp lại và <strong>không thể hoàn tác</strong>.
				</p>
				<div className={m.formGroup}>
					<label
						className={styles.formLabel}
						htmlFor={confirmId}
					>
						Nhập số <strong>{total}</strong> để xác nhận
					</label>
					<input
						id={confirmId}
						className={styles.seqInput}
						value={confirmText}
						onChange={(e) => setConfirmText(e.target.value.replace(/\D/g, ''))}
						disabled={revokeAllBusy}
						autoFocus
						inputMode='numeric'
					/>
				</div>
				{revokeAllBusy && (
					<p className={`${m.deleteDesc} ${styles.muted}`}>
						Đang thu hồi {revokeAllDone}/{total}…
					</p>
				)}
			</Modal>

		</AdminLayout>
	);
}

function Stat({ label, value }: { label: string; value: number | string }) {
	return (
		<div className={styles.statCard}>
			<div className={styles.statValue}>{value}</div>
			<div className={styles.statLabel}>{label}</div>
		</div>
	);
}
