const eventService = require('./modules/events/eventService');
const mailQueue = require('./modules/notifications/mailQueue');
const mailOutbox = require('./modules/notifications/mailOutbox');

// Ngắn hơn 10s primary (cluster.js) và docker stop chờ trước khi giết hẳn
const MAX_WAIT_MS = 8000;

/** SIGTERM: ngừng nhận request mới, chờ request đang chạy + thư đang xếp hàng xong rồi thoát. */
const shutdownGracefully = (server) => {
	setTimeout(() => process.exit(0), MAX_WAIT_MS).unref();
	server.close(() =>
		mailQueue
			.drain()
			.then(mailOutbox.stop)
			.finally(() => process.exit(0)),
	);
	eventService.closeAll();
	// close() chỉ đóng kết nối đang rảnh lúc gọi; kết nối keep-alive (nginx) trả lời xong sau đó cũng phải đóng
	setInterval(() => server.closeIdleConnections(), 200).unref();
};

module.exports = { shutdownGracefully };
