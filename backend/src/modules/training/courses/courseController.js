const certificateService = require('./certificateService');
const classSessionService = require('./classSessionService');
const courseAttendanceService = require('./courseAttendanceService');
const courseDocumentService = require('./courseDocumentService');
const programDocumentService = require('../programs/programDocumentService');
const courseEnrollmentService = require('./courseEnrollmentService');
const programClassService = require('./programClassService');
const classZaloGroupService = require('./classZaloGroupService');
const enrollmentProgramService = require('./enrollmentProgramService');
const practiceBoardService = require('./practiceBoardService');
const coursePolicy = require('./coursePolicy');
const courseService = require('./courseService');
const courseClosingService = require('./courseClosingService');
const { createCustomFormCrud } = require('../customFormCrud');
const gradeService = require('./gradeService');
const gradebookService = require('./gradebookService');
const lecturerAssignmentService = require('./lecturerAssignmentService');
const { success, created, notFound } = require('../../../utils/response');
const formCustomValueService = require('../../forms/formCustomValueService');
const { hasPermission } = require('../../../permissions/authz');
const { asyncHandler } = require('../../../utils/asyncHandler');
const traineeAccountService = require('../trainees/traineeAccountService');
const {
	listRotations,
	rotationMentorOptions,
	autoArrangeRotations,
	autoArrangeCourse,
	scheduleRotations,
	addRotationSegment,
	updateRotation,
	refreshRotationMentor,
	retakeRotation,
	moveRotation,
	importPracticeBook,
	exportPracticeBook,
	practiceBookTemplate,
	listPracticeDocuments,
	downloadPracticeDocument,
	removeRotation,
} = require('./practiceController');

const { getAll, getById, createOne, updateOne, removeOne } = createCustomFormCrud(
	'course',
	courseService,
	{ scoped: true, removeCustom: true },
);

// ─── Chương trình đào tạo áp dụng (course_programs, N:N) ──────────────────
const listProgramLinks = asyncHandler(async (req, res) => {
	return success(res, await courseService.listProgramLinks(req.params.id));
});

// ─── Enrollments ──────────────────────────────────────────────────────────
// Duyệt xong ⇒ cấp tài khoản cho học viên vừa được duyệt (chưa có tài khoản, ngoại viện —
// traineeAccountService.grantAfterApproval). Cấp tài khoản trả mật khẩu tạm và là quyền riêng
// (trainees:manage, critical) ⇒ người duyệt thiếu quyền đó thì không cấp, cấp tay sau.
// → credentials (mật khẩu tạm hiện 1 lần ở hộp thoại "Tài khoản đã được cấp").
const grantAccountsOnApprove = (user, decided) => {
	const traineeIds = decided.filter((d) => d?.status === 'approved').map((d) => d.trainee_id);
	if (!traineeIds.length || !hasPermission(user, 'trainees', 'manage')) return [];
	return traineeAccountService.grantAfterApproval(traineeIds, user.id);
};

// Thư trúng tuyển ghi tài khoản đăng nhập ⇒ job gửi thư (decideEnrollment, opts.accountReady)
// chờ tới lúc cấp tài khoản xong. Mở cổng trong finally để lỗi nào cũng không giữ thư lại.
const accountGate = () => {
	/** @type {(value?: unknown) => void} */
	let open = () => {};
	const ready = new Promise((resolve) => {
		open = resolve;
	});
	return { ready, open };
};

/** Cấp tài khoản cho người vừa duyệt rồi mở cổng cho thư trúng tuyển. */
const grantThenOpen = async (gate, user, decided) => {
	try {
		return await grantAccountsOnApprove(user, decided);
	} finally {
		gate.open();
	}
};

const listEnrollments = asyncHandler(async (req, res) => {
	return success(
		res,
		await formCustomValueService.attachResult(
			'enrollment',
			await courseEnrollmentService.listEnrollments(req.params.id, {
				sensitive: hasPermission(req.user, 'trainees', 'read_sensitive'),
			}),
		),
	);
});

const registerTrainee = asyncHandler(async (req, res) => {
	const { trainee_id, user_id, program_id } = req.body;
	// Admin (system:manage) và quản lý đào tạo (courses:update/manage) được ghi
	// danh hộ cả khi khóa học đã đóng/chưa mở cửa sổ đăng ký.
	const opts = {
		bypassWindow: hasPermission(req.user, 'courses', 'update'),
		programId: program_id || null,
	};
	const item = user_id
		? await courseEnrollmentService.registerStaff(req.params.id, user_id, req.user.id, opts)
		: await courseEnrollmentService.registerTrainee(req.params.id, trainee_id, req.user.id, opts);
	// Phòng Đào tạo ghi danh hộ ⇒ duyệt luôn (đủ sĩ số thì vào danh sách chờ). Khóa GPHN: xếp lịch vòng là bước sau.
	// Chỉ người có courses:approve mới duyệt được — chỉ có courses:create thì đăng ký ở lại
	// 'pending' chờ người duyệt (L-10).
	const gate = accountGate();
	let decided;
	let granted;
	try {
		decided = hasPermission(req.user, 'courses', 'approve')
			? await courseEnrollmentService.decideEnrollment(
					item.id,
					'approved',
					req.user.id,
					undefined,
					{
						accountReady: gate.ready,
					},
				)
			: { status: item.status ?? 'pending', waitlist_position: null };
		await formCustomValueService.save('enrollment', item.id, req.formCustom, req.user.id);
		granted = await grantAccountsOnApprove(req.user, [decided]);
	} finally {
		gate.open();
	}
	return created(res, {
		...item,
		status: decided.status,
		waitlist_position: decided.waitlist_position,
		granted_accounts: granted,
	});
});

// class_id (course_programs.id): lớp cụ thể khi chương trình có nhiều lớp; không gửi = lớp 1.
const openClass = asyncHandler(async (req, res) => {
	const { program_id, class_id, start_date, end_date } = req.body;
	const result = await programClassService.openClass(
		req.params.id,
		program_id,
		req.user.id,
		{ start_date, end_date },
		class_id || null,
	);
	return success(res, result, `Đã mở lớp với ${result.trainees} học viên`);
});

const cancelOpenClass = asyncHandler(async (req, res) => {
	const result = await programClassService.cancelOpenClass(
		req.params.id,
		req.body.program_id,
		req.user.id,
		req.body.class_id || null,
	);
	return success(res, result, 'Đã hủy mở lớp');
});

// Mở thêm lớp cho chương trình đã đầy, kéo người chờ của khóa vào lớp mới.
const addClass = asyncHandler(async (req, res) => {
	const r = await programClassService.addClass(req.params.id, req.body.program_id, req.user.id);
	return success(
		res,
		r,
		`Đã mở thêm lớp ${r.class_no}${r.moved ? ` — chuyển ${r.moved} người chờ vào lớp` : ''}`,
	);
});

const setClassZaloGroup = asyncHandler(async (req, res) => {
	const r = await classZaloGroupService.setZaloGroup(
		req.params.id,
		req.body.class_id,
		req.body,
		req.file ?? null,
		req.user.id,
	);
	return success(res, r, 'Đã lưu nhóm Zalo của lớp');
});

const removeClass = asyncHandler(async (req, res) => {
	const r = await programClassService.removeClass(req.params.id, req.body.class_id, req.user.id);
	return success(
		res,
		r,
		r.waitlisted
			? `Đã xóa lớp — ${r.waitlisted} học viên về danh sách chờ${r.moved ? `, ${r.moved} người được xếp lại vào lớp còn chỗ` : ''}`
			: 'Đã xóa lớp',
	);
});

// Chuyển học viên đã duyệt sang lớp khác cùng chương trình.
const moveToClass = asyncHandler(async (req, res) => {
	const r = await programClassService.moveToClass(
		req.params.id,
		req.body.enrollment_ids,
		req.body.class_id,
		req.user.id,
	);
	return success(res, r, `Đã chuyển ${r.moved} học viên sang lớp ${r.class_no}`);
});

const suggestClassDates = asyncHandler(async (req, res) => {
	return success(res, await programClassService.suggestDates(req.params.id, req.query.program_id));
});

const setClassDates = asyncHandler(async (req, res) => {
	const { program_id, class_id, start_date, end_date } = req.body;
	return success(
		res,
		await programClassService.setClassDates(
			req.params.id,
			program_id,
			{ start_date, end_date },
			req.user.id,
			class_id || null,
		),
		'Đã lưu ngày học của lớp',
	);
});

const listStaffCandidates = asyncHandler(async (req, res) => {
	return success(res, await courseEnrollmentService.listStaffCandidates());
});

const decideEnrollment = asyncHandler(async (req, res) => {
	const gate = accountGate();
	let item;
	try {
		item = await courseEnrollmentService.decideEnrollment(
			req.params.enrollmentId,
			req.body.status,
			req.user.id,
			req.body.note,
			{ accountReady: gate.ready },
		);
	} catch (err) {
		gate.open();
		throw err;
	}
	return success(
		res,
		{ ...item, granted_accounts: await grantThenOpen(gate, req.user, [item]) },
		'Đã cập nhật đăng ký',
	);
});

const bulkDecideEnrollments = asyncHandler(async (req, res) => {
	// Danh sách mã do client gửi — mọi đăng ký phải thuộc khóa học trong phạm
	// vi người duyệt (router.param không áp cho body)
	for (const id of Array.isArray(req.body.ids) ? req.body.ids : []) {
		await coursePolicy.assertCourseChildInScope('enrollmentId', id, req.user, 'approve');
	}
	const gate = accountGate();
	let results;
	try {
		results = await courseEnrollmentService.bulkDecideEnrollments(
			req.body.ids,
			req.body.status,
			req.user.id,
			req.body.note,
			{ accountReady: gate.ready },
		);
	} catch (err) {
		gate.open();
		throw err;
	}
	// Giữ dạng mảng kết quả; tài khoản vừa cấp gắn vào đúng dòng của học viên đó
	const granted = await grantThenOpen(gate, req.user, results);
	const byTrainee = new Map(granted.map((c) => [c.trainee_id, c]));
	return success(
		res,
		results.map((r) => {
			const acc = byTrainee.get(r.trainee_id);
			return acc ? { ...r, granted_accounts: [acc] } : r;
		}),
		'Đã xử lý hàng loạt',
	);
});

const removeEnrollment = asyncHandler(async (req, res) => {
	await courseEnrollmentService.removeEnrollment(req.params.enrollmentId, req.user.id);
	return success(res, null, 'Đã xóa đăng ký');
});

const updateEnrollment = asyncHandler(async (req, res) => {
	await enrollmentProgramService.updateEnrollment(req.params.enrollmentId, req.body, req.user.id);
	await formCustomValueService.save(
		'enrollment',
		req.params.enrollmentId,
		req.formCustom,
		req.user.id,
	);
	return success(res, null, 'Đã cập nhật đăng ký');
});

const listEnrollmentLessons = asyncHandler(async (req, res) => {
	return success(res, await enrollmentProgramService.listLessons(req.params.enrollmentId));
});

const syncEnrollmentLessons = asyncHandler(async (req, res) => {
	const out = await enrollmentProgramService.syncLessons(req.params.enrollmentId, {
		replace: true,
	});
	return success(res, out, 'Đã đồng bộ bài học theo chương trình');
});

// ─── Lecturer assignments ─────────────────────────────────────────────────
const listAssignments = asyncHandler(async (req, res) => {
	return success(res, await lecturerAssignmentService.listAssignments(req.params.id));
});

const listLecturerCandidates = asyncHandler(async (req, res) => {
	return success(res, await lecturerAssignmentService.listLecturerCandidates(req.params.id));
});

// Tiêu chuẩn giảng viên của chương trình (TT 32/2023 Phụ lục III) — chỉ cảnh báo
const lecturerWarnings = (courseId, lessonId = null, assignmentId = null) =>
	require('../programs/lecturerQualification')
		.assignmentWarnings(courseId, lessonId, assignmentId)
		.catch(() => []);

const assignLecturer = asyncHandler(async (req, res) => {
	const out = await lecturerAssignmentService.assignLecturer(req.params.id, req.body, req.user.id);
	return created(res, {
		...out,
		warnings: await lecturerWarnings(req.params.id, req.body.subject_id || null, out?.id ?? null),
	});
});

const removeAssignment = asyncHandler(async (req, res) => {
	await lecturerAssignmentService.removeAssignment(req.params.assignmentId);
	return success(res, null, 'Đã gỡ phân công');
});

const listCourseLessons = asyncHandler(async (req, res) => {
	return success(res, await lecturerAssignmentService.listCourseLessons(req.params.id));
});

const setLessonLecturers = asyncHandler(async (req, res) => {
	await lecturerAssignmentService.setLessonLecturers(
		req.params.id,
		req.body.lesson_id,
		req.body,
		req.user.id,
	);
	return success(
		res,
		{ warnings: await lecturerWarnings(req.params.id, req.body.lesson_id) },
		'Đã lưu giảng viên của bài',
	);
});

// ─── Class sessions ───────────────────────────────────────────────────────
const listSessionsInRange = asyncHandler(async (req, res) => {
	const { from, to, course_id, training_type_id } = req.query;
	return success(
		res,
		await classSessionService.listSessionsInRange(
			{ from, to, course_id, training_type_id },
			req.user,
		),
	);
});

// Tổng hợp thực hành GPHN theo khoa / người hướng dẫn vào 1 ngày
const getPracticeBoard = asyncHandler(async (req, res) => {
	const { date, department_id, mentor_user_id } = req.query;
	return success(
		res,
		await practiceBoardService.getBoard({ date, department_id, mentor_user_id }, req.user),
	);
});

const listSessions = asyncHandler(async (req, res) => {
	return success(
		res,
		await formCustomValueService.attachResult(
			'course_session',
			await classSessionService.listSessions(req.params.id),
		),
	);
});

// Trường tùy chỉnh của buổi học lưu trong cùng transaction tạo buổi (lỗi thì không còn
// buổi thiếu trường tùy chỉnh).
const saveSessionCustom = (req) => ({
	onWrite: (tx, id) =>
		formCustomValueService.save('course_session', id, req.formCustom, req.user.id, tx),
});

const createSession = asyncHandler(async (req, res) => {
	const out = await classSessionService.createSession(
		req.params.id,
		req.body,
		req.user.id,
		saveSessionCustom(req),
	);
	return created(res, out);
});

const updateSession = asyncHandler(async (req, res) => {
	const out = await classSessionService.updateSession(req.params.sessionId, req.body, req.user.id);
	await formCustomValueService.save(
		'course_session',
		req.params.sessionId,
		req.formCustom,
		req.user.id,
	);
	return success(res, out, 'Đã cập nhật buổi học');
});

const removeSession = asyncHandler(async (req, res) => {
	await classSessionService.removeSession(req.params.sessionId, req.user.id);
	await formCustomValueService.remove('course_session', req.params.sessionId);
	return success(res, null, 'Đã xóa buổi học');
});

const createSessionsBulk = asyncHandler(async (req, res) => {
	const out = await classSessionService.createSessionsBulk(
		req.params.id,
		req.body,
		req.user.id,
		saveSessionCustom(req),
	);
	return created(res, out);
});

// ─── Attendance ───────────────────────────────────────────────────────────
const listAttendance = asyncHandler(async (req, res) => {
	return success(res, await courseAttendanceService.listAttendance(req.params.sessionId));
});

const setAttendance = asyncHandler(async (req, res) => {
	// { warning } khi đã lưu nhưng tính lại tiến độ bài học lỗi — FE báo cảnh báo, không báo lỗi
	const out = await courseAttendanceService.bulkSetAttendance(
		req.params.sessionId,
		req.body.records || [],
		req.user.id,
	);
	return success(res, out, out.warning ?? 'Đã lưu điểm danh');
});

const getAttendanceQrToken = asyncHandler(async (req, res) => {
	return success(res, {
		token: await courseAttendanceService.generateAttendanceQrToken(req.params.sessionId),
	});
});

// Phương thức điểm danh dùng được ở buổi học (utils/attendanceMethods)
const getAttendanceMethods = asyncHandler(async (req, res) =>
	success(res, await courseAttendanceService.sessionMethods(req.params.sessionId)),
);

const checkInSelf = asyncHandler(async (req, res) => {
	const result = await courseAttendanceService.checkInSelf(
		req.body.token,
		req.body.device_id,
		req.user,
	);
	return success(res, result, 'Điểm danh thành công');
});

// ─── Documents ────────────────────────────────────────────────────────────
const listDocuments = asyncHandler(async (req, res) => {
	return success(res, await courseDocumentService.listDocuments(req.params.id));
});

// Tài liệu lấy từ các chương trình khóa áp dụng (gán ở Chương trình đào tạo, chỉ đọc ở khóa).
// ?program_id= : chỉ của 1 chương trình (đang chọn chương trình trong khóa).
const listProgramDocuments = asyncHandler(async (req, res) => {
	const programId = typeof req.query.program_id === 'string' ? req.query.program_id : null;
	return success(
		res,
		await programDocumentService.listCourseProgramDocuments(req.params.id, programId),
	);
});

const addDocument = asyncHandler(async (req, res) => {
	const sourceType = req.body.source_type === 'link' ? 'link' : 'file';
	if (sourceType === 'file' && !req.file) {
		return res.status(400).json({ success: false, message: 'Vui lòng chọn file để tải lên' });
	}
	if (sourceType === 'link' && !req.body.external_url) {
		return res.status(400).json({ success: false, message: 'Vui lòng nhập đường dẫn tài liệu' });
	}
	return created(
		res,
		await courseDocumentService.addDocument(req.params.id, req.body, req.file, req.user.id),
	);
});

const removeDocument = asyncHandler(async (req, res) => {
	await courseDocumentService.removeDocument(req.params.docId, req.user.id);
	return success(res, null, 'Đã xóa tài liệu');
});

const incrementDocumentDownload = asyncHandler(async (req, res) => {
	return success(res, await courseDocumentService.incrementDocumentDownload(req.params.docId));
});

// ─── Grades ───────────────────────────────────────────────────────────────
const listGrades = asyncHandler(async (req, res) => {
	return success(res, await gradeService.listGrades(req.params.id));
});

// Bảng điểm Lý thuyết + Thực hành (giai đoạn 4) — gradebookService
const getGradebook = asyncHandler(async (req, res) => {
	return success(res, await gradebookService.getGradebook(req.params.id));
});

const saveGradesBulk = asyncHandler(async (req, res) => {
	const r = await gradebookService.saveBulk(req.params.id, req.body.rows, req.user.id, {
		source: req.body.source === 'import' ? 'import' : 'manual',
	});
	return success(res, r, `Đã lưu điểm ${r.saved} học viên`);
});

const lockGrades = asyncHandler(async (req, res) => {
	// CME giảng viên sinh khi khóa điểm chỉ được duyệt sẵn nếu người khóa có cme_records:manage
	const canApproveCme = hasPermission(req.user, 'cme_records', 'manage');
	return success(
		res,
		await gradebookService.lock(req.params.id, req.user.id, { canApproveCme }),
		'Đã khóa điểm',
	);
});

const unlockGrades = asyncHandler(async (req, res) => {
	return success(
		res,
		await gradebookService.unlock(req.params.id, req.user.id, req.body?.reason),
		'Đã mở khóa điểm',
	);
});

const retakeGrade = asyncHandler(async (req, res) => {
	await gradebookService.retake(req.params.enrollmentId, req.body.part, req.user.id);
	return success(res, null, 'Đã mở lượt thi lại');
});

const gradeHistory = asyncHandler(async (req, res) => {
	return success(res, await gradebookService.history(req.params.enrollmentId));
});

const issueCertificatesBulk = asyncHandler(async (req, res) => {
	const r = await gradebookService.issueCertificatesForPassed(
		req.params.id,
		req.user.id,
		req.body?.expiry_date || null,
	);
	const cmeNote = r.cme_failed ? ` (${r.cme_failed} giấy ghi CME lỗi, cần ghi lại CME)` : '';
	return success(res, r, `Đã cấp ${r.issued} giấy chứng nhận${cmeNote}`);
});

const removeGrade = asyncHandler(async (req, res) => {
	await gradeService.removeGrade(req.params.gradeId);
	return success(res, null, 'Đã xóa kết quả');
});

// ─── Certificates ─────────────────────────────────────────────────────────
const listCertificates = asyncHandler(async (req, res) => {
	return success(res, await certificateService.listCertificates(req.params.id));
});

const issueCertificate = asyncHandler(async (req, res) => {
	// router.param không áp cho mã trong body — kiểm phạm vi khóa của đăng ký ('assigned')
	await coursePolicy.assertCourseChildInScope(
		'enrollmentId',
		req.body.enrollment_id,
		req.user,
		'approve',
	);
	return created(
		res,
		await certificateService.issueCertificate(
			req.body.enrollment_id,
			req.user.id,
			req.body.expiry_date,
		),
	);
});

const removeCertificate = asyncHandler(async (req, res) => {
	const r = await certificateService.removeCertificate(req.params.certId, req.user.id);
	return success(res, r, 'Đã xóa chứng chỉ');
});

const revokeCertificate = asyncHandler(async (req, res) => {
	const r = await certificateService.revokeCertificate(
		req.params.certId,
		req.body.reason,
		req.user.id,
	);
	return success(
		res,
		r,
		r.already_revoked
			? 'Chứng chỉ đã thu hồi từ trước — đã từ chối lại tín chỉ CME của giấy'
			: 'Đã thu hồi chứng chỉ',
	);
});

module.exports = {
	listPendingEnrollments: asyncHandler(async (req, res) =>
		success(res, await courseService.listPendingEnrollments(req.user)),
	),
	// Chốt sổ / mở lại sổ (courseClosingService)
	closeCourse: asyncHandler(async (req, res) => {
		await courseClosingService.close(req.params.id, req.user.id);
		return success(res, null, 'Đã chốt sổ khóa học');
	}),
	reopenCourse: asyncHandler(async (req, res) => {
		await courseClosingService.reopen(req.params.id, req.user.id, req.body.reason);
		return success(res, null, 'Đã mở lại sổ khóa học');
	}),
	closingHistory: asyncHandler(async (req, res) =>
		success(res, await courseClosingService.history(req.params.id)),
	),
	// Số dữ liệu mất theo khi xóa khóa + lý do chặn — hộp thoại xóa khóa học
	deleteImpact: asyncHandler(async (req, res) => {
		const item = await courseService.deleteImpact(req.params.id);
		if (!item) return notFound(res);
		return success(res, item);
	}),
	getAll,
	getById,
	createOne,
	updateOne,
	removeOne,
	listProgramLinks,
	listEnrollments,
	registerTrainee,
	openClass,
	cancelOpenClass,
	addClass,
	removeClass,
	setClassZaloGroup,
	moveToClass,
	suggestClassDates,
	setClassDates,
	listStaffCandidates,
	decideEnrollment,
	bulkDecideEnrollments,
	removeEnrollment,
	updateEnrollment,
	listEnrollmentLessons,
	syncEnrollmentLessons,
	listRotations,
	rotationMentorOptions,
	autoArrangeRotations,
	autoArrangeCourse,
	scheduleRotations,
	addRotationSegment,
	updateRotation,
	refreshRotationMentor,
	retakeRotation,
	moveRotation,
	removeRotation,
	listPracticeDocuments,
	importPracticeBook,
	exportPracticeBook,
	practiceBookTemplate,
	downloadPracticeDocument,
	listAssignments,
	assignLecturer,
	listLecturerCandidates,
	removeAssignment,
	listCourseLessons,
	setLessonLecturers,
	listSessions,
	listSessionsInRange,
	getPracticeBoard,
	createSession,
	createSessionsBulk,
	updateSession,
	removeSession,
	listAttendance,
	setAttendance,
	getAttendanceQrToken,
	getAttendanceMethods,
	checkInSelf,
	listDocuments,
	listProgramDocuments,
	addDocument,
	incrementDocumentDownload,
	removeDocument,
	listGrades,
	getGradebook,
	saveGradesBulk,
	lockGrades,
	unlockGrades,
	retakeGrade,
	gradeHistory,
	issueCertificatesBulk,
	removeGrade,
	listCertificates,
	issueCertificate,
	removeCertificate,
	revokeCertificate,
};
