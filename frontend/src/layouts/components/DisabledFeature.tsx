import { Link } from 'react-router-dom';
import { EmptyState } from '../../shared/components';
import type { ModuleKey } from '../../shared/hooks/useModules';
import { usePermission } from '../../shared/hooks/usePermission';
import styles from './DisabledFeature.module.css';

/** Tên phân hệ — khớp nhãn ở Cấu hình hệ thống › Phân hệ chức năng. */
const MODULE_LABEL: Record<ModuleKey, string> = {
	research: 'Nghiên cứu khoa học',
	training: 'Đào tạo',
	seminar: 'Hội nghị & tín chỉ CME',
	survey: 'Khảo sát',
	attendance: 'Điểm danh học viên',
	tuition: 'Thu học phí',
	program_dossier: 'Hồ sơ chương trình TT 32',
	tt32: 'Thông tư 32 (khóa học, CME)',
	cme_notices: 'Thông tư 32 (khóa học, CME)',
	enrollment_bulk: 'Thao tác hàng loạt với học viên',
	data_requests: 'Yêu cầu về dữ liệu đăng ký',
};

const FEATURE_KEYS = new Set<ModuleKey>(['program_dossier', 'tt32', 'cme_notices', 'enrollment_bulk', 'data_requests']);

/** Vì sao trang không mở được: cả phân hệ bị tắt, hay riêng mục này bị ẩn ở "Ẩn/hiện chức năng". */
export type DisabledReason = { kind: 'module'; module: ModuleKey } | { kind: 'menu' };

/**
 * Thay cho nội dung trang khi mục đó bị quản trị viên tắt. Nói rõ lý do để người dùng
 * không nhầm với thiếu quyền; người cấu hình được hệ thống thấy thêm lối bật lại.
 * `homePath` là trang chủ của từng cổng.
 */
export function DisabledFeature({ homePath, reason = { kind: 'menu' } }: { homePath: string; reason?: DisabledReason }) {
	const { has } = usePermission();
	const canConfigure = has('system_settings:manage');
	const isModule = reason.kind === 'module';
	// Chức năng con (FEATURE_*) nằm chung tab Phân hệ chức năng nhưng gọi là "chức năng"
	const kind = isModule && FEATURE_KEYS.has(reason.module) ? 'Chức năng' : 'Phân hệ';
	return (
		<EmptyState
			title={isModule ? `${kind} ${MODULE_LABEL[reason.module]} đang tắt` : 'Chức năng này đang bị ẩn'}
			// Đường dẫn cấu hình chỉ có nghĩa với người cấu hình được; học viên / nhân viên đọc câu ngắn, không thuật ngữ
			desc={
				!canConfigure
					? isModule
						? `Bệnh viện đang tạm tắt ${kind.toLowerCase()} này. Dữ liệu của bạn vẫn được giữ nguyên — khi mở lại bạn dùng tiếp bình thường.`
						: 'Bệnh viện đang tạm ẩn mục này. Quyền tài khoản của bạn không thay đổi.'
					: isModule
						? `Quản trị viên đã tắt ${kind === 'Phân hệ' ? 'cả phân hệ' : 'chức năng này'} ở Cấu hình hệ thống › Phân hệ chức năng. Dữ liệu vẫn được giữ nguyên, bật lại là dùng tiếp.`
						: 'Quản trị viên đã ẩn mục này ở Cấu hình hệ thống › Ẩn/hiện chức năng, nên trang không mở được kể cả bằng đường dẫn trực tiếp. Quyền tài khoản của bạn không thay đổi.'
			}
			action={
				<span className={styles.actions}>
					{canConfigure && (
						<Link
							to={`/admin/settings?tab=${isModule ? 'modules' : 'menus'}`}
							className={styles.homeLink}
						>
							Bật lại ở Cấu hình hệ thống
						</Link>
					)}
					<Link
						to={homePath}
						className={styles.homeLink}
					>
						Về trang chủ
					</Link>
				</span>
			}
		/>
	);
}
