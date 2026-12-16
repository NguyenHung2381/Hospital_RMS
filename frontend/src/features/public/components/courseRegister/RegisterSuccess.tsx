import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertSvg, CheckCircleSvg, DownloadSvg, MessageSvg } from '@/assets/icons';
import { BrandedQrCode } from '@/shared/components/BrandedQr';
import { saveBlob } from '@/shared/utils/saveBlob';
import { formatDateOr } from '../../../../shared/utils/formatDate';
import { downloadDraftApplication, type DraftApplicationPayload, type RegistrationSource } from '../../api/publicApi';
import s from '../../pages/CourseRegisterPublic.module.css';
import portal from '../../pages/PublicPortal.module.css';

export interface RegisterDone {
	source: RegistrationSource;
	name: string;
	email: string;
	course: string;
	program: string | null;
	start: string | null;
	/** Dữ liệu vừa khai — để tải lại Đơn đăng ký học điền sẵn (in, ký tay, nộp ngày khai giảng) */
	application: DraftApplicationPayload;
	/** Giấy tờ máy chủ chưa gắn được vào đơn (đơn đã lưu) — cần nộp lại ở Tra cứu đơn */
	filesFailed?: string[];
	/** Tên các giấy tờ đã gửi kèm thành công (theo danh sách máy chủ) */
	filesSent?: string[];
	/** Giấy tờ được phép nộp sau mà người đăng ký để trống */
	filesLater?: string[];
	/** Link nhóm Zalo của lớp (máy chủ trả sau khi gửi) — null: lớp chưa có nhóm */
	zaloUrl?: string | null;
	/** Nhân viên đã đăng nhập: kết quả cập nhật lại hồ sơ học viên theo thông tin vừa khai */
	profileUpdate?: { ok: true; skipped: string[] } | { ok: false; message: string };
}

// Màn sau khi gửi đăng ký: nhóm Zalo của lớp (QR + link, nhắc tham gia ngay), Đơn đăng ký học (tự tải
// về máy khi mở màn; ngoại viện nộp bản giấy ngày khai giảng, nội viện đã đính kèm đơn đã ký lúc gửi —
// bản tải về để lưu), việc cần làm tiếp.
// Không còn mã đăng ký (bỏ 2026-12) — theo dõi đơn bằng số CCCD.
export function RegisterSuccess({ done, onRestart }: { done: RegisterDone; onRestart: () => void }) {
	const [busy, setBusy] = useState(false);
	const [downloadError, setDownloadError] = useState('');
	// Đã tự tải đơn về máy lúc mở màn này
	const [autoSaved, setAutoSaved] = useState(false);
	const headingRef = useRef<HTMLHeadingElement>(null);
	// Chặn tải 2 lần khi StrictMode chạy effect 2 lượt (ref giữ nguyên giữa 2 lượt)
	const autoStarted = useRef(false);
	const filesFailed = done.filesFailed ?? [];
	const internal = done.source === 'internal';
	const zaloUrl = done.zaloUrl ?? null;
	const startText = done.start ? ` (${formatDateOr(done.start)})` : '';

	const download = async () => {
		setBusy(true);
		setDownloadError('');
		try {
			saveBlob(await downloadDraftApplication(done.application), 'Don-dang-ky-hoc.docx');
			return true;
		} catch (err) {
			setDownloadError(err instanceof Error ? err.message : 'Không tạo được đơn, vui lòng thử lại');
			return false;
		} finally {
			setBusy(false);
		}
	};

	useEffect(() => {
		headingRef.current?.focus();
		// Tự tải Đơn đăng ký học về máy ngay (cả nội viện lẫn ngoại viện — quyết định 2026-12-16)
		if (autoStarted.current) return;
		autoStarted.current = true;
		void download().then((ok) => ok && setAutoSaved(true));
		// eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ 1 lần khi mở màn
	}, []);

	return (
		<div className={s.done}>
			<div className={s.doneIcon}>
				<CheckCircleSvg />
			</div>
			<h2
				ref={headingRef}
				tabIndex={-1}
				className={s.doneTitle}
			>
				Đã gửi đăng ký thành công
			</h2>
			<p className={s.doneText}>
				Phòng Đào tạo sẽ xét duyệt và liên hệ với bạn qua số điện thoại hoặc email đã khai.
			</p>

			<ZaloGroupCard url={zaloUrl} />

			<div className={s.codeCard}>
				<span className={s.codeLabel}>Đơn đăng ký học</span>
				<span className={s.codeHint}>
					{autoSaved
						? 'Đơn đã điền sẵn thông tin bạn vừa khai đã được tải về máy (thư mục Tải về)'
						: 'Tải đơn đã điền sẵn thông tin bạn vừa khai'}
					{internal ? (
						' để lưu. Bản đã ký bạn đã đính kèm khi gửi đăng ký.'
					) : (
						<>
							{autoSaved ? '. In ra' : ', in ra'}, ký tay và <strong>nộp bản giấy vào ngày khai giảng</strong>
							{startText}.
						</>
					)}
				</span>
				<div className={s.codeRow}>
					<button
						type='button'
						className={s.ghostBtn}
						onClick={() => void download()}
						disabled={busy}
					>
						<DownloadSvg />
						{busy ? 'Đang tạo...' : autoSaved ? 'Tải lại Đơn đăng ký học (.docx)' : 'Tải Đơn đăng ký học (.docx)'}
					</button>
				</div>
				{downloadError && (
					<span
						className={s.fieldError}
						role='alert'
					>
						{downloadError}
					</span>
				)}
			</div>

			{filesFailed.length > 0 && (
				<div
					className={`${portal.alertBox} ${portal.alertWarn}`}
					role='alert'
				>
					<AlertSvg />
					<span>
						Đơn đã lưu, nhưng hệ thống chưa nhận được {filesFailed.length} giấy tờ: {filesFailed.join(', ')}. Đừng gửi đăng ký
						lại — vào{' '}
						<Link to='/tra-cuu-don-dang-ky'>Theo dõi đơn đăng ký</Link> bằng số CCCD
						để nộp lại các giấy tờ này.
					</span>
				</div>
			)}

			<section className={s.nextSteps}>
				<h3 className={s.nextTitle}>Việc cần làm tiếp theo</h3>
				<ol className={s.nextList}>
					{filesFailed.length > 0 && (
						<li>Nộp lại giấy tờ còn thiếu ({filesFailed.join(', ')}) ở trang Theo dõi đơn đăng ký.</li>
					)}
					{(done.filesSent?.length ?? 0) > 0 && <li>Đã nộp kèm: {done.filesSent!.join(', ').toLowerCase()}.</li>}
					{(done.filesLater?.length ?? 0) > 0 && (
						<li>
							Chưa nộp: {done.filesLater!.join(', ').toLowerCase()} — bổ sung ở trang Theo dõi đơn đăng ký nếu cần.
						</li>
					)}
					{zaloUrl ? (
						<li>
							Tham gia <strong>nhóm Zalo của lớp</strong> ngay (mã QR ở trên) để nhận thông báo khai giảng, lịch học.
						</li>
					) : (
						<li>
							Khi đơn được duyệt, Trung tâm gửi thư "Thông báo trúng tuyển" kèm{' '}
							<strong>link tham gia nhóm Zalo của lớp</strong> — tham gia ngay để nhận thông báo khai giảng, lịch học.
						</li>
					)}
					{!internal && <li>In, ký tay Đơn đăng ký học và nộp bản giấy vào ngày khai giảng{startText}.</li>}
					<li>
						Theo dõi kết quả và thay file khi cần ở trang Theo dõi đơn đăng ký (nhập số CCCD), khi đơn còn chờ duyệt.
					</li>
				</ol>
				<p className={s.hint}>
					Phát hiện khai sai sau khi gửi? Khi đơn còn chờ duyệt, vào trang Theo dõi đơn đăng ký (nhập số CCCD) và chọn
					"Sửa thông tin đã khai".
				</p>
			</section>

			<dl className={s.doneCard}>
				<div>
					<dt>Học viên</dt>
					<dd>{done.name}</dd>
				</div>
				<div>
					<dt>Khóa học</dt>
					<dd>{done.course}</dd>
				</div>
				{done.program && (
					<div>
						<dt>Chương trình</dt>
						<dd>{done.program}</dd>
					</div>
				)}
				{done.start && (
					<div>
						<dt>Khai giảng</dt>
						<dd>{formatDateOr(done.start)}</dd>
					</div>
				)}
			</dl>
			{done.email && (
				<p className={s.hint}>
					Thư xác nhận đã nhận đơn sẽ gửi tới {done.email}. Chưa thấy thư thì xem mục thư rác.
				</p>
			)}
			{done.profileUpdate && (
				<p
					className={s.hint}
					role='status'
				>
					{done.profileUpdate.ok
						? 'Hồ sơ học viên của bạn trong hệ thống đã được cập nhật theo thông tin vừa khai.'
						: `Đăng ký đã gửi, nhưng chưa cập nhật được hồ sơ học viên của bạn: ${done.profileUpdate.message}`}
					{done.profileUpdate.ok && done.profileUpdate.skipped.map((m) => ` ${m}`).join('')}
				</p>
			)}

			<div className={s.doneActions}>
				<button
					type='button'
					className={s.ghostBtn}
					onClick={onRestart}
				>
					Đăng ký khóa khác
				</button>
				<Link
					to='/tra-cuu-don-dang-ky'
					className={s.ghostBtn}
				>
					Theo dõi đơn đăng ký
				</Link>
			</div>
		</div>
	);
}

// Nhóm Zalo của lớp: cảnh báo phải tham gia (thông báo khai giảng / lịch học chỉ gửi qua nhóm) + QR để
// quét bằng Zalo trên điện thoại + nút mở link (đang dùng điện thoại thì bấm thẳng). Lớp chưa có nhóm
// thì chỉ nhắc: link sẽ có trong thư trúng tuyển.
function ZaloGroupCard({ url }: { url: string | null }) {
	return (
		<section
			className={s.zaloCard}
			aria-labelledby='zalo-group-title'
		>
			<h3
				id='zalo-group-title'
				className={s.zaloTitle}
			>
				<span className='icon-label'>
					<MessageSvg aria-hidden='true' />
					Tham gia nhóm Zalo của lớp
				</span>
			</h3>
			<p
				className={s.zaloWarn}
				role='note'
			>
				<AlertSvg aria-hidden='true' />
				<span>
					Thông báo khai giảng, lịch học và các thay đổi của lớp <strong>gửi qua nhóm Zalo</strong>.{' '}
					{url
						? 'Vui lòng tham gia nhóm ngay để không bỏ lỡ.'
						: 'Link nhóm sẽ có trong thư "Thông báo trúng tuyển" — vui lòng tham gia ngay khi nhận được thư.'}
				</span>
			</p>
			{url && (
				<div className={s.zaloBody}>
					<BrandedQrCode
						value={url}
						size={180}
					/>
					<div className={s.zaloActions}>
						<span className={s.codeHint}>Quét mã bằng ứng dụng Zalo (mục Quét mã QR).</span>
						<span className={s.codeHint}>Đang dùng điện thoại có Zalo? Bấm nút dưới đây.</span>
						<a
							href={url}
							target='_blank'
							rel='noopener noreferrer'
							className={s.zaloBtn}
						>
							Mở nhóm Zalo của lớp
						</a>
					</div>
				</div>
			)}
		</section>
	);
}
