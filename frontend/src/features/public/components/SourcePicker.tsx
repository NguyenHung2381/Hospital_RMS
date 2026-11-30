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
			{SOURCES.map(([v, label, defaultHint]) => (
				<div
					key={v}
					className={`${styles.courseCard} ${value === v ? styles.courseCardActive : ''}`}
					role='radio'
					aria-checked={value === v}
					tabIndex={0}
					onClick={() => onChange(v)}
					onKeyDown={(e) => {
						if (e.key === 'Enter' || e.key === ' ') {
							e.preventDefault();
							onChange(v);
						}
					}}
				>
					<div className={styles.courseName}>{label}</div>
					<div className={styles.courseMeta}>{hint ? hint(v) : defaultHint}</div>
				</div>
			))}
		</div>
	);
}
