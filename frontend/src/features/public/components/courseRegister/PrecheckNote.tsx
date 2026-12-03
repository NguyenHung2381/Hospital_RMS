import { AlertSvg, CheckCircleSvg } from '@/assets/icons';
import type { PrecheckState } from '../../hooks/useFilePrecheck';
import n from './PrecheckNote.module.css';

/**
 * Kết quả máy đọc file vừa chọn (useFilePrecheck) — đặt trong ô file, dưới dòng tên file. Chỉ gợi
 * ý: không chặn gửi. Không có kết luận (máy chủ bận, lỗi mạng, loại không kiểm) thì không hiện gì —
 * sau khi gửi đơn file vẫn được kiểm cho người duyệt.
 */
export function PrecheckNote({ state, changeHint = 'bấm “Đổi file”' }: { state: PrecheckState | null; changeHint?: string }) {
	// Vùng aria-live luôn có mặt khi đã chọn file để trình đọc màn hình báo lúc kết quả về
	if (!state) return null;
	return (
		<div aria-live='polite'>
			<Body
				state={state}
				changeHint={changeHint}
			/>
		</div>
	);
}

function Body({ state, changeHint }: { state: PrecheckState; changeHint: string }) {
	if (state.phase === 'checking')
		return (
			<p className={`${n.line} ${n.checking}`}>
				<span
					className={n.spinner}
					aria-hidden='true'
				/>
				Đang đọc file để kiểm tra đúng loại giấy tờ…
			</p>
		);

	const r = state.result;
	if (r.status !== 'done' || !r.message) return null;

	if (r.level === 'ok')
		return (
			<p className={`${n.line} ${n.ok}`}>
				<CheckCircleSvg aria-hidden='true' />
				{r.message}
			</p>
		);

	if (r.level === 'warn') {
		// Nộp nhầm loại: tiêu đề là câu kết luận; đúng loại nhưng có lỗi (thiếu mặt, trang trắng…):
		// tiêu đề là lỗi đầu tiên, khỏi nói "đúng loại" rồi lại cảnh báo
		const mismatch = r.verdict === 'mismatch';
		const warnings = r.warnings ?? [];
		const title = mismatch || !warnings.length ? r.message : warnings[0].message;
		const rest = mismatch || !warnings.length ? warnings : warnings.slice(1);
		return (
			<div
				className={n.warn}
				role='note'
			>
				<AlertSvg aria-hidden='true' />
				<div className={n.warnBody}>
					<p className={n.warnTitle}>{title}</p>
					{rest.length > 0 && (
						<ul className={n.warnList}>
							{rest.map((w) => (
								<li key={w.code}>{w.message}</li>
							))}
						</ul>
					)}
					<p className={n.warnNext}>
						Nếu chọn nhầm, {changeHint}. Chắc chắn đúng thì cứ gửi — Phòng Đào tạo sẽ xem lại.
					</p>
				</div>
			</div>
		);
	}

	// info: đọc được file nhưng không rõ nội dung (ảnh mờ, chụp nghiêng…)
	return (
		<p className={`${n.line} ${n.muted}`}>
			Máy chưa đọc được nội dung file này — vẫn gửi được, phòng Đào tạo sẽ xem trực tiếp.
		</p>
	);
}
