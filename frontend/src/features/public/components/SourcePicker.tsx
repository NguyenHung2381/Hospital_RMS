import styles from '../pages/PublicPortal.module.css';

export const HOSPITAL = 'Bệnh viện Hữu nghị Đa khoa Nghệ An';
export type Source = 'internal' | 'external';
const SOURCES = [
	['internal', 'Nhân viên nội viện', `Nhân viên ${HOSPITAL} — chỉ cần họ tên và mã nhân viên`],
	['external', 'Ngoại viện', 'Đơn vị khác — nhập đầy đủ thông tin'],
] as const;

// Chọn nội viện / ngoại viện (thẻ radio) — dùng cho đăng ký, tra lại vé, làm bài qua QR chung
export function SourcePicker({
	value,
	onChange,
	hint,
}: {
	value: Source | '';
	onChange: (v: Source) => void;
	hint?: (v: Source) => string;
}) {
	return (
		<div
			className={styles.courseList}
			role='radiogroup'
			aria-label='Nội viện / Ngoại viện'
		>
			{SOURCES.map(([v, label, defaultHint], idx) => (
				<div
					key={v}
					className={`${styles.courseCard} ${value === v ? styles.courseCardActive : ''}`}
					role='radio'
					aria-checked={value === v}
					// Nhóm radio: chỉ 1 ô nằm trong thứ tự Tab, mũi tên chuyển lựa chọn (như radio thật)
					tabIndex={value === v || (!value && idx === 0) ? 0 : -1}
					onClick={() => onChange(v)}
					onKeyDown={(e) => {
						if (e.key === 'Enter' || e.key === ' ') {
							e.preventDefault();
							onChange(v);
							return;
						}
						const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
						if (!step) return;
						e.preventDefault();
						const next = (idx + step + SOURCES.length) % SOURCES.length;
						onChange(SOURCES[next][0]);
						const sib = e.currentTarget.parentElement?.children[next] as HTMLElement | undefined;
						sib?.focus();
					}}
				>
					<div className={styles.courseName}>{label}</div>
					<div className={styles.courseMeta}>{hint ? hint(v) : defaultHint}</div>
				</div>
			))}
		</div>
	);
}
