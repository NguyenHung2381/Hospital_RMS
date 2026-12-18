const router = require('express').Router();
const { body } = require('express-validator');
const ctrl = require('./trainingProgramController');
const { authenticate, authorizePermission } = require('../../../middlewares/auth');
const { requireFeature } = require('../../../middlewares/moduleGuard');
const { validate } = require('../../../middlewares/errorHandler');
const { formConfigGuard, bodyVariant } = require('../../forms/formConfigGuard');
const { createTrainingUpload } = require('../../../middlewares/upload');
const { uploadExcel } = require('../../../middlewares/uploadMemory');
const dossierCtrl = require('./programDossierController');

const uploadProgramDoc = createTrainingUpload('program_document', {
	maxSizeMB: Number(process.env.TRAINING_MEDIA_MAX_MB || 300),
	allowMedia: true,
});

// Trường số của chương trình theo danh mục 1.xlsx (Mã CT): số tiết, giờ tín chỉ,
// học phí, thời lượng dạng số; phần thi cuối khóa.
const programNumberRules = [
	body(['theory_hours', 'practice_hours'])
		.optional({ nullable: true, checkFalsy: true })
		.isInt({ min: 0 }),
	body(['credit_hours', 'tuition_fee', 'duration_value'])
		.optional({ nullable: true, checkFalsy: true })
		.isFloat({ min: 0 }),
	body('duration_unit')
		.optional({ nullable: true, checkFalsy: true })
		.isIn(['day', 'week', 'month']),
	body('exam_parts')
		.optional({ nullable: true, checkFalsy: true })
		.isIn(['theory', 'practice', 'both'])
		.withMessage('Phần thi không hợp lệ'),
	body('practice_code_suffix')
		.optional({ nullable: true, checkFalsy: true })
		.trim()
		.matches(/^\p{Lu}{1,10}$/u)
		.withMessage('Hậu tố mã thực hành: 1–10 chữ IN HOA, không dấu cách (vd. BS, ĐD, KTV)'),
];

router.use(authenticate);

router.get('/', authorizePermission(['training_programs', 'read']), ctrl.getAll);
router.get('/:id', authorizePermission(['training_programs', 'read']), ctrl.getById);

// Nhập danh mục chương trình + vòng thực hành từ Excel (mẫu 1.xlsx: sheet "Mã CT"
// và "Bài học"). Cần training_programs:create để vào route; ghi đè chương trình/bài học
// ĐÃ CÓ theo mã thì cần thêm training_programs:update (controller truyền canUpdate vào
// service, L-15) — thiếu quyền này chỉ được tạo mới, mã đã có bị bỏ qua.
router.post(
	'/import-catalog-template',
	authorizePermission(['training_programs', 'create']),
	ctrl.importCatalogTemplate,
);
router.post(
	'/import-catalog',
	authorizePermission(['training_programs', 'create']),
	uploadExcel.single('file'),
	ctrl.importCatalog,
);

router.post(
	'/',
	authorizePermission(['training_programs', 'create']),
	[
		body('name').trim().notEmpty().withMessage('Tên chương trình không được để trống'),
		body('training_type_id').notEmpty().withMessage('Vui lòng chọn loại hình'),
		body('code').optional({ checkFalsy: true }).trim().isLength({ max: 50 }),
		body('duration').optional({ checkFalsy: true }).trim().isLength({ max: 100 }),
		body('min_capacity').optional({ checkFalsy: true }).isInt({ min: 1 }),
		body('max_capacity').optional({ checkFalsy: true }).isInt({ min: 1 }),
		body('display_order').optional({ checkFalsy: true }).isInt(),
		...programNumberRules,
	],
	validate,
	formConfigGuard('training_program', { variant: bodyVariant('admin'), mode: 'create' }),
	ctrl.createOne,
);

router.put(
	'/:id',
	authorizePermission(['training_programs', 'update']),
	[
		body('name').optional().trim().notEmpty(),
		body('training_type_id').optional().notEmpty().withMessage('Vui lòng chọn loại hình'),
		body('code').optional({ checkFalsy: true }).trim().isLength({ max: 50 }),
		body('duration').optional({ checkFalsy: true }).trim().isLength({ max: 100 }),
		body('min_capacity').optional({ checkFalsy: true }).isInt({ min: 1 }),
		body('max_capacity').optional({ checkFalsy: true }).isInt({ min: 1 }),
		body('display_order').optional({ checkFalsy: true }).isInt(),
		...programNumberRules,
	],
	validate,
	formConfigGuard('training_program', { variant: bodyVariant('admin'), mode: 'update' }),
	ctrl.updateOne,
);

router.delete('/:id', authorizePermission(['training_programs', 'delete']), ctrl.removeOne);

// ─── Bài học (program_lessons) — nội dung dùng chung, tách khỏi lịch học cụ
// thể của khóa (class_sessions ở module Khóa học). 1 bài học có thể gắn vào
// NHIỀU chương trình (N:N qua lesson_programs) — xem
// 2026-09-18_lesson_programs_bridge. '/lessons/all' đặt trước để không bị
// route '/:id' (2 ký tự) ở đầu file nuốt mất — nhưng '/lessons/all' có 2
// segment nên không thể trùng '/:id' (1 segment) dù đặt ở đâu trong file.
router.get('/:id/lessons', authorizePermission(['training_programs', 'read']), ctrl.listLessons);
router.get('/lessons/all', authorizePermission(['training_programs', 'read']), ctrl.listAllLessons);
// Tạo bài học KHÔNG còn gắn sẵn theo :id chương trình — chương trình áp dụng
// chọn qua multi-select ở form, lưu bằng PUT /lessons/:lessonId/programs.
router.post(
	'/lessons',
	authorizePermission(['training_programs', 'update']),
	[
		body('title').trim().notEmpty().withMessage('Tên bài học không được để trống'),
		body('code').optional({ checkFalsy: true }).trim().isLength({ max: 50 }),
	],
	validate,
	formConfigGuard('lesson', { variant: bodyVariant('admin'), mode: 'create' }),
	ctrl.createLesson,
);
router.get(
	'/lessons/:lessonId/programs',
	authorizePermission(['training_programs', 'read']),
	ctrl.getLessonPrograms,
);
router.put(
	'/lessons/:lessonId/programs',
	authorizePermission(['training_programs', 'update']),
	[body('program_ids').isArray().withMessage('program_ids phải là mảng')],
	validate,
	ctrl.setLessonPrograms,
);
// Quick-action ở danh sách bài học theo 1 chương trình cụ thể — đính kèm bài
// học có sẵn / đổi thứ tự / gỡ khỏi chương trình này (không mở form đầy đủ).
router.post(
	'/:id/lessons/link',
	authorizePermission(['training_programs', 'update']),
	[body('lesson_id').notEmpty().withMessage('Vui lòng chọn bài học')],
	validate,
	ctrl.linkLesson,
);
// Đính kèm nhiều bài học cùng lúc (checkbox multi-select) / sắp xếp lại thứ
// tự toàn bộ bài học của chương trình sau khi kéo-thả ở FE.
router.post(
	'/:id/lessons/link-many',
	authorizePermission(['training_programs', 'update']),
	[body('lesson_ids').isArray({ min: 1 }).withMessage('Vui lòng chọn ít nhất 1 bài học')],
	validate,
	ctrl.linkLessons,
);
// Giảng viên giảng dạy từng bài của chương trình, nhập từ Excel (mỗi dòng 1 bài: giảng
// viên chính / phụ). Tên chưa có trong danh mục Giảng viên thì tạo mới — cần thêm
// lecturers:create (controller truyền canCreateLecturer vào service), thiếu thì bỏ qua dòng.
// File mẫu điền sẵn các bài của chương trình; POST như các route xuất file khác.
router.post(
	'/:id/lessons/lecturers/template',
	authorizePermission(['training_programs', 'read']),
	ctrl.lessonLecturerTemplate,
);
router.post(
	'/:id/lessons/lecturers/import',
	authorizePermission(['training_programs', 'update']),
	uploadExcel.single('file'),
	ctrl.importLessonLecturers,
);
router.put(
	'/:id/lessons/reorder',
	authorizePermission(['training_programs', 'update']),
	[body('link_ids').isArray().withMessage('link_ids phải là mảng')],
	validate,
	ctrl.reorderLessons,
);
router.put(
	'/lesson-links/:linkId',
	authorizePermission(['training_programs', 'update']),
	ctrl.updateLessonLink,
);
router.delete(
	'/lesson-links/:linkId',
	authorizePermission(['training_programs', 'update']),
	ctrl.unlinkLesson,
);
router.put(
	'/lessons/:lessonId',
	authorizePermission(['training_programs', 'update']),
	formConfigGuard('lesson', { variant: bodyVariant('admin'), mode: 'update' }),
	ctrl.updateLesson,
);
router.delete(
	'/lessons/:lessonId',
	authorizePermission(['training_programs', 'update']),
	ctrl.removeLesson,
);

// ─── Tài liệu của chương trình (program_documents) — upload file/video hoặc dán
// link ngoài. Khóa học áp dụng chương trình dùng lại tài liệu này (không tải lại) ───
router.get(
	'/:id/documents',
	authorizePermission(['training_programs', 'read']),
	ctrl.listProgramDocuments,
);
router.post(
	'/:id/documents',
	authorizePermission(['training_programs', 'update']),
	uploadProgramDoc.single('file'),
	ctrl.addProgramDocument,
);
router.delete(
	'/documents/:docId',
	authorizePermission(['training_programs', 'update']),
	ctrl.removeProgramDocument,
);
router.patch(
	'/documents/:docId/download',
	authorizePermission(['training_programs', 'read']),
	ctrl.incrementProgramDocumentDownload,
);

// ─── Hồ sơ chương trình theo Phụ lục III TT 32/2023 (programDossierService): nhu cầu, tổ soạn
// thảo, hội đồng thẩm định, quyết định ban hành / văn bản đồng ý, công khai ───
const uploadDossier = createTrainingUpload('program_dossier');
const canEditProgram = authorizePermission(['training_programs', 'update']);
// Công tắc Hồ sơ chương trình TT 32 (FEATURE_PROGRAM_DOSSIER, mặc định tắt) — mọi route /:id/dossier*
router.use('/:id/dossier', requireFeature('PROGRAM_DOSSIER'));
router.get('/:id/dossier', authorizePermission(['training_programs', 'read']), dossierCtrl.get);
router.put('/:id/dossier', canEditProgram, dossierCtrl.update);
router.put(
	'/:id/dossier/committees/:committee',
	canEditProgram,
	[body('members').isArray({ max: 50 }).withMessage('Danh sách thành viên không hợp lệ')],
	validate,
	dossierCtrl.setCommittee,
);
router.post(
	'/:id/dossier/files/:kind',
	canEditProgram,
	uploadDossier.single('file'),
	dossierCtrl.uploadFile,
);
router.post(
	'/:id/dossier/members/:memberId/review-file',
	canEditProgram,
	uploadDossier.single('file'),
	dossierCtrl.uploadReviewFile,
);
router.post(
	'/:id/dossier/status',
	canEditProgram,
	[
		body('status')
			.isIn(['draft', 'appraising', 'issued', 'suspended'])
			.withMessage('Trạng thái không hợp lệ'),
	],
	validate,
	dossierCtrl.setStatus,
);
router.post('/:id/dossier/publish', canEditProgram, dossierCtrl.setPublished);
router.put(
	'/:id/dossier/public-documents',
	canEditProgram,
	[body('ids').isArray({ max: 500 }).withMessage('Danh sách tài liệu không hợp lệ')],
	validate,
	dossierCtrl.setPublicDocuments,
);

// ─── Kết quả học tập theo chương trình (view chỉ-đọc, dữ liệu từ grades của
// courseService) — cùng bảng grades nên dùng lại permission 'courses:read'.
router.get('/:id/results', authorizePermission(['courses', 'read']), ctrl.listProgramResults);

module.exports = router;
