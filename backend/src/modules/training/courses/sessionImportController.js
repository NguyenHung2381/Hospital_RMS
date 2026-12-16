// Nhập giảng viên giảng dạy theo buổi học của khóa từ Excel — xem sessionLecturerImportService.
const sessionLecturerImportService = require('./sessionLecturerImportService');
const teachingPlanService = require('./teachingPlanService');
const { success, sendWorkbook } = require('../../../utils/response');
const { asyncHandler } = require('../../../utils/asyncHandler');
const coursePolicy = require('./coursePolicy');
const enrollmentImportService = require('./enrollmentImportService');
const { hasPermission } = require('../../../permissions/authz');

const sessionLecturerTemplate = asyncHandler(async (req, res) => {
	const { workbook, fileName } = await teachingPlanService.buildTemplate(req.params.id, {
		programId: typeof req.body?.program_id === 'string' ? req.body.program_id : null,
	});
	return sendWorkbook(res, workbook, fileName);
});

const importSessionLecturers = asyncHandler(async (req, res) => {
	if (!req.file) return res.status(400).json({ success: false, message: 'Chưa chọn file Excel.' });
	// Route đã gắn courseScoped('update'); kiểm lại ở đây để controller vẫn an toàn nếu bị gắn route khác
	await coursePolicy.assertCourseInScope(req.params.id, req.user, 'update');
	const out = await sessionLecturerImportService.importExcel(
		{
			courseId: req.params.id,
			buffer: req.file.buffer,
			dry_run: req.body.dry_run === '1' || req.body.dry_run === 'true',
			// Tự tạo buổi còn thiếu; weekdays gửi dạng "1,2,3" (form multipart chỉ có chuỗi)
			create_missing: req.body.create_missing === '1' || req.body.create_missing === 'true',
			// Ô chỉ ghi 1 ngày ⇒ học tới trước ngày của phần kế tiếp trong file
			chain_days: req.body.chain_days === '1' || req.body.chain_days === 'true',
			weekdays:
				typeof req.body.weekdays === 'string'
					? req.body.weekdays
							.split(',')
							.filter((x) => x.trim() !== '')
							.map(Number)
					: null,
		},
		req.user.id,
	);
	return success(res, out);
});

// ─── Nhập danh sách học viên vào khóa (enrollmentImportService)
const enrollmentImportTemplate = asyncHandler(async (req, res) => {
	const { workbook, fileName } = await enrollmentImportService.buildTemplate(req.params.id);
	return sendWorkbook(res, workbook, fileName);
});

const importEnrollments = asyncHandler(async (req, res) => {
	// Dòng chưa có hồ sơ học viên sẽ được TẠO hồ sơ ⇒ cần thêm quyền nhập Excel học viên
	// (cùng quy ước với nhập sổ thực hành GPHN)
	if (!hasPermission(req.user, 'trainees', 'import'))
		return res.status(403).json({
			success: false,
			message: 'Nhập danh sách học viên cần thêm quyền nhập Excel học viên.',
		});
	if (!req.file) return res.status(400).json({ success: false, message: 'Chưa chọn file Excel.' });
	await coursePolicy.assertCourseInScope(req.params.id, req.user, 'update');
	const programId = typeof req.body.program_id === 'string' ? req.body.program_id.trim() : '';
	const out = await enrollmentImportService.importExcel(
		req.params.id,
		{
			buffer: req.file.buffer,
			dry_run: req.body.dry_run === '1' || req.body.dry_run === 'true',
			program_id: programId || null,
			// Như "Thêm học viên": có quyền duyệt thì duyệt luôn, không thì chờ duyệt
			approve: hasPermission(req.user, 'courses', 'approve'),
			// Không được xem CCCD ⇒ file không được có CCCD (khớp theo CCCD lộ CCCD nào có hồ sơ)
			sensitive: hasPermission(req.user, 'trainees', 'read_sensitive'),
		},
		req.user.id,
	);
	return success(res, out);
});

module.exports = {
	sessionLecturerTemplate,
	importSessionLecturers,
	enrollmentImportTemplate,
	importEnrollments,
};
