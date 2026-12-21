const { getPool, sql } = require('../config/db');

/**
 * Đánh dấu (jobName, key) đã chạy — trả về true nếu đây là LẦN ĐẦU (nên xử
 * lý tiếp), false nếu đã từng chạy trước đó (bỏ qua để không gửi trùng).
 * Dựa vào UNIQUE uq_job_execution_log_job_key (job_name, dedupe_key) nên an toàn kể cả
 * khi 2 lượt chạy job trùng thời điểm (server restart, nhiều instance...).
 */
const markOnce = async (jobName, key) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('job_name', sql.VarChar(50), jobName)
		.input('dedupe_key', sql.VarChar(150), key)
		.query(
			`INSERT INTO job_execution_log (job_name, dedupe_key) VALUES (@job_name, @dedupe_key)
			 ON CONFLICT (job_name, dedupe_key) DO NOTHING`,
		);
	return r.rowsAffected[0] === 1; // 0 dòng = đã chạy rồi
};

/** Bỏ dấu (jobName, key) khi việc bị lỗi ⇒ lần chạy sau làm lại. */
const unmark = async (jobName, key) => {
	const pool = await getPool();
	await pool
		.request()
		.input('job_name', sql.VarChar(50), jobName)
		.input('dedupe_key', sql.VarChar(150), key)
		.query('DELETE FROM job_execution_log WHERE job_name = @job_name AND dedupe_key = @dedupe_key');
};

module.exports = { markOnce, unmark };
