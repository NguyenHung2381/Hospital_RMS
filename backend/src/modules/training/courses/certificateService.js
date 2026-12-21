const { broadcast } = require('../../events/eventService');
const { httpError } = require('../../../utils/httpError');
const logger = require('../../../config/logger');
const { withTransaction } = require('../../../config/db');
const { vnWall } = require('../../../utils/dbTime');
// Gọi qua `repo.xxx` / `cme.xxx` (không destructure) để test thay được từng hàm.
const repo = require('./certificateRepository');
const cme = require('./courseCmeService');
const gradebookService = require('./gradebookService');
// Khóa thực hành GPHN (và khóa rolling) không có bảng điểm LT/TH — hoàn thành theo tiến
// độ thực hành / luân khoa (certificateRepository PRACTICE_DONE_SQL, xét trong câu INSERT) —
// nên không áp điều kiện "đã khóa điểm + Đạt" cho loại khóa này.
const { GPHN_TYPE } = require('./courseKind');

// CME đi kèm giấy chứng nhận (courseCmeService). Lỗi ghi CME khi CẤP giấy không làm hỏng
// việc cấp — vẫn ghi log, đồng thời trả chuỗi lỗi ngắn (null nếu ổn) để giao diện báo cán bộ
// bấm "Ghi lại CME" ở tab Kết quả chạy lại (syncTrainees ghi lại mọi giấy còn hiệu lực).
// Thu hồi / xóa giấy thì khác: CME đi chung giao dịch với giấy (revokeCertificate,
// removeCertificate), lỗi là hỏng cả hai.
const syncCme = (label, fn) =>
	fn().then(
		() => null,
		(err) => {
			logger.error(`[course-cme] ${label}: ${err.message}`);
			return String(err.message || 'Lỗi không xác định').slice(0, 200);
		},
	);

// ─── Chứng chỉ ────────────────────────────────────────────────────────────
// Quy tắc nghiệp vụ ở đây; SQL ở certificateRepository.js.

const listCertificates = (courseId) => repo.listByCourse(courseId);

// Thông tư 32/2023/TT-BYT Điều 4.1.i: chỉ cấp giấy sau khi HOÀN THÀNH khóa. Khóa có bảng
// điểm (không phải GPHN / rolling) phải khóa điểm và kết quả tính là Đạt — dùng đúng cách
// tính của gradebookService (gradeRules.evaluate), không viết lại quy tắc chấm.
const assertCompleted = async (enrollmentId) => {
	const info = await repo.findEnrollmentCourse(enrollmentId);
	if (!info) throw httpError(404, 'Không tìm thấy đăng ký.');
	// Tiến độ thực hành: câu INSERT kiểm (lỗi nêu lý do ở blockedError)
	if (info.training_type_id === GPHN_TYPE || info.is_rolling) return;
	const outcome = await gradebookService.enrollmentOutcome(info.course_id, enrollmentId);
	if (!outcome?.locked) {
		throw httpError(
			409,
			'Chưa thể cấp giấy chứng nhận: điểm của học viên chưa được khóa. Cần khóa điểm khóa học trước.',
		);
	}
	if (outcome.result !== 'pass') {
		const why = outcome.reasons?.length ? ` (${outcome.reasons.join('; ')})` : '';
		throw httpError(
			409,
			outcome.result === 'fail'
				? `Chưa thể cấp giấy chứng nhận: học viên chưa đạt kết quả khóa học${why}.`
				: 'Chưa thể cấp giấy chứng nhận: học viên chưa có đủ điểm để xác định kết quả đạt.',
		);
	}
};

// Câu INSERT không thêm được dòng (repo.insert trả `blocked`) ⇒ lỗi 409 nêu đúng học viên.
const blockedError = ({ blocked, trainee_name, practice }) => {
	if (blocked === 'exists')
		return httpError(409, 'Học viên này đã được cấp chứng chỉ cho khóa học này rồi.');
	const who = trainee_name ? ` cho học viên ${trainee_name}` : '';
	return httpError(
		409,
		practice
			? `Chưa thể cấp giấy chứng nhận${who}: học viên chưa hoàn thành thực hành (tiến độ chưa "Hoàn thành", hoặc còn vòng luân khoa chưa đánh giá / chưa đạt).`
			: `Chưa thể cấp giấy chứng nhận${who}: lúc cấp, điểm tổng của học viên chưa khóa hoặc kết quả không còn là Đạt. Tải lại bảng điểm để xem kết quả hiện tại.`,
	);
};

// Chỉ cấp chứng chỉ cho đăng ký đã duyệt ('approved') và đã hoàn thành khóa, mỗi đăng ký 1
// chứng chỉ. Điều kiện hoàn thành được xét lại NGAY TRONG câu INSERT (repo.insert —
// ELIGIBLE_SQL: khóa GPHN / rolling theo tiến độ thực hành, khóa khác theo điểm tổng đã khóa
// + Đạt), nên kết quả đổi giữa lúc đọc và lúc ghi (mở khóa, thi lại) không lọt; assertCompleted
// trước đó chỉ để báo lý do chi tiết. `verified`: nơi gọi vừa kiểm bảng điểm (cấp hàng loạt
// từ bảng điểm đã khóa) thì bỏ qua báo lý do chi tiết — câu INSERT vẫn kiểm.
// Số chứng chỉ dạng CC<năm><số thứ tự 4 chữ số>, sinh tuần tự theo năm hiện tại.
// Trả cert kèm cme_error (null nếu ghi CME ổn).
const issueCertificate = async (enrollmentId, actorId, expiryDate, { verified = false } = {}) => {
	const status = await repo.findEnrollmentStatus(enrollmentId);
	if (!status) throw httpError(404, 'Không tìm thấy đăng ký.');
	if (status !== 'approved') {
		throw httpError(409, 'Chỉ có thể cấp chứng chỉ cho học viên đã được duyệt tham gia khóa học.');
	}
	if (!verified) await assertCompleted(enrollmentId);
	const cert = await repo.insert({
		enrollmentId,
		actorId,
		// Năm của số giấy theo giờ VN — máy chủ chạy UTC, 00:00–07:00 ngày 1/1 còn là năm trước
		year: vnWall().getUTCFullYear(),
		expiryDate,
	});
	if (cert.blocked) throw blockedError(cert);
	broadcast('update', { entity: 'certificate' });
	const cme_error = cert.course_id
		? await syncCme('cấp giấy', () => cme.syncTrainees(cert.course_id, actorId, { enrollmentId }))
		: null;
	return { ...cert, cme_error };
};

// Xóa cứng — chỉ dùng khi cấp nhầm VÀ giấy đã thu hồi (không giữ lịch sử). Giấy còn hiệu
// lực phải thu hồi trước (revokeCertificate) để còn dấu vết quản lý hồ sơ (TT 32 Điều 9.4).
// Xóa dòng CME của giấy và xóa giấy trong CÙNG 1 giao dịch: bước CME lỗi thì giấy còn nguyên
// (lỗi trả về nơi gọi) — xóa giấy trước thì không còn đường tìm lại lượt ghi danh để dọn CME.
// Trả { cme_removed: số dòng CME đã xóa }.
const removeCertificate = async (certId, actorId) => {
	const cme_removed = await withTransaction(async (tx) => {
		const cert = await repo.lockById(certId, tx);
		if (!cert) throw httpError(404, 'Không tìm thấy chứng chỉ.');
		if (cert.status !== 'revoked') {
			throw httpError(409, 'Chứng chỉ còn hiệu lực, cần thu hồi trước khi xóa hẳn.');
		}
		const n = await cme.withdrawForCertificate(certId, actorId, { remove: true, tx });
		await repo.deleteById(certId, tx);
		return n;
	});
	broadcast('update', { entity: 'certificate' });
	if (cme_removed) broadcast('update', { entity: 'cme_record' });
	return { cme_removed };
};

// Thu hồi mềm — giữ lại dòng dữ liệu (khác removeCertificate xóa cứng). Thu hồi giấy và từ
// chối dòng CME của giấy trong CÙNG 1 giao dịch: bước CME lỗi thì giấy vẫn còn hiệu lực, bấm
// thu hồi lại được. Giấy đã thu hồi từ trước: không đổi giấy (giữ lý do, người thu hồi cũ)
// nhưng vẫn chạy lại bước CME với lý do đã lưu — sửa dữ liệu cũ còn dòng CME chưa bị từ chối.
// Trả { already_revoked, cme_withdrawn: số dòng CME bị từ chối }.
const revokeCertificate = async (certId, reason, actorId) => {
	const out = await withTransaction(async (tx) => {
		const cert = await repo.lockById(certId, tx);
		if (!cert) throw httpError(404, 'Không tìm thấy chứng chỉ.');
		const already_revoked = cert.status === 'revoked';
		if (!already_revoked) await repo.revoke({ certId, reason, actorId }, tx);
		const cme_withdrawn = await cme.withdrawForCertificate(certId, actorId, {
			reason: already_revoked ? cert.revoke_reason : reason,
			tx,
		});
		return { already_revoked, cme_withdrawn };
	});
	if (!out.already_revoked) broadcast('update', { entity: 'certificate' });
	if (out.cme_withdrawn) broadcast('update', { entity: 'cme_record' });
	return out;
};

// ─── Cấp giấy chứng nhận hàng loạt cho người Đạt (bảng điểm đã khóa) ─────────
const issueCertificatesForPassed = async (courseId, actorId, expiryDate) => {
	const book = await gradebookService.getGradebook(courseId);
	if (!book.locked) throw httpError(409, 'Cần khóa điểm trước khi cấp giấy chứng nhận hàng loạt.');
	// Bảng đã khóa hết ⇒ xét theo kết quả đã lưu lúc khóa (L-11)
	const targets = book.rows.filter(
		(r) => gradebookService.lockedResult(r, r.computed) === 'pass' && !r.certificate_id,
	);
	const issued = [];
	// verified: vừa kiểm bảng điểm đã khóa + kết quả Đạt ở trên, khỏi tính lại từng người
	for (const r of targets)
		issued.push(
			await issueCertificate(r.enrollment_id, actorId, expiryDate, {
				verified: true,
			}),
		);
	// cme_failed: số giấy đã cấp nhưng ghi CME lỗi — giao diện báo cán bộ ghi lại CME
	return { issued: issued.length, cme_failed: issued.filter((c) => c.cme_error).length };
};

module.exports = {
	listCertificates,
	issueCertificate,
	issueCertificatesForPassed,
	removeCertificate,
	revokeCertificate,
};
