// Màn "Hồ sơ thực hành GPHN": danh sách hồ sơ trên mọi khóa + 1 hồ sơ.
// Tách khỏi courseController (đã quá dài). Phạm vi khóa của :enrollmentId do
// coursePolicy kiểm ở router (chống IDOR).
const { asyncHandler } = require('../../../utils/asyncHandler');
const { success } = require('../../../utils/response');
const { hasPermission } = require('../../../permissions/authz');
const formCustomValueService = require('../../forms/formCustomValueService');
const practiceRecordService = require('./practiceRecordService');
const practiceResultService = require('./practiceResultService');
const courseEnrollmentService = require('./courseEnrollmentService');
const practiceOverviewService = require('./practiceOverviewService');
const practiceBookExportService = require('./practiceBookExportService');
const courseFingerprintService = require('../../attendanceDevices/courseFingerprintService');
const { todayKeyVN } = require('../../../utils/vnDate');

// ?program_id= (hoặc 'none') chỉ lấy 1 chương trình; ?segments=1 kèm các vòng cho thanh tiến độ.
// Express 5: req.query là chuỗi (không qua sanitizer) ⇒ tự đọc.
const listPracticeRecords = asyncHandler(async (req, res) =>
	success(
		res,
		await formCustomValueService.attachResult(
			'enrollment',
			await practiceRecordService.list(req.user, {
				programId: typeof req.query.program_id === 'string' ? req.query.program_id || null : null,
				withSegments: req.query.segments === '1' || req.query.segments === 'true',
			}),
		),
	),
);

// Số hồ sơ theo đợt × chương trình — màn "Đợt đăng ký GPHN".
const countPracticeRecords = asyncHandler(async (req, res) =>
	success(res, await practiceRecordService.countByCourseProgram(req.user)),
);

// Ai đã / chưa lấy vân tay trên máy chấm công — chỉ số ngón + tên máy, không có mẫu vân tay.
// Tách khỏi danh sách hồ sơ (~1MB) vì máy chấm công báo thay đổi liên tục.
const listPracticeFingerprints = asyncHandler(async (req, res) =>
	success(
		res,
		await courseFingerprintService.listForTrainees(
			await practiceRecordService.traineeIds(req.user),
		),
	),
);

// Chương trình GPHN + mẫu vòng + số hồ sơ theo giai đoạn / mốc — màn "Thực hành GPHN".
const listPracticePrograms = asyncHandler(async (req, res) =>
	success(res, await practiceOverviewService.programs(req.user)),
);

// Năm báo cáo 01/10 năm trước → 30/09 năm chọn; mặc định năm báo cáo đang chạy.
const reportYear = (v) => {
	const n = Number(v);
	return Number.isInteger(n) && n >= 2000 && n <= 2100
		? n
		: practiceOverviewService.currentReportYear(todayKeyVN());
};

const getPracticeReport = asyncHandler(async (req, res) =>
	success(res, await practiceOverviewService.report(req.user, reportYear(req.query.year))),
);

const exportPracticeReport = asyncHandler(async (req, res) => {
	const rep = await practiceOverviewService.report(req.user, reportYear(req.body?.year));
	const wb = practiceOverviewService.reportWorkbook(rep);
	res.setHeader(
		'Content-Type',
		'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	);
	res.setHeader(
		'Content-Disposition',
		`attachment; filename*=UTF-8''${encodeURIComponent(`bao-cao-thuc-hanh-gphn_${rep.year}.xlsx`)}`,
	);
	await wb.xlsx.write(res);
	res.end();
});

// Xuất Excel "danh sách chuyển cổng" (hồ sơ + các vòng khoa) — `ids` = danh sách đang lọc trên
// màn (giữ thứ tự); id ngoài phạm vi khóa của người xuất bị bỏ qua, `ids` rỗng ⇒ mọi hồ sơ.
const exportPracticeRecords = asyncHandler(async (req, res) => {
	// File có số CCCD, địa chỉ, điện thoại đầy đủ — cùng quyền với các file sổ thực hành khác
	if (!hasPermission(req.user, 'trainees', 'read_sensitive'))
		return res.status(403).json({
			success: false,
			message: 'Danh sách có số CCCD đầy đủ — cần quyền xem dữ liệu nhạy cảm của học viên để xuất.',
		});
	const allowed = (await practiceRecordService.list(req.user)).map((r) => r.id);
	const asked = Array.isArray(req.body?.ids) ? req.body.ids : [];
	const ok = new Set(allowed);
	const ids = asked.length ? asked.filter((id) => ok.has(id)) : allowed;
	const { buffer } = await practiceBookExportService.exportTransfer(ids, todayKeyVN());
	res.setHeader(
		'Content-Type',
		'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	);
	res.setHeader(
		'Content-Disposition',
		`attachment; filename*=UTF-8''${encodeURIComponent(`danh-sach-thuc-hanh-gphn_${todayKeyVN()}.xlsx`)}`,
	);
	res.end(Buffer.from(buffer));
});

const getEnrollment = asyncHandler(async (req, res) =>
	success(
		res,
		await courseEnrollmentService.getEnrollment(req.params.enrollmentId, {
			sensitive: hasPermission(req.user, 'trainees', 'read_sensitive'),
		}),
	),
);

// Nhập kết quả vòng hàng loạt — phạm vi khóa kiểm trong service (từng dòng).
const listAwaitingResults = asyncHandler(async (req, res) =>
	success(res, await practiceResultService.listAwaiting(req.user)),
);

const saveResultsBulk = asyncHandler(async (req, res) => {
	const r = await practiceResultService.saveBulk(req.user, req.body.rows);
	return success(res, r, `Đã lưu kết quả ${r.saved} vòng`);
});

module.exports = {
	listPracticeRecords,
	countPracticeRecords,
	listPracticeFingerprints,
	listPracticePrograms,
	getPracticeReport,
	exportPracticeReport,
	exportPracticeRecords,
	getEnrollment,
	listAwaitingResults,
	saveResultsBulk,
};
