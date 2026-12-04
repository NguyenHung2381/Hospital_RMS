import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertSvg, CheckCircleSvg, CopySvg } from '@/assets/icons';
import { formatDateOr } from '../../../../shared/utils/formatDate';
import type { RegistrationSource } from '../../api/publicApi';
import s from '../../pages/CourseRegisterPublic.module.css';
import portal from '../../pages/PublicPortal.module.css';

export interface RegisterDone {
	code: string;
	source: RegistrationSource;
	name: string;
	email: string;
	course: string;
	program: string | null;
	start: string | null;
	/** Nội viện: đã đính kèm tờ trình đã duyệt lúc gửi (chưa thì nộp bổ sung sau) */
	proposalAttached?: boolean;
	/** Giấy tờ máy chủ chưa gắn được vào đơn (đơn đã lưu) — cần nộp lại ở Tra cứu đơn */
	filesFailed?: string[];
	/** Tên các giấy tờ đã gửi kèm thành công (theo danh sách máy chủ) */
	filesSent?: string[];
	/** Giấy tờ được phép nộp sau mà người đăng ký để trống */
	filesLater?: string[];
	/** Nhân viên đã đăng nhập: kết quả cập nhật lại hồ sơ học viên theo thông tin vừa khai */
	profileUpdate?: { ok: true; skipped: string[] } | { ok: false; message: string };
}

// Màn sau khi gửi đăng ký: mã đăng ký, việc cần làm tiếp (không còn nút tải đơn — bỏ 2026-12-03)
export function RegisterSuccess({ done, onRestart }: { done: RegisterDone; onRestart: () => void }) {
	const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
	const headingRef = useRef<HTMLHeadingElement>(null);
	const internal = done.source === 'internal';
	const filesFailed = done.filesFailed ?? [];

	useEffect(() => {
		headingRef.current?.focus();
	}, []);

	const copy = async () => {
		try {
			await navigator.clipboard.writeText(done.code);
			setCopied('ok');
		} catch {
			setCopied('fail');
		}
		window.setTimeout(() => setCopied(null), 4000);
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
				{internal
					? done.proposalAttached
						? 'Đăng ký và tờ trình đã được gửi. Phòng Đào tạo sẽ kiểm tra và liên hệ với bạn qua số điện thoại hoặc email đã khai.'
						: 'Đăng ký đã được gửi. Bạn còn cần nộp bổ sung tờ trình đã duyệt — xem hướng dẫn bên dưới.'
					: 'Phòng Đào tạo sẽ xét duyệt và liên hệ với bạn qua số điện thoại hoặc email đã khai.'}
			</p>

			<div className={s.codeCard}>
				<span className={s.codeLabel}>Mã đăng ký của bạn</span>
				<div className={s.codeRow}>
					<code
						className={s.codeValue}
						aria-label={`Mã đăng ký ${done.code}`}
					>
						{done.code}
					</code>
					<button
						type='button'
						className={s.ghostBtn}
						onClick={copy}
					>
						<CopySvg /> Sao chép
					</button>
				</div>
				<span
					className={s.codeHint}
					aria-live='polite'
				>
					{copied === 'ok'
						? 'Đã sao chép mã.'
						: copied === 'fail'
							? 'Không sao chép tự động được, hãy bôi đen mã rồi sao chép.'
							: 'Hãy ghi lại mã này để đối chiếu khi liên hệ Phòng Đào tạo. Theo dõi đơn chỉ cần số CCCD.'}
				</span>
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
				{internal ? (
					<ol className={s.nextList}>
						{done.proposalAttached ? (
							<li>Đã nộp kèm: Tờ trình đã duyệt.</li>
						) : (
							<li>
								Khi tờ trình được khoa/phòng và Ban giám đốc duyệt, scan hoặc chụp rõ nét rồi nộp bổ sung ở trang Tra cứu
								đơn đăng ký (mã đăng ký ở trên) hoặc mục "Đơn đăng ký của tôi" ở cổng nhân viên — trước khi đơn được xét
								duyệt.
							</li>
						)}
						<li>Chờ phòng Đào tạo xét duyệt; kết quả báo qua email / điện thoại.</li>
						{done.proposalAttached && (
							<li>
								Cần thay file (ảnh mờ, nhầm file)? Khi đơn còn chờ duyệt, vào trang Theo dõi đơn đăng ký hoặc mục "Đơn
								đăng ký của tôi" ở cổng nhân viên.
							</li>
						)}
					</ol>
				) : (
					<ol className={s.nextList}>
						{filesFailed.length > 0 && (
							<li>Nộp lại giấy tờ còn thiếu ({filesFailed.join(', ')}) ở trang Theo dõi đơn đăng ký.</li>
						)}
						{(done.filesSent?.length ?? 0) > 0 && <li>Đã nộp kèm: {done.filesSent!.join(', ').toLowerCase()}.</li>}
						{(done.filesLater?.length ?? 0) > 0 && (
							<li>
								Còn nộp sau: {done.filesLater!.join(', ').toLowerCase()} — bổ sung ở trang Theo dõi đơn đăng ký trước
								ngày khai giảng.
							</li>
						)}
						<li>
							Theo dõi kết quả và thay file khi cần ở trang Theo dõi đơn đăng ký (nhập số CCCD), khi đơn còn chờ
							duyệt.
						</li>
					</ol>
				)}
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
					Thư xác nhận kèm mã đăng ký sẽ gửi tới {done.email}. Chưa thấy thư thì xem mục thư rác.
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
