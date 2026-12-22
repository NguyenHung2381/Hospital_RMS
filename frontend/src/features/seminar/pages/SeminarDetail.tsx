import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
	BadgeSvg,
	BuildingSvg,
	ChevLSvg,
	ClipboardCheckSvg,
	ClockSvg,
	DownloadSvg,
	FileTextSvg,
	InfoSvg,
	ListSvg,
	PaperclipSvg,
	QrSvg,
	UsersSvg,
} from '@/assets/icons';
import AdminLayout from '../../../layouts/AdminLayout';
import { ConfirmDeleteModal, confirmDialog, ErrorState, ToolButton } from '@/shared/components';
import { InlineLoading } from '../../../shared/components/Loading';
import { cx } from '@/shared/utils/cx';
import { DepartmentStaffModal } from '../components/DepartmentStaffModal';
import { CertificateModal } from '../components/CertificateModal';
import { IssueCmeModal } from '../components/IssueCmeModal';
import { ParticipantFormModal } from '../components/ParticipantFormModal';
import { ParticipantImportModal } from '../components/ParticipantImportModal';
import { DeviceImportModal } from '../components/DeviceImportModal';
import { SeminarQrPresentation } from '../components/SeminarQrPresentation';
import { SeminarRegistrationQrModal } from '../components/SeminarRegistrationQrModal';
import { SeminarTicketQrModal } from '../components/SeminarTicketQrModal';
import { SeminarTestModal } from '../components/SeminarTestModal';
import { SeminarAgendaModal } from '../components/SeminarAgendaModal';
import { AgendaTab } from '../components/detail/AgendaTab';
import { CheckinTab } from '../components/detail/CheckinTab';
import { CmeTab } from '../components/detail/CmeTab';
import { DocumentsTab } from '../components/detail/DocumentsTab';
import { OverviewTab } from '../components/detail/OverviewTab';
import { ParticipantDrawer } from '../components/detail/ParticipantDrawer';
import { ParticipantsTab } from '../components/detail/ParticipantsTab';
import { TestTab } from '../components/detail/TestTab';
import { computeCounts, fullName, guestPending, seminarWhen } from '../components/detail/detailUtils';
import type { DetailActions, DetailTab } from '../components/detail/types';
import d$ from '../components/detail/Detail.module.css';
import { useSeminarDetail } from '../hooks/useSeminarDetail';
import { useSeminarPerms } from '../utils/perms';
import {
	isHospitalTraining,
	SCOPE_LABELS,
	type ParticipantForm,
	type SeminarParticipant,
	type SeminarTest,
} from '../types/seminar.type';
import { parseAgenda } from '../utils/agenda';
import {
	approveGuest,
	checkInParticipant,
	deleteSeminarTest,
	exportSeminarDetailExcel,
	markTestDone,
	unapproveGuest,
	undoCheckInParticipant,
	unmarkTestDone,
} from '../api/seminarApi';
import { fileSlug, saveBlob } from '@/shared/utils/saveBlob';
import { showToast } from '@/shared/utils/feedback';
import { useSeminarEventTypes } from '../hooks/useSeminarEventTypes';
import styles from './Seminar.module.css';
import { useFormConfig } from '@/shared/formConfig';

const TAB_KEYS: DetailTab[] = ['overview', 'participants', 'agenda', 'documents', 'checkin', 'test', 'cme'];

/**
 * Chi tiết hội nghị / hội thảo / tập huấn — chia tab (lưu ở ?tab=), bấm 1 người tham dự
 * mở drawer bên phải (lưu ở ?p=<id>) để reload vẫn giữ nguyên chỗ đang xem.
 */
export default function SeminarDetail() {
	// Trường tùy chỉnh người tham dự điền khi đăng ký công khai (Cấu hình form 'seminar_participant')
	const partCfg = useFormConfig('seminar_participant', 'public');
	const { id = '' } = useParams();
	const navigate = useNavigate();
	const { typeName } = useSeminarEventTypes();
	const d = useSeminarDetail(id);
	const perms = useSeminarPerms();
	// Tập huấn bệnh viện dùng chung trang này (/admin/hospital-trainings/:id)
	const { pathname } = useLocation();
	const ht = d.seminar ? isHospitalTraining(d.seminar) : pathname.startsWith('/admin/hospital-trainings');
	const listPath = ht ? '/admin/hospital-trainings' : '/admin/seminars';

	const [searchParams, setSearchParams] = useSearchParams();
	const setParam = useCallback(
		(key: string, value: string | null) =>
			setSearchParams(
				(prev) => {
					const next = new URLSearchParams(prev);
					if (value) next.set(key, value);
					else next.delete(key);
					return next;
				},
				{ replace: true },
			),
		[setSearchParams],
	);

	const [staffOpen, setStaffOpen] = useState(false);
	const [formModal, setFormModal] = useState<'add' | 'edit' | null>(null);
	const [editing, setEditing] = useState<SeminarParticipant | null>(null);
	// "Thêm & nhập tiếp": mở form mới, giữ nguồn + vai trò của người vừa thêm
	const [addNext, setAddNext] = useState<{ n: number; defaults?: Partial<ParticipantForm> }>({ n: 0 });
	const [deleting, setDeleting] = useState<SeminarParticipant | null>(null);
	const [issueReq, setIssueReq] = useState<{
		targets: SeminarParticipant[];
		notEligible: number;
	} | null>(null);
	const [cert, setCert] = useState<{ targets: SeminarParticipant[]; selectedCount: number } | null>(null);
	const [importOpen, setImportOpen] = useState(false);
	const [deviceImportOpen, setDeviceImportOpen] = useState(false);
	// ?qr=1: vừa tạo hội nghị → mở luôn QR đăng ký để tải về
	const [regQrOpen, setRegQrOpen] = useState(searchParams.get('qr') === '1');
	const [presentOpen, setPresentOpen] = useState(false);
	// Vé QR của người tự đăng ký — mở lại khi người tham dự mất vé (SeminarTicketQrModal)
	const [ticketOf, setTicketOf] = useState<(SeminarParticipant & { ticket_code: string }) | null>(null);
	// Form đề kiểm tra: { test: null } = thêm đề mới
	const [testEdit, setTestEdit] = useState<{ test: SeminarTest | null } | null>(null);
	const [agendaOpen, setAgendaOpen] = useState(false);
	const [exporting, setExporting] = useState(false);

	const sem = d.seminar;
	const agenda = useMemo(() => parseAgenda(sem?.agenda ?? null), [sem?.agenda]);
	const counts = useMemo(() => (sem ? computeCounts(sem, d.participants) : null), [sem, d.participants]);
	const hosted = sem?.scope === 'hosted';
	// Form thêm người tham dự: cán bộ đã có trong danh sách không chọn lại được
	const existingUserIds = useMemo(
		() => new Set(d.participants.flatMap((p) => (p.user_id ? [p.user_id] : []))),
		[d.participants],
	);

	// Tab hiện có theo loại sự kiện / quyền
	const tabs = useMemo(() => {
		if (!sem) return [];
		const list: { key: DetailTab; label: string; icon: ReactNode; count?: number; pending?: number }[] = [
			{ key: 'overview', label: 'Tổng quan', icon: <InfoSvg /> },
			{ key: 'participants', label: 'Người tham gia', icon: <UsersSvg />, count: d.participants.length },
			{ key: 'agenda', label: 'Chương trình', icon: <ListSvg />, count: agenda.length },
			{ key: 'documents', label: 'Văn bản', icon: <PaperclipSvg />, count: sem.documents?.length ?? 0 },
		];
		if (sem.scope === 'hosted') {
			// Khách (tự thêm khi làm bài qua QR chung) chờ duyệt — badge magenta để không bị bỏ sót
			const guests = d.participants.filter(guestPending).length;
			list.push({ key: 'checkin', label: 'Điểm danh', icon: <ClipboardCheckSvg />, pending: guests || undefined });
			list.push({ key: 'test', label: 'Bài kiểm tra', icon: <FileTextSvg /> });
		}
		if (sem.grants_cme || perms.canCme) list.push({ key: 'cme', label: 'CME', icon: <BadgeSvg /> });
		return list;
	}, [sem, d.participants, agenda.length, perms.canCme]);

	const rawTab = searchParams.get('tab') as DetailTab | null;
	const tab: DetailTab =
		rawTab && TAB_KEYS.includes(rawTab) && (!sem || tabs.some((t) => t.key === rawTab)) ? rawTab : 'overview';

	// Điện thoại: thanh tab cuộn ngang — đưa tab đang chọn vào khung nhìn
	const tabBarRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		tabBarRef.current
			?.querySelector<HTMLElement>('[aria-selected="true"]')
			?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	}, [tab, sem]);

	const openId = searchParams.get('p');
	const openParticipant = openId ? (d.participants.find((p) => p.id === openId) ?? null) : null;

	// Người đang mở trong drawer đã bị xóa (hoặc link cũ) → bỏ ?p
	useEffect(() => {
		if (openId && sem && !d.loadingData && !d.participants.some((p) => p.id === openId)) setParam('p', null);
	}, [openId, sem, d.loadingData, d.participants, setParam]);

	// 1 file gồm sheet Thông tin + Người tham dự + Chương trình (+ CME nội viện / ngoại viện nếu hội nghị cấp CME)
	const handleExport = async () => {
		if (!sem) return;
		setExporting(true);
		try {
			const blob = await exportSeminarDetailExcel(sem.id);
			saveBlob(blob, `hoi-nghi-${fileSlug(sem.title).slice(0, 60)}.xlsx`);
		} catch (e) {
			showToast('error', e instanceof Error ? e.message : 'Xuất Excel thất bại');
		} finally {
			setExporting(false);
		}
	};

	const closeRegQr = () => {
		setRegQrOpen(false);
		if (searchParams.has('qr')) setParam('qr', null);
	};

	const actions: DetailActions = {
		goTab: (t, todo) =>
			setSearchParams(
				(prev) => {
					const next = new URLSearchParams(prev);
					if (t === 'overview') next.delete('tab');
					else next.set('tab', t);
					if (todo) next.set('todo', todo);
					else next.delete('todo');
					return next;
				},
				{ replace: true },
			),
		openParticipant: (pid) => setParam('p', pid),
		addParticipant: () => {
			setEditing(null);
			setAddNext((a) => ({ n: a.n }));
			setFormModal('add');
		},
		editParticipant: (p) => {
			setEditing(p);
			setFormModal('edit');
		},
		deleteParticipant: setDeleting,
		showTicket: (p) => p.ticket_code && setTicketOf({ ...p, ticket_code: p.ticket_code }),
		issueCme: (targets, notEligible) => setIssueReq({ targets, notEligible }),
		markSigned: (ids) => void d.setStatus(ids, 'signed'),
		revokeCme: (p) => void d.revoke(p.id),
		openCertificates: (targets, selectedCount) => setCert({ targets, selectedCount }),
		openRegQr: () => setRegQrOpen(true),
		openTest: (test) => setTestEdit({ test }),
		deleteTest: (test) =>
			void confirmDialog({
				title: `Xóa đề "${test.title}"?`,
				message: 'Chỉ xóa được đề chưa có ai làm bài. Ảnh câu hỏi của đề cũng bị xóa.',
				tone: 'danger',
				confirmLabel: 'Xóa đề',
				onConfirm: async () => {
					if (!sem) return;
					await deleteSeminarTest(sem.id, test.id);
					showToast('success', `Đã xóa đề "${test.title}"`);
					d.refresh();
				},
			}),
		openAgenda: () => setAgendaOpen(true),
		openImport: () => setImportOpen(true),
		openDeviceImport: () => setDeviceImportOpen(true),
		openStaff: () => setStaffOpen(true),
		scanTickets: () => sem && navigate(`/admin/quet-ve/${sem.id}`),
		checkIn: async (p) => {
			if (!sem) return;
			try {
				const r = await checkInParticipant(sem.id, p.id);
				d.patchParticipants([p.id], {
					checked_in_at: r.checked_in_at,
					checkin_method: r.checkin_method as SeminarParticipant['checkin_method'],
				});
				d.refresh();
				if (r.already) showToast('info', `${fullName(p)} đã điểm danh trước đó`);
				else
					showToast('success', `Đã điểm danh ${fullName(p)}`, {
						label: 'Hoàn tác',
						key: 'seminar-mark',
						onClick: () => actions.undoCheckIn(p),
					});
			} catch (e) {
				showToast('error', e instanceof Error ? e.message : 'Điểm danh thất bại');
			}
		},
		undoCheckIn: (p) => {
			if (!sem) return;
			undoCheckInParticipant(sem.id, p.id)
				.then(() => {
					d.patchParticipants([p.id], { checked_in_at: null, checkin_method: null });
					showToast('success', `Đã huỷ điểm danh ${fullName(p)}`);
					d.refresh();
				})
				.catch((e) => showToast('error', e instanceof Error ? e.message : 'Huỷ điểm danh thất bại'));
		},
		approveGuest: async (p) => {
			if (!sem) return;
			try {
				const r = await approveGuest(sem.id, p.id);
				d.patchParticipants([p.id], { guest_approved_at: r.guest_approved_at });
				d.refresh();
				if (r.already) showToast('info', `${fullName(p)} đã được duyệt trước đó`);
				else
					showToast('success', `Đã duyệt ${fullName(p)}`, {
						label: 'Hoàn tác',
						key: 'seminar-mark',
						onClick: () => actions.unapproveGuest(p),
					});
			} catch (e) {
				showToast('error', e instanceof Error ? e.message : 'Duyệt thất bại');
			}
		},
		markTestDone: async (p) => {
			if (!sem) return;
			try {
				const r = await markTestDone(sem.id, p.id);
				d.patchParticipants([p.id], { test_done_at: r.test_done_at });
				d.refresh();
				if (r.already) showToast('info', `${fullName(p)} đã được tích làm bài trước đó`);
				else
					showToast('success', `Đã tích làm bài cho ${fullName(p)}`, {
						label: 'Hoàn tác',
						key: 'seminar-mark',
						onClick: () => actions.unmarkTestDone(p),
					});
			} catch (e) {
				showToast('error', e instanceof Error ? e.message : 'Tích làm bài thất bại');
			}
		},
		unmarkTestDone: (p) => {
			if (!sem) return;
			unmarkTestDone(sem.id, p.id)
				.then(() => {
					d.patchParticipants([p.id], { test_done_at: null });
					showToast('success', `Đã bỏ tích làm bài của ${fullName(p)}`);
					d.refresh();
				})
				.catch((e) => showToast('error', e instanceof Error ? e.message : 'Bỏ tích thất bại'));
		},
		unapproveGuest: (p) => {
			if (!sem) return;
			unapproveGuest(sem.id, p.id)
				.then(() => {
					d.patchParticipants([p.id], { guest_approved_at: null });
					showToast('success', `Đã bỏ duyệt ${fullName(p)}`);
					d.refresh();
				})
				.catch((e) => showToast('error', e instanceof Error ? e.message : 'Bỏ duyệt thất bại'));
		},
	};

	if (d.loadError && !sem) {
		return (
			<AdminLayout pageTitle={ht ? 'Chi tiết buổi tập huấn' : 'Chi tiết hội thảo'}>
				<button
					type='button'
					className={styles.backLink}
					onClick={() => navigate(listPath)}
				>
					<ChevLSvg /> Quay lại danh sách
				</button>
				<ErrorState
					desc={d.loadError}
					onRetry={d.refresh}
				/>
			</AdminLayout>
		);
	}

	if (d.notFound) {
		return (
			<AdminLayout pageTitle='Không tìm thấy'>
				<button
					type='button'
					className={styles.backLink}
					onClick={() => navigate(listPath)}
				>
					<ChevLSvg /> Quay lại danh sách
				</button>
				<div className={styles.emptyState}>
					<div className={styles.emptyTitle}>Sự kiện không tồn tại</div>
				</div>
			</AdminLayout>
		);
	}

	const tabProps = sem && counts ? { seminar: sem, participants: d.participants, counts, perms, actions, ht } : null;

	return (
		<AdminLayout
			pageTitle={sem?.title ?? (ht ? 'Chi tiết buổi tập huấn' : 'Chi tiết hội thảo')}
			pageSubtitle={sem ? (ht ? 'Tập huấn bệnh viện' : SCOPE_LABELS[sem.scope]) : ''}
			headerActions={
				sem &&
				(perms.canExport || (hosted && perms.canUpdate)) && (
					<>
						{perms.canExport && (
							<ToolButton
								label='Xuất Excel'
								hint={`Một file gồm thông tin, người tham dự, chương trình${sem.grants_cme ? ' và danh sách CME nội viện / ngoại viện' : ''}`}
								icon={<DownloadSvg />}
								loading={exporting}
								onClick={() => void handleExport()}
							/>
						)}
						{hosted && perms.canUpdate && (
							<button
								type='button'
								className={styles.btnGhost}
								onClick={() => setRegQrOpen(true)}
							>
								<QrSvg /> Mã QR đăng ký
							</button>
						)}
					</>
				)
			}
		>
			{/* ── Quay lại + thời gian, địa điểm, loại sự kiện: một dòng ── */}
			<div className={d$.eventMeta}>
				<button
					type='button'
					className={styles.backLink}
					onClick={() => navigate(listPath)}
				>
					<ChevLSvg /> {ht ? 'Danh sách tập huấn' : 'Danh sách hội thảo'}
				</button>
				{sem && (
					<>
						<span className={styles.metaItem}>
							<ClockSvg /> {seminarWhen(sem) || 'Chưa có thời gian'}
						</span>
						{sem.location && (
							<span className={styles.metaItem}>
								<BuildingSvg /> {sem.location}
							</span>
						)}
						<div className={styles.chips}>
							<span className={cx(styles.chip, d$.eventType)}>{typeName(sem.event_type)}</span>
							{/* Đã có ngày thì năm là thừa */}
							{sem.event_year && !sem.start_date && <span className={cx(styles.chip, d$.eventType)}>Năm {sem.event_year}</span>}
							{sem.grants_cme && (
								<span className={`${styles.chip} ${styles.chipGreen}`}>
									Cấp CME{sem.cme_default_credits ? ` · ${sem.cme_default_credits} tín chỉ` : ''}
								</span>
							)}
						</div>
					</>
				)}
			</div>

			{!sem || !tabProps ? (
				<InlineLoading />
			) : (
				<>
					{/* ── Thanh tab ── */}
					<div
						ref={tabBarRef}
						className={d$.tabBar}
						role='tablist'
						aria-label='Nội dung sự kiện'
					>
						{tabs.map((t) => (
							<button
								key={t.key}
								type='button'
								role='tab'
								id={`sem-tab-${t.key}`}
								aria-selected={tab === t.key}
								aria-controls='sem-tabpanel'
								className={cx(d$.tabBtn, tab === t.key && d$.tabActive)}
								onClick={() => actions.goTab(t.key)}
							>
								{t.icon}
								{t.label}
								{!!t.count && <span className={d$.tabCount}>{t.count}</span>}
								{t.pending != null && (
									<span
										className={cx(d$.tabCount, d$.tabCountPending)}
										title={`${t.pending} khách chờ duyệt`}
										aria-label={`${t.pending} khách chờ duyệt`}
									>
										{t.pending}
									</span>
								)}
							</button>
						))}
					</div>

					<div
						id='sem-tabpanel'
						role='tabpanel'
						aria-labelledby={`sem-tab-${tab}`}
					>
						{tab === 'overview' && <OverviewTab {...tabProps} />}
						{tab === 'participants' && (
							<ParticipantsTab
								{...tabProps}
								openId={openId}
								onRefresh={d.refresh}
								onBulkDelete={d.removeMany}
								busy={d.loading}
							/>
						)}
						{tab === 'agenda' && (
							<AgendaTab
								agenda={agenda}
								perms={perms}
								actions={actions}
							/>
						)}
						{tab === 'documents' && (
							<DocumentsTab
								seminar={sem}
								perms={perms}
								onRefresh={d.refresh}
							/>
						)}
						{tab === 'checkin' && <CheckinTab {...tabProps} />}
						{tab === 'test' && <TestTab {...tabProps} />}
						{tab === 'cme' && <CmeTab {...tabProps} />}
					</div>

					<ParticipantDrawer
						seminar={sem}
						participant={openParticipant}
						perms={perms}
						actions={actions}
						partCfg={partCfg}
						busy={d.loading}
						onClose={() => setParam('p', null)}
					/>
				</>
			)}

			{staffOpen && sem && (
				<DepartmentStaffModal
					seminarId={sem.id}
					onClose={() => setStaffOpen(false)}
					onDone={d.refresh}
				/>
			)}

			{formModal && (
				<ParticipantFormModal
					key={addNext.n}
					mode={formModal}
					defaults={addNext.defaults}
					participant={editing}
					existingUserIds={existingUserIds}
					loading={d.loading}
					onClose={() => {
						setFormModal(null);
						setEditing(null);
					}}
					onSave={async (form, addAnother) => {
						const ok = editing ? await d.editOne(editing.id, form) : await d.addOne(form);
						if (ok && addAnother) {
							const { source, participation_type } = form;
							setAddNext((a) => ({ n: a.n + 1, defaults: { source, participation_type } }));
						} else if (ok) {
							setFormModal(null);
							setEditing(null);
						}
					}}
				/>
			)}

			{deleting && (
				<ConfirmDeleteModal
					title='Xóa người tham dự'
					subtitle={fullName(deleting)}
					loading={d.loading}
					onClose={() => setDeleting(null)}
					onConfirm={async () => {
						await d.removeOne(deleting.id);
						setDeleting(null);
					}}
					warning={deleting.cme_seq != null ? 'Người này đã được cấp số CME — số sẽ bị bỏ trống, không tự dồn.' : undefined}
				>
					Xóa người này khỏi danh sách tham dự? Thông tin điểm danh và bài kiểm tra của họ cũng bị xóa.
				</ConfirmDeleteModal>
			)}

			{ticketOf && sem && (
				<SeminarTicketQrModal
					seminar={sem}
					participant={ticketOf}
					onClose={() => setTicketOf(null)}
				/>
			)}
			{regQrOpen && sem && (
				<SeminarRegistrationQrModal
					seminar={sem}
					onClose={closeRegQr}
					onPresent={() => {
						closeRegQr();
						setPresentOpen(true);
					}}
				/>
			)}

			{presentOpen && sem && (
				<SeminarQrPresentation
					seminar={sem}
					onClose={() => setPresentOpen(false)}
				/>
			)}

			{testEdit && sem && (
				<SeminarTestModal
					seminar={sem}
					test={testEdit.test}
					onClose={() => setTestEdit(null)}
					onSaved={d.refresh}
				/>
			)}

			{agendaOpen && sem && (
				<SeminarAgendaModal
					seminar={sem}
					onClose={() => setAgendaOpen(false)}
					onSaved={d.refresh}
				/>
			)}

			{deviceImportOpen && sem && (
				<DeviceImportModal
					seminarId={sem.id}
					onClose={() => setDeviceImportOpen(false)}
					onDone={() => d.refresh()}
				/>
			)}

			{importOpen && sem && (
				<ParticipantImportModal
					seminarId={sem.id}
					grantsCme={sem.grants_cme}
					eventYear={sem.event_year}
					defaultCredits={sem.cme_default_credits}
					onClose={() => setImportOpen(false)}
					onDone={() => d.refresh()}
				/>
			)}

			{cert && sem && (
				<CertificateModal
					seminarId={sem.id}
					seminarTitle={sem.title}
					startDate={sem.start_date}
					endDate={sem.end_date}
					numbered={cert.targets}
					selectedCount={cert.selectedCount}
					onClose={() => setCert(null)}
				/>
			)}

			{issueReq && sem && (
				<IssueCmeModal
					targets={issueReq.targets}
					notEligible={issueReq.notEligible}
					defaultYear={sem.event_year}
					eventEndDate={sem.end_date ?? sem.start_date}
					loading={d.loading}
					onClose={() => setIssueReq(null)}
					onConfirm={async (year) => {
						const ok = await d.issue(
							issueReq.targets.map((p) => p.id),
							year,
						);
						if (ok) setIssueReq(null);
					}}
				/>
			)}
		</AdminLayout>
	);
}
