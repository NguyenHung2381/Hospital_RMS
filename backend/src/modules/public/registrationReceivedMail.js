// Thư "Xác nhận đã nhận đơn đăng ký" gửi người đăng ký khóa đào tạo ngay sau khi nộp đơn trên
// cổng công khai. Nội dung / bố cục: notifications/registrationReceivedLetter.js (+ bản văn bản
// thuần). Ở đây gom dữ liệu: chương trình, thời gian khóa, đối tượng, giấy tờ đã nhận / chưa lưu
// được, thời điểm nộp và ký, người liên hệ, đường dẫn tra cứu + chính sách dữ liệu.
// Chạy nền (mailQueue) — gửi lỗi không làm hỏng đăng ký đã ghi.
const { getPool, sql } = require('../../config/db');
const mailService = require('../notifications/mailService');
const letter = require('../notifications/registrationReceivedLetter');
const mailQueue = require('../notifications/mailQueue');
const trainingCenter = require('../training/trainingCenter');
const { labelOf } = require('../training/registration/registrationFileKinds');
const { MAX_AMENDMENTS } = require('../training/registration/registrationConstants');
const { fmtDateUTC } = require('../../utils/vnDate');

/** "dd/mm/yyyy – dd/mm/yyyy" (cột DATE của khóa); thiếu một đầu thì ghi đầu còn lại. */
const coursePeriodOf = (course) => {
	const a = fmtDateUTC(course?.start_date);
	const b = fmtDateUTC(course?.end_date);
	return a && b ? `${a} – ${b}` : a || b || null;
};

const programNameOf = async (programId) => {
	if (!programId) return null;
	const pool = await getPool();
	const r = await pool
		.request()
		.input('id', sql.VarChar(20), programId)
		.query('SELECT name FROM training_programs WHERE id = @id');
	return r.recordset[0]?.name ?? null;
};

/**
 * Xếp thư xác nhận vào hàng đợi (email người gọi truyền — email đã khai / email hồ sơ nhân sự).
 * @param {string | null | undefined} to
 * @param {{ fullName: string | null, course: Record<string, any>,
 *   programId?: string | null, source?: string | null, kinds?: string[],
 *   failed?: { kind: string, label?: string }[], consentHash?: string | null,
 *   zaloUrl?: string | null }} info
 *   kinds = loại giấy tờ người đăng ký đã gửi (registrationFileService.collectByKind);
 *   failed = giấy tờ chưa gắn được vào đơn (attachEach)
 */
const notifyReceived = (to, info) => {
	if (!to) return;
	// Thời điểm nộp / ký lấy lúc đăng ký, không phải lúc job chạy (hàng đợi có thể chậm)
	const submittedAt = new Date();
	const failedKinds = new Set((info.failed ?? []).map((f) => f.kind));
	const model = {
		fullName: info.fullName,
		courseName: info.course?.name ?? '',
		coursePeriod: coursePeriodOf(info.course),
		audience: info.source === 'internal' || info.source === 'external' ? info.source : null,
		submittedAt,
		documents: (info.kinds ?? []).filter((k) => !failedKinds.has(k)).map(labelOf),
		failedDocuments: (info.failed ?? []).map((f) => f.label || labelOf(f.kind)),
		consentHash: info.consentHash ?? null,
		signedAt: submittedAt,
		trackUrl: trainingCenter.appUrl('/tra-cuu-don-dang-ky'),
		privacyUrl: trainingCenter.appUrl('/chinh-sach-du-lieu-dang-ky'),
		maxAmendments: MAX_AMENDMENTS,
		zaloUrl: info.zaloUrl ?? null,
	};
	mailQueue.enqueue('xác nhận đăng ký khóa đào tạo', async () => {
		const full = {
			...model,
			programName: await programNameOf(info.programId),
			contact: await trainingCenter.contactOf(),
		};
		await mailService.send({
			to,
			subject: trainingCenter.subjectOf('Xác nhận đã nhận đơn đăng ký khóa đào tạo'),
			html: letter.renderRegistrationReceivedEmail(full),
			text: letter.renderRegistrationReceivedText(full),
			attachments: [mailService.LOGO_ATTACHMENT],
			event: 'COURSE_ENROLLMENT',
		});
	});
};

module.exports = { notifyReceived, coursePeriodOf };
