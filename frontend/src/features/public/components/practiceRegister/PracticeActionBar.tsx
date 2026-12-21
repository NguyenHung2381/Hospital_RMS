import { AlertSvg, ArrowRSvg, SendSvg } from '@/assets/icons';
import s from './PracticeRegister.module.css';

interface Props {
	/** Từng mục đã xong chưa — vạch tiến độ trên điện thoại */
	done: boolean[];
	/** Mục cần làm tiếp; null = đã tới bước gửi */
	next: { index: number; label: string } | null;
	submitting: boolean;
	serverError: string;
	errorCount: number;
}

// Chân tờ đăng ký, dính đáy màn hình. Một nút duy nhất luôn làm đúng việc kế tiếp: "Tiếp tục" đưa tới
// mục còn thiếu, xong hết thì thành "Gửi đăng ký".
export function PracticeActionBar({ done, next, submitting, serverError, errorCount }: Props) {
	const left = done.filter((d) => !d).length;
	return (
		<div className={s.bar}>
			<div
				className={s.barSegments}
				aria-hidden='true'
			>
				{done.map((d, i) => (
					<span
						key={i}
						className={d ? s.segDone : i === next?.index ? s.segNext : undefined}
					/>
				))}
			</div>
			{(serverError || errorCount > 0) && (
				<div
					className={s.barError}
					role='alert'
				>
					<AlertSvg aria-hidden='true' />
					<span>{serverError || `Còn ${errorCount} chỗ chưa điền hoặc chưa đúng, xem các dòng chữ đỏ phía trên.`}</span>
				</div>
			)}
			<div className={s.barRow}>
				<p className={s.barText}>
					{next ? (
						<>
							<span className={s.barCount}>Còn {left} mục.</span> Tiếp theo: <strong>{next.label}</strong>
						</>
					) : left > 0 ? (
						'Tích các ô xác nhận ở mục cuối rồi gửi.'
					) : (
						'Đã đủ thông tin, bạn có thể gửi đăng ký.'
					)}
				</p>
				<button
					type='submit'
					className={s.barBtn}
					disabled={submitting}
				>
					{next ? (
						<>
							Tiếp tục <ArrowRSvg aria-hidden='true' />
						</>
					) : (
						<>
							<SendSvg aria-hidden='true' /> {submitting ? 'Đang gửi...' : 'Gửi đăng ký'}
						</>
					)}
				</button>
			</div>
		</div>
	);
}
