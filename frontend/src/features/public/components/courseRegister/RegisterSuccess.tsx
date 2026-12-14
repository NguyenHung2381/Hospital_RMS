import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertSvg, CheckCircleSvg, DownloadSvg } from '@/assets/icons';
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
	/** Nhân viên đã đăng nhập: kết quả cập nhật lại hồ sơ học viên theo thông tin vừa khai */
	profileUpdate?: { ok: true; skipped: string[] } | { ok: false; message: string };
}

// Màn sau khi gửi đăng ký: tải Đơn đăng ký học (nộp bản giấy ngày khai giảng), việc cần làm tiếp.
// Không còn mã đăng ký (bỏ 2026-12) — theo dõi đơn bằng số CCCD.
export function RegisterSuccess({ done, onRestart }: { done: RegisterDone; onRestart: () => void }) {
	const [busy, setBusy] = useState(false);
	const [downloadError, setDownloadError] = useState('');
	const headingRef = useRef<HTMLHeadingElement>(null);
	const filesFailed = done.filesFailed ?? [];
	const startText = done.start ? ` (${formatDateOr(done.start)})` : '';

	useEffect(() => {
		headingRef.current?.focus();
	}, []);

	const download = async () => {
		setBusy(true);
		setDownloadError('');
		try {
			saveBlob(await downloadDraftApplication(done.application), 'Don-dang-ky-hoc.docx');
		} catch (err) {
			setDownloadError(err instanceof Error ? err.message : 'Không tạo được đơn, vui lòng thử lại');
		} finally {
			setBusy(false);
		}
	};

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

			<div className={s.codeCard}>
				<span className={s.codeLabel}>Đơn đăng ký học</span>
				<span className={s.codeHint}>
					Tải đơn đã điền sẵn thông tin bạn vừa khai, in ra, ký tay và <strong>nộp bản giấy vào ngày khai giảng</strong>
					{startText}.
				</span>
				<div className={s.codeRow}>
					<button
						type='button'
						className={s.ghostBtn}
						onClick={() => void download()}
						disabled={busy}
					>
						<DownloadSvg />
						{busy ? 'Đang tạo...' : 'Tải Đơn đăng ký học (.docx)'}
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
					<li>
						Khi đơn được duyệt, Trung tâm gửi thư "Thông báo trúng tuyển" kèm <strong>link tham gia nhóm Zalo của lớp</strong>{' '}
						— tham gia nhóm để nhận lịch học, thông tin học phí và thông báo của lớp.
					</li>
					<li>In, ký tay Đơn đăng ký học và nộp bản giấy vào ngày khai giảng{startText}.</li>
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
