import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertSvg, CheckCircleSvg, DownloadSvg, MessageSvg } from '@/assets/icons';
import { BrandedQrCode } from '@/shared/components/BrandedQr';
import { saveBlob } from '@/shared/utils/saveBlob';
import { formatDateOr } from '../../../../shared/utils/formatDate';
import {
	downloadDraftApplication,
	type CourseKind,
	type DraftApplicationPayload,
	type RegistrationSource,
} from '../../api/publicApi';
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
	/** Link nhóm Zalo của lớp (máy chủ trả sau khi gửi) — null: lớp chưa có nhóm */
	zaloUrl?: string | null;
	/** Nhân viên đã đăng nhập: kết quả cập nhật lại hồ sơ học viên theo thông tin vừa khai */
	profileUpdate?: { ok: true; skipped: string[] } | { ok: false; message: string };
	/** 'gphn': đơn là Đơn đề nghị thực hành, nộp ngày bắt đầu thực hành */
	kind?: CourseKind;
}

// Màn sau khi gửi đăng ký: nhóm Zalo của lớp (QR + link, nhắc tham gia ngay), việc cần làm tiếp. Đơn đăng
// ký học tự tải về máy khi mở màn (cả nội viện lẫn ngoại viện in, ký tay, nộp ngày khai giảng).
// Không còn mã đăng ký (bỏ 2026-12) — theo dõi đơn bằng số CCCD + ngày sinh.
export function RegisterSuccess({ done, onRestart }: { done: RegisterDone; onRestart: () => void }) {
	const headingRef = useRef<HTMLHeadingElement>(null);
	// Chặn tải 2 lần khi StrictMode chạy effect 2 lượt (ref giữ nguyên giữa 2 lượt)
	const autoStarted = useRef(false);
	const filesFailed = done.filesFailed ?? [];
	const gphn = done.kind === 'gphn';
	const docName = gphn ? 'Đơn đề nghị thực hành' : 'Đơn đăng ký học';
	const zaloUrl = done.zaloUrl ?? null;

	const [busy, setBusy] = useState(false);
	const [downloadError, setDownloadError] = useState('');

	const download = () => downloadDraftApplication(done.application).then((blob) => saveBlob(blob, gphn ? 'Don-de-nghi-thuc-hanh.docx' : 'Don-dang-ky-hoc.docx'));

	// Bấm nút tải lại: chỉ lỗi ở lượt bấm này mới báo (lượt tự tải lúc mở màn lỗi thì im lặng)
	const redownload = async () => {
		setBusy(true);
		setDownloadError('');
		try {
			await download();
		} catch (err) {
			setDownloadError(err instanceof Error ? err.message : 'Không tạo được đơn, vui lòng thử lại');
		} finally {
			setBusy(false);
		}
	};

	useEffect(() => {
		headingRef.current?.focus();
		// Tự tải Đơn đăng ký học về máy ngay (cả nội viện lẫn ngoại viện — quyết định 2026-12-16). Lỗi thì
		// bỏ qua: người đăng ký bấm nút tải ở ô Đơn đăng ký học hoặc tải ở trang Theo dõi đơn đăng ký.
		if (autoStarted.current) return;
		autoStarted.current = true;
		download().catch(() => {});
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
				<span className={s.codeLabel}>{docName}</span>
				<span className={s.codeHint}>
					Đơn đã được tải về máy (thư mục Tải về). Vui lòng in ra, ký tay và{' '}
					<strong>{gphn ? 'nộp khi đến làm hồ sơ thực hành' : 'nộp vào ngày khai giảng'}</strong>.
				</span>
				<button
					type='button'
					className={s.ghostBtn}
					onClick={() => void redownload()}
					disabled={busy}
				>
					<DownloadSvg />
					{busy ? 'Đang tạo...' : `Tải ${docName} (.docx)`}
				</button>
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
						<Link to='/tra-cuu-don-dang-ky'>Theo dõi đơn đăng ký</Link> bằng số CCCD và ngày sinh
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
					<li>Tham gia nhóm lớp Zalo để cập nhật thông báo khai giảng và lịch học.</li>
					<li>In và ký tay đơn đăng ký, nộp lại vào ngày khai giảng.</li>
					<li>
						Tra cứu và chỉnh sửa hồ sơ tại trang <Link to='/tra-cuu-don-dang-ky'>Theo dõi đơn đăng ký</Link> (sử dụng số
						CCCD để đăng nhập/tra cứu).
					</li>
				</ol>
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
						<p className={s.zaloHint}>Quét mã bằng ứng dụng Zalo (mục Quét mã QR).</p>
						<p className={s.zaloHint}>Đang dùng điện thoại có Zalo? Bấm nút dưới đây.</p>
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
