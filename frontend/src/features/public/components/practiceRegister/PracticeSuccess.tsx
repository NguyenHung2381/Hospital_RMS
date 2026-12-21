import { useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircleSvg, DownloadSvg } from '@/assets/icons';
import { BrandedQrCode } from '@/shared/components/BrandedQr';
import { programShortName } from '@/features/practice/utils/programText';
import { formatDateOr } from '@/shared/utils/formatDate';
import { useApplicationDownload } from '../../hooks/useApplicationDownload';
import type { RegisterDone } from '../courseRegister/RegisterSuccess';
import s from './PracticeRegister.module.css';

// Màn sau khi gửi đăng ký thực hành: bên trái là các việc phải làm tiếp theo thứ tự (mỗi việc kèm nút
// làm ngay tại chỗ), bên phải là nội dung vừa gửi. Đơn đề nghị thực hành tự tải về máy khi mở màn.
export function PracticeSuccess({ done, onRestart }: { done: RegisterDone; onRestart: () => void }) {
	const headingRef = useRef<HTMLHeadingElement>(null);
	const { busy, error, redownload } = useApplicationDownload(done.application, 'Don-de-nghi-thuc-hanh.docx');
	const filesFailed = done.filesFailed ?? [];
	const zaloUrl = done.zaloUrl ?? null;

	useEffect(() => {
		headingRef.current?.focus();
	}, []);

	const steps: { key: string; title: string; body: ReactNode }[] = [
		...(filesFailed.length
			? [
					{
						key: 'files',
						title: 'Nộp lại giấy tờ còn thiếu',
						body: (
							<p role='alert'>
								Đơn đã lưu nhưng hệ thống chưa nhận được: <strong>{filesFailed.join(', ')}</strong>. Không cần gửi đăng ký lại, bạn vào{' '}
								<Link to='/tra-cuu-don-dang-ky'>Theo dõi đơn đăng ký</Link> bằng số CCCD và ngày sinh để nộp bổ sung.
							</p>
						),
					},
				]
			: []),
		{
			key: 'zalo',
			title: 'Tham gia nhóm Zalo của đợt thực hành',
			body: zaloUrl ? (
				<div className={s.zalo}>
					<BrandedQrCode
						value={zaloUrl}
						size={148}
					/>
					<div>
						<p>
							Lịch thực hành và thông báo của đợt được gửi qua nhóm này. Quét mã bằng Zalo, hoặc bấm nút nếu bạn đang dùng điện
							thoại có Zalo.
						</p>
						<a
							href={zaloUrl}
							target='_blank'
							rel='noopener noreferrer'
							className={s.solidBtn}
						>
							Mở nhóm Zalo
						</a>
					</div>
				</div>
			) : (
				<p>Link nhóm sẽ có trong thư "Thông báo trúng tuyển". Bạn tham gia ngay khi nhận được thư để không lỡ thông báo.</p>
			),
		},
		{
			key: 'paper',
			title: 'In và ký Đơn đề nghị thực hành',
			body: (
				<>
					<p>Đơn đã được tải về máy. Bạn in ra, ký tay và nộp khi đến làm hồ sơ thực hành.</p>
					<button
						type='button'
						className={s.lineBtn}
						onClick={() => void redownload()}
						disabled={busy}
					>
						<DownloadSvg aria-hidden='true' /> {busy ? 'Đang tạo...' : 'Tải lại đơn (.docx)'}
					</button>
					{error && (
						<p
							className={s.pickError}
							role='alert'
						>
							{error}
						</p>
					)}
				</>
			),
		},
		{
			key: 'wait',
			title: 'Chờ phòng Đào tạo xét duyệt',
			body: (
				<p>
					Phòng Đào tạo liên hệ với bạn qua số điện thoại hoặc email đã khai. Xem trạng thái và sửa hồ sơ ở trang{' '}
					<Link to='/tra-cuu-don-dang-ky'>Theo dõi đơn đăng ký</Link> bằng số CCCD.
				</p>
			),
		},
	];

	return (
		<div className={s.success}>
			<div className={s.successMain}>
				<h2
					ref={headingRef}
					tabIndex={-1}
					className={s.successTitle}
				>
					<CheckCircleSvg aria-hidden='true' /> Đã gửi đăng ký thành công
				</h2>
				<p className={s.successText}>Các bước tiếp theo để hoàn tất hồ sơ thực hành của bạn:</p>
				<ol className={s.todo}>
					{steps.map((st, i) => (
						<li key={st.key}>
							<span
								className={s.railDot}
								aria-hidden='true'
							>
								{i + 1}
							</span>
							<div className={s.todoBody}>
								<h3 className={s.todoTitle}>{st.title}</h3>
								{st.body}
							</div>
						</li>
					))}
				</ol>
			</div>

			<aside
				className={s.receipt}
				aria-label='Nội dung đã gửi'
			>
				<h3 className={s.receiptTitle}>Nội dung đã gửi</h3>
				<dl className={s.receiptList}>
					<div>
						<dt>Người thực hành</dt>
						<dd>{done.name}</dd>
					</div>
					<div>
						<dt>Đợt thực hành</dt>
						<dd>{done.course}</dd>
					</div>
					{done.program && (
						<div>
							<dt>Chương trình</dt>
							<dd>{programShortName(done.program)}</dd>
						</div>
					)}
					{done.start && (
						<div>
							<dt>Bắt đầu</dt>
							<dd>{formatDateOr(done.start)}</dd>
						</div>
					)}
					{done.email && (
						<div>
							<dt>Thư xác nhận gửi tới</dt>
							<dd>{done.email}</dd>
						</div>
					)}
				</dl>
				{done.email && <p className={s.receiptNote}>Chưa thấy thư thì xem mục thư rác.</p>}
				{done.profileUpdate && (
					<p
						className={s.receiptNote}
						role='status'
					>
						{done.profileUpdate.ok
							? ['Hồ sơ của bạn trong hệ thống đã được cập nhật theo thông tin vừa khai.', ...done.profileUpdate.skipped].join(' ')
							: `Đăng ký đã gửi, nhưng chưa cập nhật được hồ sơ của bạn: ${done.profileUpdate.message}`}
					</p>
				)}
				<button
					type='button'
					className={s.moreRounds}
					onClick={onRestart}
				>
					Gửi một đăng ký khác
				</button>
			</aside>
		</div>
	);
}
