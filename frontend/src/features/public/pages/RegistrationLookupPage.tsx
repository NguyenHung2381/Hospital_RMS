import PublicLayout from '../../../layouts/PublicLayout';
import { RegistrationLookup } from '../components/RegistrationLookup';

// Theo dõi đơn đăng ký khóa học bằng số CCCD + ngày sinh — trang riêng, tách khỏi tra cứu kết quả học
// tập. Link cũ có ?ma=<mã> vẫn mở được trang, tham số bị bỏ qua.
export default function RegistrationLookupPage() {
	return (
		<PublicLayout
			title='Theo dõi đơn đăng ký'
			subtitle='Nhập số CCCD và ngày sinh đã khai khi đăng ký để xem tiến độ xử lý và nộp hồ sơ bổ sung.'
		>
			<RegistrationLookup />
		</PublicLayout>
	);
}
