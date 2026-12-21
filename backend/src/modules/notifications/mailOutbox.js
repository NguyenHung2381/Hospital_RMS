const crypto = require('crypto');
const { getPool, sql, nowSql } = require('../../config/db');
const secretBox = require('../../utils/secretBox');
const logger = require('../../config/logger');
const { classify } = require('./smtpPool');

// Thư chờ gửi, lưu ở bảng mail_outbox (mã hoá): tiến trình sập hay SMTP lỗi thì thư còn, gửi lại sau.
// Gửi được mới xoá dòng ⇒ sập đúng lúc SMTP vừa nhận thư thì người nhận có thể nhận 2 lần.
// Tuần tự trong mỗi tiến trình (không mở hàng loạt kết nối SMTP); nhiều worker không lấy trùng
// dòng (FOR UPDATE SKIP LOCKED).

// Chờ trước lần gửi lại thứ 1, 2… (phút); hết danh sách thì bỏ thư, ghi log lỗi.
// Tổng phải quá 24 giờ: tài khoản hết hạn mức ngày nghỉ đúng 24 giờ (smtpPool COOLDOWN_SEC.quota).
const RETRY_MIN = [5, 15, 60, 240, 1440];
// Giữ chỗ trong lúc gửi; quá mức này coi như tiến trình đã sập. Dài hơn mọi thời gian chờ SMTP.
const LEASE_MIN = 30;
// Thư nằm lại quá lâu (hệ thống tắt nhiều ngày) không còn đúng lúc ⇒ bỏ
const MAX_AGE_HOURS = 48;

// Buffer (ảnh QR, thẻ) qua JSON: chuyển base64, nodemailer đọc được trực tiếp
const packAttachment = (a) =>
	Buffer.isBuffer(a.content)
		? { ...a, content: a.content.toString('base64'), encoding: 'base64' }
		: a;

/** @param {{ to: any, attachments?: any[], [k: string]: any }} mail */
const add = async (mail) => {
	const id = crypto.randomUUID();
	const plain = JSON.stringify({ ...mail, attachments: mail.attachments?.map(packAttachment) });
	const payload = secretBox.encrypt(plain, { purpose: secretBox.BOX_PURPOSE.MAIL_OUTBOX, id });
	await (
		await getPool()
	)
		.request()
		.input('id', sql.VarChar(36), id)
		.input('payload', sql.NVarChar(sql.MAX), payload)
		.query('INSERT INTO mail_outbox (id, payload) VALUES (@id, @payload)');
};

// Thư mới trước: thông báo toàn viện đang chờ cả nghìn thư không bắt thư xác nhận vừa phát sinh xếp cuối
const claim = async () => {
	const r = await (await getPool()).request().query(`
		UPDATE mail_outbox SET attempts = attempts + 1, next_at = ${nowSql} + interval '${LEASE_MIN} minutes'
		WHERE id = (SELECT id FROM mail_outbox WHERE next_at <= ${nowSql}
		            ORDER BY created_at DESC LIMIT 1 FOR UPDATE SKIP LOCKED)
		RETURNING id, payload, attempts,
		          created_at < ${nowSql} - interval '${MAX_AGE_HOURS} hours' AS expired`);
	return r.recordset[0] ?? null;
};

const byId = async (id) => (await getPool()).request().input('id', sql.VarChar(36), id);
const remove = async (id) => (await byId(id)).query('DELETE FROM mail_outbox WHERE id = @id');

const handle = async (row, deliver) => {
	// Lấy ra lần thứ 7 trở đi = các lần trước làm sập tiến trình trước khi kịp hẹn giờ gửi lại
	if (row.expired || row.attempts > RETRY_MIN.length + 1) {
		logger.error(`[mail] Bỏ thư chờ gửi ${row.id}: quá ${MAX_AGE_HOURS} giờ hoặc quá số lần thử.`);
		return remove(row.id);
	}
	let mail;
	try {
		mail = JSON.parse(
			secretBox.decrypt(row.payload, { purpose: secretBox.BOX_PURPOSE.MAIL_OUTBOX, id: row.id }),
		);
	} catch (err) {
		logger.error(`[mail] Bỏ thư chờ gửi ${row.id}: không giải mã được (${err.message}).`);
		return remove(row.id);
	}
	try {
		await deliver(mail);
	} catch (err) {
		// Địa chỉ nhận sai: gửi lại vẫn sai, chỉ làm Gmail đánh giá xấu tài khoản gửi ⇒ bỏ luôn
		const wait = classify(err) === 'recipient' ? undefined : RETRY_MIN[row.attempts - 1];
		logger.error(
			`❌ Gửi email thất bại tới ${mail.to} (lần ${row.attempts}, ${wait ? `thử lại sau ${wait} phút` : 'bỏ thư'}):`,
			err.message,
		);
		if (!wait) return remove(row.id);
		return (await byId(row.id))
			.input('wait', sql.Int, wait)
			.query(
				`UPDATE mail_outbox SET next_at = ${nowSql} + @wait * interval '1 minute' WHERE id = @id`,
			);
	}
	return remove(row.id);
};

let running = null;
let again = false;
let stopping = false;

/** Gửi mọi thư tới hạn. Đang chạy rồi thì lượt đó xét thêm thư mới. Không throw. */
const run = (deliver) => {
	again = true;
	running ??= (async () => {
		try {
			while (again && !stopping) {
				again = false;
				let row;
				while (!stopping && (row = await claim())) await handle(row, deliver);
			}
		} catch (err) {
			logger.error('[mail] Lỗi đọc thư chờ gửi:', err.message);
		} finally {
			running = null;
		}
	})();
	return running ?? Promise.resolve();
};

/** Tắt máy êm: gửi nốt thư đang dở, thư còn lại nằm trong bảng cho tiến trình sau. */
const stop = () => {
	stopping = true;
	return running ?? Promise.resolve();
};

module.exports = { add, run, stop, RETRY_MIN };
