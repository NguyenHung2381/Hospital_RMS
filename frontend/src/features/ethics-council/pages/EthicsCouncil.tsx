import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CopySvg, PlusSvg } from '@/assets/icons';
import AdminLayout from '@/layouts/AdminLayout';
import { Can, ConfirmDeleteModal, RowAction, Tabs } from '@/shared/components';
import { ExcelActions, type ExcelColumn } from '@/shared/components/Excel';
import { FileViewerModal, type DocumentViewFile } from '@/shared/components/FileViewerModal';
import tbl from '@/shared/components/Table/Table.module.css';
import { RowActions } from '@/shared/components/Table/TableToolbar';
import { usePermission } from '@/shared/hooks/usePermission';
import { formatDateOr } from '@/shared/utils';
import { showToast } from '@/shared/utils/feedback';
import { formatDateVN } from '@/shared/utils/formatDate';
import {
	decisionApi,
	deleteCertificate,
	getCertificates,
	invitationApi,
	procedureApi,
	uploadCertificateFile,
} from '../api/ethicsApi';
import { CertificateFormModal } from '../components/CertificateFormModal';
import { DecisionFormModal } from '../components/DecisionFormModal';
import { FileCell, type OpenFile } from '../components/EthicsFileParts';
import { EthicsListCard } from '../components/EthicsListCard';
import { InvitationFormModal } from '../components/InvitationFormModal';
import { ProcedureFormModal } from '../components/ProcedureFormModal';
import { useEthicsList } from '../hooks/useEthicsList';
import type {
	CertificateFileKind,
	EthicsCertificate,
	EthicsDecision,
	EthicsInvitation,
	EthicsListParams,
	EthicsListResponse,
	EthicsProcedure,
} from '../types/ethics.type';
import styles from './EthicsCouncil.module.css';

type TabId = 'decisions' | 'procedures' | 'invitations' | 'certificates';
// Theo trình tự công việc: thành lập HĐ → quy trình làm việc → mời họp → cấp giấy chứng nhận
const TABS: { id: TabId; label: string; add: string }[] = [
	{ id: 'decisions', label: 'Quyết định Hội đồng', add: 'Thêm quyết định' },
	{ id: 'procedures', label: 'Quy trình', add: 'Thêm quy trình' },
	{ id: 'invitations', label: 'Thư mời họp', add: 'Thêm thư mời' },
	{ id: 'certificates', label: 'Giấy chứng nhận', add: 'Thêm giấy chứng nhận' },
];
const isTab = (v: string | null): v is TabId => TABS.some((t) => t.id === v);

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

/** "08:30 · 05/03/2026" / "05/03/2026" */
const meetingTimeText = (x: EthicsInvitation) =>
	[x.meeting_time, formatDateVN(x.meeting_date)].filter(Boolean).join(' · ');

type Row<T> = T & { stt: number };
const DECISION_COLS: ExcelColumn<Row<EthicsDecision>>[] = [
	{ header: 'STT', value: (x) => x.stt },
	{ header: 'Số quyết định', value: (x) => x.decision_no },
	{ header: 'Tên quyết định', value: (x) => x.title },
	{ header: 'Ngày cấp', value: (x) => formatDateVN(x.issue_date) },
	{ header: 'File đính kèm', value: (x) => x.file?.file_name ?? '' },
	{ header: 'Ghi chú', value: (x) => x.note },
];
const PROCEDURE_COLS: ExcelColumn<Row<EthicsProcedure>>[] = [
	{ header: 'STT', value: (x) => x.stt },
	{ header: 'Mã số quy trình', value: (x) => x.code },
	{ header: 'Tên quy trình', value: (x) => x.title },
	{ header: 'Số phiên bản', value: (x) => x.version },
	{ header: 'Ngày ban hành', value: (x) => formatDateVN(x.issue_date) },
	{ header: 'File quy trình', value: (x) => x.file?.file_name ?? '' },
	{ header: 'Ghi chú', value: (x) => x.note },
];
const INVITATION_COLS: ExcelColumn<Row<EthicsInvitation>>[] = [
	{ header: 'STT', value: (x) => x.stt },
	{ header: 'Thời gian họp', value: meetingTimeText },
	{ header: 'Số thư mời', value: (x) => x.invitation_no },
	{ header: 'Nội dung họp', value: (x) => x.content },
	{ header: 'Địa điểm họp', value: (x) => x.location },
	{ header: 'File thư mời', value: (x) => x.file?.file_name ?? '' },
	{ header: 'Ghi chú', value: (x) => x.note },
];
const CERTIFICATE_COLS: ExcelColumn<Row<EthicsCertificate>>[] = [
	{ header: 'STT', value: (x) => x.stt },
	{ header: 'Ngày họp hội đồng', value: (x) => formatDateVN(x.meeting_date) },
	{ header: 'Mã đề tài', value: (x) => x.topic_code },
	{ header: 'Tên biên bản', value: (x) => x.minutes_title },
	{ header: 'File đính kèm biên bản', value: (x) => x.minutes_file?.file_name ?? '' },
	{ header: 'Số giấy chứng nhận', value: (x) => x.certificate_no },
	{ header: 'Nội dung đề tài chứng nhận', value: (x) => x.topic_content },
	{ header: 'File đính kèm chứng nhận', value: (x) => x.certificate_file?.file_name ?? '' },
	{ header: 'File hồ sơ nghiên cứu', value: (x) => x.research_file?.file_name ?? '' },
	{ header: 'Ghi chú', value: (x) => x.note },
];
const withStt = <T,>(rows: T[]) => rows.map((r, i) => ({ ...r, stt: i + 1 }));

const dash = <span className={tbl.cellSub}>—</span>;

interface Deleting {
	title: string;
	subtitle: string;
	message: ReactNode;
	run: () => Promise<unknown>;
	refresh: () => void;
}

export default function EthicsCouncil() {
	const [params, setParams] = useSearchParams();
	const rawTab = params.get('tab');
	const tab: TabId = isTab(rawTab) ? rawTab : 'decisions';
	const { has } = usePermission();
	const canCreate = has('ethics_council:create');
	const canUpdate = has('ethics_council:update');
	const canDelete = has('ethics_council:delete');

	const decisions = useEthicsList(decisionApi.list, 'quyết định');
	const procedures = useEthicsList(procedureApi.list, 'quy trình');
	const invitations = useEthicsList(invitationApi.list, 'thư mời họp');
	const certificates = useEthicsList(getCertificates, 'giấy chứng nhận');
	const totals: Record<TabId, number> = {
		decisions: decisions.total,
		procedures: procedures.total,
		invitations: invitations.total,
		certificates: certificates.total,
	};

	const [viewer, setViewer] = useState<DocumentViewFile | null>(null);
	const openFile: OpenFile = (f) =>
		setViewer({ url: f.file_url, name: f.file_name, isWord: /\.docx$/i.test(f.file_name) });

	// undefined = đóng, null = thêm mới
	const [editDecision, setEditDecision] = useState<EthicsDecision | null | undefined>(undefined);
	const [editInvitation, setEditInvitation] = useState<EthicsInvitation | null | undefined>(undefined);
	const [editProcedure, setEditProcedure] = useState<{
		item: EthicsProcedure | null;
		copyFrom?: EthicsProcedure;
	} | null>(null);
	const [editCertificate, setEditCertificate] = useState<{
		item: EthicsCertificate | null;
		copyFrom?: EthicsCertificate;
	} | null>(null);
	const [deleting, setDeleting] = useState<Deleting | null>(null);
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

	/** Ô file của danh mục 1 file (quyết định / quy trình / thư mời) */
	const singleFileCell = (
		item: { id: string; file: EthicsDecision['file'] },
		label: string,
		upload: (id: string, f: File) => Promise<unknown>,
		refresh: () => void,
	) => (
		<td className={styles.td}>
			<FileCell
				file={item.file}
				label={label}
				onOpen={openFile}
				busy={uploading === item.id}
				onUpload={canUpdate ? (f) => void quickUpload(item.id, () => upload(item.id, f), refresh) : undefined}
			/>
		</td>
	);

	const certFileCell = (c: EthicsCertificate, kind: CertificateFileKind, label: string) => {
		const key = `${c.id}:${kind}`;
		const file = kind === 'minutes' ? c.minutes_file : kind === 'certificate' ? c.certificate_file : c.research_file;
		return (
			<td className={styles.td}>
				<FileCell
					file={file}
					label={label}
					onOpen={openFile}
					busy={uploading === key}
					onUpload={
						canUpdate
							? (f) => void quickUpload(key, () => uploadCertificateFile(c.id, kind, f), certificates.refresh)
							: undefined
					}
				/>
			</td>
		);
	};

	const openAdd = () => {
		if (tab === 'decisions') setEditDecision(null);
		else if (tab === 'procedures') setEditProcedure({ item: null });
		else if (tab === 'invitations') setEditInvitation(null);
		else setEditCertificate({ item: null });
	};

	const excel = {
		decisions: (
			<ExcelActions
				key='decisions'
				fileName='quyet-dinh-hoi-dong-dao-duc'
				itemLabel='quyết định'
				columns={DECISION_COLS}
				getRows={async () => withStt(await fetchAll(decisionApi.list, decisions.filters))}
			/>
		),
		procedures: (
			<ExcelActions
				key='procedures'
				fileName='quy-trinh-hoi-dong-dao-duc'
				itemLabel='quy trình'
				columns={PROCEDURE_COLS}
				getRows={async () => withStt(await fetchAll(procedureApi.list, procedures.filters))}
			/>
		),
		invitations: (
			<ExcelActions
				key='invitations'
				fileName='thu-moi-hop-hoi-dong-dao-duc'
				itemLabel='thư mời họp'
				columns={INVITATION_COLS}
				getRows={async () => withStt(await fetchAll(invitationApi.list, invitations.filters))}
			/>
		),
		certificates: (
			<ExcelActions
				key='certificates'
				fileName='giay-chung-nhan-hoi-dong-dao-duc'
				itemLabel='giấy chứng nhận'
				columns={CERTIFICATE_COLS}
				getRows={async () => withStt(await fetchAll(getCertificates, certificates.filters))}
			/>
		),
	} satisfies Record<TabId, ReactNode>;

	const headerActions = (
		<div className={styles.headerActions}>
			{excel[tab]}
			<Can permission='ethics_council:create'>
				<button
					type='button'
					className={styles.btnAddHeader}
					onClick={openAdd}
				>
					<PlusSvg /> {TABS.find((t) => t.id === tab)?.add}
				</button>
			</Can>
		</div>
	);

	return (
		<AdminLayout
			pageTitle='Hội đồng Đạo đức'
			pageSubtitle='Theo dõi quyết định, quy trình, thư mời họp và giấy chứng nhận đạo đức trong nghiên cứu'
			breadcrumbs={[{ label: 'Nghiên cứu khoa học' }]}
			headerActions={headerActions}
		>
			<Tabs
				items={TABS.map((t) => ({ id: t.id, label: t.label, badge: totals[t.id] || undefined }))}
				value={tab}
				onChange={(id) => setParams(id === 'decisions' ? {} : { tab: id }, { replace: true })}
				aria-label='Danh mục Hội đồng Đạo đức'
				idPrefix='ethics'
			>
				{tab === 'decisions' && (
					<EthicsListCard
						list={decisions}
						title='Danh mục Quyết định Hội đồng'
						itemLabel='quyết định'
						addLabel='Thêm quyết định'
						searchPlaceholder='Tìm số, tên quyết định...'
						yearLabel='Lọc theo năm cấp'
						columns={[
							{ label: 'Số quyết định' },
							{ label: 'Tên quyết định', className: styles.colTitle },
							{ label: 'Ngày cấp' },
							{ label: 'File đính kèm', className: styles.colFile },
						]}
						renderCells={(d) => (
							<>
								<td className={styles.td}>
									<span className={styles.docNo}>{d.decision_no}</span>
								</td>
								<td className={styles.td}>
									<div className={tbl.cellTitle}>{d.title}</div>
									{d.note && <div className={tbl.cellSub}>{d.note}</div>}
								</td>
								<td className={`${styles.td} ${styles.nowrap}`}>{formatDateOr(d.issue_date)}</td>
								{singleFileCell(d, 'file quyết định', decisionApi.uploadFile, decisions.refresh)}
								<td className={`${styles.td} ${styles.tdActions}`}>
									<RowActions
										itemName={`quyết định ${d.decision_no}`}
										onEdit={canUpdate ? () => setEditDecision(d) : undefined}
										onDelete={
											canDelete
												? () =>
														setDeleting({
															title: 'Xóa quyết định',
															subtitle: d.decision_no,
															message: (
																<>
																	Xóa quyết định <strong>{d.decision_no}</strong> cùng file đính kèm? Không hoàn tác
																	được.
																</>
															),
															run: () => decisionApi.remove(d.id),
															refresh: decisions.refresh,
														})
												: undefined
										}
									/>
								</td>
							</>
						)}
					/>
				)}

				{tab === 'procedures' && (
					<EthicsListCard
						list={procedures}
						title='Quy trình Hội đồng Đạo đức'
						itemLabel='quy trình'
						addLabel='Thêm quy trình'
						searchPlaceholder='Tìm mã, tên quy trình...'
						yearLabel='Lọc theo năm ban hành'
						columns={[
							{ label: 'Mã số quy trình' },
							{ label: 'Tên quy trình', className: styles.colTitle },
							{ label: 'Phiên bản' },
							{ label: 'Ngày ban hành' },
							{ label: 'File quy trình', className: styles.colFile },
						]}
						renderCells={(p) => (
							<>
								<td className={styles.td}>
									<span className={styles.docNo}>{p.code}</span>
								</td>
								<td className={styles.td}>
									<div className={tbl.cellTitle}>{p.title}</div>
									{p.note && <div className={tbl.cellSub}>{p.note}</div>}
								</td>
								<td className={`${styles.td} ${styles.nowrap}`}>{p.version ?? dash}</td>
								<td className={`${styles.td} ${styles.nowrap}`}>{formatDateOr(p.issue_date)}</td>
								{singleFileCell(p, 'file quy trình', procedureApi.uploadFile, procedures.refresh)}
								<td className={`${styles.td} ${styles.tdActions}`}>
									<RowActions
										itemName={`quy trình ${p.code}`}
										onEdit={canUpdate ? () => setEditProcedure({ item: p }) : undefined}
										onDelete={
											canDelete
												? () =>
														setDeleting({
															title: 'Xóa quy trình',
															subtitle: p.version ? `${p.code} · phiên bản ${p.version}` : p.code,
															message: (
																<>
																	Xóa quy trình <strong>{p.code}</strong>
																	{p.version ? ` phiên bản ${p.version}` : ''} cùng file đính kèm? Không hoàn tác được.
																</>
															),
															run: () => procedureApi.remove(p.id),
															refresh: procedures.refresh,
														})
												: undefined
										}
									>
										{canCreate && (
											<RowAction
												title='Thêm phiên bản mới'
												aria-label={`Thêm phiên bản mới của quy trình ${p.code}`}
												onClick={() => setEditProcedure({ item: null, copyFrom: p })}
											>
												<CopySvg />
											</RowAction>
										)}
									</RowActions>
								</td>
							</>
						)}
					/>
				)}

				{tab === 'invitations' && (
					<EthicsListCard
						list={invitations}
						title='Thư mời họp Hội đồng'
						itemLabel='thư mời họp'
						addLabel='Thêm thư mời'
						searchPlaceholder='Tìm số thư mời, nội dung, địa điểm...'
						yearLabel='Lọc theo năm họp'
						columns={[
							{ label: 'Thời gian họp' },
							{ label: 'Số thư mời' },
							{ label: 'Nội dung họp', className: styles.colTitle },
							{ label: 'Địa điểm họp', className: styles.colMinutes },
							{ label: 'File thư mời', className: styles.colFile },
						]}
						renderCells={(x) => (
							<>
								<td className={`${styles.td} ${styles.nowrap}`}>
									<div>{formatDateOr(x.meeting_date)}</div>
									{x.meeting_time && <div className={tbl.cellSub}>{x.meeting_time}</div>}
								</td>
								<td className={styles.td}>
									{x.invitation_no ? (
										<span className={styles.docNo}>{x.invitation_no}</span>
									) : (
										<span className={tbl.cellSub}>Chưa có số</span>
									)}
								</td>
								<td className={styles.td}>
									<div className={styles.topicContent}>{x.content}</div>
									{x.note && <div className={tbl.cellSub}>{x.note}</div>}
								</td>
								<td className={styles.td}>{x.location ?? dash}</td>
								{singleFileCell(x, 'file thư mời', invitationApi.uploadFile, invitations.refresh)}
								<td className={`${styles.td} ${styles.tdActions}`}>
									<RowActions
										itemName={x.invitation_no ? `thư mời ${x.invitation_no}` : 'thư mời họp'}
										onEdit={canUpdate ? () => setEditInvitation(x) : undefined}
										onDelete={
											canDelete
												? () =>
														setDeleting({
															title: 'Xóa thư mời họp',
															subtitle: x.invitation_no ?? meetingTimeText(x),
															message: (
																<>
																	Xóa thư mời họp <strong>{x.invitation_no ?? meetingTimeText(x)}</strong> cùng file
																	đính kèm? Không hoàn tác được.
																</>
															),
															run: () => invitationApi.remove(x.id),
															refresh: invitations.refresh,
														})
												: undefined
										}
									/>
								</td>
							</>
						)}
					/>
				)}

				{tab === 'certificates' && (
					<EthicsListCard
						list={certificates}
						title='Danh mục Giấy chứng nhận Hội đồng Đạo đức'
						itemLabel='giấy chứng nhận'
						addLabel='Thêm giấy chứng nhận'
						searchPlaceholder='Tìm số giấy, mã đề tài, biên bản...'
						yearLabel='Lọc theo năm họp'
						tableClassName={styles.certTable}
						columns={[
							{ label: 'Ngày họp hội đồng', className: styles.thDate },
							{ label: 'Mã đề tài', className: styles.thCode },
							{ label: 'Tên biên bản', className: styles.colMinutes },
							{ label: 'File biên bản', className: styles.colFile },
							{ label: 'Số giấy chứng nhận', className: styles.thNo },
							{ label: 'Nội dung đề tài chứng nhận', className: styles.colTitle },
							{ label: 'File chứng nhận', className: styles.colFile },
							{ label: 'Hồ sơ nghiên cứu', className: styles.colFile },
						]}
						renderCells={(c) => (
							<>
								<td className={`${styles.td} ${styles.nowrap}`}>{formatDateOr(c.meeting_date)}</td>
								<td className={styles.td}>
									{c.topic_code ? <span className={styles.docNo}>{c.topic_code}</span> : dash}
								</td>
								<td className={styles.td}>{c.minutes_title ?? dash}</td>
								{certFileCell(c, 'minutes', 'file biên bản')}
								<td className={styles.td}>
									{c.certificate_no ? (
										<span className={styles.docNo}>{c.certificate_no}</span>
									) : (
										<span className={tbl.cellSub}>Chưa có số</span>
									)}
								</td>
								<td className={styles.td}>
									<div className={styles.topicContent}>{c.topic_content}</div>
									{c.topic_id && (
										<div className={tbl.cellSub}>
											{c.topic_id === c.topic_code
												? 'Đã liên kết đề tài trên hệ thống'
												: `Liên kết đề tài trên hệ thống: ${c.topic_id}`}
										</div>
									)}
								</td>
								{certFileCell(c, 'certificate', 'file giấy chứng nhận')}
								{certFileCell(c, 'research', 'file hồ sơ nghiên cứu')}
								<td className={`${styles.td} ${styles.tdActions}`}>
									<RowActions
										itemName={c.certificate_no ? `giấy chứng nhận ${c.certificate_no}` : 'giấy chứng nhận'}
										onEdit={canUpdate ? () => setEditCertificate({ item: c }) : undefined}
										onDelete={
											canDelete
												? () =>
														setDeleting({
															title: 'Xóa giấy chứng nhận',
															subtitle: c.certificate_no ?? c.topic_content,
															message: (
																<>
																	Xóa giấy chứng nhận <strong>{c.certificate_no ?? `“${c.topic_content}”`}</strong> cùng
																	file biên bản, file chứng nhận và hồ sơ nghiên cứu? Không hoàn tác được.
																</>
															),
															run: () => deleteCertificate(c.id),
															refresh: certificates.refresh,
														})
												: undefined
										}
									>
										{canCreate && (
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
							</>
						)}
					/>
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
			{editProcedure && (
				<ProcedureFormModal
					procedure={editProcedure.item}
					copyFrom={editProcedure.copyFrom}
					onClose={() => setEditProcedure(null)}
					onSaved={procedures.refresh}
					onOpenFile={openFile}
				/>
			)}
			{editInvitation !== undefined && (
				<InvitationFormModal
					invitation={editInvitation}
					onClose={() => setEditInvitation(undefined)}
					onSaved={invitations.refresh}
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
					title={deleting.title}
					subtitle={deleting.subtitle}
					onClose={() => setDeleting(null)}
					onConfirm={async () => {
						try {
							await deleting.run();
							deleting.refresh();
							showToast('success', 'Đã xóa');
							setDeleting(null);
						} catch (err) {
							showToast('error', err instanceof Error ? err.message : 'Xóa thất bại');
						}
					}}
				>
					{deleting.message}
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
