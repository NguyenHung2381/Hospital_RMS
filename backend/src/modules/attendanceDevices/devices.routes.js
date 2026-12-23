// /api/v1/attendance-devices — quản trị máy chấm công vân tay (deviceAdminService).
// Phía máy gửi lên ở iclock.routes.js.
const router = require('express').Router();
const { body, param, query } = require('express-validator');
const service = require('./deviceAdminService');
const timesheet = require('./timesheetService');
const pinLinks = require('./devicePinLinkService');
const pinRelink = require('./devicePinRelinkService');
const data = require('./deviceDataService');
const { PURPOSES } = require('./devicePurpose');
const { PIN_RE } = require('./iclockProtocol');
const { buildTimesheetWorkbook, fileNameOf } = require('./exports/timesheetWorkbook');
const { authenticate, authorizePermission } = require('../../middlewares/auth');
const { validate } = require('../../middlewares/errorHandler');
const { success, sendWorkbook } = require('../../utils/response');
const { asyncHandler } = require('../../utils/asyncHandler');

router.use(authenticate);

const canRead = authorizePermission(
	['attendance_devices', 'read'],
	['attendance_devices', 'manage'],
);
const canManage = authorizePermission(['attendance_devices', 'manage']);
const idParam = param('id').isInt({ min: 1 }).toInt();
const dateQ = (f) => query(f).optional({ values: 'falsy' }).isISO8601({ strict: true });

router.get(
	'/',
	canRead,
	asyncHandler(async (_req, res) => success(res, await service.listDevices())),
);

// GET /punches?status=unmatched|matched|skipped|all&from=&to=&device_id=
router.get(
	'/punches',
	canRead,
	[
		query('status').optional({ values: 'falsy' }).isIn(['unmatched', 'matched', 'skipped', 'all']),
		dateQ('from'),
		dateQ('to'),
		query('device_id').optional({ values: 'falsy' }).isInt({ min: 1 }).toInt(),
	],
	validate,
	asyncHandler(async (req, res) => success(res, await service.listPunches(req.query))),
);

// Bảng công: mỗi người mỗi ngày một dòng (giờ vào / giờ ra theo lượt đầu / cuối)
// GET /timesheet?from=YYYY-MM-DD&to=YYYY-MM-DD&device_id=
const timesheetQuery = (src) => [
	src('from').isISO8601({ strict: true }).withMessage('Chọn ngày bắt đầu'),
	src('to').isISO8601({ strict: true }).withMessage('Chọn ngày kết thúc'),
	src('device_id').optional({ values: 'falsy' }).isInt({ min: 1 }).toInt(),
	// Lọc theo khóa / chương trình đang học (chỉ áp cho file Excel — màn hình lọc tại chỗ)
	src('course_id').optional({ values: 'falsy' }).isString().isLength({ max: 20 }),
	src('program_id').optional({ values: 'falsy' }).isString().isLength({ max: 20 }),
];
router.get(
	'/timesheet',
	canRead,
	timesheetQuery(query),
	validate,
	asyncHandler(async (req, res) => success(res, await timesheet.getTimesheet(req.query))),
);

// Xuất bảng công ra Excel (Tổng hợp · Bảng công · Lượt chấm). Body: { from, to, device_id? }
router.post(
	'/timesheet/export-excel',
	canRead,
	timesheetQuery(body),
	validate,
	asyncHandler(async (req, res) => {
		const data = await timesheet.getExportData(req.body);
		return sendWorkbook(res, buildTimesheetWorkbook(data), fileNameOf(data.from, data.to));
	}),
);

// Ghép lại lượt chấm chưa khớp trong N ngày gần nhất (mặc định 7)
router.post(
	'/punches/rematch',
	canManage,
	[body('days').optional().isInt({ min: 1, max: 90 }).toInt()],
	validate,
	asyncHandler(async (req, res) => {
		const r = await service.rematch(req.body.days || 7);
		return success(
			res,
			r,
			r.running
				? 'Đang ghép lại lượt chấm (chạy nền)'
				: `Đã ghép thêm ${r.matched}/${r.total} lượt chấm`,
		);
	}),
);

router.get(
	'/commands',
	canRead,
	[
		query('device_id').optional({ values: 'falsy' }).isInt({ min: 1 }).toInt(),
		query('status')
			.optional({ values: 'falsy' })
			.isIn(['pending', 'sent', 'done', 'failed', 'cancelled']),
	],
	validate,
	asyncHandler(async (req, res) => success(res, await service.listCommands(req.query))),
);

// Đồng bộ học viên xuống mọi máy đang hoạt động (nút trong khóa học / trang máy)
router.post(
	'/sync',
	canManage,
	asyncHandler(async (req, res) => {
		const r = await service.syncAll(req.user.id);
		return success(
			res,
			r,
			r.queued
				? `Đã xếp ${r.queued} lệnh, máy sẽ nhận trong ít phút`
				: 'Máy chấm công đã đủ học viên',
		);
	}),
);

// Đẩy tay học viên xuống máy (trang Tất cả học viên). Body: { trainee_ids: string[] }
router.post(
	'/push-trainees',
	canManage,
	[
		body('trainee_ids').isArray({ min: 1, max: 500 }),
		body('trainee_ids.*').isString().isLength({ min: 1, max: 20 }),
	],
	validate,
	asyncHandler(async (req, res) => {
		const r = await service.pushTrainees(req.body.trainee_ids, req.user.id);
		return success(
			res,
			r,
			r.pushed
				? `Đã đẩy ${r.pushed} học viên xuống máy chấm công${r.skipped.length ? `, bỏ qua ${r.skipped.length}` : ''}`
				: 'Không có học viên nào đẩy được',
		);
	}),
);

// Tìm học viên để ghép với mã trên máy. GET /trainee-candidates?q=
router.get(
	'/trainee-candidates',
	canManage,
	[query('q').optional().isString().trim().isLength({ max: 100 })],
	validate,
	asyncHandler(async (req, res) => success(res, await pinLinks.searchTrainees(req.query.q))),
);

// Body: { name?, location?, status?: 'active'|'disabled'|'pending', purpose?: 'training'|'seminar'|'both', name_ascii?, allow_internet? }
router.patch(
	'/:id',
	canManage,
	[
		idParam,
		body('name').optional({ values: 'null' }).isString().trim().isLength({ max: 150 }),
		body('location').optional({ values: 'null' }).isString().trim().isLength({ max: 255 }),
		body('status').optional().isIn(['active', 'disabled', 'pending']),
		body('purpose').optional().isIn(PURPOSES),
		body('name_ascii').optional().isBoolean().toBoolean(),
		body('allow_internet').optional().isBoolean().toBoolean(),
	],
	validate,
	asyncHandler(async (req, res) => {
		await service.updateDevice(req.params.id, req.body, req.user.id);
		return success(res, null, 'Đã lưu máy chấm công');
	}),
);

router.delete(
	'/:id',
	canManage,
	[idParam],
	validate,
	asyncHandler(async (req, res) => {
		await service.deleteDevice(req.params.id);
		return success(res, null, 'Đã xóa máy chấm công');
	}),
);

// Gửi lại toàn bộ học viên (+ vân tay) xuống 1 máy
router.post(
	'/:id/resync',
	canManage,
	[idParam],
	validate,
	asyncHandler(async (req, res) => {
		const r = await service.resync(req.params.id, req.user.id);
		return success(res, r, `Đã xếp ${r.queued} lệnh gửi lại xuống máy`);
	}),
);

// Máy gửi lại toàn bộ người dùng + vân tay đang có ⇒ lấy vân tay học viên đã đăng ký trên
// máy từ trước để chép sang máy khác (tự làm khi duyệt máy lần đầu)
router.post(
	'/:id/pull-fingerprints',
	canManage,
	[idParam],
	validate,
	asyncHandler(async (req, res) => {
		const queued = await service.pullFingerprints(req.params.id, req.user.id);
		return success(
			res,
			{ queued },
			queued
				? 'Đã gửi lệnh, máy sẽ gửi lại vân tay trong ít phút'
				: 'Lệnh lấy vân tay đang chờ máy nhận',
		);
	}),
);

// Mã người dùng trên máy không tự khớp học viên (tên khai trên máy, lượt chấm chưa nhận ra)
// + mã đã ghép với học viên (devicePinLinkService)
router.get(
	'/:id/pins',
	canRead,
	[idParam],
	validate,
	asyncHandler(async (req, res) => success(res, await pinLinks.listPins(req.params.id))),
);

// Ghép mã trên máy với học viên. Body: { links: [{ pin, trainee_id }], delete_old?: boolean }
const pinParam = (src) => src.isString().trim().matches(PIN_RE);
router.post(
	'/:id/pins/link',
	canManage,
	[
		idParam,
		body('links').isArray({ min: 1, max: 200 }),
		pinParam(body('links.*.pin')),
		body('links.*.trainee_id').isString().trim().isLength({ min: 1, max: 20 }),
		body('delete_old').optional().isBoolean().toBoolean(),
	],
	validate,
	asyncHandler(async (req, res) => {
		const r = await pinLinks.linkPins(req.params.id, req.body.links, {
			deleteOld: req.body.delete_old !== false,
			actorId: req.user.id,
		});
		return success(
			res,
			r,
			r.linked ? `Đã ghép ${r.linked} mã với học viên` : 'Các mã này đã được ghép',
		);
	}),
);

// Đổi học viên của mã đã ghép (ghép nhầm người). Body: { trainee_id, link_id? } — link_id: lần
// ghép đã xoá mã cũ khỏi máy (mã có thể đã cấp cho người khác); không có ⇒ lần đang dùng
router.put(
	'/:id/pins/:pin',
	canManage,
	[
		idParam,
		pinParam(param('pin')),
		body('trainee_id').isString().trim().isLength({ min: 1, max: 20 }),
		body('link_id').optional({ values: 'null' }).isInt({ min: 1 }).toInt(),
	],
	validate,
	asyncHandler(async (req, res) => {
		const r = await pinRelink.relinkPin(req.params.id, req.params.pin, req.body.trainee_id, {
			actorId: req.user.id,
			linkId: req.body.link_id ?? null,
		});
		return success(res, r, `Đã chuyển mã ${req.params.pin} sang ${r.trainee_name}`);
	}),
);

// Gỡ ghép. Query ?link_id= — như PUT ở trên
router.delete(
	'/:id/pins/:pin',
	canManage,
	[idParam, pinParam(param('pin')), query('link_id').optional().isInt({ min: 1 })],
	validate,
	asyncHandler(async (req, res) => {
		// Express 5: req.query vẫn là chuỗi (toInt không có tác dụng)
		const linkId = req.query.link_id ? Number(req.query.link_id) : null;
		await pinLinks.unlinkPin(req.params.id, req.params.pin, linkId);
		return success(res, null, 'Đã gỡ ghép mã');
	}),
);

// ── Dữ liệu đang có trên máy (deviceDataService) ─────────────────────────────
// Toàn bộ người dùng trên máy + số liệu máy
router.get(
	'/:id/people',
	canRead,
	[idParam],
	validate,
	asyncHandler(async (req, res) => success(res, await data.listPeople(req.params.id))),
);

// Máy gửi lại toàn bộ người dùng + vân tay (lệnh CHECK)
router.post(
	'/:id/people/refresh',
	canManage,
	[idParam],
	validate,
	asyncHandler(async (req, res) => {
		const queued = await data.refreshPeople(req.params.id, req.user.id);
		return success(
			res,
			{ queued },
			queued
				? 'Đã gửi lệnh, máy sẽ gửi lại danh sách người dùng trong ít phút'
				: 'Lệnh lấy danh sách đang chờ máy nhận',
		);
	}),
);

// Xoá người dùng khỏi máy. Body: { pins: string[] }
router.post(
	'/:id/people/delete',
	canManage,
	[idParam, body('pins').isArray({ min: 1, max: 500 }), pinParam(body('pins.*'))],
	validate,
	asyncHandler(async (req, res) => {
		const r = await data.deletePeople(req.params.id, req.body.pins, req.user.id);
		return success(res, r, `Đã gửi lệnh xoá ${r.queued} người khỏi máy`);
	}),
);

// Bỏ chặn ⇒ đẩy lại học viên xuống máy. Body: { trainee_ids: string[] }
router.post(
	'/:id/people/unblock',
	canManage,
	[
		idParam,
		body('trainee_ids').isArray({ min: 1, max: 500 }),
		body('trainee_ids.*').isString().trim().isLength({ min: 1, max: 20 }),
	],
	validate,
	asyncHandler(async (req, res) => {
		const r = await data.unblock(req.params.id, req.body.trainee_ids, req.user.id);
		return success(res, r, `Đã bỏ chặn ${r.unblocked} học viên — hệ thống sẽ đẩy lại xuống máy`);
	}),
);

// Xoá lượt chấm trong bộ nhớ máy (lượt đã về hệ thống giữ nguyên)
router.post(
	'/:id/clear-log',
	canManage,
	[idParam],
	validate,
	asyncHandler(async (req, res) => {
		const r = await data.clearLog(req.params.id, req.user.id);
		return success(res, r, 'Đã gửi lệnh xoá lượt chấm trong máy');
	}),
);

// Xoá sạch máy. Body: { confirm: '<tên máy>', block_trainees?: boolean }
router.post(
	'/:id/clear-data',
	canManage,
	[
		idParam,
		body('confirm').isString().trim().isLength({ min: 1, max: 150 }),
		body('block_trainees').optional().isBoolean().toBoolean(),
	],
	validate,
	asyncHandler(async (req, res) => {
		const r = await data.clearData(
			req.params.id,
			{ confirm: req.body.confirm, blockTrainees: req.body.block_trainees === true },
			req.user.id,
		);
		return success(res, r, 'Đã gửi lệnh xoá sạch máy');
	}),
);

// Body: { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' } — máy gửi lại lượt chấm trong khoảng
router.post(
	'/:id/pull-attlog',
	canManage,
	[idParam, body('from').isISO8601({ strict: true }), body('to').isISO8601({ strict: true })],
	validate,
	asyncHandler(async (req, res) => {
		await service.pullAttlog(req.params.id, req.body.from, req.body.to, req.user.id);
		return success(res, null, 'Đã gửi lệnh, máy sẽ gửi lại lượt chấm trong ít phút');
	}),
);

module.exports = router;
