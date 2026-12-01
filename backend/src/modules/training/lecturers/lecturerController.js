const lecturerService = require('./lecturerService');
const { createCustomFormCrud } = require('../customFormCrud');
const { created } = require('../../../utils/response');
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

module.exports = { getAll, getById, createOne, createFromStaff, updateOne, removeOne };
