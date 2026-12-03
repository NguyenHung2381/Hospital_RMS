import type { ReactNode } from 'react';
import { AlertSvg } from '@/assets/icons';
import { Badge } from '@/shared/components/Badge';
import { cx } from '@/shared/utils/cx';
import { formatDateTimeVN } from '@/shared/utils/formatDate';
import type { DocFileCheck, DocSignatureCheck } from './fileCheck.types';
import styles from './FileCheckNote.module.css';

export type { DocCheckLevel, DocFileCheck, DocSignatureCheck, SignatureWarningCode } from './fileCheck.types';

/**
 * Kết quả tự kiểm tra 1 file (backend docCheck/) cho người duyệt: phần đoán loại giấy tờ
 * (OCR / mã QR) và phần chữ ký (chữ ký số, dấu đỏ, chữ ký tay) — 2 mức độc lập.
 *   ok   → huy hiệu xanh nằm cùng hàng với tên file
 *   warn → 1 dòng riêng màu hổ phách có icon, các ý nối bằng "·"
 *   info → chữ mờ (đang kiểm, không đọc được, không kiểm được)
 * Chỉ là gợi ý — người duyệt vẫn mở file xem. Đặt trong 1 hàng flex-wrap; nơi dùng tự đặt
 * FILE_CHECK_DISCLAIMER 1 lần dưới danh sách.
 */
export function FileCheckNote({ check }: { check: DocFileCheck | null | undefined }) {
	if (!check) return null;
	const sig = check.signature ?? null;
	// Hồ sơ học viên: không đoán loại — level / message chính là của phần chữ ký, khỏi lặp lại
	const typeFromSig = check.verdict === null && sig !== null && check.warnings.length === 0;
	return (
		<>
			{!typeFromSig && <TypeNote check={check} />}
			{sig && <SignatureNote sig={sig} />}
		</>
	);
}

/** Dòng cảnh báo: icon + các ý nối "·"; `main` = câu kết luận in đậm (nộp nhầm loại) */
function Flag({ label, main, items, sub, children }: {
	label?: string;
	main?: string;
	items: string[];
	sub?: string;
	children?: ReactNode;
}) {
	return (
		<div
			className={styles.flag}
			role='note'
		>
			<AlertSvg aria-hidden='true' />
			<div className={styles.flagBody}>
				<p className={styles.flagLine}>
					{label && <span className={styles.flagLabel}>{label}</span>}
					{main && <span className={cx(styles.item, styles.main)}>{main}</span>}
					{items.map((t) => (
						<span
							key={t}
							className={styles.item}
						>
							{t}
						</span>
					))}
				</p>
				{sub && <p className={styles.sub}>{sub}</p>}
				{children}
			</div>
		</div>
	);
}

function TypeNote({ check }: { check: DocFileCheck }) {
	const warnings = check.warnings.map((w) => w.message);
	if (check.verdict === 'mismatch')
		return (
			<Flag
				main={check.message}
				items={warnings}
			/>
		);
	if (check.verdict === 'ok')
		return (
			<>
				<span
					className={styles.inline}
					title={check.message}
				>
					<Badge tone='green'>Tự kiểm: đúng loại</Badge>
				</span>
				{warnings.length > 0 && <Flag items={warnings} />}
			</>
		);
	// Không đọc được nội dung / chưa kiểm xong: tự nó chỉ là ghi chú; có cảnh báo (trang trắng,
	// trùng file) thì cảnh báo lên đầu, câu ghi chú xuống dòng phụ
	if (warnings.length > 0)
		return (
			<Flag
				items={warnings}
				sub={check.message || undefined}
			/>
		);
	return check.message ? <span className={cx(styles.inline, styles.muted)}>{check.message}</span> : null;
}

function SignatureNote({ sig }: { sig: DocSignatureCheck }) {
	if (sig.level === 'warn') {
		// Mức warn: message thường chính là cảnh báo đầu tiên — không in 2 lần
		const rest = sig.warnings.filter((w) => w.message !== sig.message).map((w) => w.message);
		return (
			<Flag
				label='Chữ ký'
				items={[sig.message, ...rest]}
			>
				<SignerRevisions signers={sig.signers} />
			</Flag>
		);
	}
	if (sig.level === 'info')
		return (
			<span className={cx(styles.line, styles.muted)}>
				Chữ ký: {sig.message}
				{sig.signer && (
					<SignerDetail
						signer={sig.signer}
						withName={false}
					/>
				)}
			</span>
		);

	// Mức ok. Dấu / chữ ký tay chỉ dò bằng ảnh — nhãn nói "hình", không nói "có dấu"
	const digital = sig.digital === 'valid' && !!sig.signer;
	return (
		<span className={styles.line}>
			<Badge tone='green'>{digital ? 'Chữ ký số hợp lệ' : 'Thấy hình dấu / chữ ký tay'}</Badge>
			{digital ? (
				<SignerDetail
					signer={sig.signer!}
					withName
				/>
			) : (
				<span className={styles.detail}>{sig.message}</span>
			)}
		</span>
	);
}

function SignerDetail({ signer, withName }: { signer: NonNullable<DocSignatureCheck['signer']>; withName: boolean }) {
	const who = [signer.cn, signer.o].filter(Boolean).join(' – ');
	const at = formatDateTimeVN(signer.signed_at);
	return (
		<span className={styles.detail}>
			{withName && who && <span className={styles.signer}>{who}</span>}
			{signer.issuer_cn && <span>CA cấp: {signer.issuer_cn}</span>}
			{at && (
				<span>
					Ký lúc {at}
					{signer.time_source === 'claimed' && (
						<strong className={styles.claimed}> — thời điểm do người ký tự khai, không có dấu thời gian xác thực</strong>
					)}
				</span>
			)}
		</span>
	);
}

/** Nhiều chữ ký: mỗi chữ ký chỉ bảo đảm phiên bản nó đã ký */
function SignerRevisions({ signers }: { signers: DocSignatureCheck['signers'] }) {
	if (!signers || signers.length < 2) return null;
	return (
		<ul className={styles.list}>
			{signers.map((s, i) => {
				const who = [s.cn, s.o].filter(Boolean).join(' – ') || 'Không rõ người ký';
				const rev = s.revision && s.revisions ? ` — ký phiên bản ${s.revision}/${s.revisions}` : '';
				const after =
					s.updated_after === 'other'
						? '; sau chữ ký này còn nội dung được thêm vào'
						: s.updated_after === 'ltv'
							? '; sau đó chỉ thêm dữ liệu kiểm chứng'
							: '';
				return (
					<li key={i}>
						Chữ ký {i + 1}: {who}
						{rev}
						{after}
					</li>
				);
			})}
		</ul>
	);
}
