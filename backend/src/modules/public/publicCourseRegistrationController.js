// Cổng công khai — đăng ký khóa đào tạo liên tục: nội quy, tra nhân viên nội viện, OTP
// email, theo dõi đơn theo CCCD, tra cứu / nộp hồ sơ / sửa bản khai theo mã đăng ký, đơn + tờ trình nháp của nội viện.
// Gửi đăng ký: publicPortalController.register.
// Ngoài rate-limit theo IP ở route, mỗi ĐỐI TƯỢNG (mã NV, họ tên, email, mã đăng ký) bị giới hạn
// riêng (attemptLimiter, khóa đã băm) — đổi IP liên tục vẫn không dò được. Khóa theo mã NV
// đã chuẩn hóa (service.staffAttemptKey) — thêm số 0 đứng đầu không tạo bộ đếm mới.
// Tra cứu / khớp (staff-check, nháp, mã đăng ký): chỉ lượt SAI bị trừ, theo (đối tượng + IP) và
// tổng (publicAttemptBudget) — kẻ lạ gõ mã NV của người khác không khóa được chính chủ.
// Xin OTP (mỗi lượt gửi 1 thư, không có khái niệm "sai"): đếm mọi lượt theo (đối tượng + IP),
// thêm trần tổng rộng hơn.
const service = require('./publicCourseRegistrationService');
const amendService = require('./publicRegistrationAmendService');
const dataRequestService = require('../training/registration/registrationDataRequestService');
const { clientOf } = require('../training/registration/registrationConsent');
const emailOtp = require('../training/registration/registrationEmailOtpService');
const docPrecheck = require('../training/registration/docCheck/docCheckPrecheck');
const { verifyCaptcha } = require('../../utils/captcha');
const { success, error } = require('../../utils/response');
const attempts = require('../../utils/attemptLimiter');
const {
	failureBudget,
	guarded,
	isMiss,
	staffNameCheck,
	GLOBAL_FACTOR,
} = require('./publicAttemptBudget');
const { asyncHandler } = require('../../utils/asyncHandler');
const { normalizeCode } = require('../training/registration/courseRegistrationService');

const HOUR = 60 * 60;
const STAFF_CHECK_PER_STAFF_MAX = 10;
const OTP_PER_EMAIL_MAX = 5;
const OTP_PER_STAFF_MAX = 5;
const CODE_PER_CODE_MAX = 10;
const DRAFT_PER_STAFF_MAX = 20;
const CAPTCHA_FAILED = 'Mã xác nhận không đúng hoặc đã hết hạn, vui lòng thử lại.';

const getRules = asyncHandler(async (_req, res) => {
	success(res, await service.getRules());
});

const staffCheckBudget = failureBudget('course-reg-staff-check', STAFF_CHECK_PER_STAFF_MAX);
const draftBudget = failureBudget('course-reg-draft', DRAFT_PER_STAFF_MAX);
const codeBudget = failureBudget('course-reg-code', CODE_PER_CODE_MAX);

// Ngân sách lượt sai theo mã NV + theo họ tên (H054: quét nhiều mã NV cho 1 họ tên)
const staffChecks = (body, budget, message) => [
	{ budget, key: service.staffAttemptKey(body?.staff_number), message },
	staffNameCheck(body?.full_name),
];
const STAFF_CHECK_TOO_MANY =
	'Mã nhân viên này đã được tra quá nhiều lần. Vui lòng thử lại sau 1 giờ.';
const DRAFT_TOO_MANY = 'Mã nhân viên này đã tạo giấy tờ quá nhiều lần. Vui lòng thử lại sau 1 giờ.';

// Cố ý giống tra nhân viên khi đăng ký hội nghị (seminars/:token/staff-lookup)
const staffCheck = asyncHandler(async (req, res) => {
	const sn = String(req.body.staff_number).trim();
	success(
		res,
		await guarded(staffChecks(req.body, staffCheckBudget, STAFF_CHECK_TOO_MANY), req.ip, () =>
			service.staffCheck(sn, req.body.full_name),
		),
	);
});

// Đếm MỌI lượt theo (đối tượng + IP) với ngưỡng max, và tổng mọi IP với ngưỡng max × GLOBAL_FACTOR
const hitScoped = async (ns, key, ip, max) =>
	(await attempts.hit(ns, attempts.scopedKey(key, ip), max, HOUR)) &&
	(await attempts.hit(`${ns}:all`, key, max * GLOBAL_FACTOR, HOUR));

const requestEmailOtp = asyncHandler(async (req, res) => {
	if (!(await verifyCaptcha(req.body.captcha_token, req.body.captcha_answer, req.ip)))
		return error(res, CAPTCHA_FAILED, 400);
	if (
		!(await hitScoped(
			'course-reg-otp-email',
			emailOtp.normalizeEmail(req.body.email),
			req.ip,
			OTP_PER_EMAIL_MAX,
		))
	)
		return error(res, 'Email này đã xin mã quá nhiều lần. Vui lòng thử lại sau 1 giờ.', 429);
	if (
		req.body.source === 'internal' &&
		!(await hitScoped(
			'course-reg-otp-staff',
			service.staffAttemptKey(req.body.staff_number),
			req.ip,
			OTP_PER_STAFF_MAX,
		))
	)
		return error(res, 'Mã nhân viên này đã xin mã quá nhiều lần. Vui lòng thử lại sau 1 giờ.', 429);
	success(res, await service.requestEmailOtp(req.body), 'Đã gửi mã xác minh tới email.');
});

const verifyEmailOtp = asyncHandler(async (req, res) => {
	success(
		res,
		await service.verifyEmailOtp(req.body.challenge_id, req.body.code),
		'Đã xác minh email.',
	);
});

// Giới hạn lượt SAI theo mã đăng ký — áp cho mọi mã (có hay không) như nhau.
// opts.allowEmail = false: nộp hồ sơ / sửa bản khai không nhận email làm yếu tố thứ hai (service.resolveAccess).
const CODE_TOO_MANY = 'Mã đăng ký này đã được tra cứu quá nhiều lần. Vui lòng thử lại sau 1 giờ.';
const resolveRegistration = (req, opts, factor = req.body) => {
	const code = String(req.params.code);
	const key = normalizeCode(code) || code.slice(0, 32);
	return guarded([{ budget: codeBudget, key, message: CODE_TOO_MANY }], req.ip, () =>
		service.resolveAccess(code, factor, opts),
	);
};
const withRegistration = (req, _res, opts, factor = req.body) =>
	resolveRegistration(req, opts, factor);

const getStatus = asyncHandler(async (req, res) => {
	const reg = await withRegistration(req, res);
	success(res, await service.getStatus(reg));
});

// Trang Theo dõi đơn đăng ký: chỉ số CCCD ⇒ mọi đơn của CCCD đó. Lượt SAI (không có đơn) bị trừ
// theo (CCCD + IP) và tổng theo CCCD, ngoài giới hạn theo IP ở route.
const NID_PER_ID_MAX = 10;
const nidBudget = failureBudget('course-reg-nid', NID_PER_ID_MAX);
const NID_TOO_MANY = 'Số CCCD này đã được tra cứu quá nhiều lần. Vui lòng thử lại sau 1 giờ.';
const findByNationalId = asyncHandler(async (req, res) => {
	const nid = String(req.body.national_id).trim();
	success(
		res,
		await guarded([{ budget: nidBudget, key: nid, message: NID_TOO_MANY }], req.ip, () =>
			service.findByNationalId(nid),
		),
	);
});

// File .docx tải về — tên có dấu nên dùng filename*
const sendDocx = (res, out) => {
	res.setHeader('Content-Type', out.mime);
	res.setHeader(
		'Content-Disposition',
		`attachment; filename*=UTF-8''${encodeURIComponent(out.filename)}`,
	);
	res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
	res.setHeader('Cache-Control', 'no-store');
	res.end(out.buffer);
};

// Đơn / tờ trình nháp của nội viện: không captcha (captcha chỉ dùng 1 lần, cần cho lúc gửi đăng
// ký) nhưng phải khớp lại mã NV + họ tên (service) và bị giới hạn lượt SAI theo mã NV + họ tên —
// 2 loại nháp dùng chung 1 bộ đếm. Sinh .docx tốn CPU ⇒ giới hạn theo IP ở route (regDraftLimiter).
// Chỉ 'sai mã NV / họ tên' là lượt sai; 404 khóa học không có (sau khi đã khớp NV) thì không
const staffMiss = (err) => isMiss(err) && err.message === service.STAFF_NOT_FOUND;
const draftChecks = (req) => staffChecks(req.body, draftBudget, DRAFT_TOO_MANY);

const draftApplication = asyncHandler(async (req, res) => {
	sendDocx(
		res,
		await guarded(
			draftChecks(req),
			req.ip,
			() => service.renderDraftApplication(req.body),
			undefined,
			staffMiss,
		),
	);
});

const draftProposal = asyncHandler(async (req, res) => {
	sendDocx(
		res,
		await guarded(
			draftChecks(req),
			req.ip,
			() => service.renderDraftProposal(req.body),
			undefined,
			staffMiss,
		),
	);
});

// Kiểm ngân sách (chỉ đọc) TRƯỚC các middleware chạm CSDL (fillFromStaffProfile...) — lượt bị
// chặn không tốn truy vấn nào. Controller vẫn kiểm lại + trừ khi sai (guarded).
const budgetGate = (checksOf) => async (req, res, next) => {
	try {
		for (const c of checksOf(req).filter((x) => x.key)) {
			if (!(await c.budget.allowed(c.key, req.ip))) return error(res, c.message, 429);
		}
		return next();
	} catch (err) {
		return next(err);
	}
};
const draftGate = budgetGate(draftChecks);

// Nộp file theo mã: yếu tố thứ hai đi trong header X-Registration-Proof (JSON đã
// encodeURIComponent: { national_id } hoặc { download_token }) và được kiểm TRƯỚC multer — người
// không chứng minh được quyền với đơn không ghi được byte nào xuống đĩa / không tốn lượt quét ClamAV.
const PROOF_HEADER = 'x-registration-proof';
const readProofHeader = (req) => {
	const raw = req.get(PROOF_HEADER);
	if (!raw || raw.length > 4000) return null;
	try {
		const v = JSON.parse(decodeURIComponent(raw));
		if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
		/** @type {{ national_id?: string, download_token?: string }} */
		const out = {};
		if (typeof v.national_id === 'string' && v.national_id.trim().length <= 20)
			out.national_id = v.national_id.trim();
		if (typeof v.download_token === 'string' && v.download_token.length <= 2000)
			out.download_token = v.download_token;
		return out.national_id || out.download_token ? out : null;
	} catch {
		return null;
	}
};
const registrationAccessGate = async (req, res, next) => {
	try {
		const proof = readProofHeader(req);
		if (!proof) return error(res, 'Vui lòng nhập số CCCD đã khai khi đăng ký', 400);
		req.registration = await resolveRegistration(req, { allowEmail: false }, proof);
		return next();
	} catch (err) {
		return next(err);
	}
};

// Nộp / thay 1 file hồ sơ theo mã đăng ký (+ yếu tố thứ hai trong field data: CCCD hoặc
// download_token, không nhận email)
const uploadFile = asyncHandler(async (req, res) => {
	// registrationAccessGate đã kiểm yếu tố thứ hai trước multer
	const reg = req.registration ?? (await withRegistration(req, res, { allowEmail: false }));
	success(res, await service.uploadFile(reg, req.params.kind, req.file), 'Đã nộp hồ sơ.');
});

// Kiểm trước 1 file vừa chọn trên form (chưa gửi đơn): đúng loại giấy tờ không — chỉ gợi ý, không
// lưu file. data.national_id (tùy chọn) = số CCCD đang khai, để so với mã QR trên thẻ.
const precheckFile = asyncHandler(async (req, res) => {
	if (!req.file) return error(res, 'Vui lòng chọn file cần kiểm tra', 400);
	const raw = typeof req.body?.national_id === 'string' ? req.body.national_id.trim() : '';
	success(
		res,
		await docPrecheck.precheck({
			filePath: req.file.path,
			mime: req.file.mimetype,
			kind: req.params.kind,
			nationalId: /^\d{9,12}$/.test(raw) ? raw : null,
		}),
	);
});

// Bản khai đầy đủ để điền sẵn form sửa — có CCCD ⇒ chỉ nhận CCCD / download_token như nộp hồ sơ
const getEditable = asyncHandler(async (req, res) => {
	const reg = await withRegistration(req, res, { allowEmail: false });
	success(res, await amendService.getEditable(reg));
});

// Sửa bản khai: captcha (dùng 1 lần) → giới hạn theo mã + yếu tố thứ hai (body.access) → lưu
const amend = asyncHandler(async (req, res) => {
	if (!(await verifyCaptcha(req.body.captcha_token, req.body.captcha_answer, req.ip)))
		return error(res, CAPTCHA_FAILED, 400);
	const reg = await withRegistration(req, res, { allowEmail: false }, req.body.access);
	const otpRequired = await emailOtp.isRequired();
	const result = await amendService.amend(reg, req.body, req.formCustom, {
		otpRequired,
		emailProof: otpRequired ? emailOtp.readToken(req.body.email_token) : null,
		client: clientOf(req),
	});
	const fresh = await amendService.reload(reg.registration_code);
	success(
		res,
		{ ...result, status: await service.getStatus(fresh) },
		'Đã lưu bản sửa lần ' + result.seq + '.',
	);
});

// Yêu cầu về dữ liệu cá nhân: captcha (dùng 1 lần) → giới hạn theo mã + CCCD / download_token
// (không nhận email) → ghi sổ, báo Phòng Đào tạo (realtime) + thư xác nhận tới email đã xác minh
const createDataRequest = asyncHandler(async (req, res) => {
	if (!(await verifyCaptcha(req.body.captcha_token, req.body.captcha_answer, req.ip)))
		return error(res, CAPTCHA_FAILED, 400);
	const reg = await withRegistration(req, res, { allowEmail: false });
	const created = await dataRequestService.create(reg, req.body, clientOf(req));
	success(
		res,
		{
			request: created,
			data_requests: await dataRequestService.listForRegistration(reg.enrollment_id),
		},
		'Đã gửi yêu cầu. Trung tâm Đào tạo và Chỉ đạo tuyến sẽ phản hồi trước hạn ghi bên dưới.',
		201,
	);
});

module.exports = {
	getEditable,
	amend,
	createDataRequest,
	getRules,
	staffCheck,
	requestEmailOtp,
	verifyEmailOtp,
	getStatus,
	findByNationalId,
	draftApplication,
	draftProposal,
	uploadFile,
	precheckFile,
	draftGate,
	registrationAccessGate,
	staffChecks,
	staffMiss,
};
