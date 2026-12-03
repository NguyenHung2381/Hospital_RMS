import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CopySvg, PlusSvg } from '@/assets/icons';
import AdminLayout from '@/layouts/AdminLayout';
import { Can, ConfirmDeleteModal, Pagination, RowAction, Tabs, TableEmpty } from '@/shared/components';
import { ExcelActions, type ExcelColumn } from '@/shared/components/Excel';
import { FileViewerModal, type DocumentViewFile } from '@/shared/components/FileViewerModal';
import { SkeletonTable } from '@/shared/components/Loading';
import tbl from '@/shared/components/Table/Table.module.css';
import { RowActions, SearchInput } from '@/shared/components/Table/TableToolbar';
import { usePermission } from '@/shared/hooks/usePermission';
import { formatDateOr } from '@/shared/utils';
import { showToast } from '@/shared/utils/feedback';
import { formatDateVN } from '@/shared/utils/formatDate';
import {
	deleteCertificate,
	deleteDecision,
	getCertificates,
	getDecisions,
	uploadCertificateFile,
	uploadDecisionFile,
} from '../api/ethicsApi';
import { CertificateFormModal } from '../components/CertificateFormModal';
import { DecisionFormModal } from '../components/DecisionFormModal';
import { FileCell, type OpenFile } from '../components/EthicsFileParts';
import { useEthicsList } from '../hooks/useEthicsList';
import type { EthicsCertificate, EthicsDecision, EthicsListParams, EthicsListResponse } from '../types/ethics.type';
import styles from './EthicsCouncil.module.css';

type TabId = 'decisions' | 'certificates';
const TABS: { id: TabId; label: string }[] = [
	{ id: 'decisions', label: 'Quyết định Hội đồng' },
	{ id: 'certificates', label: 'Giấy chứng nhận' },
];

/** Lấy hết các trang theo bộ lọc hiện tại (API giới hạn 100 dòng / trang) — cho xuất Excel */
async function fetchAll<T>(
	fetcher: (p: EthicsListParams) => Promise<EthicsListResponse<T>>,
	filters: Omit<EthicsListParams, 'page' | 'limit'>,
) {
	const all: T[] = [];
	for (let page = 1; ; page++) {
		const res = await fetcher({ ...filters, page, limit: 100 });
		all.push(...res.data);
		if (all.length >= res.pagination.total || !res.data.length) return all;
	}
}

const DECISION_COLS: ExcelColumn<EthicsDecision & { stt: number }>[] = [
	{ header: 'STT', value: (x) => x.stt },
	{ header: 'Số quyết định', value: (x) => x.decision_no },
	{ header: 'Tên quyết định', value: (x) => x.title },
	{ header: 'Ngày cấp', value: (x) => formatDateVN(x.issue_date) },
	{ header: 'File đính kèm', value: (x) => x.file?.file_name ?? '' },
	{ header: 'Ghi chú', value: (x) => x.note },
];
const CERTIFICATE_COLS: ExcelColumn<EthicsCertificate & { stt: number }>[] = [
	{ header: 'STT', value: (x) => x.stt },
	{ header: 'Ngày họp hội đồng', value: (x) => formatDateVN(x.meeting_date) },
	{ header: 'Ngày biên bản', value: (x) => formatDateVN(x.minutes_date) },
	{ header: 'Tên biên bản', value: (x) => x.minutes_title },
	{ header: 'File đính kèm biên bản', value: (x) => x.minutes_file?.file_name ?? '' },
	{ header: 'Số giấy chứng nhận', value: (x) => x.certificate_no },
	{ header: 'Nội dung đề tài chứng nhận', value: (x) => x.topic_content },
	{ header: 'Mã đề tài', value: (x) => x.topic_id },
	{ header: 'File đính kèm chứng nhận', value: (x) => x.certificate_file?.file_name ?? '' },
	{ header: 'Ghi chú', value: (x) => x.note },
];
const withStt = <T,>(rows: T[]) => rows.map((r, i) => ({ ...r, stt: i + 1 }));

export default function EthicsCouncil() {
	const [params, setParams] = useSearchParams();
	const tab: TabId = params.get('tab') === 'certificates' ? 'certificates' : 'decisions';
	const { has } = usePermission();
	const canUpdate = has('ethics_council:update');
	const canDelete = has('ethics_council:delete');

	const decisions = useEthicsList(getDecisions, 'quyết định');
	const certificates = useEthicsList(getCertificates, 'giấy chứng nhận');

	const [viewer, setViewer] = useState<DocumentViewFile | null>(null);
	const openFile: OpenFile = (f) =>
		setViewer({ url: f.file_url, name: f.file_name, isWord: /\.docx$/i.test(f.file_name) });

	// undefined = đóng, null = thêm mới
	const [editDecision, setEditDecision] = useState<EthicsDecision | null | undefined>(undefined);
	const [editCertificate, setEditCertificate] = useState<{
		item: EthicsCertificate | null;
		copyFrom?: EthicsCertificate;
	} | null>(null);
	const [deleting, setDeleting] = useState<
		{ kind: 'decision'; item: EthicsDecision } | { kind: 'certificate'; item: EthicsCertificate } | null
	>(null);
	const [uploading, setUploading] = useState<string | null>(null);

	const quickUpload = async (key: string, run: () => Promise<unknown>, done: () => void) => {
		setUploading(key);
		try {
			await run();
			showToast('success', 'Đã tải lên file');
			done();
		} catch (err) {
			showToast('error', err instanceof Error ? err.message : 'Tải file thất bại');
		} finally {
			setUploading(null);
		}
	};

	const headerActions = (
		<div className={styles.headerActions}>
			{tab === 'decisions' ? (
				<ExcelActions
					key='decisions'
					fileName='quyet-dinh-hoi-dong-dao-duc'
					itemLabel='quyết định'
					columns={DECISION_COLS}
					getRows={async () => withStt(await fetchAll(getDecisions, decisions.filters))}
				/>
			) : (
				<ExcelActions
					key='certificates'
					fileName='giay-chung-nhan-hoi-dong-dao-duc'
					itemLabel='giấy chứng nhận'
					columns={CERTIFICATE_COLS}
					getRows={async () => withStt(await fetchAll(getCertificates, certificates.filters))}
				/>
			)}
			<Can permission='ethics_council:create'>
				<button
					type='button'
					className={styles.btnAddHeader}
					onClick={() => (tab === 'decisions' ? setEditDecision(null) : setEditCertificate({ item: null }))}
				>
					<PlusSvg /> {tab === 'decisions' ? 'Thêm quyết định' : 'Thêm giấy chứng nhận'}
				</button>
			</Can>
		</div>
	);

	const filterBar = (list: typeof decisions | typeof certificates, placeholder: string, yearLabel: string) => (
		<div className={styles.tableControls}>
			<SearchInput
				value={list.search}
				onChange={list.setSearch}
				placeholder={placeholder}
			/>
			<select
				className={styles.filterSelect}
				aria-label={yearLabel}
				value={list.year}
				onChange={(e) => list.setYear(e.target.value)}
			>
				<option value=''>Mọi năm</option>
				{list.years.map((y) => (
					<option
						key={y}
						value={y}
					>
						Năm {y}
					</option>
				))}
			</select>
			<select
				className={styles.filterSelect}
				aria-label='Lọc theo file đính kèm'
				value={list.file}
				onChange={(e) => list.setFile(e.target.value)}
			>
				<option value=''>Mọi tình trạng file</option>
				<option value='missing'>Còn thiếu file</option>
			</select>
		</div>
	);

	const pagination = (list: typeof decisions | typeof certificates, label: string) => (
		<Pagination
			page={list.page}
			totalPages={list.totalPages}
			total={list.total}
			rowsPerPage={list.pageSize}
			onPageChange={list.setPage}
			onRowsPerPageChange={list.setPageSize}
			itemLabel={label}
		/>
	);

	return (
		<AdminLayout
			pageTitle='Hội đồng Đạo đức'
			pageSubtitle='Theo dõi quyết định Hội đồng và giấy chứng nhận đạo đức trong nghiên cứu'
			breadcrumbs={[{ label: 'Nghiên cứu khoa học' }]}
			headerActions={headerActions}
		>
			<Tabs
				items={TABS.map((t) => ({
					id: t.id,
					label: t.label,
					badge: (t.id === 'decisions' ? decisions : certificates).total || undefined,
				}))}
				value={tab}
				onChange={(id) => setParams(id === 'decisions' ? {} : { tab: id }, { replace: true })}
				aria-label='Danh mục Hội đồng Đạo đức'
				idPrefix='ethics'
			>
				{tab === 'decisions' ? (
					<div className={styles.tableCard}>
						<div className={styles.tableHeader}>
							<div className={styles.tableHeaderLeft}>
								<span className={styles.tableTitle}>Danh mục Quyết định Hội đồng</span>
								<span className={styles.tableCount}>{decisions.total} quyết định</span>
							</div>
							{filterBar(decisions, 'Tìm số, tên quyết định...', 'Lọc theo năm cấp')}
						</div>
						<div className={styles.tableWrap}>
							<table className={styles.table}>
								<thead>
									<tr>
										<th className={`${styles.th} ${tbl.thIdx}`}>STT</th>
										<th className={styles.th}>Số quyết định</th>
										<th className={`${styles.th} ${styles.colTitle}`}>Tên quyết định</th>
										<th className={styles.th}>Ngày cấp</th>
										<th className={`${styles.th} ${styles.colFile}`}>File đính kèm</th>
										<th className={`${styles.th} ${styles.thRight}`}>Thao tác</th>
									</tr>
								</thead>
								<tbody>
									{decisions.isLoading ? (
										<SkeletonTable
											rows={Math.min(decisions.pageSize, 10)}
											cols={6}
										/>
									) : decisions.total === 0 ? (
										<TableEmpty
											colSpan={6}
											title={
												decisions.search || decisions.year || decisions.file
													? 'Không có quyết định phù hợp'
													: 'Chưa có quyết định nào'
											}
											desc={
												decisions.search || decisions.year || decisions.file
													? 'Thử đổi từ khóa hoặc bộ lọc'
													: 'Bấm "Thêm quyết định" để nhập quyết định đầu tiên'
											}
										/>
									) : (
										decisions.items.map((d, i) => (
											<tr
												key={d.id}
												className={styles.tr}
											>
												<td className={`${styles.td} ${tbl.tdIdx}`}>
													{(decisions.page - 1) * decisions.pageSize + i + 1}
												</td>
												<td className={styles.td}>
													<span className={styles.docNo}>{d.decision_no}</span>
												</td>
												<td className={styles.td}>
													<div className={tbl.cellTitle}>{d.title}</div>
													{d.note && <div className={tbl.cellSub}>{d.note}</div>}
												</td>
												<td className={`${styles.td} ${styles.nowrap}`}>{formatDateOr(d.issue_date)}</td>
												<td className={styles.td}>
													<FileCell
														file={d.file}
														label='file quyết định'
														onOpen={openFile}
														busy={uploading === d.id}
														onUpload={
															canUpdate
																? (f) => void quickUpload(d.id, () => uploadDecisionFile(d.id, f), decisions.refresh)
																: undefined
														}
													/>
												</td>
												<td className={`${styles.td} ${styles.tdActions}`}>
													<RowActions
														itemName={`quyết định ${d.decision_no}`}
														onEdit={canUpdate ? () => setEditDecision(d) : undefined}
														onDelete={canDelete ? () => setDeleting({ kind: 'decision', item: d }) : undefined}
													/>
												</td>
											</tr>
										))
									)}
								</tbody>
							</table>
						</div>
						{pagination(decisions, 'quyết định')}
					</div>
				) : (
					<div className={styles.tableCard}>
						<div className={styles.tableHeader}>
							<div className={styles.tableHeaderLeft}>
								<span className={styles.tableTitle}>Danh mục Giấy chứng nhận Hội đồng Đạo đức</span>
								<span className={styles.tableCount}>{certificates.total} giấy chứng nhận</span>
							</div>
							{filterBar(certificates, 'Tìm số giấy, biên bản, đề tài...', 'Lọc theo năm họp')}
						</div>
						<div className={styles.tableWrap}>
							<table className={`${styles.table} ${styles.certTable}`}>
								<thead>
									<tr>
										<th className={`${styles.th} ${tbl.thIdx}`}>STT</th>
										<th className={`${styles.th} ${styles.thDate}`}>Ngày họp hội đồng</th>
										<th className={`${styles.th} ${styles.thDate}`}>Ngày biên bản</th>
										<th className={`${styles.th} ${styles.colMinutes}`}>Tên biên bản</th>
										<th className={`${styles.th} ${styles.colFile}`}>File biên bản</th>
										<th className={`${styles.th} ${styles.thNo}`}>Số giấy chứng nhận</th>
										<th className={`${styles.th} ${styles.colTitle}`}>Nội dung đề tài chứng nhận</th>
										<th className={`${styles.th} ${styles.colFile}`}>File chứng nhận</th>
										<th className={`${styles.th} ${styles.thRight}`}>Thao tác</th>
									</tr>
								</thead>
								<tbody>
									{certificates.isLoading ? (
										<SkeletonTable
											rows={Math.min(certificates.pageSize, 10)}
											cols={9}
										/>
									) : certificates.total === 0 ? (
										<TableEmpty
											colSpan={9}
											title={
												certificates.search || certificates.year || certificates.file
													? 'Không có giấy chứng nhận phù hợp'
													: 'Chưa có giấy chứng nhận nào'
											}
											desc={
												certificates.search || certificates.year || certificates.file
													? 'Thử đổi từ khóa hoặc bộ lọc'
													: 'Bấm "Thêm giấy chứng nhận" để nhập giấy đầu tiên'
											}
										/>
									) : (
										certificates.items.map((c, i) => (
											<tr
												key={c.id}
												className={styles.tr}
											>
												<td className={`${styles.td} ${tbl.tdIdx}`}>
													{(certificates.page - 1) * certificates.pageSize + i + 1}
												</td>
												<td className={`${styles.td} ${styles.nowrap}`}>{formatDateOr(c.meeting_date)}</td>
												<td className={`${styles.td} ${styles.nowrap}`}>{formatDateOr(c.minutes_date)}</td>
												<td className={styles.td}>{c.minutes_title ?? <span className={tbl.cellSub}>—</span>}</td>
												<td className={styles.td}>
													<FileCell
														file={c.minutes_file}
														label='file biên bản'
														onOpen={openFile}
														busy={uploading === `${c.id}:minutes`}
														onUpload={
															canUpdate
																? (f) =>
																		void quickUpload(
																			`${c.id}:minutes`,
																			() => uploadCertificateFile(c.id, 'minutes', f),
																			certificates.refresh,
																		)
																: undefined
														}
													/>
												</td>
												<td className={styles.td}>
													{c.certificate_no ? (
														<span className={styles.docNo}>{c.certificate_no}</span>
													) : (
														<span className={tbl.cellSub}>Chưa có số</span>
													)}
												</td>
												<td className={styles.td}>
													<div className={styles.topicContent}>{c.topic_content}</div>
													{c.topic_id && <div className={tbl.cellSub}>Đề tài trên hệ thống: {c.topic_id}</div>}
												</td>
												<td className={styles.td}>
													<FileCell
														file={c.certificate_file}
														label='file giấy chứng nhận'
														onOpen={openFile}
														busy={uploading === `${c.id}:certificate`}
														onUpload={
															canUpdate
																? (f) =>
																		void quickUpload(
																			`${c.id}:certificate`,
																			() => uploadCertificateFile(c.id, 'certificate', f),
																			certificates.refresh,
																		)
																: undefined
														}
													/>
												</td>
												<td className={`${styles.td} ${styles.tdActions}`}>
													<RowActions
														itemName={c.certificate_no ? `giấy chứng nhận ${c.certificate_no}` : 'giấy chứng nhận'}
														onEdit={canUpdate ? () => setEditCertificate({ item: c }) : undefined}
														onDelete={canDelete ? () => setDeleting({ kind: 'certificate', item: c }) : undefined}
													>
														{has('ethics_council:create') && (
															<RowAction
																title='Thêm cùng buổi họp'
																aria-label='Thêm giấy chứng nhận khác của cùng buổi họp và biên bản này'
																onClick={() => setEditCertificate({ item: null, copyFrom: c })}
															>
																<CopySvg />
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
						{pagination(certificates, 'giấy chứng nhận')}
					</div>
				)}
			</Tabs>

			{editDecision !== undefined && (
				<DecisionFormModal
					decision={editDecision}
					onClose={() => setEditDecision(undefined)}
					onSaved={decisions.refresh}
					onOpenFile={openFile}
				/>
			)}
			{editCertificate && (
				<CertificateFormModal
					certificate={editCertificate.item}
					copyFrom={editCertificate.copyFrom}
					onClose={() => setEditCertificate(null)}
					onSaved={certificates.refresh}
					onOpenFile={openFile}
				/>
			)}
			{deleting && (
				<ConfirmDeleteModal
					title={deleting.kind === 'decision' ? 'Xóa quyết định' : 'Xóa giấy chứng nhận'}
					subtitle={
						deleting.kind === 'decision'
							? deleting.item.decision_no
							: (deleting.item.certificate_no ?? deleting.item.topic_content)
					}
					onClose={() => setDeleting(null)}
					onConfirm={async () => {
						try {
							if (deleting.kind === 'decision') {
								await deleteDecision(deleting.item.id);
								decisions.refresh();
							} else {
								await deleteCertificate(deleting.item.id);
								certificates.refresh();
							}
							showToast('success', 'Đã xóa');
							setDeleting(null);
						} catch (err) {
							showToast('error', err instanceof Error ? err.message : 'Xóa thất bại');
						}
					}}
				>
					{deleting.kind === 'decision' ? (
						<>
							Xóa quyết định <strong>{deleting.item.decision_no}</strong> cùng file đính kèm? Không hoàn tác được.
						</>
					) : (
						<>
							Xóa giấy chứng nhận <strong>{deleting.item.certificate_no ?? `“${deleting.item.topic_content}”`}</strong>{' '}
							cùng file biên bản và file chứng nhận? Không hoàn tác được.
						</>
					)}
				</ConfirmDeleteModal>
			)}
			{viewer && (
				<FileViewerModal
					file={viewer}
					onClose={() => setViewer(null)}
				/>
			)}
		</AdminLayout>
	);
}
