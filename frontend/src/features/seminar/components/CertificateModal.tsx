import { useEffect, useState, type ReactNode } from 'react';
import {
	CheckSvg,
	EyeSvg,
	FilePdfSvg,
	InfoSvg,
	LayersSvg,
	RefreshSvg,
	TrashSvg,
	UploadSvg,
	UsersSvg,
	WarnSvg,
	FileTextSvg,
} from '@/assets/icons';
import { Badge, FileDropzone, HelpTip, Modal, ModalCancelButton, confirmDialog } from '@/shared/components';
import { InlineLoading } from '@/shared/components/Loading';
import { formatDateTimeVN } from '@/shared/utils/formatDate';
import { showToast } from '@/shared/utils/feedback';
import { fileSlug, saveBlob } from '@/shared/utils/saveBlob';
import {
	deleteCertificateTemplate,
	exportCertificates,
	exportCertificatesFromExcel,
	getCertificateTemplate,
	previewCertificate,
	uploadCertificateTemplate,
	type CertificateTemplateInfo,
} from '../api/seminarApi';
import type { SeminarParticipant } from '../types/seminar.type';
import styles from '../pages/Seminar.module.css';
import css from './CertificateModal.module.css';
import { CertificateLayoutEditor } from './CertificateLayoutEditor';
import { CertificateInfoForm } from './CertificateInfoForm';
import { SignToggle } from '../../signing/components/SignToggle';
import { usePermission } from '@/shared/hooks/usePermission';
import { errorMessage } from '@/shared/utils/errorMessage';

const fmtMB = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;

// Cùng cách suy "Ông/Bà" và ngày sinh với bản in (backend seminarCertificateService.peopleFromParticipants)
const missingInfo = (p: SeminarParticipant) => [
	...(p.title_prefix || p.gender === 'male' || p.gender === 'female' ? [] : ['giới tính (Ông/Bà)']),
	...(p.dob || p.dob_text?.trim() ? [] : ['ngày sinh']),
];

type Busy = 'upload' | 'delete' | 'preview' | 'export' | null;
type Source = 'participants' | 'excel';

/**
 * Giấy chứng nhận CME của 1 hội nghị — 2 bước: (1) mẫu PDF của hội nghị (tải lên /
 * xem thử / đổi / xóa), (2) chọn danh sách người nhận rồi tải ZIP mỗi người 1 file —
 * từ người tham dự đã có số CME hoặc từ file Excel "Danh sách cấp CME".
 */
export function CertificateModal({
	seminarId,
	seminarTitle,
	startDate,
	endDate,
	numbered,
	selectedCount,
	onClose,
}: {
	seminarId: string;
	seminarTitle: string;
	startDate?: string | null;
	endDate?: string | null;
	/** Người sẽ được xuất khi chọn nguồn "người tham dự" (đã có số CME) */
	numbered: SeminarParticipant[];
	/** > 0: `numbered` là những người đang chọn trong bảng, không phải tất cả */
	selectedCount: number;
	onClose: () => void;
}) {
	const [tpl, setTpl] = useState<CertificateTemplateInfo | null>(null);
	const [loadingTpl, setLoadingTpl] = useState(true);
	const [replacing, setReplacing] = useState(false);
	const [pdfFile, setPdfFile] = useState<File | null>(null);
	const [source, setSource] = useState<Source>(numbered.length ? 'participants' : 'excel');
	const [excelFile, setExcelFile] = useState<File | null>(null);
	const [busy, setBusy] = useState<Busy>(null);
	const [editorOpen, setEditorOpen] = useState(false);
	// Ký số giấy bằng chứng thư bệnh viện — cần quyền signing:sign
	const canSign = usePermission().has('signing:sign');
	const [sign, setSign] = useState(false);
	// Đổi mẫu / chỉnh mẫu xong → tải lại form thông tin trên giấy
	const [infoVersion, setInfoVersion] = useState(0);

	useEffect(() => {
		let alive = true;
		getCertificateTemplate(seminarId)
			.then((t) => alive && setTpl(t))
			.catch((e) => showToast('error', errorMessage(e, 'Không tải được mẫu giấy chứng nhận')))
			.finally(() => alive && setLoadingTpl(false));
		return () => {
			alive = false;
		};
	}, [seminarId]);

	// Sau khi chỉnh vị trí: ô thêm / ẩn đổi trạng thái "sẽ in" → tải lại
	const refreshTemplate = () =>
		getCertificateTemplate(seminarId)
			.then(setTpl)
			.catch(() => {});

	const upload = async () => {
		if (!pdfFile) return;
		setBusy('upload');
		try {
			const info = await uploadCertificateTemplate(seminarId, pdfFile);
			setTpl(info);
			setPdfFile(null);
			setReplacing(false);
			setInfoVersion((v) => v + 1);
			const missing = info.fields.filter((f) => !f.found).length;
			showToast(
				missing ? 'info' : 'success',
				info.vector
					? 'Đã lưu mẫu — chữ trên mẫu là nét vẽ: mở "Chỉnh mẫu" để đặt các ô và sửa chữ'
					: missing
						? `Đã lưu mẫu — còn ${missing} ô chưa tìm thấy chỗ điền`
						: 'Đã lưu mẫu giấy chứng nhận',
			);
		} catch (e) {
			showToast('error', errorMessage(e, 'Tải mẫu lên thất bại'));
		} finally {
			setBusy(null);
		}
	};

	const remove = async () => {
		const ok = await confirmDialog({
			title: 'Xóa mẫu giấy chứng nhận?',
			message: 'Xóa mẫu giấy chứng nhận của hội nghị này?',
			confirmLabel: 'Xóa mẫu',
			tone: 'danger',
		});
		if (!ok) return;
		setBusy('delete');
		try {
			await deleteCertificateTemplate(seminarId);
			setTpl(null);
			setReplacing(false);
		} catch (e) {
			showToast('error', errorMessage(e, 'Xóa mẫu thất bại'));
		} finally {
			setBusy(null);
		}
	};

	// Mở tab trước khi chờ (trình duyệt chặn window.open sau await), rồi nạp PDF vào
	const preview = async () => {
		const win = window.open('', '_blank');
		setBusy('preview');
		try {
			const url = URL.createObjectURL(await previewCertificate(seminarId));
			if (win) win.location.href = url;
			else window.location.assign(url);
			setTimeout(() => URL.revokeObjectURL(url), 60_000);
		} catch (e) {
			win?.close();
			showToast('error', errorMessage(e, 'Không tạo được bản xem thử'));
		} finally {
			setBusy(null);
		}
	};

	const signNow = canSign && sign;
	const exportZip = async () => {
		setBusy('export');
		try {
			const blob =
				source === 'excel'
					? await exportCertificatesFromExcel(seminarId, excelFile as File, signNow)
					: await exportCertificates(seminarId, selectedCount ? numbered.map((p) => p.id) : undefined, signNow);
			saveBlob(
				blob,
				`giay-chung-nhan-cme-${fileSlug(seminarTitle).slice(0, 60)}${signNow ? '-ky-so' : ''}.zip`,
			);
			showToast('success', signNow ? 'Đã xuất giấy chứng nhận có chữ ký số' : 'Đã xuất giấy chứng nhận');
		} catch (e) {
			showToast('error', errorMessage(e, 'Xuất giấy chứng nhận thất bại'));
		} finally {
			setBusy(null);
		}
	};

	const missing = tpl?.fields.filter((f) => !f.found) ?? [];
	const incomplete = numbered
		.map((p) => ({ p, lacks: missingInfo(p) }))
		.filter((x) => x.lacks.length);
	const canExport = !!tpl && (source === 'excel' ? !!excelFile : numbered.length > 0);
	const exportLabel =
		source === 'participants' && numbered.length ? `Tải ZIP · ${numbered.length} giấy` : 'Tải ZIP';

	const participantsDesc = numbered.length
		? selectedCount
			? `${numbered.length} người đang chọn trong bảng`
			: `Tất cả ${numbered.length} người đã có số`
		: selectedCount
			? 'Những người đang chọn chưa có số CME'
			: 'Chưa có ai được cấp số CME';

	return (
		<Modal
			open
			onClose={onClose}
			icon={<FilePdfSvg />}
			title='Giấy chứng nhận CME'
			size='lg'
			bodyClassName={`${styles.modalBody} ${css.body}`}
			footer={
				<>
					<ModalCancelButton
						className={styles.btnCancel}
						onClick={onClose}
						disabled={busy === 'export'}
					>
						Đóng
					</ModalCancelButton>
					<button
						type='button'
						className={styles.btnPrimary}
						onClick={() => void exportZip()}
						disabled={!canExport || !!busy}
					>
						{busy === 'export' && <span className={styles.spinner} />}
						{busy === 'export' ? (signNow ? 'Đang tạo và ký giấy…' : 'Đang tạo giấy…') : exportLabel}
					</button>
				</>
			}
		>
			{/* ── Bước 1: mẫu ── */}
			<Step
				n={1}
				title='Mẫu giấy chứng nhận'
				help={
					'Điền thông tin vào mẫu PDF của hội nghị (trang 2 nếu có là mặt sau, giữ nguyên). ' +
					'Chỗ cần điền để trống hoặc để dãy dấu chấm "....." ngay sau nhãn: Chứng nhận, Sinh ngày, Đơn vị công tác, Vai trò, ' +
					'Quy đổi tương đương, Bằng chữ, Số. Mẫu đã điền sẵn 1 người (kể cả chữ đã chuyển thành nét vẽ) cũng ' +
					'dùng được — đặt ô và sửa chữ ở "Chỉnh mẫu".'
				}
				done={!!tpl}
				status={
					loadingTpl ? null : tpl ? (
						missing.length ? (
							<Badge
								tone='amber'
								dot
							>
								Thiếu {missing.length} ô
							</Badge>
						) : (
							<Badge
								tone='green'
								dot
							>
								Đã có mẫu
							</Badge>
						)
					) : (
						<Badge
							tone='gray'
							dot
						>
							Chưa có mẫu
						</Badge>
					)
				}
			>
				{loadingTpl ? (
					<InlineLoading />
				) : (
					<>
						{tpl && (
							<div className={css.file}>
								<span className={css.fileIcon}>
									<FilePdfSvg />
								</span>
								<div className={css.fileMeta}>
									<span className={css.fileName}>{tpl.file_name}</span>
									<span className={css.fileSub}>
										Tải lên {formatDateTimeVN(tpl.uploaded_at)} · {fmtMB(tpl.size)} sau khi tối ưu
									</span>
								</div>
								<div className={css.fileActions}>
									<button
										type='button'
										className={css.iconBtn}
										onClick={() => void preview()}
										disabled={!!busy}
										title='Xem thử với dữ liệu mẫu'
									>
										{busy === 'preview' ? <span className={styles.spinner} /> : <EyeSvg />}
										<span>Xem thử</span>
									</button>
									<button
										type='button'
										className={css.iconBtn}
										onClick={() => setEditorOpen(true)}
										disabled={!!busy}
										title='Chỉnh vị trí các ô, sửa chữ in sẵn (tên hội nghị, ngày tháng...)'
									>
										<LayersSvg />
										<span>Chỉnh mẫu</span>
									</button>
									<button
										type='button'
										className={`${css.iconBtn} ${replacing ? css.iconBtnOn : ''}`}
										onClick={() => setReplacing((v) => !v)}
										disabled={!!busy}
										title='Tải mẫu khác thay mẫu này'
										aria-pressed={replacing}
									>
										<RefreshSvg />
										<span>Đổi mẫu</span>
									</button>
									<button
										type='button'
										className={`${css.iconBtn} ${css.iconBtnDanger}`}
										onClick={() => void remove()}
										disabled={!!busy}
										title='Xóa mẫu'
										aria-label='Xóa mẫu'
									>
										{busy === 'delete' ? <span className={styles.spinner} /> : <TrashSvg />}
									</button>
								</div>
							</div>
						)}

						{tpl && (
							<ul
								className={css.chips}
								aria-label='Các ô sẽ được điền'
							>
								{tpl.fields.map((f) => (
									<li
										key={f.key}
										className={f.found ? css.chip : `${css.chip} ${css.chipMissing}`}
										title={f.found ? 'Đã tìm thấy chỗ điền' : 'Không tìm thấy chỗ điền — ô này sẽ để trống'}
									>
										{f.found ? <CheckSvg /> : <WarnSvg />}
										{f.label}
									</li>
								))}
							</ul>
						)}

						{(missing.length > 0 || (tpl?.unknown.length ?? 0) > 0) && (
							<div className={css.notice}>
								<InfoSvg />
								<div>
									{missing.length > 0 &&
										(tpl?.vector ? (
											<p>
												Mẫu này không có lớp chữ (chữ đã chuyển thành nét vẽ) nên không tự dò được ô. Bấm{' '}
												<b>Chỉnh mẫu</b> → <b>Ô dữ liệu</b> → <b>Thêm</b> để đặt từng ô đè lên chỗ cần điền
												(chữ mẫu dưới ô sẽ được xóa); thẻ <b>Chữ trên mẫu</b> để thay chủ đề, thời gian, ngày ký…
											</p>
										) : (
											<p>
												Ô chưa tìm thấy sẽ để trống. Muốn điền, sửa mẫu cho ô đó là dãy dấu chấm "....." ngay
												sau nhãn rồi tải lại — hoặc bấm <b>Chỉnh mẫu</b> → <b>Thêm</b> để tự đặt ô.
											</p>
										))}
									{(tpl?.unknown.length ?? 0) > 0 && (
										<p>Giữ nguyên dãy chấm không rõ là ô nào: {tpl?.unknown.join('; ')}</p>
									)}
								</div>
							</div>
						)}

						{tpl && !replacing && (
							<CertificateInfoForm
								key={infoVersion}
								seminarId={seminarId}
								seminarTitle={seminarTitle}
								startDate={startDate}
								endDate={endDate}
								onSaved={() => void refreshTemplate()}
							/>
						)}

						{(!tpl || replacing) && (
							<div className={css.upload}>
								<FileDropzone
									value={pdfFile}
									onChange={setPdfFile}
									accept='.pdf'
									maxSizeMB={60}
									hint='File PDF 1 trang (hoặc 2 trang nếu có mặt sau), tối đa 60 MB'
									disabled={busy === 'upload'}
								/>
								<div className={css.uploadActions}>
									{replacing && (
										<button
											type='button'
											className={styles.btnCancel}
											onClick={() => {
												setReplacing(false);
												setPdfFile(null);
											}}
											disabled={busy === 'upload'}
										>
											Giữ mẫu cũ
										</button>
									)}
									<button
										type='button'
										className={styles.btnPrimary}
										onClick={() => void upload()}
										disabled={!pdfFile || !!busy}
									>
										{busy === 'upload' ? <span className={styles.spinner} /> : <UploadSvg />}
										{busy === 'upload' ? 'Đang xử lý mẫu…' : tpl ? 'Thay mẫu' : 'Tải mẫu lên'}
									</button>
								</div>
							</div>
						)}
					</>
				)}
			</Step>

			{/* ── Bước 2: danh sách ── */}
			<Step
				n={2}
				title='Danh sách người nhận'
				help={
					'Mỗi người 1 file PDF, gói trong 1 file ZIP. ' +
					'File Excel: cột "Sửa đổi" ghi "Tên: …" sẽ in theo tên đã sửa.'
				}
				done={false}
				locked={!tpl}
				status={
					tpl && source === 'participants' && incomplete.length > 0 ? (
						<Badge
							tone='amber'
							dot
						>
							{incomplete.length} người thiếu thông tin
						</Badge>
					) : null
				}
			>
				{!tpl ? (
					<p className={css.locked}>Tải mẫu giấy chứng nhận ở bước 1 trước khi chọn danh sách.</p>
				) : (
					<>
						<div
							className={css.sources}
							role='radiogroup'
							aria-label='Nguồn danh sách'
						>
							<SourceCard
								active={source === 'participants'}
								onSelect={() => setSource('participants')}
								icon={<UsersSvg />}
								title='Người tham dự'
								desc={participantsDesc}
								disabled={!numbered.length}
							/>
							<SourceCard
								active={source === 'excel'}
								onSelect={() => setSource('excel')}
								icon={<FileTextSvg />}
								title='Từ file Excel'
								desc='Mẫu "Danh sách cấp CME"'
							/>
						</div>

						{source === 'participants' && incomplete.length > 0 && (
							<div className={css.notice}>
								<WarnSvg />
								<div className={css.noticeBody}>
									<p>
										<b>
											{incomplete.length}/{numbered.length} người còn thiếu thông tin.
										</b>{' '}
										Chỗ thiếu sẽ để trống trên giấy. Bổ sung ở tab Người tham gia rồi mở lại, hoặc vẫn tải ZIP.
									</p>
									<ul
										className={css.noticeList}
										tabIndex={0}
										aria-label='Người còn thiếu thông tin'
									>
										{incomplete.map(({ p, lacks }) => (
											<li key={p.id}>
												{p.cme_certificate_no} · {p.full_name}: thiếu {lacks.join(', ')}
											</li>
										))}
									</ul>
								</div>
							</div>
						)}

						{source === 'excel' && (
							<div className={css.upload}>
								<FileDropzone
									value={excelFile}
									onChange={setExcelFile}
									accept='.xlsx'
									hint='File .xlsx — cột SQĐ, Ông/Bà, Họ và tên, Ngày sinh, Đơn vị, Số tín chỉ, Vai trò'
									disabled={busy === 'export'}
								/>
							</div>
						)}

						{canSign && (
							<div className={css.upload}>
								<SignToggle
									feature='seminar_certificate'
									source='certificate'
									checked={sign}
									onChange={setSign}
									disabled={busy === 'export'}
								/>
								{sign && (
									<p className={css.hint}>
										Mỗi giấy được ký riêng qua VIN-HSM (chữ ký ẩn, xem ở bảng chữ ký của trình đọc PDF) —
										danh sách dài sẽ mất vài phút.
									</p>
								)}
							</div>
						)}
					</>
				)}
			</Step>

			{editorOpen && (
				<CertificateLayoutEditor
					seminarId={seminarId}
					onClose={() => setEditorOpen(false)}
					onSaved={() => {
						void refreshTemplate();
						setInfoVersion((v) => v + 1);
					}}
				/>
			)}
		</Modal>
	);
}

function Step({
	n,
	title,
	help,
	status,
	done,
	locked,
	children,
}: {
	n: number;
	title: string;
	help?: ReactNode;
	status?: ReactNode;
	done: boolean;
	locked?: boolean;
	children: ReactNode;
}) {
	return (
		<section className={`${css.step} ${locked ? css.stepLocked : ''}`}>
			<header className={css.stepHead}>
				<span className={`${css.stepNum} ${done ? css.stepNumDone : ''}`}>{done ? <CheckSvg /> : n}</span>
				<h3 className={css.stepTitle}>
					{title}
					{help && <HelpTip>{help}</HelpTip>}
				</h3>
				{status && <span className={css.stepStatus}>{status}</span>}
			</header>
			<div className={css.stepBody}>{children}</div>
		</section>
	);
}

function SourceCard({
	active,
	onSelect,
	icon,
	title,
	desc,
	disabled,
}: {
	active: boolean;
	onSelect: () => void;
	icon: ReactNode;
	title: string;
	desc: string;
	disabled?: boolean;
}) {
	return (
		<button
			type='button'
			role='radio'
			aria-checked={active}
			className={`${css.source} ${active ? css.sourceActive : ''}`}
			onClick={onSelect}
			disabled={disabled}
		>
			<span className={css.sourceIcon}>{icon}</span>
			<span className={css.sourceText}>
				<span className={css.sourceTitle}>{title}</span>
				<span className={css.sourceDesc}>{desc}</span>
			</span>
			<span
				className={css.radio}
				aria-hidden
			/>
		</button>
	);
}
