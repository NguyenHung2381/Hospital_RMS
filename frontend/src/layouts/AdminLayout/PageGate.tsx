import type React from 'react';
import PageLoading from '../../shared/components/Loading';
import AdminLayout from './index';
import { useAdminPageGate } from './usePageGate';

/**
 * Bọc mọi route /admin/*. Trang thuộc phân hệ tắt hoặc mục bị ẩn thì KHÔNG mount
 * trang (tránh gọi API bị 403 MODULE_DISABLED, hiện toast lỗi, lộ nút Thêm/Xuất ở
 * đầu trang) — chỉ vẽ layout trống, AdminLayout tự hiện thông báo DisabledFeature.
 * Lần tải đầu chờ cấu hình phân hệ + menu về rồi mới quyết định.
 *
 * `moduleOnly`: trang tự chọn mục menu sau khi tải dữ liệu (AdminLayout `activeKey`,
 * vd chi tiết khóa ĐTLT/CTCV) — ở đây chưa biết mục nên chỉ chặn theo phân hệ tắt;
 * mục bị ẩn vẫn do AdminLayout chặn như trước.
 */
export default function AdminPageGate({
	children,
	moduleOnly = false,
}: {
	children: React.ReactNode;
	moduleOnly?: boolean;
}) {
	const { pageOff, moduleOff, ready } = useAdminPageGate();
	if (!ready) return <PageLoading />;
	if (moduleOnly ? moduleOff : pageOff) return <AdminLayout />;
	return <>{children}</>;
}
