import { useState } from 'react';
import { CheckSvg, CopySvg, DownloadSvg, LinkSvg, WarnSvg } from '@/assets/icons';
import { Button, HelpTip, Modal } from '@/shared/components';
import m from '@/shared/components/Modal/Modal.module.css';
import { BrandedQrCode, useBrandedQrImage } from '@/shared/components/BrandedQr';
import { formatDateOr } from '@/shared/utils/formatDate';
import { isLoopbackOrigin, publicUrl } from '@/shared/utils/publicUrl';
import { TRAINING_TYPE, type Course } from '../types/course.type';
import styles from './CourseRegisterLinkModal.module.css';
import { RegistrationDocCheckSwitch } from './RegistrationDocCheckSwitch';

type LinkCourse = Pick<Course, 'id' | 'name' | 'start_date' | 'is_public_registration' | 'enrollment_open'> &
	Partial<Pick<Course, 'is_rolling' | 'training_type_id'>>;

// Trang đăng ký công khai cho học viên; ?khoa=<id> mở thẳng vào 1 khóa. Đợt thực hành GPHN có trang
// riêng (/dang-ky-thuc-hanh, form đăng ký thực hành) — cùng cách nhận biết với courseKind.js ở máy chủ
const isPractice = (c?: LinkCourse | null) => !!c && (c.is_rolling || c.training_type_id === TRAINING_TYPE.GPHN);
const courseRegisterUrl = (course?: LinkCourse | null) => {
	const path = isPractice(course) ? '/dang-ky-thuc-hanh' : '/dang-ky-khoa-hoc';
	return publicUrl(course ? `${path}?khoa=${encodeURIComponent(course.id)}` : path);
};

/**
 * Link + mã QR để học viên tự đăng ký khóa học. Không truyền `course` ⇒ link
 * chung (học viên chọn trong các khóa đang mở). Ảnh QR tải về có header bệnh
 * viện + tên khóa để in dán thông báo hoặc gửi qua Zalo.
 */
export function CourseRegisterLinkModal({
	course,
	noun = 'khóa',
	onClose,
}: {
	course?: LinkCourse | null;
	/** Cách gọi 1 khóa trên nhãn: 'khóa' hoặc 'đợt' (GPHN) */
	noun?: string;
	onClose: () => void;
}) {
	const [copied, setCopied] = useState(false);
	const url = courseRegisterUrl(course);
	const start = course?.start_date ? `Khai giảng ${formatDateOr(course.start_date)}` : null;
	const qrImage = useBrandedQrImage({
		value: url,
		title: course?.name ?? 'Đăng ký khóa học đào tạo',
		lines: [
			course ? 'Quét mã để đăng ký khóa học' : 'Quét mã để xem các khóa đang mở và đăng ký',
			...(start ? [start] : []),
		],
		caption: url,
		filename: `QR dang ky - ${course?.name ?? 'khoa hoc'}`,
	});

	const copy = () =>
		void navigator.clipboard?.writeText(url).then(() => {
			setCopied(true);
			setTimeout(() => setCopied(false), 1800);
		});

	// Link vẫn mở được nhưng học viên sẽ không thấy khóa này trong các trường hợp dưới
	const warnings = [
		course &&
			!course.is_public_registration &&
			'Khóa đang để "Nội bộ" nên không hiện trên trang đăng ký. Bật "Đăng ký công khai" trong Sửa thông tin.',
		course &&
			course.is_public_registration &&
			!course.enrollment_open &&
			'Khóa đang ngoài thời gian nhận đăng ký nên học viên chưa đăng ký được. Kiểm tra lại "Mở đăng ký từ/đến".',
		isLoopbackOrigin() &&
			'Link đang trỏ tới localhost nên điện thoại không mở được. Đặt VITE_PUBLIC_APP_URL hoặc mở trang quản trị bằng địa chỉ IP/domain.',
	].filter((w): w is string => !!w);

	return (
		<>
			<Modal
				open
				onClose={onClose}
				title={course ? `Chia sẻ ${noun} này` : 'Trang đăng ký chung'}
				size='sm'
				footer={
					<>
						<Button
							variant='secondary'
							icon={copied ? <CheckSvg /> : <CopySvg />}
							onClick={copy}
						>
							{copied ? 'Đã sao chép' : 'Sao chép liên kết'}
						</Button>
						<Button
							icon={<DownloadSvg />}
							onClick={() => qrImage.save()}
							disabled={!qrImage.ready}
						>
							Tải ảnh QR
						</Button>
					</>
				}
			>
				<div className={styles.panel}>
					{warnings.map((w) => (
						<div
							key={w}
							className={styles.warn}
						>
							<WarnSvg /> <span>{w}</span>
						</div>
					))}
					<div className={styles.qrBox}>
						<BrandedQrCode
							value={url}
							size={220}
						/>
					</div>
					{/* Ghi rõ link dẫn tới đâu, ngay trên link + nút sao chép, để kiểm tra trước khi gửi */}
					<div className={styles.target}>
						{course ? (
							<>
								<span className={`${styles.targetLabel} ${m.formLabelRow}`}>
									Link này mở thẳng {noun}
									<HelpTip>Học viên quét mã hoặc mở link → điền một trang đăng ký → gửi.</HelpTip>
								</span>
								<strong className={styles.targetName}>{course.name}</strong>
							</>
						) : (
							<>
								<span className={`${styles.targetLabel} ${m.formLabelRow}`}>
									Link này mở trang đăng ký chung
									<HelpTip>
										Học viên quét mã hoặc mở link → chọn 1 trong các khóa đang mở đăng ký → điền một trang → gửi.
									</HelpTip>
								</span>
								<strong className={styles.targetName}>Học viên tự chọn khóa</strong>
							</>
						)}
					</div>
					<div className={styles.linkRow}>
						<LinkSvg />
						<a
							href={url}
							target='_blank'
							rel='noreferrer'
							title='Mở trang đăng ký'
						>
							{url}
						</a>
						<button
							type='button'
							className={styles.copyBtn}
							onClick={copy}
							title='Sao chép liên kết'
							aria-label='Sao chép liên kết'
						>
							{copied ? <CheckSvg /> : <CopySvg />}
						</button>
					</div>
					<div className={styles.settings}>
						<RegistrationDocCheckSwitch />
					</div>
				</div>
			</Modal>
			{qrImage.sheet}
		</>
	);
}
