const { getPool, sql, nowSql } = require('../../config/db');
const { httpError } = require('../../utils/httpError');
const secretBox = require('../../utils/secretBox');
const logger = require('../../config/logger');
const { isUniqueViolation, isMissingTable } = require('../../utils/dbErrors');
const { TASK_KEYS, DEFAULT_TASK } = require('./mailTasks');

// Tài khoản gửi email (bảng mail_accounts, migration 2027-03-03_tai_khoan_gui_email.sql) —
// quản lý ở Cấu hình hệ thống → Email → Tài khoản phụ. App password mã hóa bằng secretBox
// (khóa ngoài DB), API không bao giờ trả mật khẩu, kể cả bản che.
// Mỗi tài khoản có máy chủ SMTP riêng (smtp_host NULL = Gmail) — không dùng SMTP_HOST của
// cấu hình, vì máy chủ chính có thể là nhà cung cấp khác (Mailjet, Brevo…).
// Đọc khi gửi qua loadActive() (cache 15 giây / worker — sửa ở worker này có hiệu lực ngay,
// worker khác chậm tối đa 15 giây).

const EMAIL_RE = /^[^\s@<>"'(),;:\\]+@[^\s@<>"'(),;:\\]+\.[^\s@<>"'(),;:\\]+$/;
const VALID_TASKS = new Set([...TASK_KEYS, DEFAULT_TASK]);

const boxOf = (id) => ({ purpose: secretBox.BOX_PURPOSE.MAIL_ACCOUNT, id });

const PUBLIC_COLS = `id, email, tasks, daily_limit, note, is_active, smtp_host, smtp_port, smtp_secure,
  created_at, created_by, updated_at, updated_by`;
const HOST_RE =
	/^(?=.{1,255}$)[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*$/;

const splitTasks = (s) =>
	String(s || '')
		.split(',')
		.map((t) => t.trim())
		.filter(Boolean);

const toPublic = (r) => r && { ...r, tasks: splitTasks(r.tasks) };

const str = (v) => (v === undefined || v === null ? '' : String(v).trim());

const normEmail = (v) => {
	const e = str(v);
	if (!e || e.length > 254 || !EMAIL_RE.test(e))
		throw httpError(400, 'Email tài khoản gửi không hợp lệ');
	return e;
};

const normTasks = (v) => {
	if (v === undefined) return undefined;
	if (!Array.isArray(v)) throw httpError(400, 'Danh sách việc không hợp lệ');
	const tasks = [...new Set(v.map(str).filter(Boolean))];
	const bad = tasks.filter((t) => !VALID_TASKS.has(t));
	if (bad.length) throw httpError(400, `Việc không hợp lệ: ${bad.join(', ')}`);
	return tasks.join(',');
};

const normLimit = (v) => {
	if (v === undefined) return undefined;
	if (v === null || v === '') return null;
	const n = Number(v);
	if (!Number.isInteger(n) || n < 1 || n > 100000)
		throw httpError(400, 'Hạn mức mỗi ngày phải là số nguyên từ 1 đến 100000');
	return n;
};

// Gmail hiển thị app password dạng "abcd efgh ijkl mnop" — bỏ khoảng trắng khi dán vào.
const normPass = (v) => str(v).replace(/\s+/g, '');

// Máy chủ SMTP: rỗng = Gmail. undefined = không đổi (khi sửa).
const normHost = (v) => {
	if (v === undefined) return undefined;
	const h = str(v).toLowerCase();
	if (!h) return null;
	if (!HOST_RE.test(h)) throw httpError(400, 'Máy chủ SMTP không hợp lệ, vd smtp.gmail.com');
	return h;
};
const normPort = (v) => {
	if (v === undefined) return undefined;
	if (v === null || v === '') return null;
	const n = Number(v);
	if (!Number.isInteger(n) || n < 1 || n > 65535)
		throw httpError(400, 'Cổng SMTP phải từ 1 đến 65535');
	return n;
};
const normSecure = (v) => {
	if (v === undefined) return undefined;
	const x = str(v);
	if (x !== '' && x !== 'ssl') throw httpError(400, 'Kiểu kết nối không hợp lệ');
	return x;
};

const normNote = (v) => {
	if (v === undefined) return undefined;
	const n = str(v);
	if (n.length > 500) throw httpError(400, 'Ghi chú tối đa 500 ký tự');
	return n || null;
};

let cache = null;
const TTL_MS = 15_000;
const invalidate = () => {
	cache = null;
};

const duplicate = (err) => isUniqueViolation(err);

const list = async () => {
	const pool = await getPool();
	const r = await pool.request().query(`SELECT ${PUBLIC_COLS} FROM mail_accounts ORDER BY id`);
	return r.recordset.map(toPublic);
};

/** @param {number} id */
const getById = async (id) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('id', sql.Int, id)
		.query(`SELECT ${PUBLIC_COLS} FROM mail_accounts WHERE id = @id`);
	return toPublic(r.recordset[0]) ?? null;
};

const mustGet = async (id) => {
	const a = await getById(id);
	if (!a) throw httpError(404, 'Không tìm thấy tài khoản gửi');
	return a;
};

/**
 * @param {{ email?: string, password?: string, tasks?: string[], daily_limit?: number|string|null,
 *   note?: string, is_active?: boolean, smtp_host?: string|null, smtp_port?: number|string|null,
 *   smtp_secure?: string }} data
 * @param {string} actorId
 */
const create = async (data, actorId) => {
	const email = normEmail(data.email);
	const pass = normPass(data.password);
	if (!pass) throw httpError(400, 'Chưa nhập app password');
	const pool = await getPool();
	let id;
	try {
		const r = await pool
			.request()
			.input('email', sql.VarChar(254), email)
			// id chưa có trước INSERT: bản mã tạm gắn 'pending' (không giải mã được ở dòng thật),
			// thay ngay bằng bản gắn id vừa cấp.
			.input('pass_enc', sql.NVarChar(sql.MAX), secretBox.encrypt(pass, boxOf('pending')))
			.input('tasks', sql.VarChar(1000), normTasks(data.tasks ?? []))
			.input('daily_limit', sql.Int, normLimit(data.daily_limit) ?? null)
			.input('note', sql.NVarChar(500), normNote(data.note) ?? null)
			.input('is_active', sql.Bit, data.is_active !== false)
			.input('smtp_host', sql.VarChar(255), normHost(data.smtp_host) ?? null)
			.input('smtp_port', sql.Int, normPort(data.smtp_port) ?? null)
			.input('smtp_secure', sql.VarChar(10), normSecure(data.smtp_secure) ?? '')
			.input('actor', sql.VarChar(20), actorId).query(`
				INSERT INTO mail_accounts (email, pass_enc, tasks, daily_limit, note, is_active,
					smtp_host, smtp_port, smtp_secure, created_by)
				VALUES (@email, @pass_enc, @tasks, @daily_limit, @note, @is_active,
					@smtp_host, @smtp_port, @smtp_secure, @actor)
				RETURNING id`);
		id = r.recordset[0].id;
	} catch (err) {
		if (duplicate(err)) throw httpError(409, `Đã có tài khoản gửi ${email}`);
		throw err;
	}
	await pool
		.request()
		.input('id', sql.Int, id)
		.input('pass_enc', sql.NVarChar(sql.MAX), secretBox.encrypt(pass, boxOf(id)))
		.query('UPDATE mail_accounts SET pass_enc = @pass_enc WHERE id = @id');
	invalidate();
	return mustGet(id);
};

/**
 * Mật khẩu để trống = giữ mật khẩu cũ. Trả { account, passwordChanged, emailBefore }.
 * @param {number} id
 * @param {{ email?: string, password?: string, tasks?: string[], daily_limit?: number|string|null,
 *   note?: string, is_active?: boolean, smtp_host?: string|null, smtp_port?: number|string|null,
 *   smtp_secure?: string }} data
 * @param {string} actorId
 */
const update = async (id, data, actorId) => {
	const cur = await mustGet(id);
	const sets = [];
	const pool = await getPool();
	const req = pool.request().input('id', sql.Int, id).input('actor', sql.VarChar(20), actorId);
	if (data.email !== undefined) {
		req.input('email', sql.VarChar(254), normEmail(data.email));
		sets.push('email = @email');
	}
	const pass = normPass(data.password);
	if (pass) {
		req.input('pass_enc', sql.NVarChar(sql.MAX), secretBox.encrypt(pass, boxOf(id)));
		sets.push('pass_enc = @pass_enc');
	}
	const tasks = normTasks(data.tasks);
	if (tasks !== undefined) {
		req.input('tasks', sql.VarChar(1000), tasks);
		sets.push('tasks = @tasks');
	}
	const limit = normLimit(data.daily_limit);
	if (limit !== undefined) {
		req.input('daily_limit', sql.Int, limit);
		sets.push('daily_limit = @daily_limit');
	}
	const note = normNote(data.note);
	if (note !== undefined) {
		req.input('note', sql.NVarChar(500), note);
		sets.push('note = @note');
	}
	if (data.is_active !== undefined) {
		req.input('is_active', sql.Bit, !!data.is_active);
		sets.push('is_active = @is_active');
	}
	const host = normHost(data.smtp_host);
	if (host !== undefined) {
		req.input('smtp_host', sql.VarChar(255), host);
		sets.push('smtp_host = @smtp_host');
	}
	const port = normPort(data.smtp_port);
	if (port !== undefined) {
		req.input('smtp_port', sql.Int, port);
		sets.push('smtp_port = @smtp_port');
	}
	const secure = normSecure(data.smtp_secure);
	if (secure !== undefined) {
		req.input('smtp_secure', sql.VarChar(10), secure);
		sets.push('smtp_secure = @smtp_secure');
	}
	if (!sets.length) return { account: cur, passwordChanged: false, emailBefore: cur.email };
	try {
		await req.query(
			`UPDATE mail_accounts SET ${sets.join(', ')}, updated_at = ${nowSql}, updated_by = @actor WHERE id = @id`,
		);
	} catch (err) {
		if (duplicate(err)) throw httpError(409, `Đã có tài khoản gửi ${str(data.email)}`);
		throw err;
	}
	invalidate();
	return { account: await mustGet(id), passwordChanged: !!pass, emailBefore: cur.email };
};

/** @param {number} id */
const remove = async (id) => {
	const cur = await mustGet(id);
	const pool = await getPool();
	await pool.request().input('id', sql.Int, id).query('DELETE FROM mail_accounts WHERE id = @id');
	invalidate();
	return cur;
};

const decryptRow = (r) => {
	try {
		return secretBox.decrypt(r.pass_enc, boxOf(r.id));
	} catch (err) {
		logger.error(`[mail] Không giải mã được mật khẩu tài khoản gửi ${r.email}: ${err.message}`);
		return null;
	}
};

/**
 * Mọi tài khoản gửi (đã giải mã), kể cả tạm ngưng — loadActive lọc tài khoản đang bật.
 * Bảng chưa có (chưa chạy migration) ⇒ [] và gửi một tài khoản như cũ.
 * @returns {Promise<{ id: number, user: string, pass: string, tasks: string[], dailyLimit: number|null,
 *   isActive: boolean, host: string|null, port: number|null, secure: string }[]>}
 */
const loadAll = async () => {
	if (cache && Date.now() - cache.at < TTL_MS) return cache.rows;
	let rows = [];
	try {
		const pool = await getPool();
		const r = await pool.request().query(
			`SELECT id, email, pass_enc, tasks, daily_limit, is_active, smtp_host, smtp_port, smtp_secure
				 FROM mail_accounts ORDER BY id`,
		);
		rows = r.recordset
			.map((x) => ({
				id: x.id,
				user: x.email,
				pass: decryptRow(x),
				tasks: splitTasks(x.tasks),
				dailyLimit: x.daily_limit ?? null,
				isActive: !!x.is_active,
				host: x.smtp_host || null,
				port: x.smtp_port ?? null,
				secure: x.smtp_secure || '',
			}))
			.filter((x) => x.pass);
	} catch (err) {
		if (!isMissingTable(err)) throw err;
		logger.warn(
			'[mail] Chưa có bảng mail_accounts (chưa chạy migration) — gửi bằng một tài khoản.',
		);
	}
	cache = { at: Date.now(), rows };
	return rows;
};

const loadActive = async () => (await loadAll()).filter((a) => a.isActive);

/** @param {number} id */
const loadOne = async (id) => (await loadAll()).find((a) => a.id === id) ?? null;

module.exports = {
	list,
	getById,
	create,
	update,
	remove,
	loadActive,
	loadOne,
	invalidate,
};
