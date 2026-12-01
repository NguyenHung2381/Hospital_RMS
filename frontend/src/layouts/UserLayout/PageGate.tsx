import type React from 'react';
import { useLocation } from 'react-router-dom';
import { isTraineeAccount, isTraineePath } from '../../app/router/authHelpers';
import PageLoading from '../../shared/components/Loading';
import TraineeLayout from '../TraineeLayout';
import { useTraineePageGate } from '../TraineeLayout/usePageGate';
import UserLayout from './index';
import { useUserPageGate } from './usePageGate';

type GateProps = { children: React.ReactNode };

/**
 * Bọc mọi route cổng nhân viên (/user/*) và cổng học viên (/hoc-vien/*). Trang thuộc
 * phân hệ tắt hoặc mục bị ẩn thì KHÔNG mount trang (tránh gọi API bị 403, toast lỗi,
 * lộ nút thao tác) — chỉ vẽ layout trống, layout tự hiện thông báo DisabledFeature.
 * Chọn khung giống UserLayout: tài khoản học viên hoặc đang ở /hoc-vien → khung học viên.
 */
export default function PortalPageGate({ children }: GateProps) {
	const { pathname } = useLocation();
	return isTraineeAccount() || isTraineePath(pathname) ? (
		<TraineeGate>{children}</TraineeGate>
	) : (
		<UserGate>{children}</UserGate>
	);
}

function UserGate({ children }: GateProps) {
	const { pageOff, ready } = useUserPageGate();
	if (!ready) return <PageLoading />;
	if (pageOff) return <UserLayout />;
	return <>{children}</>;
}

function TraineeGate({ children }: GateProps) {
	const { pageOff, ready } = useTraineePageGate();
	if (!ready) return <PageLoading />;
	if (pageOff) return <TraineeLayout />;
	return <>{children}</>;
}
