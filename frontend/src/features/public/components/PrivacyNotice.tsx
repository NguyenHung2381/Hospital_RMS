import type { PrivacyNotice as Notice } from '../api/publicApi';
import p from './PrivacyNotice.module.css';

interface Props {
	notice: Notice;
	/** Thu gọn trong thẻ <details> (bước Xác nhận của form); mặc định hiện đầy đủ (trang riêng) */
	collapsible?: boolean;
}

// Thông báo xử lý dữ liệu cá nhân của form đăng ký khóa học — nội dung lấy nguyên văn từ máy chủ
// (GET /public/course-registration/rules → consent.privacy_notice), đúng bản sẽ lưu vào bản ghi
// xác nhận điện tử khi người đăng ký đồng ý.
export function PrivacyNotice({ notice, collapsible = false }: Props) {
	const body = (
		<div className={p.body}>
			{notice.sections.map((sec) => (
				<section
					key={sec.title}
					className={p.section}
				>
					<h4 className={p.sectionTitle}>{sec.title}</h4>
					<ul className={p.list}>
						{sec.items.map((item) => (
							<li key={item}>{item}</li>
						))}
					</ul>
				</section>
			))}
			<p className={p.version}>Phiên bản {notice.version}</p>
		</div>
	);
	if (!collapsible) return body;
	return (
		<details className={p.details}>
			<summary className={p.summary}>Đọc Thông báo xử lý dữ liệu cá nhân (phiên bản {notice.version})</summary>
			{body}
		</details>
	);
}
