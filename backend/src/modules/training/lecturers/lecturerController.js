const lecturerService = require('./lecturerService');
const { teachingHours } = require('./lecturerTeachingHoursService');
const { createCustomFormCrud } = require('../customFormCrud');
const { success, created } = require('../../../utils/response');
const { asyncHandler } = require('../../../utils/asyncHandler');

// scoped: truyền req.user (opts.actor) cho lecturerService.update — đổi tài khoản liên kết của GV
// đang có phân công cần kiểm quyền khóa học / thi của người sửa. getAll / getById bỏ qua tham số này.
const { getAll, getById, createOne, updateOne, removeOne } = createCustomFormCrud(
	'lecturer',
	lecturerService,
	{ scoped: true },
);

const createFromStaff = asyncHandler(async (req, res) => {
	return created(res, await lecturerService.createFromStaff(req.body.user_ids, req.user.id));
});

const getTeachingHours = asyncHandler(async (_req, res) => success(res, await teachingHours()));

module.exports = {
	getAll,
	getById,
	getTeachingHours,
	createOne,
	createFromStaff,
	updateOne,
	removeOne,
};
