import { useEffect } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { publicRoutes } from './publicRoutes';
import { adminRoutes, traineeRoutes, userRoutes } from './privateRoutes';
import { prefetchRoutes } from './routePrefetch';
import RouteError from '../../shared/pages/RouteError';

const router = createBrowserRouter([
	{
		// Route gốc không đường dẫn: chỉ để bắt lỗi render của mọi trang (errorElement)
		errorElement: <RouteError />,
		children: [...publicRoutes, ...adminRoutes, ...userRoutes, ...traineeRoutes],
	},
]);

export default function AppRouter() {
	useEffect(prefetchRoutes, []);
	return <RouterProvider router={router} />;
}
