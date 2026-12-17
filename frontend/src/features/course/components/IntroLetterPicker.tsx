import { useEffect, useRef, useState } from 'react';
import { DownloadSvg } from '@/assets/icons';
import { formatDateVN } from '@/shared/utils/formatDate';
import type { PracticeDocumentInfo } from '../api/courseApi';
import { savePracticeDocumentFor } from '../utils/practiceDocuments';
import courses from '../pages/Courses.module.css';
import styles from './IntroLetterPicker.module.css';

type Rotation = PracticeDocumentInfo['rotations'][number];

const pad2 = (n: number) => String(n).padStart(2, '0');
const todayKey = () => {
	const d = new Date();
	return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
};
const deptOf = (r: Rotation) => r.department_name || r.label;

/**
 * Chọn khoa cần in Giấy giới thiệu chuyển khoa — các tờ đã chọn ghép 1 file Word (mỗi khoa
 * 1 trang). Mặc định chọn mọi vòng trừ vòng không đạt.
 */
export function IntroLetterPicker({
	id,
	enrollmentId,
	who,
	rotations,
	sign,
	busy,
	onBusy,
	onClose,
}: {
	id: string;
	enrollmentId: string;
	who: string;
	rotations: Rotation[];
	sign: boolean;
	busy: boolean;
	onBusy: (busy: boolean) => void;
	onClose: () => void;
}) {
	const [picked, setPicked] = useState(() => new Set(rotations.filter((r) => r.result !== 'fail').map((r) => r.id)));
	const today = todayKey();
	const upcoming = rotations.filter((r) => r.start_date && r.start_date >= today && r.result !== 'fail');
	const all = picked.size === rotations.length;
	const some = picked.size > 0 && !all;

	const bulkRef = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (bulkRef.current) bulkRef.current.indeterminate = some;
	}, [some]);

	const toggle = (rid: string) =>
		setPicked((s) => {
			const next = new Set(s);
			if (next.has(rid)) next.delete(rid);
			else next.add(rid);
			return next;
		});
	const download = async () => {
		onBusy(true);
		await savePracticeDocumentFor(
			enrollmentId,
			'giay-gioi-thieu',
			who,
			rotations.filter((r) => picked.has(r.id)).map((r) => r.id),
			sign,
		);
		onBusy(false);
	};

	return (
		<section
			id={id}
			className={styles.picker}
			aria-labelledby={`${id}-title`}
		>
			<div className={styles.head}>
				<h4
					id={`${id}-title`}
					className={styles.title}
				>
					In giấy giới thiệu chuyển khoa
				</h4>
				<span className={styles.sub}>Chọn khoa cần in — các giấy đã chọn ghép thành 1 file Word, mỗi khoa 1 trang.</span>
			</div>

			<div className={styles.bulk}>
				<label className={styles.bulkCheck}>
					<input
						ref={bulkRef}
						type='checkbox'
						checked={all}
						disabled={busy}
						onChange={() => setPicked(all ? new Set() : new Set(rotations.map((r) => r.id)))}
					/>
					<span>
						Chọn tất cả{' '}
						<span className={styles.count}>
							· đã chọn {picked.size}/{rotations.length} khoa
						</span>
					</span>
				</label>
				{upcoming.length > 0 && upcoming.length < rotations.length && (
					<button
						type='button'
						className={styles.linkBtn}
						disabled={busy}
						onClick={() => setPicked(new Set(upcoming.map((r) => r.id)))}
						title={`Chỉ chọn ${upcoming.length} khoa có ngày vào từ hôm nay trở đi`}
					>
						Chỉ khoa sắp vào ({upcoming.length})
					</button>
				)}
			</div>

			<ul className={styles.list}>
				{rotations.map((r, i) => {
					const on = picked.has(r.id);
					const past = !!r.start_date && r.start_date < today;
					return (
						<li key={r.id}>
							<label className={`${styles.row} ${on ? '' : styles.off}`}>
								<input
									type='checkbox'
									checked={on}
									disabled={busy}
									onChange={() => toggle(r.id)}
								/>
								<span className={styles.idx}>{i + 1}</span>
								<span className={styles.name}>
									<span className={styles.dept}>{deptOf(r)}</span>
									{r.round_title && <span className={styles.round}>{r.round_title}</span>}
								</span>
								<span className={`${styles.when} ${past ? styles.past : ''}`}>
									{r.start_date ? (
										<>
											<span className={styles.whenLabel}>vào khoa</span>
											{formatDateVN(r.start_date)}
										</>
									) : (
										<span className={styles.whenLabel}>chưa xếp ngày</span>
									)}
									{r.result === 'fail' && <span className={styles.fail}>Không đạt</span>}
								</span>
							</label>
						</li>
					);
				})}
			</ul>

			<div className={styles.foot}>
				<button
					type='button'
					className={courses.btnGhost}
					disabled={busy}
					onClick={onClose}
				>
					Đóng
				</button>
				<button
					type='button'
					className={courses.btnPrimary}
					disabled={busy || picked.size === 0}
					onClick={download}
				>
					<span className='icon-label'>
						<DownloadSvg aria-hidden='true' />
						{busy ? 'Đang tạo…' : picked.size ? `Tải ${picked.size} giấy giới thiệu` : 'Chọn ít nhất 1 khoa'}
					</span>
				</button>
				<span className={styles.note}>
					Ngày ký = 2 ngày làm việc trước ngày vào khoa. Tải riêng 1 khoa ở nút “Giấy giới thiệu” của từng vòng bên
					dưới.
				</span>
			</div>
		</section>
	);
}
