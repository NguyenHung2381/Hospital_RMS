const { markOnce } = require('./dedupe');
const { getPool, sql } = require('../config/db');
const { todayVN, todayKeyVN } = require('../utils/vnDate');
const { cutoffVN, monthsBackUTC } = require('./dataRetentionJob');
const { retentionMonths } = require('../modules/training/registration/registrationPrivacySettings');
const anonymizer = require('../modules/training/registration/registrationAnonymizeService');
const logger = require('../config/logger');

// Hằng ngày: xóa giấy tờ + ẩn danh bản khai của hồ sơ đăng ký khóa đào tạo KHÔNG được nhận học
// đã quá số tháng lưu (Cấu hình hệ thống TRAINING_REGISTRATION_RETENTION_MONTHS, mặc định 12;
// 0 = tắt) — lời hứa trong Thông báo xử lý dữ liệu cá nhân (registrationPrivacyNotice.js).
// Chi tiết xóa gì / giữ gì: registrationAnonymizeService.js.
// Mỗi lần tối đa MAX_PER_RUN lượt (mỗi lượt 1 transaction) — tồn nhiều thì các ngày sau làm tiếp.
//
// Chạy xong mỗi ngày đúng 1 lần dù nhiều worker, và chạy lại được khi hỏng giữa chừng
// (jobs/index.js gọi vài lần trong ngày): job_execution_log giữ 2 dòng theo ngày —
//   <ngày>        đang chạy (dòng UNIQUE ⇒ chỉ 1 worker nhận); lỗi ⇒ xóa dòng để lần gọi sau làm lại;
//                 tiến trình chết giữa chừng (không kịp xóa) ⇒ quá STALE_MINUTES thì lần sau nhận lại
//   <ngày>:done   đã xong ⇒ các lần gọi sau trong ngày bỏ qua
// Lượt ẩn danh lỗi ghi dòng FAILED_JOB (khóa = mã ghi danh) ⇒ listExpired xếp xuống cuối, thành
// công thì xóa — lượt lỗi mãi không chặn hàng đợi.

const JOB = 'registration_retention';
const FAILED_JOB = 'registration_retention_failed';
const MAX_PER_RUN = 300;
const STALE_MINUTES = 60;
const REASON =
	'Tự đóng khi hết thời hạn lưu hồ sơ: khóa đã kết thúc / đã hủy mà đơn chưa được duyệt.';

/** YYYY-MM-DD của ngày VN lùi `months` tháng (so với courses.end_date); cuối tháng không tràn */
const cutoffDateVN = (months, today = todayVN()) =>
	new Date(monthsBackUTC(today, months)).toISOString().slice(0, 10);

// File hồ sơ của lượt ghi danh đã bị xóa (trước khi removeEnrollment tự dọn) — không thuộc hạn
// lưu nào, dọn cả khi tắt tự xóa. Lỗi ở đây không chặn phần ẩn danh.
const purgeOrphans = async (limit) => {
	try {
		const n = await anonymizer.purgeOrphanDossierFiles(limit);
		if (n) logger.info(`[job:${JOB}] Đã xóa ${n} file hồ sơ đăng ký của lượt ghi danh đã bị xóa.`);
		return n;
	} catch (err) {
		logger.warn(
			`[job:${JOB}] Không dọn được file hồ sơ mồ côi: ${err instanceof Error ? err.message : err}`,
		);
		return 0;
	}
};

const query = async (text, inputs) => {
	const req = (await getPool()).request();
	for (const [name, type, value] of inputs) req.input(name, type, value);
	return req.query(text);
};

/** Đã chạy xong hôm nay? */
const isDone = async (dayKey) =>
	(
		await query(
			'SELECT 1 AS x FROM job_execution_log WHERE job_name = @job AND dedupe_key = @key',
			[
				['job', sql.VarChar(50), JOB],
				['key', sql.VarChar(150), `${dayKey}:done`],
			],
		)
	).recordset.length > 0;

/**
 * Nhận lượt chạy hôm nay: dòng <ngày> chưa có ⇒ tạo; có rồi mà quá STALE_MINUTES (worker trước
 * chết giữa chừng) ⇒ cập nhật mốc để nhận lại — 1 câu UPDATE có điều kiện nên 2 worker không
 * cùng nhận.
 */
const claim = async (dayKey) => {
	if (await markOnce(JOB, dayKey)) return true;
	const r = await query(
		`UPDATE job_execution_log SET run_at = now()
		 WHERE job_name = @job AND dedupe_key = @key
		   AND run_at < now() - make_interval(mins => @stale)
		 RETURNING id`,
		[
			['job', sql.VarChar(50), JOB],
			['key', sql.VarChar(150), dayKey],
			['stale', sql.Int, STALE_MINUTES],
		],
	);
	return r.recordset.length > 0;
};

const release = (dayKey) =>
	query('DELETE FROM job_execution_log WHERE job_name = @job AND dedupe_key = @key', [
		['job', sql.VarChar(50), JOB],
		['key', sql.VarChar(150), dayKey],
	]);

/** Đánh dấu / bỏ đánh dấu lượt ẩn danh lỗi — lỗi khi ghi dấu chỉ ghi log */
const markFailed = (id) =>
	query(
		`INSERT INTO job_execution_log (job_name, dedupe_key) VALUES (@job, @key)
		 ON CONFLICT (job_name, dedupe_key) DO UPDATE SET run_at = now()`,
		[
			['job', sql.VarChar(50), FAILED_JOB],
			['key', sql.VarChar(150), id],
		],
	).catch((err) => logger.warn(`[job:${JOB}] Không ghi được dấu lỗi ${id}: ${err.message}`));
const clearFailed = (id) =>
	query('DELETE FROM job_execution_log WHERE job_name = @job AND dedupe_key = @key', [
		['job', sql.VarChar(50), FAILED_JOB],
		['key', sql.VarChar(150), id],
	]).catch(() => {});

const anonymizeExpired = async (limit) => {
	const orphanFiles = await purgeOrphans(limit);
	const months = await retentionMonths();
	if (!months) return { skipped: false, disabled: true, anonymized: 0, orphanFiles };
	const ids = await anonymizer.listExpired(cutoffVN({ months }), cutoffDateVN(months), limit, {
		failedJob: FAILED_JOB,
	});
	let anonymized = 0;
	let failed = 0;
	for (const id of ids) {
		try {
			const r = await anonymizer.anonymize(id, { actorId: null, reason: REASON });
			if (r.anonymized) anonymized++;
			await clearFailed(id);
		} catch (err) {
			failed++;
			await markFailed(id);
			logger.warn(
				`[job:${JOB}] Không ẩn danh được lượt ${id}: ${err instanceof Error ? err.message : err}`,
			);
		}
	}
	if (anonymized || failed)
		logger.info(
			`[job:${JOB}] Đã ẩn danh ${anonymized} hồ sơ đăng ký quá ${months} tháng${failed ? `, lỗi ${failed}` : ''}.`,
		);
	return { skipped: false, months, anonymized, failed, orphanFiles, more: ids.length === limit };
};

const run = async ({ limit = MAX_PER_RUN } = {}) => {
	const dayKey = todayKeyVN();
	if (await isDone(dayKey)) return { skipped: true };
	if (!(await claim(dayKey))) return { skipped: true };
	let result;
	try {
		result = await anonymizeExpired(limit);
	} catch (err) {
		// Hỏng giữa chừng (mất kết nối DB...) ⇒ trả lượt để lần gọi sau trong ngày làm lại
		await release(dayKey).catch(() => {});
		throw err;
	}
	await markOnce(JOB, `${dayKey}:done`);
	return result;
};

module.exports = { run, cutoffDateVN, MAX_PER_RUN, FAILED_JOB, STALE_MINUTES };
