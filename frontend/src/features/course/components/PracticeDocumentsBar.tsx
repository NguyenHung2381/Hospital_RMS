import { useEffect, useId, useState } from 'react';
import { CheckSmSvg, ChevDSvg, DocSvg, DownloadSvg, WarnSvg } from '@/assets/icons';
import {
	getPracticeDocuments,
	type PracticeDocumentInfo,
	type PracticeDocumentType,
} from '../api/courseApi';
import { savePracticeDocument } from '../utils/practiceDocuments';
import { IntroLetterPicker } from './IntroLetterPicker';
import courses from '../pages/Courses.module.css';
import styles from './PracticeDocumentsBar.module.css';
import { SignToggle } from '../../signing/components/SignToggle';
import { useSignPreference } from '../../signing/hooks/useSignPreference';

// Khối "Giấy tờ chung" của hồ sơ thực hành GPHN, nhóm theo thời điểm dùng: khi nhận hồ sơ
// (Đơn đề nghị, Hợp đồng, Quyết định phân công NHD, Giấy gửi xe) · theo từng vòng (Phiếu nhận
// xét — .zip mọi vòng; Giấy giới thiệu chuyển khoa — chọn khoa, ghép 1 file Word) · khi hoàn
// thành (Giấy xác nhận). Mỗi giấy 1 dòng kèm ô còn thiếu dữ liệu (in thành dòng chấm).
// Giấy tờ lấy theo dữ liệu ĐÃ LƯU.
const PICK_TYPE: PracticeDocumentType = 'giay-gioi-thieu';

type Doc = PracticeDocumentInfo['documents'][number];
type Rotation = PracticeDocumentInfo['rotations'][number];
const GROUPS: { title: string; match: (d: Doc) => boolean }[] = [
	{ title: 'Khi nhận hồ sơ', match: (d) => !d.per_rotation && !d.type.startsWith('xac-nhan') },
	{ title: 'Theo từng vòng', match: (d) => d.per_rotation },
	{ title: 'Khi hoàn thành', match: (d) => d.type.startsWith('xac-nhan') },
];

const capFirst = (s: string) => s.charAt(0).toLocaleUpperCase('vi') + s.slice(1);

/** Vòng còn thiếu dữ liệu cho mẫu "mỗi vòng 1 tờ". */
const rotationGaps = (type: PracticeDocumentType, rotations: Rotation[]) =>
	rotations
		.map((r) => ({
			r,
			missing: (type === 'phieu-nhan-xet' ? r.missing : r.missing_by_type?.[type]) ?? [],
		}))
		.filter((x) => x.missing.length);

export function PracticeDocumentsBar({
	enrollmentId,
	who,
	refreshKey,
}: {
	enrollmentId: string;
	/** Mã thực hành hoặc tên học viên — dùng đặt tên file. */
	who: string;
	/** Đổi giá trị để nạp lại danh sách ô thiếu (sau khi lưu hồ sơ / sửa vòng). */
	refreshKey?: unknown;
}) {
	const [info, setInfo] = useState<PracticeDocumentInfo | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	// Ký số bằng chứng thư của người tải — dùng chung với nút "Phiếu nhận xét" từng vòng
	const [sign, setSign] = useSignPreference('practice-documents');
	const [picking, setPicking] = useState(false);
	const pickId = useId();

	useEffect(() => {
		getPracticeDocuments(enrollmentId)
			.then(setInfo)
			.catch(() => setInfo(null));
	}, [enrollmentId, refreshKey]);

	if (!info) return null;
	const noRotations = info.rotations.length === 0;
	const run = async (type: PracticeDocumentType) => {
		setBusy(type);
		await savePracticeDocument(enrollmentId, type, who, undefined, sign);
		setBusy(null);
	};

	const status = (d: Doc) => {
		if (d.per_rotation) {
			if (noRotations)
				return <span className={styles.status}>Chưa có vòng thực hành — xếp vòng trước khi in.</span>;
			const gaps = rotationGaps(d.type, info.rotations);
			const base = d.type === PICK_TYPE ? 'Mỗi khoa 1 trang' : 'Mỗi vòng 1 file (.zip)';
			if (!gaps.length)
				return (
					<span className={`${styles.status} ${styles.ok}`}>
						<CheckSmSvg aria-hidden='true' />
						{base} · đủ dữ liệu
					</span>
				);
			return (
				<>
					<span className={styles.status}>{base}</span>
					<details className={styles.more}>
						<summary>
							{gaps.length}/{info.rotations.length} vòng còn thiếu dữ liệu
						</summary>
						<ul>
							{gaps.map(({ r, missing }) => (
								<li key={r.id}>
									{r.department_name || r.label}: {missing.join(', ')}
								</li>
							))}
						</ul>
					</details>
				</>
			);
		}
		if (!d.missing.length)
			return (
				<span className={`${styles.status} ${styles.ok}`}>
					<CheckSmSvg aria-hidden='true' />
					Đủ dữ liệu
				</span>
			);
		if (d.missing.length === 1)
			return (
				<span className={`${styles.status} ${styles.warn}`}>
					<WarnSvg aria-hidden='true' />
					<span>Còn thiếu: {d.missing[0]}</span>
				</span>
			);
		// Nhiều mục: mỗi mục 1 dòng — "Người hướng dẫn" đậm, các khoa / ngày thiếu ở chữ thường
		return (
			<>
				<span className={`${styles.status} ${styles.warn}`}>
					<WarnSvg aria-hidden='true' />
					<span>Còn thiếu {d.missing.length} mục</span>
				</span>
				<ul className={styles.missList}>
					{d.missing.map((m) => {
						const i = m.indexOf(': ');
						const head = i < 0 ? m : m.slice(0, i);
						return (
							<li key={m}>
								<span className={styles.missHead}>{capFirst(head)}</span>
								{i >= 0 && <span> — {m.slice(i + 2)}</span>}
							</li>
						);
					})}
				</ul>
			</>
		);
	};

	const action = (d: Doc) =>
		d.type === PICK_TYPE ? (
			<button
				type='button'
				className={`${courses.btnSmall} ${styles.action}`}
				disabled={!!busy || noRotations}
				aria-expanded={picking}
				aria-controls={pickId}
				onClick={() => setPicking((v) => !v)}
			>
				<span className='icon-label'>
					{busy === PICK_TYPE ? 'Đang tạo…' : 'Chọn khoa'}
					<ChevDSvg
						aria-hidden='true'
						className={`${styles.chev} ${picking ? styles.chevOpen : ''}`}
					/>
				</span>
			</button>
		) : (
			<button
				type='button'
				className={`${courses.btnSmall} ${styles.action}`}
				disabled={!!busy || (d.per_rotation && noRotations)}
				aria-label={`Tải ${d.label}`}
				onClick={() => run(d.type)}
			>
				<span className='icon-label'>
					<DownloadSvg aria-hidden='true' />
					{busy === d.type ? 'Đang tạo…' : d.per_rotation ? 'Tải tất cả' : 'Tải'}
				</span>
			</button>
		);

	const group = (g: (typeof GROUPS)[number]) => {
		const docs = info.documents.filter(g.match);
		if (!docs.length) return null;
		return (
			<section key={g.title}>
				<h4 className={styles.groupTitle}>{g.title}</h4>
				<ul className={styles.list}>
					{docs.map((d) => (
						<li
							key={d.type}
							className={styles.row}
						>
							<span className={styles.icon}>
								<DocSvg aria-hidden='true' />
							</span>
							<span className={styles.main}>
								<span className={styles.name}>{d.label}</span>
								{status(d)}
							</span>
							{action(d)}
							{/* Bộ chọn khoa mở ngay dưới dòng của nó — không tách xuống cuối khối */}
							{d.type === PICK_TYPE && picking && (
								<IntroLetterPicker
									id={pickId}
									enrollmentId={enrollmentId}
									who={who}
									rotations={info.rotations}
									sign={sign}
									busy={!!busy}
									onBusy={(b) => setBusy(b ? PICK_TYPE : null)}
									onClose={() => setPicking(false)}
								/>
							)}
						</li>
					))}
				</ul>
			</section>
		);
	};

	return (
		<div>
			<div className={styles.groups}>
				{group(GROUPS[0])}
				<div className={styles.stack}>
					{group(GROUPS[1])}
					{group(GROUPS[2])}
				</div>
			</div>
			<div className={styles.foot}>
				<div className={styles.sign}>
					<SignToggle
						feature='training_documents'
						source='personal'
						checked={sign}
						onChange={setSign}
						disabled={!!busy}
					/>
				</div>
				<span className={styles.note}>
					Giấy tờ lấy theo dữ liệu đã lưu — lưu hồ sơ trước khi in. Ô còn thiếu in thành dòng chấm để điền tay.
					{sign && ' File Word tải về có chữ ký số của bạn (trừ gói .zip phiếu nhận xét).'}
				</span>
			</div>
		</div>
	);
}
