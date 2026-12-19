import { useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertSvg, CheckCircleSvg, DownloadSvg, EditSvg, SearchSvg, UploadSvg } from '@/assets/icons';
import { saveBlob } from '@/shared/utils/saveBlob';
import { useUploadPolicy } from '@/shared/hooks/useUploadPolicy';
import { ENROLLMENT_STATUS_CFG, type EnrollmentStatus } from '../../course/types/course.type';
import { formatDateOr } from '../../../shared/utils/formatDate';
import {
	downloadRegistrationApplication,
	findRegistrationsByNationalId,
	uploadRegistrationFile,
	type RegistrationFileItem,
	type RegistrationFileKind,
	type RegistrationProof,
	type RegistrationStatus,
} from '../api/publicApi';
import { REGISTRATION_FILE_EXTENSIONS } from '../utils/registrationFiles';
import { RegistrationAmend } from './RegistrationAmend';
import { RegistrationDataRequests } from './RegistrationDataRequests';
import { CheckedFileSlot } from './courseRegister/CheckedFileSlot';
import styles from '../pages/PublicPortal.module.css';
import s from '../pages/CourseRegisterPublic.module.css';
import r from './RegistrationLookup.module.css';
import { useAsyncAction } from '@/shared/hooks/useAsyncAction';
import { DatePicker } from '@/shared/components';

const REVIEW_LABEL = { pending: 'Chờ duyệt', approved: 'Đã duyệt' } as const;

// Cảnh báo tự kiểm tra hiện cho người nộp — chỉ những lỗi rõ (nộp nhầm loại, trang trắng, thiếu mặt
// CCCD, trùng file); cảnh báo dễ sai do OCR (không thấy họ tên...) chỉ người duyệt thấy.
const APPLICANT_WARNINGS = new Set(['blank', 'cccd_missing_front', 'cccd_missing_back', 'duplicate']);
function checkHint(item: RegistrationFileItem): string | null {
	const c = item.check;
	if (!c || c.status !== 'done' || item.review_status === 'approved') return null;
	const parts = c.verdict === 'mismatch' ? [c.message] : [];
	for (const w of c.warnings) if (APPLICANT_WARNINGS.has(w.code)) parts.push(w.message);
	return parts.length ? `Hệ thống tự kiểm tra: ${parts.join(' ')} Nếu nộp nhầm, hãy nộp lại file đúng.` : null;
}

// Dòng trạng thái của 1 loại hồ sơ theo dữ liệu máy chủ
function fileStatus(item: RegistrationFileItem): ReactNode {
	if (item.legacy) return `File gộp nộp trước đây${item.uploaded_at ? ` · ${formatDateOr(item.uploaded_at)}` : ''}`;
	if (item.uploaded_at && item.review_status === 'rejected')
		return <span className={s.slotStatusBad}>Bị từ chối — vui lòng nộp lại</span>;
	if (!item.uploaded_at) return 'Chưa nộp';
	const review = item.review_status && item.review_status !== 'rejected' ? REVIEW_LABEL[item.review_status] : null;
	const hint = checkHint(item);
	return (
		<>
			Đã nộp {formatDateOr(item.uploaded_at)}
			{item.file_name ? ` · ${item.file_name}` : ''}
			{review && (
				<>
					{' · '}
					<span className={item.review_status === 'approved' ? s.slotStatusOk : undefined}>{review}</span>
				</>
			)}
			{hint && <span className={r.checkWarn}>{hint}</span>}
		</>
	);
}

// Theo dõi đơn đăng ký bằng số CCCD + ngày sinh (gửi trong body, không đưa lên URL) — như Tra cứu
// điểm và chứng chỉ, chỉ CCCD thì dò được đơn của người khác. Một người có thể có nhiều đơn (nhiều
// khóa) — có hơn 1 đơn thì hiện danh sách để chọn, mặc định đơn mới nhất.
export function RegistrationLookup() {
	const [nationalId, setNationalId] = useState('');
	const [dob, setDob] = useState('');
	const { loading, run } = useAsyncAction();
	const [error, setError] = useState('');
	// Mọi đơn của số CCCD vừa tra (mới nhất trước) + mã đơn đang xem
	const [matches, setMatches] = useState<RegistrationStatus[] | null>(null);
	const [selected, setSelected] = useState<string | null>(null);
	// Yếu tố đã dùng tra cứu thành công — dùng lại để nộp hồ sơ / sửa bản khai, chỉ nằm trong bộ nhớ.
	// proofOverride: đơn đã tự sửa số CCCD thì từ đó dùng CCCD mới cho riêng đơn đó.
	const [baseProof, setBaseProof] = useState<RegistrationProof | null>(null);
	const [proofOverride, setProofOverride] = useState<Record<string, RegistrationProof>>({});
	const [picked, setPicked] = useState<Partial<Record<RegistrationFileKind, File>>>({});
	// Loại hồ sơ đang nộp (bận theo từng ô), lỗi từng ô, thông báo nộp xong
	const [uploading, setUploading] = useState<RegistrationFileKind | null>(null);
	const [slotErrors, setSlotErrors] = useState<Partial<Record<RegistrationFileKind, string>>>({});
	const [uploadedLabel, setUploadedLabel] = useState('');
	// Sửa thông tin đã khai (chỉ khi còn chờ duyệt) + thông báo vừa lưu bản sửa.
	// Lượt (tra cứu, đang xem) lúc mở form sửa (null = không sửa)
	const [editingAt, setEditingAt] = useState<{ search: number; view: number } | null>(null);
	const editing = editingAt !== null;
	const [amended, setAmended] = useState<{ seq: number; hash: string } | null>(null);
	const policy = useUploadPolicy();
	// lookupSeq tăng mỗi lượt tra cứu: phản hồi nộp file / lưu bản sửa chỉ cập nhật dữ liệu khi vẫn
	// đúng lượt tra cứu lúc bắt đầu. viewSeq tăng cả khi đổi đơn đang xem: thông báo / lỗi từng ô của
	// đơn A không đổ lên đơn B.
	const lookupSeq = useRef(0);
	const viewSeq = useRef(0);

	const status = matches?.find((m) => m.registration_code === selected) ?? null;
	const proof = status ? (proofOverride[status.registration_code] ?? baseProof) : null;
	const updateStatus = (regCode: string, fn: (s: RegistrationStatus) => RegistrationStatus) =>
		setMatches((ms) => ms && ms.map((m) => (m.registration_code === regCode ? fn(m) : m)));

	// Xóa trạng thái gắn với đơn đang xem (file đã chọn, lỗi, form sửa...)
	const resetView = () => {
		viewSeq.current++;
		setUploading(null);
		setUploadedLabel('');
		setSlotErrors({});
		setPicked({});
		setEditingAt(null);
		setAmended(null);
	};

	const search = async (e: React.FormEvent) => {
		e.preventDefault();
		const id = nationalId.trim();
		if (!id) return setError('Vui lòng nhập số CCCD đã khai khi đăng ký');
		if (!dob) return setError('Vui lòng nhập ngày sinh đã khai khi đăng ký');
		lookupSeq.current++;
		resetView();
		setError('');
		setMatches(null);
		setSelected(null);
		setBaseProof(null);
		setProofOverride({});
		await run(async () => {
			const p = { national_id: id };
			const list = await findRegistrationsByNationalId(id, dob);
			setMatches(list);
			setSelected(list[0]?.registration_code ?? null);
			setBaseProof(p);
		}, 'Tra cứu thất bại, vui lòng thử lại', setError);
	};

	const select = (regCode: string) => {
		if (regCode === selected) return;
		resetView();
		setSelected(regCode);
	};

	const upload = async (item: RegistrationFileItem) => {
		const kind = item.kind as RegistrationFileKind;
		const file = picked[kind];
		if (!status || !proof || !file) return setSlotErrors((e) => ({ ...e, [kind]: 'Vui lòng chọn file cần nộp' }));
		const seq = lookupSeq.current;
		const view = viewSeq.current;
		const regCode = status.registration_code;
		const sameLookup = () => seq === lookupSeq.current;
		const sameView = () => view === viewSeq.current;
		setUploading(kind);
		setSlotErrors((e) => ({ ...e, [kind]: undefined }));
		setUploadedLabel('');
		try {
			const res = await uploadRegistrationFile(regCode, proof, kind, file);
			if (!sameLookup()) return;
			// Cập nhật tại chỗ từ phản hồi nộp file. Không gọi lại tra cứu: mỗi lượt tra cứu tốn 1 lượt
			// giới hạn, hết lượt thì file đã lưu mà trang lại báo lỗi.
			updateStatus(regCode, (s) => ({
				...s,
				files_missing: res.files_missing,
				files: s.files.map((it) =>
					it.kind === res.kind
						? {
								...it,
								uploaded_at: res.uploaded_at,
								file_name: file.name,
								mime_type: file.type || it.mime_type,
								// File ngoại viện vừa nộp luôn chờ phòng Đào tạo duyệt
								review_status: s.source === 'external' ? 'pending' : null,
							}
						: it,
				),
			}));
			if (!sameView()) return;
			setPicked((p) => ({ ...p, [kind]: undefined }));
			setUploadedLabel(item.label);
		} catch (err) {
			if (!sameView()) return;
			setSlotErrors((e) => ({
				...e,
				[kind]: err instanceof Error ? err.message : 'Gửi hồ sơ thất bại, vui lòng thử lại',
			}));
		} finally {
			// Đổi đơn / tra cứu mới đã tự mở khóa các ô — không đụng trạng thái gửi của lượt đó
			if (sameView()) setUploading(null);
		}
	};

	const cfg = status ? ENROLLMENT_STATUS_CFG[status.enrollment_status as EnrollmentStatus] : undefined;
	const missingLabels = status
		? status.files.filter((it) => !it.legacy && status.files_missing.includes(it.kind as RegistrationFileKind)).map((it) => it.label)
		: [];

	return (
		<>
			{error && (
				<div
					className={`${styles.alertBox} ${styles.alertError}`}
					role='alert'
				>
					<AlertSvg /> {error}
				</div>
			)}
			<form
				onSubmit={search}
				className={`${styles.searchRow} ${styles.searchRowLabeled}`}
				noValidate
			>
				<div className={styles.searchField}>
					<label
						className={styles.label}
						htmlFor='reg-id'
					>
						Số CCCD <span className={styles.required}>*</span>
					</label>
					<input
						id='reg-id'
						className={styles.input}
						value={nationalId}
						onChange={(e) => setNationalId(e.target.value.replace(/\s/g, ''))}
						placeholder='Số CCCD đã khai khi đăng ký'
						inputMode='numeric'
						autoComplete='off'
						maxLength={20}
					/>
				</div>
				<div className={`${styles.searchField} ${styles.searchFieldDate}`}>
					<span className={styles.label}>
						Ngày sinh <span className={styles.required}>*</span>
					</span>
					<DatePicker
						value={dob}
						onChange={setDob}
						max={new Date().toISOString().slice(0, 10)}
					/>
				</div>
				<button
					type='submit'
					className={styles.searchBtn}
					disabled={loading}
				>
					<SearchSvg /> {loading ? 'Đang tra cứu...' : 'Tra cứu'}
				</button>
			</form>
			<p className={styles.searchHint}>
				Nhập đúng số CCCD và ngày sinh đã khai khi đăng ký để xem mọi đơn đăng ký khóa học của bạn. Thông tin được gửi
				kín, không hiện trên đường dẫn.
				<br />
				Đã học xong và cần xem điểm, tải chứng chỉ? Dùng <Link to='/tra-cuu-ket-qua'>Tra cứu điểm và chứng chỉ</Link>.
			</p>

			{matches && matches.length > 1 && (
				<section
					className={r.picker}
					aria-label='Các đơn đăng ký của số CCCD này'
				>
					<h2 className={r.pickerTitle}>Có {matches.length} đơn đăng ký với số CCCD này — chọn đơn cần xem</h2>
					<ul className={r.pickerList}>
						{matches.map((m) => {
							const c = ENROLLMENT_STATUS_CFG[m.enrollment_status as EnrollmentStatus];
							const active = m.registration_code === selected;
							return (
								<li key={m.registration_code}>
									<button
										type='button'
										className={r.pickerItem}
										aria-pressed={active}
										onClick={() => select(m.registration_code)}
									>
										<span className={r.pickerMain}>
											<span className={r.pickerCourse}>
												{m.course_name}
												{m.program_name ? ` · ${m.program_name}` : ''}
											</span>
											<span className={r.pickerMeta}>
												Đăng ký {formatDateOr(m.registered_at)}
											</span>
										</span>
										<span
											className={styles.badge}
											style={c ? { color: c.color, background: c.bg } : undefined}
										>
											{c?.label ?? m.enrollment_status}
										</span>
									</button>
								</li>
							);
						})}
					</ul>
				</section>
			)}

			{status && (
				<section
					className={r.result}
					aria-label='Kết quả tra cứu đơn đăng ký'
				>
					<header className={r.head}>
						<div>
							<h2 className={r.name}>{status.full_name}</h2>
						</div>
						{cfg ? (
							<span
								className={styles.badge}
								style={{ color: cfg.color, background: cfg.bg }}
							>
								{cfg.label}
							</span>
						) : (
							<span className={styles.badge}>{status.enrollment_status}</span>
						)}
					</header>
					<dl className={r.facts}>
						<div>
							<dt>Khóa học</dt>
							<dd>{status.course_name}</dd>
						</div>
						{status.program_name && (
							<div>
								<dt>Chương trình</dt>
								<dd>{status.program_name}</dd>
							</div>
						)}
						<div>
							<dt>Đối tượng</dt>
							<dd>{status.source === 'internal' ? 'Nội viện' : 'Ngoại viện'}</dd>
						</div>
						<div>
							<dt>Ngày đăng ký</dt>
							<dd>{formatDateOr(status.registered_at)}</dd>
						</div>
					</dl>

					{proof && 'national_id' in proof && (
						<ApplicationDownload
							key={status.registration_code}
							code={status.registration_code}
							nationalId={proof.national_id}
							// Ngoại viện chưa bị từ chối: nhắc in, ký, nộp bản giấy ngày khai giảng
							remindPaper={status.source === 'external' && status.enrollment_status !== 'rejected'}
						/>
					)}

					<h3 className={r.subTitle}>Hồ sơ đính kèm</h3>
					{status.can_upload && missingLabels.length > 0 && (
						<div className={r.todo}>
							<h4 className={r.todoTitle}>Việc bạn cần làm: nộp {missingLabels.length} giấy tờ còn thiếu</h4>
							<ul className={r.todoList}>
								{missingLabels.map((label) => (
									<li key={label}>{label}</li>
								))}
							</ul>
						</div>
					)}
					{uploadedLabel && (
						<div
							className={`${styles.alertBox} ${styles.alertSuccess}`}
							role='status'
						>
							<CheckCircleSvg /> Đã nhận file {uploadedLabel}.
						</div>
					)}
					<div className={s.slotGrid}>
						{status.files.map((item) => {
							const kind = item.kind as RegistrationFileKind;
							const editable = status.can_upload && !item.legacy;
							if (!editable)
								return (
									<div
										key={item.kind}
										className={s.slot}
									>
										<span className={s.slotLabel}>{item.label}</span>
										<div className={s.slotStatus}>{fileStatus(item)}</div>
									</div>
								);
							const file = picked[kind] ?? null;
							return (
								<CheckedFileSlot
									key={item.kind}
									kind={kind}
									nationalId={proof && 'national_id' in proof ? proof.national_id : undefined}
									label={item.label}
									required={item.required}
									later={item.later}
									file={file}
									onChange={(f) => {
										setPicked((p) => ({ ...p, [kind]: f ?? undefined }));
										setSlotErrors((e) => ({ ...e, [kind]: undefined }));
									}}
									error={slotErrors[kind]}
									extensions={REGISTRATION_FILE_EXTENSIONS}
									maxSizeMB={policy.maxSizeMB}
									status={fileStatus(item)}
									disabled={uploading !== null}
									actions={
										<button
											type='button'
											className={s.submitBtn}
											onClick={() => void upload(item)}
											disabled={uploading !== null || !file}
											aria-label={`${item.uploaded_at ? 'Nộp lại' : 'Nộp'} ${item.label}`}
										>
											<UploadSvg />
											{uploading === kind ? 'Đang gửi...' : item.uploaded_at ? 'Nộp lại' : 'Nộp'}
										</button>
									}
								/>
							);
						})}
					</div>
					{!status.can_upload && (
						<p className={s.hint}>
							Đơn đã được xử lý — muốn thay hồ sơ, vui lòng liên hệ Trung tâm Đào tạo và Chỉ đạo tuyến.
						</p>
					)}

					<h3 className={r.subTitle}>Thông tin đã khai</h3>
					{amended && (
						<div
							className={`${styles.alertBox} ${styles.alertSuccess} ${r.amendDone}`}
							role='status'
						>
							<CheckCircleSvg />
							<span>
								Đã lưu bản sửa lần {amended.seq}. Mã xác nhận lần sửa: <span className={r.hash}>{amended.hash}</span>
							</span>
						</div>
					)}
					{editing && proof ? (
						<RegistrationAmend
							code={status.registration_code}
							proof={proof}
							onCancel={() => setEditingAt(null)}
							onSaved={(res, nextProof) => {
								// Bản sửa đã lưu trên server. Tra cứu lại (số CCCD khác) trong lúc đó thì không đưa
								// trạng thái / yếu tố xác thực của nó vào kết quả mới
								if (!editingAt || editingAt.search !== lookupSeq.current) return;
								const regCode = res.status.registration_code;
								updateStatus(regCode, (prev) => ({ ...res.status, data_requests: res.status.data_requests ?? prev.data_requests }));
								setProofOverride((o) => ({ ...o, [regCode]: nextProof }));
								// Chỉ 1 đơn thì giữ ô CCCD khớp số mới, để tra lại vẫn ra đơn này
								if (matches?.length === 1 && 'national_id' in nextProof) setNationalId(nextProof.national_id);
								if (editingAt.view !== viewSeq.current) return;
								setAmended({ seq: res.seq, hash: res.consent_hash });
								setEditingAt(null);
							}}
						/>
					) : status.can_upload ? (
						<div className={r.amendCta}>
							<p className={s.hint}>
								Phát hiện khai sai (họ tên, ngày sinh, số CCCD, liên hệ, văn bằng...)? Bạn tự sửa được khi đăng ký còn chờ duyệt — cần
								ghi lý do và ký xác nhận lại.
							</p>
							<button
								type='button'
								className={s.ghostBtn}
								onClick={() => {
									setAmended(null);
									setEditingAt({ search: lookupSeq.current, view: viewSeq.current });
								}}
							>
								<EditSvg /> Sửa thông tin đã khai
							</button>
						</div>
					) : (
						<p className={s.hint}>
							Đăng ký đã được xử lý — muốn điều chỉnh thông tin, vui lòng liên hệ Trung tâm Đào tạo và Chỉ đạo tuyến.
						</p>
					)}

					{/* null = quản trị viên tắt chức năng yêu cầu về dữ liệu */}
					{proof && status.data_requests !== null && (
						<RegistrationDataRequests
							key={status.registration_code}
							code={status.registration_code}
							proof={proof}
							requests={status.data_requests ?? []}
							onSent={(list) => updateStatus(status.registration_code, (prev) => ({ ...prev, data_requests: list }))}
						/>
					)}
				</section>
			)}
		</>
	);
}

// Tải Đơn đăng ký học (.docx) in từ bản khai đã gửi (cả bản đã sửa). key = mã đơn: đổi đơn đang xem
// thì trạng thái bận / lỗi của đơn cũ không đổ sang.
function ApplicationDownload({
	code,
	nationalId,
	remindPaper,
}: {
	code: string;
	nationalId: string;
	remindPaper: boolean;
}) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');

	const download = async () => {
		setBusy(true);
		setError('');
		try {
			saveBlob(await downloadRegistrationApplication(code, { national_id: nationalId }), 'Don-dang-ky-hoc.docx');
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Không tải được đơn, vui lòng thử lại');
		} finally {
			setBusy(false);
		}
	};

	return (
		<>
			<h3 className={r.subTitle}>Đơn đăng ký học</h3>
			<div className={r.docCta}>
				<p className={s.hint}>
					Đơn điền sẵn thông tin bạn đã khai
					{remindPaper ? ' — in ra, ký tay và nộp bản giấy vào ngày khai giảng.' : '.'}
				</p>
				<button
					type='button'
					className={s.ghostBtn}
					onClick={() => void download()}
					disabled={busy}
				>
					<DownloadSvg /> {busy ? 'Đang tạo...' : 'Tải Đơn đăng ký học (.docx)'}
				</button>
			</div>
			{error && (
				<div
					className={`${styles.alertBox} ${styles.alertError}`}
					role='alert'
				>
					<AlertSvg /> {error}
				</div>
			)}
		</>
	);
}
