const router = require('express').Router();
const { body, param } = require('express-validator');
const ctrl = require('./seminarController');
const participantService = require('./seminarParticipantService');
const partRules = require('./seminarParticipantValidators');
const testService = require('./seminarTestService');
const documentService = require('./seminarDocumentService');
const fs = require('fs');
const path = require('path');
const { UPLOADS_ROOT } = require('../../utils/uploadPaths');
const { createTrainingUpload } = require('../../middlewares/upload');
const { notFound } = require('../../utils/httpError');
const cmeRequirementService = require('../cme/cmeRequirementService');
const cmeCycleService = require('../cme/cmeCycleService');
const { cycleComplianceQuery } = require('../cme/cmeCycleValidators');
const cmePersonalExport = require('../cme/cmePersonalExportController');
const { authenticate, authorizePermission } = require('../../middlewares/auth');
const { validate } = require('../../middlewares/errorHandler');
const { validateRequest } = require('../../middlewares/validateRequest');
const { success, created } = require('../../utils/response');
const { asyncHandler } = require('../../utils/asyncHandler');
const { signUploadPath } = require('../../utils/signedUpload');

const certificateService = require('./seminarCertificateService');
const { uploadExcel, uploadPdf } = require('../../middlewares/uploadMemory');
const { makeImageUpload, safeParam } = require('../../middlewares/uploadImage');

// Ảnh minh họa câu hỏi bài test cuối buổi — uploads/seminars/<id>/test/
const uploadTestImage = makeImageUpload((req) => ['seminars', safeParam(req, 'id'), 'test']);

const canRead = authorizePermission(['seminars', 'read']);
const canCreate = authorizePermission(['seminars', 'create']);
const canUpdate = authorizePermission(['seminars', 'update']);
const canDelete = authorizePermission(['seminars', 'delete']);
const canImport = authorizePermission(['seminars', 'import']);
const canExport = authorizePermission(['seminars', 'export']);
const canCme = authorizePermission(['seminars', 'cme_manage']);

// Số liệu tổng hợp nhập tay — cho phép để trống, nếu có phải là số nguyên ≥ 0.
const countFields = [
	'manual_participant_count',
	'manual_internal_count',
	'manual_external_count',
	'manual_foreign_count',
	'manual_cme_count',
].map((f) =>
	body(f).optional({ nullable: true }).isInt({ min: 0 }).withMessage(`${f} phải là số nguyên ≥ 0`),
);

// Trường riêng của tập huấn bệnh viện
const trainingFields = [
	body('lesson_hours')
		.optional({ values: 'null' })
		.isFloat({ min: 0, max: 999 })
		.withMessage('Số tiết phải là số từ 0 đến 999'),
	body('required_department_ids').optional().isArray(),
	body('session_count')
		.optional({ values: 'falsy' })
		.isFloat({ min: 0.5, max: 99 })
		.withMessage('Số buổi phải là số từ 0,5 đến 99'),
	body('professional_field_id').optional({ values: 'falsy' }).isString().isLength({ max: 20 }),
];

// ─── Thống kê & Sổ CME (đặt trước /:id) ──────────────────────────────────────

router.get('/stats', authenticate, canRead, ctrl.statsHosted);

router.get('/cme/stats', authenticate, canRead, ctrl.cmeStats);

router.get('/cme/register', authenticate, canRead, ctrl.cmeRegister);

router.post('/cme/register/export', authenticate, canExport, ctrl.exportCmeRegister);

// Xoá số đã thu hồi chưa trao giấy (ids = seminar_cme_revocations.id)
router.post(
	'/cme/revocations/delete',
	authenticate,
	canCme,
	[body('ids').isArray({ min: 1, max: 5000 }).withMessage('Chưa chọn số cần xoá')],
	validate,
	ctrl.deleteCmeRevocations,
);

router.put(
	'/cme/register/:year',
	authenticate,
	canCme,
	[body('last_seq').isInt({ min: 0 }).withMessage('Số cuối phải là số nguyên ≥ 0')],
	validate,
	ctrl.updateCmeRegister,
);

// ─── CRUD hội thảo ───────────────────────────────────────────────────────────

router.get('/', authenticate, canRead, ctrl.getAll);
router.post(
	'/',
	authenticate,
	canCreate,
	[
		body('title').trim().notEmpty().withMessage('Tên hội thảo/hội nghị không được để trống'),
		body('scope').optional().isIn(['external', 'hosted']),
		body('event_type')
			.optional()
			.isIn([
				'conference',
				'sci_seminar',
				'intl_seminar',
				'sci_conference',
				'sci_activity',
				'training',
				'other',
			]),
		...countFields,
		...trainingFields,
	],
	validate,
	ctrl.createOne,
);

router.post('/export-excel', authenticate, canExport, ctrl.exportListExcel);
router.post('/import-template', authenticate, canImport, ctrl.importListTemplate);
// File mẫu nhập người tham dự (dùng chung mọi hội thảo, đặt trước /:id)
router.post(
	'/participant-import-template',
	authenticate,
	canImport,
	ctrl.participantImportTemplate,
);
router.post(
	'/import-excel',
	authenticate,
	canImport,
	uploadExcel.single('file'),
	ctrl.importListExcel,
);

// LƯU Ý: các route path cố định (/cme-requirements, /cme-compliance, /cme-cycle-compliance) PHẢI
// đăng ký TRƯỚC router.get('/:id', ...) bên dưới — nếu không Express sẽ khớp
// nhầm vào /:id (vd coi "cme-requirements" là 1 seminar id).
router.get(
	'/cme-requirements',
	authenticate,
	canCme,
	asyncHandler(async (req, res) => {
		return success(res, await cmeRequirementService.getAll(req.query));
	}),
);
router.post(
	'/cme-requirements',
	authenticate,
	canCme,
	[body('year').isInt({ min: 2000, max: 2100 }), body('required_credits').isFloat({ min: 0 })],
	validate,
	asyncHandler(async (req, res) => {
		return created(res, await cmeRequirementService.create(req.body, req.user.id));
	}),
);
router.put(
	'/cme-requirements/:id',
	authenticate,
	canCme,
	asyncHandler(async (req, res) => {
		await cmeRequirementService.update(req.params.id, req.body, req.user.id);
		return success(res, null, 'Đã cập nhật');
	}),
);
router.delete(
	'/cme-requirements/:id',
	authenticate,
	canCme,
	asyncHandler(async (req, res) => {
		await cmeRequirementService.remove(req.params.id);
		return success(res, null, 'Đã xóa');
	}),
);

router.get(
	'/cme-compliance',
	authenticate,
	canCme,
	asyncHandler(async (req, res) => {
		if (!req.query.year) {
			return res.status(400).json({ success: false, message: 'Thiếu tham số year' });
		}
		return success(res, await cmeRequirementService.getComplianceReport(req.query.year));
	}),
);

// Tiến độ 120 giờ tín chỉ / 05 năm liên tục của từng người hành nghề (cmeCycleService)
router.get(
	'/cme-cycle-compliance',
	authenticate,
	canCme,
	validateRequest({ query: cycleComplianceQuery }),
	asyncHandler(async (req, res) => {
		return success(res, await cmeCycleService.getCycleReport(req.valid?.query));
	}),
);

router.post(
	'/cme-personal/:userId/export-excel',
	authenticate,
	canCme,
	cmePersonalExport.exportPerson,
);

router.get('/:id', authenticate, canRead, ctrl.getById);

router.post('/:id/export-excel', authenticate, canExport, ctrl.exportDetailExcel);
router.put(
	'/:id',
	authenticate,
	canUpdate,
	[...countFields, ...trainingFields],
	validate,
	ctrl.updateOne,
);
router.delete('/:id', authenticate, canDelete, ctrl.removeOne);
// Tải ảnh trước, rồi gửi `image` trả về trong test_questions khi lưu đề kiểm tra
router.post(
	'/:id/test-image',
	authenticate,
	canUpdate,
	uploadTestImage.single('image'),
	(req, res) => {
		if (!req.file) return res.status(400).json({ success: false, message: 'Chưa chọn ảnh' });
		// Ký tại đây: khoá `url` không được ký tự động (utils/signedUpload.js, S-10)
		const url = signUploadPath(`/uploads/seminars/${req.params.id}/test/${req.file.filename}`);
		return created(res, { url });
	},
);

// ─── Đề kiểm tra (nhiều đề / hội nghị — seminarTestService) ──────────────────

const testIdParam = param('testId')
	.matches(/^[A-Za-z0-9]{1,20}$/)
	.withMessage('Mã đề không hợp lệ');
router.post(
	'/:id/tests',
	authenticate,
	canUpdate,
	[body('title').isString().trim().notEmpty().withMessage('Chưa nhập tên đề kiểm tra')],
	validate,
	asyncHandler(async (req, res) =>
		created(res, await testService.create(req.params.id, req.body, req.user.id)),
	),
);
router.put(
	'/:id/tests/:testId',
	authenticate,
	canUpdate,
	[testIdParam],
	validate,
	asyncHandler(async (req, res) =>
		success(res, await testService.update(req.params.id, req.params.testId, req.body, req.user.id)),
	),
);
router.delete(
	'/:id/tests/:testId',
	authenticate,
	canUpdate,
	[testIdParam],
	validate,
	asyncHandler(async (req, res) => {
		await testService.remove(req.params.id, req.params.testId, req.user.id);
		return success(res, null, 'Đã xoá đề kiểm tra');
	}),
);

// ─── Người tham dự ───────────────────────────────────────────────────────────

router.get('/:id/participants', authenticate, canRead, ctrl.listParticipants);
router.post('/:id/participants', authenticate, canUpdate, partRules.add, ctrl.addParticipant);

router.post(
	'/:id/participants/import-excel',
	authenticate,
	canImport,
	uploadExcel.single('file'),
	ctrl.importParticipants,
);
// Lấy danh sách người tham dự nội viện từ lượt chấm ở máy chấm công dành cho hội nghị
// (seminarDeviceImportService) — dry_run = xem trước; from/to 'YYYY-MM-DDTHH:mm' giờ VN;
// pins = mã trên máy cần thêm (bỏ trống = mọi người khớp được)
router.post(
	'/:id/participants/import-device',
	authenticate,
	canImport,
	[
		body('dry_run').optional().isBoolean().toBoolean(),
		body('from').optional({ values: 'falsy' }).isString().isLength({ max: 16 }),
		body('to').optional({ values: 'falsy' }).isString().isLength({ max: 16 }),
		body('device_ids').optional().isArray({ max: 100 }),
		body('device_ids.*').isInt({ min: 1 }).toInt(),
		body('pins').optional().isArray({ max: 5000 }),
		body('pins.*').isString().isLength({ min: 1, max: 24 }),
	],
	validate,
	ctrl.importFromDevice,
);
// Tập huấn bệnh viện: chọn nhân sự theo khoa / "Thêm cả khoa"
router.get(
	'/:id/department-staff',
	authenticate,
	canUpdate,
	asyncHandler(async (req, res) =>
		success(
			res,
			await participantService.staffOfDepartment(req.params.id, req.query.department_id),
		),
	),
);
router.post(
	'/:id/participants/add-users',
	authenticate,
	canUpdate,
	[body('user_ids').isArray({ min: 1 }).withMessage('Chưa chọn nhân sự')],
	validate,
	asyncHandler(async (req, res) => {
		const out = await participantService.addUsers(req.params.id, req.body.user_ids, req.user.id);
		return created(res, out, `Đã thêm ${out.inserted} người`);
	}),
);
// Thêm cả khoa bắt buộc: mọi nhân sự các khoa bắt buộc chưa có trong danh sách
router.post(
	'/:id/participants/add-required',
	authenticate,
	canUpdate,
	asyncHandler(async (req, res) => {
		const out = await participantService.addRequiredStaff(req.params.id, req.user.id);
		return created(res, out, `Đã thêm ${out.inserted} người`);
	}),
);
// Nhân sự thuộc khoa bắt buộc tham dự nhưng chưa tham dự
router.get(
	'/:id/required-absentees',
	authenticate,
	canRead,
	asyncHandler(async (req, res) =>
		success(res, await participantService.requiredAbsentees(req.params.id)),
	),
);
router.put(
	'/:id/participants/:pid',
	authenticate,
	canUpdate,
	partRules.update,
	ctrl.updateParticipant,
);
router.delete('/:id/participants/:pid', authenticate, canUpdate, ctrl.removeParticipant);

// ─── Điểm danh QR ─────────────────────────────────────────────────────────────
// Sinh mã cần quyền seminars:update (ban tổ chức hiển thị lên màn hình hội
// trường); tự quét chỉ cần đăng nhập — participant tra theo user_id trong
// token, không cần quyền seminars riêng.
router.get('/:id/checkin-qr', authenticate, canUpdate, ctrl.getCheckInQrToken);
router.post(
	'/checkin',
	authenticate,
	[body('token').notEmpty(), body('device_id').isString().isLength({ min: 16, max: 64 })],
	validate,
	ctrl.checkInSelf,
);

// Ban tổ chức quét vé QR (cá nhân) của người tự đăng ký qua link công khai
router.post(
	'/:id/checkin-ticket',
	authenticate,
	canUpdate,
	[
		body('code')
			.isString()
			.matches(/^[a-f0-9]{32}$/)
			.withMessage('Mã QR không phải vé hội nghị hợp lệ.'),
	],
	validate,
	ctrl.checkInTicket,
);
// Bộ đếm "đã điểm danh / tổng" của màn quét vé — nhẹ, tải lại theo mỗi lượt quét
router.get('/:id/checkin-counts', authenticate, canRead, ctrl.checkInCounts);

// Ban tổ chức bấm "Điểm danh" / huỷ điểm danh tay trên màn quản lý (đường sửa sai)
router.post(
	'/:id/participants/:pid/checkin',
	authenticate,
	canUpdate,
	asyncHandler(async (req, res) => {
		const row = await participantService.checkInManual(req.params.id, req.params.pid, req.user.id);
		return success(
			res,
			row,
			row.already ? `${row.full_name} đã điểm danh trước đó` : `Đã điểm danh ${row.full_name}`,
		);
	}),
);
router.delete(
	'/:id/participants/:pid/checkin',
	authenticate,
	canUpdate,
	asyncHandler(async (req, res) => {
		const row = await participantService.undoCheckInManual(
			req.params.id,
			req.params.pid,
			req.user.id,
		);
		return success(res, row, `Đã huỷ điểm danh ${row.full_name}`);
	}),
);

// Ban tổ chức tích / bỏ tích "Đã làm bài kiểm tra" (theo dõi — không thay bài nộp khi xét CME)
/** @param {boolean} done */
const testDoneHandler = (done) =>
	asyncHandler(async (req, res) => {
		const row = await participantService.setTestDone(
			req.params.id,
			req.params.pid,
			done,
			req.user.id,
		);
		return success(
			res,
			row,
			done ? `Đã tích làm bài cho ${row.full_name}` : `Đã bỏ tích làm bài của ${row.full_name}`,
		);
	});
router.post('/:id/participants/:pid/test-done', authenticate, canUpdate, testDoneHandler(true));
router.delete('/:id/participants/:pid/test-done', authenticate, canUpdate, testDoneHandler(false));

// Điểm danh tay / tích "Đã làm bài kiểm tra" hàng loạt cho các dòng đang chọn
for (const [path, kind, label] of /** @type {const} */ ([
	['bulk-checkin', 'checkin', 'điểm danh'],
	['bulk-test-done', 'test_done', 'tích làm bài'],
]))
	router.post(
		`/:id/participants/${path}`,
		authenticate,
		canUpdate,
		[body('participant_ids').isArray({ min: 1 }).withMessage('Chưa chọn người')],
		validate,
		asyncHandler(async (req, res) => {
			const out = await participantService.bulkMark(
				req.params.id,
				req.body.participant_ids,
				kind,
				req.user.id,
			);
			return success(res, out, `Đã ${label} ${out.updated} người`);
		}),
	);

// ─── Văn bản liên quan (số văn bản, ngày ban hành, file đính kèm) ─────────────
// Đọc kèm chi tiết sự kiện (GET /:id → documents). Thêm / sửa: multipart, file tuỳ chọn.
const documentUpload = createTrainingUpload(documentService.FILE_TYPE, {
	extensions: documentService.DOCUMENT_FILE_EXTENSIONS,
}).single('file');
// Kiểm tra sự kiện tồn tại TRƯỚC khi nhận file — không để file mồ côi trên đĩa
const seminarExists = asyncHandler(async (req, _res, next) => {
	if (!(await documentService.seminarExists(req.params.id)))
		throw notFound('Sự kiện không tồn tại.');
	next();
});
// Chỉ xoá file nằm trong thư mục upload (multer đặt tên ngẫu nhiên, vẫn chặn path traversal)
const discardUpload = (req) => {
	if (!req.file?.path) return undefined;
	const diskPath = path.resolve(req.file.path);
	if (!diskPath.startsWith(UPLOADS_ROOT + path.sep)) return undefined;
	return fs.promises.unlink(diskPath).catch(() => {});
};
const withUpload = (fn) =>
	asyncHandler(async (req, res) => {
		try {
			return await fn(req, res);
		} catch (err) {
			await discardUpload(req);
			throw err;
		}
	});

router.get(
	'/:id/documents',
	authenticate,
	canRead,
	asyncHandler(async (req, res) => success(res, await documentService.list(req.params.id))),
);
router.post(
	'/:id/documents',
	authenticate,
	canUpdate,
	seminarExists,
	documentUpload,
	withUpload(async (req, res) =>
		created(
			res,
			await documentService.create(req.params.id, req.body, req.file, req.user.id),
			'Đã thêm văn bản',
		),
	),
);
// Sửa: POST multipart (apiClient.postForm chỉ gửi POST)
router.post(
	'/:id/documents/:docId',
	authenticate,
	canUpdate,
	seminarExists,
	documentUpload,
	withUpload(async (req, res) =>
		success(
			res,
			await documentService.update(
				req.params.id,
				req.params.docId,
				req.body,
				req.file,
				req.user.id,
				{
					removeFile: req.body.remove_file === '1' || req.body.remove_file === 'true',
				},
			),
			'Đã lưu văn bản',
		),
	),
);
router.delete(
	'/:id/documents/:docId',
	authenticate,
	canUpdate,
	asyncHandler(async (req, res) => {
		await documentService.remove(req.params.id, req.params.docId, req.user.id);
		return success(res, null, 'Đã xóa văn bản');
	}),
);

// Duyệt / bỏ duyệt khách (tự thêm khi làm bài qua QR chung) — chưa duyệt thì chưa được cấp CME
router.post('/:id/participants/:pid/approve-guest', authenticate, canUpdate, ctrl.approveGuest);
router.delete('/:id/participants/:pid/approve-guest', authenticate, canUpdate, ctrl.unapproveGuest);

// ─── Cấp CME ─────────────────────────────────────────────────────────────────

router.post(
	'/:id/participants/issue-cme',
	authenticate,
	canCme,
	[body('participant_ids').isArray({ min: 1 }).withMessage('Chưa chọn người để cấp CME')],
	validate,
	ctrl.issueCme,
);
router.post('/:id/participants/:pid/revoke-cme', authenticate, canCme, ctrl.revokeCme);

router.post(
	'/:id/participants/bulk-cme',
	authenticate,
	canCme,
	[body('participant_ids').isArray({ min: 1 }), body('status').isIn(['issued', 'signed'])],
	validate,
	ctrl.bulkCmeStatus,
);

// ─── Giấy chứng nhận CME: mẫu PDF của hội nghị + xuất ZIP mỗi người 1 file ─────

router.get(
	'/:id/certificate-template',
	authenticate,
	canCme,
	asyncHandler(async (req, res) =>
		success(res, await certificateService.getTemplate(req.params.id)),
	),
);
router.post(
	'/:id/certificate-template',
	authenticate,
	canCme,
	uploadPdf.single('file'),
	asyncHandler(async (req, res) => {
		if (!req.file)
			return res.status(400).json({ success: false, message: 'Chưa chọn file PDF mẫu.' });
		const info = await certificateService.saveTemplate(req.params.id, req.file, req.user.id);
		return success(res, info, 'Đã lưu mẫu giấy chứng nhận');
	}),
);
router.delete(
	'/:id/certificate-template',
	authenticate,
	canCme,
	asyncHandler(async (req, res) => {
		await certificateService.deleteTemplate(req.params.id);
		return success(res, null, 'Đã xóa mẫu giấy chứng nhận');
	}),
);
// Vị trí các ô trên mẫu (màn chỉnh tay): đọc / lưu / khôi phục bản dò tự động
router.get(
	'/:id/certificate-template/layout',
	authenticate,
	canCme,
	asyncHandler(async (req, res) => success(res, await certificateService.getLayout(req.params.id))),
);
router.put(
	'/:id/certificate-template/layout',
	authenticate,
	canCme,
	[
		body('slots').optional().isObject().withMessage('Dữ liệu vị trí các ô không hợp lệ'),
		body('texts').optional().isObject().withMessage('Dữ liệu chữ trên mẫu không hợp lệ'),
		// Phiên bản mẫu lúc màn chỉnh tải — lệch (người khác vừa lưu) thì 409
		body('rev').optional().isInt({ min: 0 }).withMessage('Phiên bản mẫu không hợp lệ'),
	],
	validate,
	asyncHandler(async (req, res) =>
		success(
			res,
			await certificateService.saveLayout(req.params.id, {
				slots: req.body.slots,
				texts: req.body.texts,
				rev: req.body.rev,
			}),
			'Đã lưu vị trí các ô',
		),
	),
);
router.post(
	'/:id/certificate-template/layout/reset',
	authenticate,
	canCme,
	asyncHandler(async (req, res) =>
		success(res, await certificateService.resetLayout(req.params.id), 'Đã khôi phục vị trí tự dò'),
	),
);
// Thông tin hội nghị trên giấy (nội dung, đơn vị chịu trách nhiệm, thời gian, ngày ký)
router.get(
	'/:id/certificate-template/info',
	authenticate,
	canCme,
	asyncHandler(async (req, res) => success(res, await certificateService.getInfo(req.params.id))),
);
router.put(
	'/:id/certificate-template/info',
	authenticate,
	canCme,
	[body('values').isObject().withMessage('Thiếu thông tin cần sửa')],
	validate,
	asyncHandler(async (req, res) =>
		success(
			res,
			await certificateService.saveInfo(req.params.id, req.body.values),
			'Đã lưu thông tin trên giấy',
		),
	),
);
// Bản xem thử với dữ liệu mẫu
router.post(
	'/:id/certificate-template/preview',
	authenticate,
	canCme,
	asyncHandler(async (req, res) => {
		const pdf = await certificateService.previewPdf(req.params.id);
		res.setHeader('Content-Type', 'application/pdf');
		res.setHeader('Content-Disposition', 'inline; filename="giay-chung-nhan-xem-thu.pdf"');
		res.end(pdf);
	}),
);
// Xuất kèm chữ ký số bằng chứng thư bệnh viện: body sign = true (JSON) / "1" (form) —
// seminarCertificateService.signerFor (cần thêm quyền signing:sign).
// Người tham dự đã có số CME (participant_ids rỗng = tất cả)
router.post(
	'/:id/certificates',
	authenticate,
	canCme,
	[body('participant_ids').optional().isArray(), body('sign').optional().isBoolean()],
	validate,
	asyncHandler(async (req, res) => {
		const people = await certificateService.peopleFromParticipants(
			req.params.id,
			req.body.participant_ids,
		);
		if (!people.length) {
			return res.status(400).json({
				success: false,
				message: 'Chưa có người nào được cấp số CME để in giấy chứng nhận.',
			});
		}
		const signer = await certificateService.signerFor(req.params.id, req.user, req.body?.sign);
		await certificateService.streamZip(
			res,
			req.params.id,
			people,
			`giay-chung-nhan-cme-${req.params.id}${signer ? '-ky-so' : ''}.zip`,
			{ signer },
		);
	}),
);
// Danh sách từ file Excel (mẫu "Danh sách cấp CME"), không cần có trong hội nghị
router.post(
	'/:id/certificates/from-excel',
	authenticate,
	canCme,
	uploadExcel.single('file'),
	asyncHandler(async (req, res) => {
		if (!req.file)
			return res.status(400).json({ success: false, message: 'Chưa chọn file Excel.' });
		const people = await certificateService.peopleFromExcel(req.params.id, req.file.buffer);
		const signer = await certificateService.signerFor(req.params.id, req.user, req.body?.sign);
		await certificateService.streamZip(
			res,
			req.params.id,
			people,
			`giay-chung-nhan-cme-${req.params.id}${signer ? '-ky-so' : ''}.zip`,
			{ signer },
		);
	}),
);

module.exports = router;
