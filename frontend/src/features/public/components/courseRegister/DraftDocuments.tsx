import { useState } from 'react';
import { AlertSvg, DownloadSvg } from '@/assets/icons';
import { saveBlob } from '@/shared/utils/saveBlob';
import {
	downloadDraftApplication,
	downloadDraftProposal,
	type DraftApplicationPayload,
	type DraftProposalPayload,
} from '../../api/publicApi';
import s from '../../pages/CourseRegisterPublic.module.css';

interface Props {
	/** Dữ liệu điền sẵn Đơn đăng ký học (chưa chọn khóa / chưa có họ tên ⇒ undefined: nút bị khóa) */
	application?: DraftApplicationPayload;
	/** Nội viện: dữ liệu điền sẵn tờ trình (undefined ở ngoại viện) */
	proposal?: DraftProposalPayload;
	internal: boolean;
}

type Busy = 'application' | 'proposal' | null;

// Giấy tờ điền sẵn để tải: Đơn đăng ký học (in, ký tay — nội viện scan đính kèm bắt buộc lúc gửi,
// ngoại viện nộp bản giấy ngày khai giảng) và Tờ trình cử cán bộ (nội viện — khoa/phòng ghi nhu cầu
// đào tạo, trình Ban giám đốc duyệt).
export function DraftDocuments({ application, proposal, internal }: Props) {
	const [busy, setBusy] = useState<Busy>(null);
	const [error, setError] = useState('');

	const run = async (kind: Exclude<Busy, null>) => {
		setBusy(kind);
		setError('');
		try {
			if (kind === 'application' && application)
				saveBlob(await downloadDraftApplication(application), 'Don-dang-ky-hoc.docx');
			if (kind === 'proposal' && proposal) saveBlob(await downloadDraftProposal(proposal), 'To-trinh-ban-nhap.docx');
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Không tạo được giấy tờ, vui lòng thử lại');
		} finally {
			setBusy(null);
		}
	};

	return (
		<section
			className={s.draftDocs}
			aria-labelledby='draft-docs-title'
		>
			<h3
				id='draft-docs-title'
				className={s.draftTitle}
			>
				Giấy tờ cần chuẩn bị
			</h3>
			<ol className={s.draftSteps}>
				{internal && (
					<li>
						Tải tờ trình đã điền sẵn, nộp cho khoa/phòng ghi Bảng phân tích nhu cầu đào tạo, ký và trình Ban giám đốc
						duyệt. Bản đã duyệt scan hoặc chụp rõ nét rồi đính kèm bên dưới — <strong>bắt buộc</strong> để gửi đăng ký.
					</li>
				)}
				<li>
					{internal ? (
						<>
							Tải đơn đăng ký học đã điền sẵn thông tin bạn khai, in ra, ký tay rồi scan hoặc chụp rõ nét và đính kèm
							bên dưới — <strong>bắt buộc</strong> để gửi đăng ký.
						</>
					) : (
						<>
							Tải đơn đăng ký học đã điền sẵn thông tin bạn khai, in ra, ký tay và{' '}
							<strong>nộp bản giấy vào ngày khai giảng</strong>.
						</>
					)}
					{!application && ' Chọn khóa học và điền thông tin ở các mục trên để tải đơn.'}
				</li>
			</ol>
			<div className={s.draftButtons}>
				{internal && (
					<button
						type='button'
						className={s.ghostBtn}
						onClick={() => void run('proposal')}
						disabled={!!busy || !proposal}
					>
						<DownloadSvg />
						{busy === 'proposal' ? 'Đang tạo...' : 'Tải Tờ trình và Bảng phân tích nhu cầu (.docx)'}
					</button>
				)}
				<button
					type='button'
					className={s.ghostBtn}
					onClick={() => void run('application')}
					disabled={!!busy || !application}
				>
					<DownloadSvg />
					{busy === 'application' ? 'Đang tạo...' : 'Tải Đơn đăng ký học (.docx)'}
				</button>
			</div>
			{error && (
				<div
					className={s.serverError}
					role='alert'
				>
					<AlertSvg /> {error}
				</div>
			)}
		</section>
	);
}
