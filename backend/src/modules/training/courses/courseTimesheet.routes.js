// Tab "Chấm công" của khóa học: bảng học viên × buổi học / ngày (courseTimesheetService), lọc
// theo chương trình đào tạo, và file Excel. Gắn thẳng vào router của khóa học để router.param
// kiểm phạm vi khóa :id như các route khác. Chỉ đọc.
const { query, body } = require('express-validator');
const { authorizePermission } = require('../../../middlewares/auth');
const { validate } = require('../../../middlewares/errorHandler');
const { asyncHandler } = require('../../../utils/asyncHandler');
const { success, sendWorkbook } = require('../../../utils/response');
const service = require('../../attendance/courseTimesheetService');
const {
	buildCourseTimesheetWorkbook,
	fileNameOf,
} = require('../../attendance/courseTimesheetWorkbook');

const rules = (src) => [
	src('program_id').optional({ values: 'falsy' }).isString().isLength({ min: 1, max: 20 }),
	src('from').optional({ values: 'falsy' }).isISO8601({ strict: true }).isLength({ max: 10 }),
	src('to').optional({ values: 'falsy' }).isISO8601({ strict: true }).isLength({ max: 10 }),
];

const optsOf = (src) => ({
	programId: src.program_id ? String(src.program_id) : null,
	from: src.from ? String(src.from) : undefined,
	to: src.to ? String(src.to) : undefined,
});

/** @param {import('express').Router} router */
module.exports = (router) => {
	const canRead = authorizePermission(['courses', 'read']);

	router.get(
		'/:id/timesheet',
		canRead,
		rules(query),
		validate,
		asyncHandler(async (req, res) =>
			success(res, await service.getCourseTimesheet(req.params.id, optsOf(req.query))),
		),
	);

	// Xuất Excel bảng chấm công. Body: { program_id?, from?, to? }
	router.post(
		'/:id/timesheet/export-excel',
		canRead,
		rules(body),
		validate,
		asyncHandler(async (req, res) => {
			const opts = optsOf(req.body ?? {});
			const [data, name] = await Promise.all([
				service.getCourseTimesheet(req.params.id, opts),
				service.programNameOf(opts.programId),
			]);
			const full = { ...data, programName: name };
			return sendWorkbook(res, buildCourseTimesheetWorkbook(full), fileNameOf(full));
		}),
	);
};
