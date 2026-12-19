/* eslint-disable react-refresh/only-export-components */
// @refresh reset
import React from 'react';
import { Navigate, useSearchParams, type RouteObject } from 'react-router-dom';
import { LazyRoute } from './LazyRoute';
import { lazyRoute as lazy } from './routePrefetch';
import { RequireAdmin, RequireAuth, RequirePermission } from './guards';
import { TRAINING_TYPE } from '../../features/course/types/course.type';

// ── Admin pages ──────────────────────────────────────────
const OverviewDashboard = lazy(
	() => import('../../features/dashboard/pages/OverviewDashboard'),
);
const ResearchDashboard = lazy(
	() => import('../../features/dashboard/pages/ResearchDashboard'),
);
const TrainingDashboard = lazy(
	() => import('../../features/dashboard/pages/TrainingDashboard'),
);
const SeminarDashboard = lazy(
	() => import('../../features/dashboard/pages/SeminarDashboard'),
);
const Departments = lazy(
	() => import('../../features/department/pages/Departments'),
);
const Topics = lazy(() => import('../../features/topics/pages/Topic'));
const Rounds = lazy(() => import('../../features/round/pages/Round'));
const Councils = lazy(() => import('../../features/council/pages/Council'));
const ExternalReviewers = lazy(
	() => import('../../features/council/pages/ExternalReviewers'),
);
const EthicsCouncil = lazy(() => import('../../features/ethics-council/pages/EthicsCouncil'));
const Seminars = lazy(() => import('../../features/seminar/pages/Seminars'));
const CmeCreditCatalog = lazy(
	() => import('../../features/seminar/pages/CmeCreditCatalog'),
);
const SeminarDetail = lazy(
	() => import('../../features/seminar/pages/SeminarDetail'),
);
const TicketScan = lazy(
	() => import('../../features/seminar/pages/TicketScan'),
);
const CmeRegister = lazy(
	() => import('../../features/seminar/pages/CmeRegister'),
);
const CmeCompliance = lazy(
	() => import('../../features/seminar/pages/CmeCompliance'),
);
const CmeCertificateRegister = lazy(() => import('../../features/seminar/pages/CmeCertificateRegister'));
const CmeNotices = lazy(() => import('../../features/seminar/pages/CmeNotices'));
const CmeManualRecords = lazy(
	() => import('../../features/seminar/pages/CmeManualRecords'),
);const Approvals = lazy(() => import('../../features/approval/pages/Approval'));
const Catalog = lazy(() => import('../../features/catalog/pages/Catalog'));
const Users = lazy(() => import('../../features/user/pages/UserList'));
const Roles = lazy(() => import('../../features/roles/pages/Roles'));
const Reports = lazy(() => import('../../features/reports/pages/Reports'));
const Schedule = lazy(() => import('../../features/schedule/pages/Schedule'));
const AdminNotifications = lazy(
	() => import('../../features/notifications/pages/AdminNotifications'),
);
const ActivityLogs = lazy(
	() => import('../../features/activity-log/pages/ActivityLogs'),
);
const SystemSettings = lazy(() => import('../../features/settings/pages/SystemSettings'));
const FormConfigs = lazy(() => import('../../features/form-config/pages/FormConfigs'));
const SigningAdmin = lazy(() => import('../../features/signing/pages/SigningAdmin'));
const SignDocument = lazy(() => import('../../features/signing/pages/SignDocument'));
const SignRequests = lazy(() => import('../../features/signing/pages/SignRequests'));
const SignRequestCreate = lazy(() => import('../../features/signing/pages/SignRequestCreate'));
const SignRequestDetail = lazy(() => import('../../features/signing/pages/SignRequestDetail'));
const Venues = lazy(() => import('../../features/venue/pages/Venues'));
const Trainees = lazy(() => import('../../features/trainee/pages/Trainees'));
const TraineeDetail = lazy(() => import('../../features/trainee/pages/TraineeDetail'));
const TrainingPrograms = lazy(
	() => import('../../features/training-program/pages/TrainingPrograms'),
);
const Lessons = lazy(() => import('../../features/training-program/pages/Lessons'));
const Survey = lazy(() => import('../../features/survey/pages/Survey'));
const Workflow = lazy(() => import('../../features/workflow/pages/Workflow'));
const UserSurveys = lazy(
	() => import('../../features/survey/pages/UserSurveys'),
);
const MyTasks = lazy(() => import('../../features/my-tasks/pages/MyTasks'));
const AttendanceCheckIn = lazy(
	() => import('../../features/attendance-checkin/pages/AttendanceCheckIn'),
);
const QuestionBank = lazy(() => import('../../features/exam/pages/QuestionBank'));
const ExamBuilder = lazy(() => import('../../features/exam/pages/ExamBuilder'));
const StaffAttendance = lazy(
	() => import('../../features/staff-attendance/pages/StaffAttendance'),
);
const Shifts = lazy(() => import('../../features/staff-attendance/pages/Shifts'));
const LeaveRequests = lazy(() => import('../../features/staff-attendance/pages/LeaveRequests'));
const AttendanceDevices = lazy(
	() => import('../../features/attendance-device/pages/AttendanceDevices'),
);
const AttendanceTimesheet = lazy(
	() => import('../../features/attendance-device/pages/AttendanceTimesheet'),
);
const StaffLicenses = lazy(
	() => import('../../features/staff-license/pages/StaffLicenses'),
);
const Lecturers = lazy(() => import('../../features/lecturer/pages/Lecturers'));
const Courses = lazy(() => import('../../features/course/pages/Courses'));
const PendingEnrollments = lazy(() => import('../../features/course/pages/PendingEnrollments'));
const DataRequests = lazy(() => import('../../features/course/pages/DataRequests'));
const CourseDetail = lazy(() => import('../../features/course/pages/CourseDetail'));
const BankReconcile = lazy(() => import('../../features/tuition/pages/BankReconcile'));
const PracticeBoard = lazy(() => import('../../features/course/pages/PracticeBoard'));
const PracticeHome = lazy(() => import('../../features/practice/pages/PracticeHome'));
const PracticeReport = lazy(() => import('../../features/practice/pages/PracticeReport'));
const RegistrationRounds = lazy(() => import('../../features/practice/pages/RegistrationRounds'));
const PracticeResults = lazy(() => import('../../features/course/pages/PracticeResults'));
const PracticeRecordDetail = lazy(() => import('../../features/course/pages/PracticeRecordDetail'));
const ClassSchedule = lazy(
	() => import('../../features/class-schedule/pages/ClassSchedule'),
);
const PersonMerge = lazy(
	() => import('../../features/person-merge/pages/PersonMerge'),
);

// ── User portal pages ─────────────────────────────────────
const UserHome = lazy(() => import('../../features/portal/pages/UserHome'));
const UserMyTopics = lazy(() => import('../../features/portal/pages/MyTopics'));
const UserTopicDetail = lazy(
	() => import('../../features/portal/pages/TopicDetail'),
);
const UserProfile = lazy(() => import('../../features/portal/pages/Profile'));
const UserCouncilProgress = lazy(
	() => import('../../features/portal/pages/CouncilProgress'),
);
const DepartmentAccounts = lazy(
	() => import('../../features/portal/pages/DepartmentAccounts'),
);
const TopicRegister = lazy(
	() => import('../../features/topics/pages/TopicRegister'),
);
const TopicLegacyImport = lazy(
	() => import('../../features/topics/pages/TopicLegacyImport'),
);
const UserMyTraining = lazy(() => import('../../features/portal/pages/MyTraining'));
const UserMyCourseDetail = lazy(() => import('../../features/portal/pages/MyCourseDetail'));
const UserMyTeachingGrades = lazy(() => import('../../features/portal/pages/MyTeachingGrades'));
const UserMyCme = lazy(() => import('../../features/portal/pages/MyCme'));
const UserMyMentoring = lazy(() => import('../../features/portal/pages/MyMentoring'));
const UserMyHospitalTrainings = lazy(() => import('../../features/portal/pages/MyHospitalTrainings'));
const UserMyAttendance = lazy(() => import('../../features/portal/pages/MyAttendance'));
// ── Cổng học viên (tài khoản học viên ngoại viện) ──────────
const TraineeHome = lazy(() => import('../../features/trainee-portal/pages/TraineeHome'));
const TraineeCourses = lazy(() => import('../../features/trainee-portal/pages/TraineeCourses'));
const TraineeSchedule = lazy(() => import('../../features/trainee-portal/pages/TraineeSchedule'));
const TraineeResults = lazy(() => import('../../features/trainee-portal/pages/TraineeResults'));
const TraineeDocuments = lazy(() => import('../../features/trainee-portal/pages/TraineeDocuments'));
const TraineeFaq = lazy(() => import('../../features/trainee-portal/pages/TraineeFaq'));
const TraineeTuition = lazy(() => import('../../features/trainee-portal/pages/TraineeTuition'));
const UserNotifications = lazy(
	() => import('../../features/notifications/pages/UserNotifications'),
);

// Trang thuộc phân hệ tắt / mục bị ẩn: AdminPageGate không mount trang (không gọi API, không lộ nút).
const AdminPageGate = lazy(() => import('../../layouts/AdminLayout/PageGate'));

// `moduleOnly`: trang tự chọn mục menu (AdminLayout activeKey) — xem AdminPageGate.
const admin = (
	title: string,
	element: React.ReactNode,
	{ moduleOnly = false }: { moduleOnly?: boolean } = {},
): RouteObject['element'] => (
	<RequireAdmin>
		<LazyRoute title={title}>
			<AdminPageGate moduleOnly={moduleOnly}>{element}</AdminPageGate>
		</LazyRoute>
	</RequireAdmin>
);

// Link cũ trước khi tách theo loại đào tạo: /admin/courses?type=…, /admin/trainees?type=…
const COURSE_PATH_BY_TYPE: Record<string, string> = {
	[TRAINING_TYPE.DTLT]: '/admin/dtlt',
	[TRAINING_TYPE.GPHN]: '/admin/practice-batches',
	[TRAINING_TYPE.CTCV]: '/admin/ctcv',
};
const TRAINEE_PATH_BY_TYPE: Record<string, string> = {
	[TRAINING_TYPE.DTLT]: '/admin/dtlt/hoc-vien',
	[TRAINING_TYPE.GPHN]: '/admin/gphn/hoc-vien',
	[TRAINING_TYPE.CTCV]: '/admin/ctcv/hoc-vien',
};
function LegacyCourses() {
	const [params] = useSearchParams();
	return (
		<Navigate
			to={COURSE_PATH_BY_TYPE[params.get('type') ?? ''] ?? '/admin/dtlt'}
			replace
		/>
	);
}
// Danh sách hồ sơ thực hành cũ (/admin/practice-records) đã gộp vào màn Thực hành:
// ?stage= / ?phase= của link cũ (thông báo đã gửi) → ?show= tương ứng
const PRACTICE_SHOW_OF_LEGACY: Record<string, string> = {
	pending: 'pending',
	unscheduled: 'unscheduled',
	practicing: 'practicing',
	completed: 'completed',
	dropped: 'done',
	other: 'done',
	switch: 'switch',
	ending: 'ending',
	overdue: 'overdue',
	active: 'practicing',
	not_started: 'practicing',
};
function LegacyPracticeRecords() {
	const [params] = useSearchParams();
	const show =
		PRACTICE_SHOW_OF_LEGACY[params.get('phase') ?? ''] ?? PRACTICE_SHOW_OF_LEGACY[params.get('stage') ?? ''] ?? 'all';
	return (
		<Navigate
			to={`/admin/gphn?show=${show}`}
			replace
		/>
	);
}
function TraineesOrLegacy() {
	const [params] = useSearchParams();
	const to = TRAINEE_PATH_BY_TYPE[params.get('type') ?? ''];
	return to ? (
		<Navigate
			to={to}
			replace
		/>
	) : (
		<Trainees />
	);
}

// Trang /user, /hoc-vien thuộc phân hệ tắt / mục bị ẩn: PortalPageGate không mount trang.
const PortalPageGate = lazy(() => import('../../layouts/UserLayout/PageGate'));

const user = (
	title: string,
	element: React.ReactNode,
): RouteObject['element'] => (
	<RequireAuth>
		<LazyRoute title={title}>
			<PortalPageGate>{element}</PortalPageGate>
		</LazyRoute>
	</RequireAuth>
);

export const adminRoutes: RouteObject[] = [
	{ path: '/admin', element: admin('Tổng quan hệ thống', <OverviewDashboard />) },
	{
		path: '/admin/dashboard/research',
		element: admin('Tổng quan NCKH', <ResearchDashboard />),
	},
	{
		path: '/admin/dashboard/training',
		element: admin('Tổng quan đào tạo', <TrainingDashboard />),
	},
	{
		path: '/admin/dashboard/seminar',
		element: admin('Tổng quan hội nghị & tín chỉ CME', <SeminarDashboard />),
	},
	{ path: '/admin/profile', element: admin('Hồ sơ cá nhân', <UserProfile />) },
	{ path: '/admin/ky-tai-lieu', element: admin('Ký trực tiếp file PDF', <SignDocument />) },
	{ path: '/admin/trinh-ky', element: admin('Hồ sơ trình ký', <SignRequests />) },
	{ path: '/admin/trinh-ky/tao-moi', element: admin('Tạo hồ sơ trình ký', <SignRequestCreate />) },
	{ path: '/admin/trinh-ky/:id', element: admin('Hồ sơ trình ký', <SignRequestDetail />) },
	{
		path: '/admin/viec-cua-toi',
		element: admin('Việc của tôi', <MyTasks />),
	},
	{ path: '/admin/topics', element: admin('Đề tài nghiên cứu', <Topics />) },
	{ path: '/admin/rounds', element: admin('Đợt nghiên cứu', <Rounds />) },
	{
		path: '/admin/councils',
		element: admin('Hội đồng chấm đề cương', <Councils />),
	},
	{
		path: '/admin/approvals',
		element: <RequirePermission perm='topics:approve'>{admin('Phê duyệt đề tài', <Approvals />)}</RequirePermission>,
	},
	{
		path: '/admin/external-reviewers',
		element: admin('Chuyên gia ngoài viện', <ExternalReviewers />),
	},
	{
		path: '/admin/hoi-dong-dao-duc',
		element: admin('Hội đồng Đạo đức', <EthicsCouncil />),
	},
	{
		path: '/admin/seminars',
		element: admin('Hội thảo & hội nghị', <Seminars />),
	},
	{
		path: '/admin/seminars/:id',
		element: admin('Chi tiết hội thảo', <SeminarDetail />),
	},
	{
		path: '/admin/hospital-trainings',
		element: admin('Tập huấn bệnh viện', <Seminars hospitalTraining />),
	},
	{
		path: '/admin/hospital-trainings/:id',
		element: admin('Chi tiết buổi tập huấn', <SeminarDetail />),
	},
	{
		path: '/admin/cme-register',
		element: admin('Sổ cấp chứng nhận', <CmeRegister />),
	},
	{
		path: '/admin/cme-compliance',
		element: admin('Theo dõi ngưỡng tín chỉ', <CmeCompliance />),
	},
	{
		path: '/admin/cme-records',
		element: admin('Ghi nhận độc lập', <CmeManualRecords />),
	},
	{
		path: '/admin/cme-certificates',
		element: admin('Sổ giấy chứng nhận toàn viện', <CmeCertificateRegister />),
	},
	{
		path: '/admin/cme-notices',
		element: admin('Thông báo cơ sở', <CmeNotices />),
	},	// Trang quét vé riêng cho điện thoại (không có AdminLayout) — ban tổ chức đứng ở cửa hội trường
	...['/admin/quet-ve', '/admin/quet-ve/:id'].map((path) => ({
		path,
		element: (
			<RequirePermission perm='seminars:update'>
				<LazyRoute title='Quét vé điểm danh'>
					<TicketScan />
				</LazyRoute>
			</RequirePermission>
		),
	})),
	{
		path: '/admin/departments',
		element: admin('Khoa / Phòng ban', <Departments />),
	},
	{
		path: '/admin/venues',
		element: (
			<RequirePermission perm='venues:read'>
				{admin('Địa điểm', <Venues />)}
			</RequirePermission>
		),
	},
	{
		path: '/admin/settings',
		element: (
			<RequirePermission perm='system_settings:manage'>
				{admin('Cấu hình hệ thống', <SystemSettings />)}
			</RequirePermission>
		),
	},
	{
		path: '/admin/ky-so',
		element: (
			<RequirePermission perm='signing:manage'>
				{admin('Quản trị ký số', <SigningAdmin />)}
			</RequirePermission>
		),
	},
	{
		path: '/admin/form-configs',
		element: (
			<RequirePermission perm='form_configs:manage'>
				{admin('Cấu hình form', <FormConfigs />)}
			</RequirePermission>
		),
	},
	{ path: '/admin/users', element: admin('Người dùng', <Users />) },
	{ path: '/admin/roles', element: admin('Vai trò & quyền', <Roles />) },
	{
		path: '/admin/reports',
		element: admin('Báo cáo & xuất dữ liệu', <Reports />),
	},
	{
		path: '/admin/categories',
		element: admin('Phân loại đề tài', <Catalog group='research' />),
	},
	{ path: '/admin/levels', element: admin('Cấp độ đề tài', <Catalog group='research' />) },
	{
		path: '/admin/round-types',
		element: admin('Loại đợt nghiên cứu', <Catalog group='research' />),
	},
	{
		path: '/admin/schedule',
		element: admin('Lịch trình đợt nghiên cứu', <Schedule />),
	},
	{
		path: '/admin/notifications',
		element: admin('Quản lý thông báo', <AdminNotifications />),
	},
	{
		path: '/admin/activity-logs',
		element: admin('Nhật ký hoạt động', <ActivityLogs />),
	},
	{
		path: '/admin/person-merge',
		element: (
			<RequirePermission perm='persons:read'>
				{admin('Duyệt trùng danh tính', <PersonMerge />)}
			</RequirePermission>
		),
	},
	{
		path: '/admin/trainees',
		element: admin('Tất cả học viên', <TraineesOrLegacy />),
	},
	// ─── Đào tạo theo loại: mỗi loại 1 mục menu, các trang dưới đây là tab ───
	{
		path: '/admin/dtlt',
		element: admin('Đào tạo liên tục', <Courses typeId={TRAINING_TYPE.DTLT} />),
	},
	{
		path: '/admin/dtlt/lich-hoc',
		element: (
			<RequirePermission perm='courses:read'>
				{admin('Lịch học đào tạo liên tục', <ClassSchedule typeId={TRAINING_TYPE.DTLT} />)}
			</RequirePermission>
		),
	},
	{
		path: '/admin/dtlt/hoc-vien',
		element: admin('Học viên đào tạo liên tục', <Trainees typeId={TRAINING_TYPE.DTLT} />),
	},
	{
		path: '/admin/ctcv',
		element: admin('Cầm tay chỉ việc', <Courses typeId={TRAINING_TYPE.CTCV} />),
	},
	{
		path: '/admin/ctcv/lich-hoc',
		element: (
			<RequirePermission perm='courses:read'>
				{admin('Lịch học cầm tay chỉ việc', <ClassSchedule typeId={TRAINING_TYPE.CTCV} />)}
			</RequirePermission>
		),
	},
	{
		path: '/admin/ctcv/hoc-vien',
		element: admin('Học viên cầm tay chỉ việc', <Trainees typeId={TRAINING_TYPE.CTCV} />),
	},
	{
		path: '/admin/gphn/hoc-vien',
		element: admin('Học viên GPHN', <Trainees typeId={TRAINING_TYPE.GPHN} />),
	},
	{
		path: '/admin/trainees/:id',
		element: admin('Hồ sơ học viên', <TraineeDetail />),
	},
	{
		path: '/admin/training-programs',
		element: admin('Chương trình đào tạo', <TrainingPrograms />),
	},
	{
		path: '/admin/lessons',
		element: admin('Bài học', <Lessons />),
	},
	{
		path: '/admin/staff-attendance',
		element: (
			<RequirePermission perm='staff_attendance:read'>
				{admin('Điểm danh học viên', <StaffAttendance />)}
			</RequirePermission>
		),
	},
	{
		path: '/admin/attendance-devices',
		element: (
			<RequirePermission perm='attendance_devices:read'>
				{admin('Máy chấm công', <AttendanceDevices />)}
			</RequirePermission>
		),
	},
	{
		path: '/admin/attendance-timesheet',
		element: (
			<RequirePermission perm='attendance_devices:read'>
				{admin('Bảng công', <AttendanceTimesheet />)}
			</RequirePermission>
		),
	},
	{
		path: '/admin/shifts',
		element: (
			<RequirePermission perm='staff_attendance:manage'>
				{admin('Ca & mẫu ca tuần', <Shifts />)}
			</RequirePermission>
		),
	},
	{
		path: '/admin/leave-requests',
		element: (
			<RequirePermission perm='staff_attendance:approve'>
				{admin('Đơn xin phép của học viên', <LeaveRequests />)}
			</RequirePermission>
		),
	},
	{
		path: '/admin/staff-licenses',
		element: (
			<RequirePermission perm='staff_licenses:read'>
				{admin('Hồ sơ hành nghề cán bộ', <StaffLicenses />)}
			</RequirePermission>
		),
	},
	{
		path: '/admin/lecturers',
		element: admin('Giảng viên', <Lecturers />),
	},
	{
		path: '/admin/courses',
		element: <LegacyCourses />,
	},
	// Thực hành cấp GPHN — màn chính theo chương trình + báo cáo năm
	{
		path: '/admin/gphn',
		element: (
			<RequirePermission perm='courses:read'>{admin('Thực hành cấp GPHN', <PracticeHome />)}</RequirePermission>
		),
	},
	{
		path: '/admin/gphn/dot-dang-ky',
		element: (
			<RequirePermission perm='courses:read'>
				{admin('Đợt đăng ký thực hành GPHN', <RegistrationRounds />)}
			</RequirePermission>
		),
	},
	{
		path: '/admin/gphn/bao-cao',
		element: (
			<RequirePermission perm='courses:read'>
				{admin('Báo cáo năm thực hành GPHN', <PracticeReport />)}
			</RequirePermission>
		),
	},
	{
		path: '/admin/practice-records',
		element: <LegacyPracticeRecords />,
	},
	{
		path: '/admin/practice-batches',
		element: (
			<RequirePermission perm='courses:read'>
				{admin('Sổ thực hành GPHN', <Courses typeId={TRAINING_TYPE.GPHN} />)}
			</RequirePermission>
		),
	},
	{
		path: '/admin/practice-results',
		element: (
			<RequirePermission perm='courses:update'>
				{admin('Nhập kết quả vòng GPHN', <PracticeResults />)}
			</RequirePermission>
		),
	},
	{
		path: '/admin/practice-records/:enrollmentId',
		element: (
			<RequirePermission perm='courses:read'>
				{admin('Hồ sơ thực hành GPHN', <PracticeRecordDetail />)}
			</RequirePermission>
		),
	},
	{
		path: '/admin/practice-board',
		element: (
			<RequirePermission perm='courses:read'>
				{admin('Thực hành theo ngày', <PracticeBoard />)}
			</RequirePermission>
		),
	},
	{
		path: '/admin/courses/pending-enrollments',
		element: <RequirePermission perm='courses:read'>{admin('Đăng ký chờ duyệt', <PendingEnrollments />)}</RequirePermission>,
	},
	{
		path: '/admin/courses/data-requests',
		element: (
			<RequirePermission perm='courses:approve'>{admin('Yêu cầu về dữ liệu cá nhân', <DataRequests />)}</RequirePermission>
		),
	},
	{
		path: '/admin/courses/:id',
		element: admin('Chi tiết khóa học', <CourseDetail />, { moduleOnly: true }),
	},
	{
		path: '/admin/doi-soat-ngan-hang',
		element: <RequirePermission perm='courses:approve'>{admin('Đối soát ngân hàng', <BankReconcile />)}</RequirePermission>,
	},
	// Trang soạn đề thi riêng (trước đây nằm trong tab Thi & kiểm tra của chi tiết khóa học)
	...['/admin/courses/:id/exams/new', '/admin/courses/:id/exams/:examId/edit'].map((path) => ({
		path,
		element: (
			<RequirePermission perm='exams:manage'>
				{admin(path.endsWith('/new') ? 'Tạo đề thi' : 'Sửa đề thi', <ExamBuilder />, {
					moduleOnly: true,
				})}
			</RequirePermission>
		),
	})),
	{
		path: '/admin/question-bank',
		element: (
			<RequirePermission perm='exams:manage'>
				{admin('Ngân hàng câu hỏi', <QuestionBank />)}
			</RequirePermission>
		),
	},
	{
		path: '/admin/trainee-types',
		element: admin('Đối tượng học viên', <Catalog group='training' />),
	},
	{
		path: '/admin/training-forms',
		element: admin('Hình thức học', <Catalog group='training' />),
	},
	{
		path: '/admin/training-types',
		element: admin('Loại hình đào tạo', <Catalog group='training' />),
	},
	{
		path: '/admin/professional-fields',
		element: admin('Lĩnh vực chuyên môn', <Catalog group='training' />),
	},
	{
		path: '/admin/practice-forms',
		element: admin('Hình thức hành nghề', <Catalog group='training' />),
	},
	{
		path: '/admin/sending-units',
		element: admin('Đơn vị cử đi', <Catalog group='training' />),
	},
	{
		path: '/admin/hospital-training-topics',
		element: admin('Chủ đề tập huấn', <Catalog group='training' />),
	},
	{
		path: '/admin/trainee-document-types',
		element: admin('Loại giấy tờ', <Catalog group='training' />),
	},
	{
		path: '/admin/cme-credit-categories',
		element: (
			<RequirePermission perm='training_catalog:read'>
				{admin('Danh mục quy đổi tín chỉ', <CmeCreditCatalog />)}
			</RequirePermission>
		),
	},
	{
		path: '/admin/surveys',
		element: (
			<RequirePermission perm='surveys:manage'>
				{admin('Khảo sát', <Survey />)}
			</RequirePermission>
		),
	},
	{
		path: '/admin/workflows',
		element: (
			<RequirePermission perm='workflows:manage'>
				{admin('Quy trình duyệt', <Workflow />)}
			</RequirePermission>
		),
	},
];

export const userRoutes: RouteObject[] = [
	{ path: '/user', element: user('Trang chủ', <UserHome />) },
	{
		path: '/user/my-topics',
		element: user('Đề tài của tôi', <UserMyTopics />),
	},
	{
		path: '/user/my-topics/:id',
		element: user('Chi tiết đề tài', <UserTopicDetail />),
	},
	{
		path: '/user/council-progress',
		element: user('Đánh giá tiến độ đề tài', <UserCouncilProgress />),
	},
	{ path: '/user/profile', element: user('Hồ sơ cá nhân', <UserProfile />) },
	{ path: '/user/ky-tai-lieu', element: user('Ký trực tiếp file PDF', <SignDocument />) },
	{ path: '/user/trinh-ky', element: user('Hồ sơ trình ký', <SignRequests />) },
	{ path: '/user/trinh-ky/tao-moi', element: user('Tạo hồ sơ trình ký', <SignRequestCreate />) },
	{ path: '/user/trinh-ky/:id', element: user('Hồ sơ trình ký', <SignRequestDetail />) },
	{
		path: '/user/department-accounts',
		element: user('Tài khoản trong khoa', <DepartmentAccounts />),
	},
	{
		path: '/user/notifications',
		element: user('Thông báo của tôi', <UserNotifications />),
	},
	{
		path: '/user/khao-sat',
		element: user('Khảo sát', <UserSurveys />),
	},
	{
		path: '/user/khao-sat/:id',
		element: user('Trả lời khảo sát', <UserSurveys />),
	},
	{
		path: '/user/viec-cua-toi',
		element: user('Việc của tôi', <MyTasks />),
	},
	{
		path: '/user/diem-danh',
		element: user('Quét QR điểm danh', <AttendanceCheckIn />),
	},
	{
		path: '/user/khoa-hoc',
		element: user('Khóa học của tôi', <UserMyTraining />),
	},
	{
		path: '/user/khoa-hoc/:id',
		element: user('Chi tiết khóa học', <UserMyCourseDetail />),
	},
	{
		path: '/user/giang-day/:id/diem',
		element: user('Nhập điểm', <UserMyTeachingGrades />),
	},
	{
		path: '/user/huong-dan',
		element: user('Hướng dẫn thực hành', <UserMyMentoring />),
	},
	{
		path: '/user/tap-huan',
		element: user('Tập huấn bệnh viện', <UserMyHospitalTrainings />),
	},
	{
		path: '/user/cme',
		element: user('Tín chỉ CME của tôi', <UserMyCme />),
	},
	{
		path: '/user/register-topic',
		element: (
			<RequirePermission perm='topics:create'>
				<LazyRoute title='Đăng ký đề tài'>
					<TopicRegister />
				</LazyRoute>
			</RequirePermission>
		),
	},
	{
		path: '/user/nhap-de-tai',
		element: (
			<RequirePermission perm='topics:create'>
				<LazyRoute title='Nhập đề tài đã hoàn thành'>
					<TopicLegacyImport />
				</LazyRoute>
			</RequirePermission>
		),
	},
];

// Cổng học viên: trang riêng + các trang dùng chung với /user (UserLayout tự đổi
// sang TraineeLayout với tài khoản học viên).
export const traineeRoutes: RouteObject[] = [
	{ path: '/hoc-vien', element: user('Tổng quan học tập', <TraineeHome />) },
	{ path: '/hoc-vien/khoa-hoc', element: user('Khóa học của tôi', <TraineeCourses />) },
	{ path: '/hoc-vien/khoa-hoc/:id', element: user('Chi tiết khóa học', <UserMyCourseDetail />) },
	{ path: '/hoc-vien/lich-hoc', element: user('Lịch học & điểm danh', <TraineeSchedule />) },
	{ path: '/hoc-vien/ket-qua', element: user('Kết quả & chứng chỉ', <TraineeResults />) },
	{ path: '/hoc-vien/hoc-phi', element: user('Học phí', <TraineeTuition />) },
	{ path: '/hoc-vien/giay-to', element: user('Giấy tờ hồ sơ', <TraineeDocuments />) },
	{ path: '/hoc-vien/diem-danh', element: user('Quét QR điểm danh', <AttendanceCheckIn />) },
	{ path: '/hoc-vien/diem-danh-ca', element: user('Điểm danh & xin phép', <UserMyAttendance />) },
	{ path: '/hoc-vien/khao-sat', element: user('Khảo sát', <UserSurveys />) },
	{ path: '/hoc-vien/khao-sat/:id', element: user('Trả lời khảo sát', <UserSurveys />) },
	{ path: '/hoc-vien/thong-bao', element: user('Thông báo', <UserNotifications />) },
	{ path: '/hoc-vien/ho-so', element: user('Hồ sơ cá nhân', <UserProfile />) },
	{ path: '/hoc-vien/hoi-dap', element: user('Câu hỏi thường gặp', <TraineeFaq />) },
];
