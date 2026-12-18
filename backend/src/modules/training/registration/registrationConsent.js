// Bản ghi xác nhận điện tử của form đăng ký khóa đào tạo liên tục: người đăng ký tích 3 cam kết
// (nội quy, thông tin đúng sự thật, đồng ý xử lý dữ liệu cá nhân). Chữ ký tay nằm ở đơn giấy nộp
// ngày khai giảng; signature_name của bản ghi = họ tên đã khai.
//
// Cam kết thứ 4 (không bắt buộc): đồng ý RIÊNG cho dữ liệu nhạy cảm (Dân tộc) — sensitive_consent.
//
// Lưu ở course_registrations.consent_record: NGUYÊN VĂN nội quy + các câu cam kết + Thông báo xử
// lý dữ liệu cá nhân (registrationPrivacyNotice.js) đúng lúc ký,
// họ tên đã gõ, thời điểm (giờ máy chủ), IP, thiết bị, email đã xác minh. consent_hash =
// SHA-256 của chính chuỗi JSON đó — mã này cũng in trong thư xác nhận gửi người đăng ký, nên bản
// trong hộp thư của họ là bản đối chiếu độc lập: sửa bản ghi trong CSDL thì mã sẽ không khớp.
// (Không dùng HMAC theo JWT_SECRET: xoay secret sẽ làm mọi bản ghi cũ "không hợp lệ".)
//
// File thuần (không CSDL) để test và dùng chung.
const crypto = require('crypto');
const {
	RULES_VERSION,
	CLASS_RULES,
	CONSENT_VERSION,
	COMMITMENTS,
	SIGNATURE_NOTE,
} = require('./registrationConstants');
const {
	PRACTICE_RULES_VERSION,
	PRACTICE_RULES,
	PRACTICE_COMMITMENT_RULES,
} = require('./practiceRegistrationConstants');
const { privacyNotice } = require('./registrationPrivacyNotice');
const { normalizeIp } = require('../../../utils/activityDescribe');

const MAX_UA = 300;

/**
 * Phần gửi FE (GET /public/course-registration/rules) — FE hiển thị đúng câu chữ máy chủ sẽ lưu.
 * @param {ReturnType<typeof privacyNotice>} [notice] Thông báo theo cấu hình hiện tại
 *   (registrationPrivacySettings.currentPrivacyNotice); bỏ trống = bản mặc định
 */
const publicConsent = (notice = privacyNotice()) => ({
	version: CONSENT_VERSION,
	commitments: { ...COMMITMENTS },
	// Đợt thực hành GPHN: cam kết theo Nội quy thực hành (các câu khác như ĐTLT)
	commitments_by_course_kind: { gphn: { rules: PRACTICE_COMMITMENT_RULES } },
	signature_note: SIGNATURE_NOTE,
	privacy_notice: notice,
});

const isTrue = (v) => v === true || v === 'true';

/** Nội quy người đăng ký cam kết theo loại khóa (courses/courseKind.js) */
const rulesOf = (courseKind) =>
	courseKind === 'gphn'
		? { version: PRACTICE_RULES_VERSION, rules: PRACTICE_RULES }
		: { version: RULES_VERSION, rules: CLASS_RULES };

const commitmentOf = (key, courseKind) =>
	key === 'rules' && courseKind === 'gphn' ? PRACTICE_COMMITMENT_RULES : COMMITMENTS[key];

// Cam kết người đăng ký đã tích — chỉ ghi câu đồng ý dữ liệu nhạy cảm khi có tích
const commitmentsOf = (keys, sensitiveConsent, courseKind = 'cme') => [
	...keys.map((k) => commitmentOf(k, courseKind)),
	...(sensitiveConsent ? [COMMITMENTS.sensitive] : []),
];

/** IP / thiết bị của lượt gửi (controller gọi) */
const clientOf = (req) => ({
	ip: normalizeIp(req?.ip),
	userAgent: req?.get?.('user-agent') ? String(req.get('user-agent')).slice(0, MAX_UA) : null,
});

/**
 * Dữ liệu xác nhận của 1 lượt gửi form: họ tên khai, đồng ý dữ liệu nhạy cảm, IP / thiết bị.
 * Bỏ bước gõ lại họ tên để ký (2026-12 — người học ký tay đơn giấy nộp ngày khai giảng):
 * signature_name ghi bằng chính họ tên đã khai.
 */
const consentInput = (data, client = null) => ({
	signatureName: String(data?.full_name ?? '').trim(),
	fullName: String(data?.full_name ?? '').trim(),
	sensitiveConsent: isTrue(data?.sensitive_consent),
	client,
});

const sha256 = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

/**
 * @param {{ registrationCode: string, enrollmentId: string, source: string, fullName: string,
 *   signatureName: string, sensitiveConsent?: boolean, verifiedEmail?: string | null,
 *   client?: { ip?: string | null, userAgent?: string | null }, signedAt?: Date,
 *   privacyNotice?: ReturnType<typeof privacyNotice>, courseKind?: string }} input
 *   courseKind 'gphn' ⇒ nội quy thực hành (bản ghi ĐTLT giữ nguyên hình dạng cũ)
 * @returns {{ json: string, hash: string, record: Record<string, unknown> }}
 */
const buildRecord = (input) => {
	const gphn = input.courseKind === 'gphn';
	const rules = rulesOf(input.courseKind);
	const record = {
		format: 'dtlt-consent',
		consent_version: CONSENT_VERSION,
		registration_code: input.registrationCode,
		enrollment_id: input.enrollmentId,
		source: input.source,
		full_name: String(input.fullName ?? '').trim(),
		signature_name: String(input.signatureName ?? '').trim(),
		signed_at: (input.signedAt ?? new Date()).toISOString(),
		ip: input.client?.ip ?? null,
		user_agent: input.client?.userAgent ?? null,
		verified_email: input.verifiedEmail ?? null,
		...(gphn ? { course_kind: 'gphn' } : {}),
		rules_version: rules.version,
		rules: rules.rules,
		commitments: commitmentsOf(
			['rules', 'declared', 'data'],
			!!input.sensitiveConsent,
			input.courseKind,
		),
		sensitive_consent: !!input.sensitiveConsent,
		privacy_notice: input.privacyNotice ?? privacyNotice(),
		signature_note: SIGNATURE_NOTE,
	};
	const json = JSON.stringify(record);
	return { json, hash: sha256(json), record };
};

/**
 * Bản ghi 1 lần người đăng ký tự sửa bản khai: các trường đổi (trước → sau), lý do, 2 cam kết
 * (đúng sự thật, đồng ý xử lý dữ liệu) + đồng ý dữ liệu nhạy cảm nếu có, họ tên ký, IP, thiết bị. prev_hash = mã của bản trước
 * (bản gốc hoặc lần sửa trước) ⇒ các lần sửa nối thành chuỗi, không chèn / bỏ được lần nào.
 * @param {{ registrationCode: string, enrollmentId: string, seq: number, source: string,
 *   fullName: string, signatureName: string, reason: string, sensitiveConsent?: boolean,
 *   changes: Array<{ key: string, before: unknown, after: unknown }>,
 *   verifiedEmail?: string | null, prevHash?: string | null,
 *   client?: { ip?: string | null, userAgent?: string | null }, signedAt?: Date,
 *   privacyNotice?: ReturnType<typeof privacyNotice> }} input
 * @returns {{ json: string, hash: string, record: Record<string, unknown> }}
 */
const buildAmendmentRecord = (input) => {
	const record = {
		format: 'dtlt-amendment',
		consent_version: CONSENT_VERSION,
		registration_code: input.registrationCode,
		enrollment_id: input.enrollmentId,
		seq: input.seq,
		source: input.source,
		full_name: String(input.fullName ?? '').trim(),
		signature_name: String(input.signatureName ?? '').trim(),
		signed_at: (input.signedAt ?? new Date()).toISOString(),
		ip: input.client?.ip ?? null,
		user_agent: input.client?.userAgent ?? null,
		verified_email: input.verifiedEmail ?? null,
		reason: String(input.reason ?? '').trim(),
		changes: input.changes,
		commitments: commitmentsOf(['declared', 'data'], !!input.sensitiveConsent),
		sensitive_consent: !!input.sensitiveConsent,
		privacy_notice: input.privacyNotice ?? privacyNotice(),
		signature_note: SIGNATURE_NOTE,
		prev_hash: input.prevHash ?? null,
	};
	const json = JSON.stringify(record);
	return { json, hash: sha256(json), record };
};

/** Bản ghi còn nguyên vẹn so với mã băm đã lưu? */
const verifyRecord = (json, hash) => !!json && !!hash && sha256(json) === hash;

module.exports = {
	isTrue,
	publicConsent,
	rulesOf,
	clientOf,
	consentInput,
	buildRecord,
	buildAmendmentRecord,
	verifyRecord,
};
