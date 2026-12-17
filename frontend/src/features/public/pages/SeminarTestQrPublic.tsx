import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertSvg, CheckSvg } from '@/assets/icons';
import PublicLayout from '../../../layouts/PublicLayout';
import {
	enterSeminarTestQr,
	getSeminarTestAttempt,
	getSeminarTestQr,
	startSeminarTestAttempt,
	submitSeminarTestAttempt,
	type SeminarTestAttempt,
	type SeminarTestQrChoice,
	type SeminarTestQrInfo,
} from '../api/publicApi';
import { SeminarTestSection } from '../components/SeminarTestSection';
import { SourcePicker, type Source } from '../components/SourcePicker';
import { useCaptcha } from '../hooks/useCaptcha';
import { seminarWhen, testWindowText } from '../utils/seminarWhen';
import styles from './PublicPortal.module.css';
import { errorMessage } from '@/shared/utils/errorMessage';

// Mã lượt làm bài giữ trong THẺ trình duyệt này (sessionStorage): tải lại trang thì làm tiếp, khỏi
// nhập lại tên. Không dùng localStorage — máy dùng chung (kiosk hội trường) thì người sau mở lại
// link sẽ vào thẳng bài làm / kết quả của người trước. Đóng thẻ là mất mã; quét lại QR và nhập
// lại tên thì máy chủ cấp mã mới (mã cũ hết hiệu lực).
const attemptKey = (token: string) => `seminar-test-qr:${token}`;
const readAttempt = (token: string) => {
	try {
		return sessionStorage.getItem(attemptKey(token)) || '';
	} catch {
		return '';
	}
};
const writeAttempt = (token: string, code: string | null) => {
	try {
		if (code) sessionStorage.setItem(attemptKey(token), code);
		else sessionStorage.removeItem(attemptKey(token));
		// Bản cũ lưu ở localStorage — dọn đi
		localStorage.removeItem(attemptKey(token));
	} catch {
		/* chế độ ẩn danh / bị chặn lưu trữ — vẫn làm bài trong phiên này */
	}
};


const cmeNote = (grantsCme: boolean, counts: boolean) =>
	!grantsCme
		? null
		: counts
			? 'Bài nộp qua mã QR này được tính vào điều kiện cấp chứng nhận CME (vẫn cần điểm danh).'
			: 'Bài làm qua mã QR chung không tính vào điều kiện cấp CME — muốn được cấp CME, hãy làm bài trên vé QR cá nhân.';

// QR chung của 1 đề kiểm tra (ban tổ chức chiếu lên màn hình hội trường): quét → chọn nội
// viện (họ tên + mã NV) / ngoại viện (họ tên) → làm bài. Ngoại viện trùng tên người đã đăng ký
// thì xác nhận "là tôi"; không có trong danh sách thì KHÔNG làm được — trang chỉ sang link đăng
// ký hội nghị. Người có vé riêng / chưa điểm danh vào được hay không tùy 2 công tắc của đề
// (qr_allow_ticket_holders, qr_require_check_in). Backend: seminarTestQrService.
export default function SeminarTestQrPublic() {
	const { token = '' } = useParams();
	const [info, setInfo] = useState<SeminarTestQrInfo | null>(null);
	const [loadError, setLoadError] = useState('');
	const [code, setCode] = useState(() => readAttempt(token));
	const [attempt, setAttempt] = useState<SeminarTestAttempt | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState('');
	// Hạn nộp theo đồng hồ máy này (server trả số giây còn lại)
	const [deadline, setDeadline] = useState<number | null>(null);
	const [loadedAt, setLoadedAt] = useState(0);

	useEffect(() => {
		getSeminarTestQr(token)
			.then(setInfo)
			.catch((e) => setLoadError(errorMessage(e, 'Không tải được bài kiểm tra')));
	}, [token]);

	const applyAttempt = useCallback((a: SeminarTestAttempt) => {
		const at = Date.now();
		setAttempt(a);
		setLoadedAt(at);
		setDeadline(a.test.questions && a.test.remaining_seconds != null ? at + a.test.remaining_seconds * 1000 : null);
	}, []);

	const fetchAttempt = useCallback(
		() =>
			code
				? getSeminarTestAttempt(code)
						.then((a) => {
							applyAttempt(a);
							setError('');
						})
						.catch((e) => {
							// Mã lượt cũ không còn (đề bị xóa...) → quay về nhập tên
							if (e instanceof Error && /không tồn tại/i.test(e.message)) {
								writeAttempt(token, null);
								setCode('');
							} else setError(errorMessage(e, 'Không tải được bài làm'));
						})
				: Promise.resolve(),
		[code, token, applyAttempt],
	);

	useEffect(() => {
		void fetchAttempt();
	}, [fetchAttempt]);

	const reload = useCallback(() => {
		setLoading(true);
		void fetchAttempt().finally(() => setLoading(false));
	}, [fetchAttempt]);

	const enterWith = (c: string) => {
		writeAttempt(token, c);
		setCode(c);
	};
	const leave = () => {
		writeAttempt(token, null);
		setCode('');
		setAttempt(null);
		setError('');
	};

	if (!info) {
		return (
			<PublicLayout
				bare
				title='Bài kiểm tra hội nghị'
			>
				{loadError ? (
					<div
						className={`${styles.alertBox} ${styles.alertError}`}
						role='alert'
					>
						<AlertSvg /> {loadError}
					</div>
				) : (
					<div className={styles.emptyNotice}>Đang tải bài kiểm tra...</div>
				)}
			</PublicLayout>
		);
	}

	const { seminar, test } = info;
	const header = (
		<div className={styles.section}>
			<div className={styles.sectionBody}>
				<div className={styles.courseName}>{test.title}</div>
				<div className={styles.courseMeta}>
					{seminar.title} · {seminarWhen(seminar)}
					{seminar.location ? ` · ${seminar.location}` : ''}
				</div>
				<div className={styles.courseMeta}>
					{test.question_count} câu · {test.max_score} điểm
					{test.duration_minutes ? ` · ${test.duration_minutes} phút` : ''}
					{test.pass_score != null ? ` · đạt từ ${test.pass_score} điểm` : ''}
				</div>
			</div>
		</div>
	);

	return (
		<PublicLayout
			plain
			bare
			title='Bài kiểm tra hội nghị'
			subtitle={seminar.title}
		>
			{header}
			{error && (
				<div
					className={`${styles.alertBox} ${styles.alertError}`}
					role='alert'
				>
					<AlertSvg /> {error}
				</div>
			)}
			{code ? (
				attempt ? (
					<AttemptView
						code={code}
						attempt={attempt}
						deadline={deadline}
						loadedAt={loadedAt}
						loading={loading}
						onAttempt={applyAttempt}
						onReload={reload}
						onLeave={leave}
					/>
				) : (
					!error && <div className={styles.emptyNotice}>Đang tải bài làm...</div>
				)
			) : (
				<EnterForm
					token={token}
					info={info}
					onEntered={enterWith}
				/>
			)}
		</PublicLayout>
	);
}

// QR chung: hướng dẫn từng loại người dự
const ENTER_HINTS = {
	internal: 'Nhập họ tên và mã nhân viên — bài làm ghi đúng vào đăng ký của bạn',
	external: 'Đơn vị khác — nhập họ tên như lúc đăng ký',
} as const;

// Chọn nội viện / ngoại viện → nhập thông tin → (ngoại viện trùng tên) chọn đúng người → mã lượt.
// Không có trong danh sách đăng ký ⇒ chỉ sang trang đăng ký hội nghị.
function EnterForm({
	token,
	info,
	onEntered,
}: {
	token: string;
	info: SeminarTestQrInfo;
	onEntered: (code: string) => void;
}) {
	const { test, seminar } = info;
	const [source, setSource] = useState<Source | ''>('');
	const [fullName, setFullName] = useState('');
	const [staffNumber, setStaffNumber] = useState('');
	const [choices, setChoices] = useState<SeminarTestQrChoice[] | null>(null);
	// Ngoại viện nhưng họ tên chỉ trùng người nội viện
	const [internalMatch, setInternalMatch] = useState(false);
	// Họ tên trùng người ngoại viện đã đăng ký và có vé QR riêng — phải làm bài trên vé
	const [ticketHolder, setTicketHolder] = useState(false);
	// Không có trong danh sách đăng ký — phải đăng ký hội nghị trước
	const [notRegistered, setNotRegistered] = useState(false);
	// Nội viện (họ tên + mã NV) phải qua bước xác nhận — chặn dò mã nhân viên
	const captcha = useCaptcha();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');

	const pickSource = (v: Source) => {
		setSource(v);
		setChoices(null);
		setInternalMatch(false);
		setTicketHolder(false);
		setNotRegistered(false);
		setError('');
	};

	const send = async (extra: { participant_id?: string; as_guest?: boolean } = {}) => {
		if (!source) return;
		const internal = source === 'internal';
		if (internal && !captcha.payload) return setError('Vui lòng hoàn tất bước xác nhận');
		setBusy(true);
		try {
			const r = await enterSeminarTestQr(token, {
				source,
				full_name: fullName.trim(),
				...(internal ? { staff_number: staffNumber.trim(), ...captcha.payload } : {}),
				...extra,
			});
			setError('');
			if ('attempt_code' in r) onEntered(r.attempt_code);
			else if ('choices' in r) setChoices(r.choices);
			else if ('ticket_holder' in r) setTicketHolder(true);
			else if ('not_registered' in r) {
				setChoices(null);
				setInternalMatch(false);
				setTicketHolder(false);
				setNotRegistered(true);
			} else setInternalMatch(true);
		} catch (e) {
			setError(errorMessage(e, 'Không vào được bài kiểm tra'));
		} finally {
			if (internal) captcha.reload(); // mã xác nhận chỉ dùng 1 lần
			setBusy(false);
		}
	};

	const closedText = !test.enabled
		? 'Ban tổ chức chưa mở làm bài qua mã QR này.'
		: test.state === 'off'
			? 'Bài kiểm tra chưa mở — ban tổ chức sẽ mở khi tới giờ.'
			: test.state === 'closed'
				? 'Đã hết thời gian nhận bài kiểm tra.'
				: null;
	if (closedText)
		return (
			<div
				className={`${styles.alertBox} ${styles.alertError}`}
				role='status'
			>
				<AlertSvg /> {closedText}
			</div>
		);

	const note = cmeNote(seminar.grants_cme, test.counts_for_cme);
	const errorBox = error && (
		<div
			className={`${styles.alertBox} ${styles.alertError}`}
			role='alert'
		>
			<AlertSvg /> {error}
		</div>
	);

	const registerLink = info.register_token && (
		<Link
			to={`/hoi-nghi/${info.register_token}`}
			className={styles.submitBtn}
		>
			Đăng ký tham dự
		</Link>
	);

	if (notRegistered)
		return (
			<section className={styles.section}>
				<header className={styles.sectionHead}>
					<h2 className={styles.sectionHeading}>Bạn chưa đăng ký hội nghị</h2>
				</header>
				<div className={styles.sectionBody}>
					<p className={styles.sectionDesc}>
						{source === 'internal' ? 'Nhân viên' : 'Họ tên'} "{fullName.trim()}" chưa có trong danh sách người
						tham dự. Chỉ người đã đăng ký mới làm được bài kiểm tra.
					</p>
					<p className={styles.sectionDesc}>
						{registerLink
							? 'Đăng ký xong bạn nhận mã QR riêng: đưa mã cho ban tổ chức điểm danh, rồi mở chính mã đó để làm bài.'
							: 'Hội nghị không còn nhận đăng ký qua mạng — vui lòng liên hệ ban tổ chức.'}
					</p>
					<div className={`${styles.formFooter} ${styles.formFooterFlat}`}>
						<button
							type='button'
							className={styles.searchBtn}
							onClick={() => setNotRegistered(false)}
						>
							Nhập lại thông tin
						</button>
						{registerLink}
					</div>
				</div>
			</section>
		);

	if (ticketHolder)
		return (
			<section className={styles.section}>
				<header className={styles.sectionHead}>
					<h2 className={styles.sectionHeading}>Bạn đã có mã QR riêng?</h2>
				</header>
				<div className={styles.sectionBody}>
					<p className={styles.sectionDesc}>
						Họ tên "{fullName.trim()}" đã đăng ký và có mã QR riêng. Nếu là bạn, hãy mở vé của mình (ảnh QR đã lưu
						hoặc link trong email) để làm bài. Mất vé thì quét lại QR đăng ký hội nghị, chọn "Xem lại mã QR đã đăng
						ký".
					</p>
					{errorBox}
					<div className={styles.rowList}>
						<button
							type='button'
							className={styles.rowItem}
							disabled={busy}
							onClick={() => void send({ as_guest: true })}
						>
							<span className={styles.courseName}>Không phải tôi</span>
							<span className={styles.courseMeta}>Tôi chưa đăng ký hội nghị</span>
						</button>
					</div>
				</div>
			</section>
		);

	if (internalMatch)
		return (
			<section className={styles.section}>
				<header className={styles.sectionHead}>
					<h2 className={styles.sectionHeading}>Bạn là nhân viên nội viện?</h2>
				</header>
				<div className={styles.sectionBody}>
					<p className={styles.sectionDesc}>
						Họ tên "{fullName.trim()}" có trong danh sách đăng ký nội viện. Nếu là bạn, hãy chọn Nhân viên nội viện
						và nhập mã nhân viên để bài làm được ghi vào đăng ký của bạn.
					</p>
					{errorBox}
					<div className={styles.rowList}>
						<button
							type='button'
							className={styles.rowItem}
							disabled={busy}
							onClick={() => pickSource('internal')}
						>
							<span className={styles.courseName}>Tôi là nhân viên nội viện</span>
							<span className={styles.courseMeta}>Nhập thêm mã nhân viên</span>
						</button>
						<button
							type='button'
							className={styles.rowItem}
							disabled={busy}
							onClick={() => void send({ as_guest: true })}
						>
							<span className={styles.courseName}>Không phải tôi</span>
							<span className={styles.courseMeta}>Tôi chưa đăng ký hội nghị</span>
						</button>
					</div>
				</div>
			</section>
		);

	if (choices)
		return (
			<section className={styles.section}>
				<header className={styles.sectionHead}>
					<h2 className={styles.sectionHeading}>Bạn là ai trong danh sách?</h2>
				</header>
				<div className={styles.sectionBody}>
					<p className={styles.sectionDesc}>
						Có người đăng ký ngoại viện trùng họ tên "{fullName.trim()}". Chọn đúng bạn để bài làm được ghi cho
						bạn.
					</p>
					{errorBox}
					<div className={styles.rowList}>
						{choices.map((c) => (
							<button
								key={c.id}
								type='button'
								className={styles.rowItem}
								disabled={busy}
								onClick={() => void send({ participant_id: c.id })}
							>
								<span className={styles.courseName}>Tôi là {c.full_name}</span>
								<span className={styles.courseMeta}>
									{c.organization ||
										(c.guest ? 'Khách đã vào làm bài trước đó' : 'Chưa ghi đơn vị')}
								</span>
							</button>
						))}
						<button
							type='button'
							className={styles.rowItem}
							disabled={busy}
							onClick={() => void send({ as_guest: true })}
						>
							<span className={styles.courseName}>Không phải tôi</span>
							<span className={styles.courseMeta}>Tôi chưa đăng ký hội nghị</span>
						</button>
					</div>
					<div className={`${styles.formFooter} ${styles.formFooterFlat}`}>
						<button
							type='button'
							className={styles.searchBtn}
							onClick={() => setChoices(null)}
							disabled={busy}
						>
							Nhập lại họ tên
						</button>
					</div>
				</div>
			</section>
		);

	const ready = !!fullName.trim() && (source === 'external' || !!staffNumber.trim());
	return (
		<section className={styles.section}>
			<header className={styles.sectionHead}>
				<h2 className={styles.sectionHeading}>Nhập thông tin để vào làm bài</h2>
			</header>
			<div className={styles.sectionBody}>
				{test.state === 'scheduled' && test.window && (
					<p className={styles.sectionDesc}>Thời gian làm bài: {testWindowText(test.window)}.</p>
				)}
				{note && (
					<p
						className={styles.sectionDesc}
						style={{ marginBottom: 'var(--space-4)' }}
					>
						{note}
					</p>
				)}
				<p
					className={styles.sectionDesc}
					style={{ marginBottom: 'var(--space-4)' }}
				>
					{info.require_check_in
						? 'Chỉ người đã đăng ký hội nghị và đã được điểm danh mới làm được bài.'
						: 'Chỉ người đã đăng ký hội nghị mới làm được bài.'}
					{info.register_token && (
						<>
							{' '}
							Chưa đăng ký? <Link to={`/hoi-nghi/${info.register_token}`}>Đăng ký tham dự</Link>.
						</>
					)}
				</p>
				<SourcePicker
					value={source}
					onChange={pickSource}
					hint={(v) => ENTER_HINTS[v]}
				/>
				{source && (
					<form
						style={{ marginTop: 'var(--space-5)' }}
						onSubmit={(e) => {
							e.preventDefault();
							if (ready) void send();
						}}
					>
						{errorBox}
						<div className={styles.formGrid}>
							<div className={styles.formGroup}>
								<label
									className={styles.label}
									htmlFor='qr-full-name'
								>
									Họ và tên <span className={styles.required}>*</span>
								</label>
								<input
									id='qr-full-name'
									className={styles.input}
									value={fullName}
									onChange={(e) => setFullName(e.target.value)}
									placeholder='VD: Nguyễn Văn An'
									autoComplete='name'
									maxLength={255}
									required
									autoFocus
								/>
							</div>
							{source === 'internal' && (
								<div className={styles.formGroup}>
									<label
										className={styles.label}
										htmlFor='qr-staff-number'
									>
										Mã nhân viên <span className={styles.required}>*</span>
									</label>
									<input
										id='qr-staff-number'
										className={styles.input}
										value={staffNumber}
										onChange={(e) => setStaffNumber(e.target.value.replace(/\D/g, ''))}
										placeholder='VD: 1234'
										inputMode='numeric'
										maxLength={9}
										required
									/>
								</div>
							)}
						</div>
						<div className={`${styles.formFooter} ${styles.formFooterFlat}`}>
							{source === 'internal' && captcha.field}
							<button
								type='submit'
								className={styles.submitBtn}
								disabled={busy || !ready}
							>
								{busy ? 'Đang vào...' : 'Vào làm bài'}
							</button>
						</div>
					</form>
				)}
			</div>
		</section>
	);
}

// Lượt làm bài: người làm + đề (bắt đầu / làm / kết quả)
function AttemptView({
	code,
	attempt,
	deadline,
	loadedAt,
	loading,
	onAttempt,
	onReload,
	onLeave,
}: {
	code: string;
	attempt: SeminarTestAttempt;
	deadline: number | null;
	loadedAt: number;
	loading: boolean;
	onAttempt: (a: SeminarTestAttempt) => void;
	onReload: () => void;
	onLeave: () => void;
}) {
	const t = attempt.test;
	const holder = `${attempt.title_prefix ? `${attempt.title_prefix} ` : ''}${attempt.full_name}`;
	const done = !!t.submitted_at;
	// Đang làm dở (đã nhận đề) thì không cho đổi người
	const working = !!t.questions || !!t.expired;
	const note = cmeNote(attempt.seminar.grants_cme, attempt.counts_for_cme);
	const score = t.score ?? t.correct;
	const max = t.max_score ?? t.total;

	return (
		<>
			<div className={styles.section}>
				<div
					className={styles.sectionBody}
					style={{
						display: 'flex',
						gap: 12,
						alignItems: 'center',
						justifyContent: 'space-between',
						flexWrap: 'wrap',
					}}
				>
					<div>
						<div className={styles.courseName}>{holder}</div>
						<div className={styles.courseMeta}>
							{attempt.source === 'internal' ? 'Nội viện' : 'Ngoại viện'}
							{attempt.organization ? ` · ${attempt.organization}` : ''}
						</div>
					</div>
					{!done && !working && (
						<button
							type='button'
							className={styles.searchBtn}
							onClick={onLeave}
						>
							Không phải tôi
						</button>
					)}
				</div>
			</div>

			<div
				className={`${styles.alertBox} ${attempt.registered ? styles.alertSuccess : styles.alertWarn}`}
				role='status'
			>
				{attempt.registered ? <CheckSvg /> : <AlertSvg />}
				<span>
					{attempt.registered
						? 'Đã khớp với danh sách đăng ký'
						: 'Bạn chưa có trong danh sách đăng ký — hệ thống đã thêm bạn vào danh sách'}
					{' · '}
					{attempt.checked_in
						? 'đã điểm danh'
						: attempt.require_check_in
							? 'chưa điểm danh (phải điểm danh mới làm được bài — gặp ban tổ chức)'
							: attempt.seminar.grants_cme
							? 'chưa điểm danh (cần điểm danh để được cấp CME — báo ban tổ chức)'
							: 'chưa điểm danh'}
					{!attempt.registered &&
						attempt.seminar.grants_cme &&
						(attempt.approved
							? ' · ban tổ chức đã duyệt'
							: ' · cần ban tổ chức duyệt mới được cấp CME')}
				</span>
			</div>

			{done && (
				<div
					className={`${styles.alertBox} ${t.passed === false ? styles.alertError : styles.alertSuccess}`}
					role='status'
				>
					{t.passed === false ? <AlertSvg /> : <CheckSvg />} Đã nộp bài: {score}/{max} điểm
					{t.pass_score != null ? (t.passed ? ' · Đạt' : ' · Chưa đạt') : ''}
				</div>
			)}
			{!done && note && <p className={styles.sectionDesc}>{note}</p>}

			<SeminarTestSection
				draftId={code}
				test={t}
				blockedReason={
					!attempt.qr_enabled
						? 'Ban tổ chức đã tắt làm bài qua mã QR chung của đề này.'
						: attempt.require_check_in && !attempt.checked_in
							? 'Bạn chưa được điểm danh — vui lòng gặp ban tổ chức để điểm danh rồi tải lại trang.'
							: null
				}
				cmeWarn={attempt.seminar.grants_cme && attempt.counts_for_cme}
				deadline={deadline}
				loadedAt={loadedAt}
				loading={loading}
				onStart={async () => onAttempt(await startSeminarTestAttempt(code))}
				onSubmit={async (answers) => {
					await submitSeminarTestAttempt(code, answers);
				}}
				onReload={onReload}
			/>
		</>
	);
}
