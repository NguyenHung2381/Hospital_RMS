/* eslint-disable react-refresh/only-export-components */
import type { RouteObject } from 'react-router-dom';
import { LazyRoute } from './LazyRoute';
import { lazyRoute as lazy } from './routePrefetch';
import { FORCE_PASSWORD_PATH, TWO_FACTOR_SETUP_PATH } from './authHelpers';
import {
	RedirectIfLoggedIn,
	RequireAuth,
	RequirePasswordChange,
	RequireTwoFactorSetup,
	RootRedirect,
} from './guards';

const Login = lazy(() => import('../../features/auth/pages/Login'));
const ForceChangePassword = lazy(
	() => import('../../features/auth/pages/ForceChangePassword'),
);
const ForgotPassword = lazy(() => import('../../features/auth/pages/ForgotPassword'));
const SetupTwoFactor = lazy(() => import('../../features/auth/pages/SetupTwoFactor'));
const TopicRegister = lazy(
	() => import('../../features/topics/pages/TopicRegister'),
);
const CourseRegisterPublic = lazy(
	() => import('../../features/public/pages/CourseRegisterPublic'),
);
const TopicRegisterPublic = lazy(
	() => import('../../features/public/pages/TopicRegisterPublic'),
);
const LearningResultLookup = lazy(
	() => import('../../features/public/pages/LearningResultLookup'),
);
const RegistrationLookupPage = lazy(
	() => import('../../features/public/pages/RegistrationLookupPage'),
);
const PrivacyNoticePage = lazy(
	() => import('../../features/public/pages/PrivacyNoticePage'),
);
const TopicStatusLookup = lazy(
	() => import('../../features/public/pages/TopicStatusLookup'),
);
const TopicLibrary = lazy(
	() => import('../../features/public/pages/TopicLibrary'),
);
const SeminarRegisterPublic = lazy(
	() => import('../../features/public/pages/SeminarRegisterPublic'),
);
const SeminarTicket = lazy(() => import('../../features/public/pages/SeminarTicket'));
const SeminarTestQrPublic = lazy(() => import('../../features/public/pages/SeminarTestQrPublic'));
const CmePublicInfo = lazy(() => import('../../features/public/pages/CmePublicInfo'));
const NotFound = lazy(() => import('../../shared/pages/NotFound'));

export const publicRoutes: RouteObject[] = [
	{
		path: '/',
		element: <RootRedirect />,
	},
	{
		path: '/login',
		element: (
			<RedirectIfLoggedIn>
				<LazyRoute title='Đăng nhập'>
					<Login />
				</LazyRoute>
			</RedirectIfLoggedIn>
		),
	},
	{
		path: '/quen-mat-khau',
		element: (
			<RedirectIfLoggedIn>
				<LazyRoute title='Quên mật khẩu'>
					<ForgotPassword />
				</LazyRoute>
			</RedirectIfLoggedIn>
		),
	},
	{
		path: FORCE_PASSWORD_PATH,
		element: (
			<RequirePasswordChange>
				<LazyRoute title='Đổi mật khẩu'>
					<ForceChangePassword />
				</LazyRoute>
			</RequirePasswordChange>
		),
	},
	{
		path: TWO_FACTOR_SETUP_PATH,
		element: (
			<RequireTwoFactorSetup>
				<LazyRoute title='Bật xác thực 2 lớp'>
					<SetupTwoFactor />
				</LazyRoute>
			</RequireTwoFactorSetup>
		),
	},
	{
		path: '/dang-ky-de-tai',
		element: (
			<RequireAuth>
				<LazyRoute title='Đăng ký đề tài'>
					<TopicRegister />
				</LazyRoute>
			</RequireAuth>
		),
	},
	{
		path: '/dang-ky-khoa-hoc',
		element: (
			<LazyRoute title='Đăng ký khóa học'>
				{/* key: 2 trang cùng component — đổi trang (link ?khoa= trỏ nhầm loại) phải dựng lại từ đầu */}
				<CourseRegisterPublic key='cme' />
			</LazyRoute>
		),
	},
	{
		// Đăng ký thực hành cấp giấy phép hành nghề (đợt thực hành GPHN) — form 'practice_registration'
		path: '/dang-ky-thuc-hanh',
		element: (
			<LazyRoute title='Đăng ký thực hành'>
				<CourseRegisterPublic
					key='gphn'
					kind='gphn'
				/>
			</LazyRoute>
		),
	},
	{
		// Cổng công khai, form rút gọn — khác với /dang-ky-de-tai (yêu cầu đăng
		// nhập tài khoản khoa/phòng, có quản lý thành viên/file đầy đủ).
		path: '/de-xuat-de-tai',
		element: (
			<LazyRoute title='Đăng ký đề tài'>
				<TopicRegisterPublic />
			</LazyRoute>
		),
	},
	{
		path: '/tra-cuu-ket-qua',
		element: (
			<LazyRoute title='Tra cứu điểm và chứng chỉ'>
				<LearningResultLookup />
			</LazyRoute>
		),
	},
	{
		// Trang riêng tra cứu đơn đăng ký (link trong thư xác nhận / màn đăng ký thành công)
		path: '/tra-cuu-don-dang-ky',
		element: (
			<LazyRoute title='Theo dõi đơn đăng ký'>
				<RegistrationLookupPage />
			</LazyRoute>
		),
	},
	{
		// Thông báo xử lý dữ liệu cá nhân của form đăng ký khóa học (Luật BVDLCN 2025)
		path: '/chinh-sach-du-lieu-dang-ky',
		element: (
			<LazyRoute title='Thông báo xử lý dữ liệu cá nhân'>
				<PrivacyNoticePage />
			</LazyRoute>
		),
	},
	{
		path: '/tra-cuu-ho-so/:maTraCuu?',
		element: (
			<LazyRoute title='Tra cứu hồ sơ đề tài'>
				<TopicStatusLookup />
			</LazyRoute>
		),
	},
	{
		// Công khai chương trình + kế hoạch lớp theo TT 32/2023 Điều 4 khoản 1 điểm b, d, h
		path: '/cong-khai-dao-tao',
		element: (
			<LazyRoute title='Chương trình và kế hoạch đào tạo'>
				<CmePublicInfo />
			</LazyRoute>
		),
	},
	{
		path: '/thu-vien-de-tai',
		element: (
			<LazyRoute title='Thư viện đề tài'>
				<TopicLibrary />
			</LazyRoute>
		),
	},
	{
		// QR chung của 1 đề kiểm tra hội nghị (seminar_tests.qr_token): nhập họ tên → làm bài
		path: '/hoi-nghi/kiem-tra/:token',
		element: (
			<LazyRoute title='Bài kiểm tra hội nghị'>
				<SeminarTestQrPublic />
			</LazyRoute>
		),
	},
	{
		// Link trong QR đăng ký hội nghị (seminars.public_token)
		path: '/hoi-nghi/:token',
		element: (
			<LazyRoute title='Đăng ký hội nghị'>
				<SeminarRegisterPublic />
			</LazyRoute>
		),
	},
	{
		// Vé QR cá nhân: BTC quét để điểm danh, người tham dự mở để làm bài kiểm tra
		path: '/hoi-nghi/ve/:code',
		element: (
			<LazyRoute title='Vé hội nghị'>
				<SeminarTicket />
			</LazyRoute>
		),
	},
	{
		path: '*',
		element: (
			<LazyRoute title='Không tìm thấy trang'>
				<NotFound />
			</LazyRoute>
		),
	},
];
