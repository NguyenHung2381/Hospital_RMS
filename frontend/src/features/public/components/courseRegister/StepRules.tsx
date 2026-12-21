import { useCallback, useEffect, useRef, useState } from 'react';
import type { CourseRegistrationRules } from '../../api/publicApi';
import s from '../../pages/CourseRegisterPublic.module.css';
import { RefreshSvg } from '@/assets/icons';

interface Props {
	rules: CourseRegistrationRules | null;
	/** Tên nội quy hiển thị — trang đăng ký thực hành: "Nội quy thực hành" */
	title?: string;
	loadError: string;
	onRetry: () => void;
	accepted: boolean;
	onAccept: (v: boolean) => void;
	error?: string;
	/** Hiện hết nội quy theo trang, không khung cuộn riêng (trang đăng ký thực hành — nội quy ngắn) */
	flat?: boolean;
}

const HAS_IO = typeof IntersectionObserver !== 'undefined';

// Mục "Nội quy lớp học" (sát cuối trang): đọc hết nội quy rồi mới tích được ô cam kết.
// Câu cam kết lấy nguyên văn từ máy chủ — đúng câu sẽ lưu vào bản ghi xác nhận điện tử.
export function StepRules({ rules, title = 'Nội quy lớp học', loadError, onRetry, accepted, onAccept, error, flat }: Props) {
	const boxRef = useRef<HTMLDivElement>(null);
	const [readAll, setReadAll] = useState(false);

	const endRef = useRef<HTMLParagraphElement>(null);
	// Trình duyệt thiếu IntersectionObserver: đã cuộn khung tới cuối (hoặc nội quy ngắn, không cần cuộn)
	const checkEnd = useCallback(() => {
		const el = boxRef.current;
		if (HAS_IO || !el) return;
		if (el.scrollTop + el.clientHeight >= el.scrollHeight - 8) setReadAll(true);
	}, []);
	useEffect(() => {
		if (HAS_IO) return;
		checkEnd();
		window.addEventListener('resize', checkEnd);
		return () => window.removeEventListener('resize', checkEnd);
	}, [checkEnd, rules]);
	// Dòng "— Hết nội quy —" đã hiện trên màn hình ⇒ đã đọc hết. Đúng cả khi nội quy cuộn trong khung
	// (máy tính: phần bị khung cắt không tính là thấy) lẫn khi hiện hết theo trang (điện thoại, không khung cuộn).
	useEffect(() => {
		const end = endRef.current;
		if (!HAS_IO || !end) return;
		const io = new IntersectionObserver((entries) => {
			if (entries.some((e) => e.isIntersecting)) setReadAll(true);
		});
		io.observe(end);
		return () => io.disconnect();
	}, [rules]);

	if (!rules) {
		return loadError ? (
			<div
				className={s.serverError}
				role='alert'
			>
				<span>
					{loadError}{' '}
					<button
						type='button'
						className={s.linkBtn}
						onClick={onRetry}
					>
						<span className='icon-label'><RefreshSvg aria-hidden='true' />Thử lại</span></button>
				</span>
			</div>
		) : (
			<p className={s.muted}>Đang tải {title.toLowerCase()}...</p>
		);
	}
	// Bản nháp đã tích từ trước thì không bắt đọc lại
	const canAccept = readAll || accepted;
	return (
		<>
			<p className={s.rulesMeta}>
				{title} — phiên bản {rules.version}
			</p>
			<div
				ref={boxRef}
				className={s.rulesBox}
				tabIndex={flat ? undefined : 0}
				role='region'
				aria-label={flat ? title : `${title} — dùng phím mũi tên để cuộn`}
				onScroll={checkEnd}
			>
				<ol className={s.rulesList}>
					{rules.rules.map((r, i) => (
						<li key={i}>{r}</li>
					))}
				</ol>
				<p
					ref={endRef}
					className={s.rulesEnd}
				>
					— Hết nội quy —
				</p>
			</div>
			{!canAccept && (
				<p
					className={s.hint}
					aria-live='polite'
				>
					{flat ? 'Đọc' : 'Cuộn đọc'} hết nội quy để tích ô cam kết bên dưới.
				</p>
			)}
			<label
				id='f-rules'
				className={`${s.agreeRow} ${canAccept ? '' : s.agreeRowDisabled}`}
			>
				<input
					type='checkbox'
					className={s.agreeBox}
					checked={accepted}
					disabled={!canAccept}
					onChange={(e) => onAccept(e.target.checked)}
					aria-invalid={error ? true : undefined}
				/>
				<span>{rules.consent.commitments.rules}</span>
			</label>
			{error && (
				<div
					className={s.fieldError}
					role='alert'
				>
					{error}
				</div>
			)}
		</>
	);
}
