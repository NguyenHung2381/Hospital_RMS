const express = require('express');
const router = express.Router();
const { getPool } = require('../../config/db');
const logger = require('../../config/logger');

// ─── GET /health ──────────────────────────────────────────────────────────────
// Route công khai (healthcheck Docker, deploy.sh, wait-server) ⇒ chỉ trả status + version.
// KHÔNG trả phiên bản Node, bộ nhớ, uptime, NODE_ENV: lộ ra khi backend bị bind ra ngoài
// (BACKEND_BIND=0.0.0.0) là thông tin dò phiên bản cho kẻ tấn công.
router.get('/', (req, res) => {
	res.json({
		status: 'ok',
		// Commit SHA của image (build-arg GIT_SHA) — pipeline deploy so khớp để chắc bản mới đã chạy
		version: process.env.GIT_SHA || null,
	});
});

// ─── GET /health/db ───────────────────────────────────────────────────────────
// Kiểm tra kết nối tới PostgreSQL (deploy.sh smoke test, giám sát). Route công
// khai ⇒ KHÔNG trả chi tiết: tên/địa chỉ server, tên DB, thông báo lỗi kết nối
// (lộ tên login, lý do đăng nhập hỏng...) chỉ ghi vào log server. Chỉ dùng pool
// của ứng dụng (config/db.js) — không tự mở kết nối dự phòng bằng cấu hình khác.
router.get('/db', async (req, res) => {
	const start = Date.now();
	try {
		const pool = await getPool();
		await pool.request().query('SELECT 1 AS ok');
		return res.json({
			success: true,
			status: 'connected',
			latencyMs: Date.now() - start,
			timestamp: new Date(),
		});
	} catch (err) {
		logger.error(
			`[health] Không kết nối được SQL Server: ${err.message} (${err.code || 'UNKNOWN'})`,
		);
		return res.status(503).json({ success: false, status: 'disconnected', timestamp: new Date() });
	}
});

module.exports = router;
