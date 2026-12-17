import { useEffect, useId, useState } from 'react';
import { ChevDSvg, DocSvg } from '@/assets/icons';
import {
	getPracticeDocuments,
	type PracticeDocumentInfo,
	type PracticeDocumentType,
} from '../api/courseApi';
import { savePracticeDocument } from '../utils/practiceDocuments';
import { IntroLetterPicker } from './IntroLetterPicker';
import styles from '../pages/Courses.module.css';
import { SignToggle } from '../../signing/components/SignToggle';
import { useSignPreference } from '../../signing/hooks/useSignPreference';

// Khối "In giấy tờ" của hồ sơ thực hành GPHN: Đơn đề nghị, Hợp đồng, Quyết định phân công
// người hướng dẫn, Phiếu nhận xét (tất cả vòng, .zip) và Giấy giới thiệu chuyển khoa (chọn khoa,
// ghép 1 file Word) — tải từng tờ ở dòng vòng. Giấy tờ lấy theo dữ liệu ĐÃ LƯU; ô còn thiếu
// in thành dòng chấm.
const PICK_TYPE: PracticeDocumentType = 'giay-gioi-thieu';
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
	const run = async (key: string, type: PracticeDocumentType) => {
		setBusy(key);
		await savePracticeDocument(enrollmentId, type, who, undefined, sign);
		setBusy(null);
	};
	const missingRotations = info.rotations.filter((r) => r.missing.length);
	const missingIntro = info.rotations.filter((r) => r.missing_by_type?.['giay-gioi-thieu']?.length);

	return (
		<div>
			<div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap', alignItems: 'center' }}>
				{info.documents.map((d) =>
					d.type === PICK_TYPE ? (
						<button
							key={d.type}
							type='button'
							className={styles.docBtn}
							disabled={!!busy || info.rotations.length === 0}
							aria-expanded={picking}
							aria-controls={pickId}
							title='Chọn khoa cần in — các giấy đã chọn ghép 1 file Word, mỗi khoa 1 trang'
							onClick={() => setPicking((v) => !v)}
						>
							<DocSvg /> <span>{busy === PICK_TYPE ? 'Đang tạo…' : `${d.label} (chọn khoa)`}</span>
							<ChevDSvg
								className='icon-glyph'
								aria-hidden='true'
								style={{ transform: picking ? 'rotate(180deg)' : undefined }}
							/>
						</button>
					) : (
						<button
							key={d.type}
							type='button'
							className={styles.docBtn}
							disabled={!!busy || (d.per_rotation && info.rotations.length === 0)}
							title={
								d.per_rotation
									? `${d.label} của mọi vòng (trừ vòng không đạt), gộp 1 file .zip — tải từng tờ ở dòng vòng bên dưới`
									: d.missing.length
										? `Còn thiếu: ${d.missing.join(', ')} (in thành dòng chấm)`
										: undefined
							}
							onClick={() => run(d.type, d.type)}
						>
							<DocSvg />{' '}
							<span>{busy === d.type ? 'Đang tạo…' : d.per_rotation ? `${d.label} (tất cả vòng)` : d.label}</span>
						</button>
					),
				)}
			</div>
			{picking && (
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
			{info.documents.some((d) => d.missing.length) && (
				<div className={styles.hint}>
					Còn thiếu:{' '}
					{info.documents
						.filter((d) => d.missing.length)
						.map((d) => `${d.label} — ${d.missing.join(', ')}`)
						.join('; ')}
					. Ô thiếu sẽ in thành dòng chấm để điền tay.
				</div>
			)}
			{missingRotations.length > 0 && (
				<div className={styles.hint}>
					Phiếu nhận xét còn thiếu:{' '}
					{missingRotations.map((r) => `${r.label} (${r.missing.join(', ')})`).join('; ')}.
				</div>
			)}
			{missingIntro.length > 0 && (
				<div className={styles.hint}>
					Giấy giới thiệu còn thiếu:{' '}
					{missingIntro.map((r) => `${r.label} (${r.missing_by_type?.['giay-gioi-thieu']?.join(', ')})`).join('; ')}.
				</div>
			)}
			<div className={styles.hint}>Giấy tờ lấy theo dữ liệu đã lưu — lưu hồ sơ trước khi in.</div>
			<div style={{ marginTop: 'var(--space-2)', maxWidth: 520 }}>
				<SignToggle
					feature='training_documents'
					source='personal'
					checked={sign}
					onChange={setSign}
					disabled={!!busy}
				/>
				{sign && (
					<div className={styles.hint}>
						File Word tải về sẽ có chữ ký số của bạn. Gói "tất cả vòng" (.zip) không ký được — tải từng tờ ở dòng
						vòng (giấy giới thiệu chọn khoa vẫn ký được).
					</div>
				)}
			</div>
		</div>
	);
}
