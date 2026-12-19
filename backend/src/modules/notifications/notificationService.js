const db = require('../../config/db');
const { vnIso } = require('../../utils/dbTime');
const { inClause } = require('../../utils/sqlFilters');

const { getPool, sql, jsonValues } = db;
const mailService = require('./mailService');
const mailQueue = require('./mailQueue');
const logger = require('../../config/logger');
const { ROLE, roleIdOf } = require('../access/roleCodes');
const permCache = require('../../permissions/permissionCache');
const { hasPermission } = require('../../permissions/authz');

// Trần số loại trong 1 bộ lọc — danh mục ở giao diện gom ~20 loại, chặn chuỗi query dài bất thường
const MAX_TYPE_FILTER = 50;

const getForUser = async (
	userId,
	{ page = 1, limit = 20, unread_only = false, types = [], exclude_types = [] } = {},
) => {
	const pool = await getPool();
	const offset = (page - 1) * limit;
	const req = pool
		.request()
		.input('user_id', sql.VarChar(20), userId)
		.input('offset', sql.Int, offset)
		.input('limit', sql.Int, limit);

	// Lọc theo loại ở server để phân trang và tổng số khớp với danh sách đã lọc
	const clauses = [];
	if (unread_only) clauses.push("n.is_read = 'false'");
	const inc = inClause(req, 'n.type', 'ty', types.slice(0, MAX_TYPE_FILTER), sql.VarChar(50));
	if (inc) clauses.push(inc);
	const exc = inClause(
		req,
		'n.type',
		'xt',
		exclude_types.slice(0, MAX_TYPE_FILTER),
		sql.VarChar(50),
	);
	if (exc) clauses.push(`NOT (${exc})`);
	const filter = clauses.map((c) => `AND ${c}`).join(' ');

	// Tiêu đề / nội dung đọc từ notification_batches (1 dòng / lượt gửi) — bước 1 của việc
	// thôi chép nội dung vào từng dòng người nhận (backend/README.md, Tăng trưởng dữ liệu).
	// insertNotifications vẫn ghi cả 2 cột cũ cho tới bước 3 (DROP COLUMN).
	const sets = await db.queryAll(req, [
		`
      SELECT n.id, n.type, b.title, b.message, n.ref_id, n.ref_type, n.is_read, n.created_at
      FROM   notifications n
      JOIN   notification_batches b ON b.id = n.batch_id
      WHERE  n.user_id = @user_id ${filter}
      ORDER  BY n.created_at DESC, n.id DESC
      OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY
		`,
		`
      SELECT COUNT(*) AS total
      FROM   notifications n
      WHERE  n.user_id = @user_id ${filter}
		`,
	]);

	return {
		data: sets[0],
		pagination: { page, limit, total: sets[1][0].total },
	};
};

const getUnreadCount = async (userId) => {
	const pool = await getPool();
	const result = await pool
		.request()
		.input('user_id', sql.VarChar(20), userId)
		.query(
			"SELECT COUNT(*) AS count FROM notifications WHERE user_id = @user_id AND is_read = 'false'",
		);
	return result.recordset[0].count;
};

const markRead = async (notifId, userId) => {
	const pool = await getPool();
	const result = await pool
		.request()
		.input('id', sql.VarChar(30), notifId)
		.input('user_id', sql.VarChar(20), userId)
		.query("UPDATE notifications SET is_read = 'true' WHERE id = @id AND user_id = @user_id");
	return result.rowsAffected[0] > 0;
};

const markAllRead = async (userId) => {
	const pool = await getPool();
	await pool
		.request()
		.input('user_id', sql.VarChar(20), userId)
		.query(
			"UPDATE notifications SET is_read = 'true' WHERE user_id = @user_id AND is_read = 'false'",
		);
};

// Mỗi câu INSERT tối đa CHUNK người nhận (SQL Server giới hạn 2.100 tham số / câu)
const CHUNK = 300;

// yyyyMMddHHmmss theo giờ VN — 1 lần cho cả lượt gửi
const stampVN = () => vnIso().replace(/\D/g, '');

const chunks = (arr, n) => {
	const out = [];
	for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
	return out;
};

/**
 * Ghi thông báo cho danh sách user (chỉ tài khoản đang hoạt động). Trước là
 * sp_push_notification. Mã: 'NTF' + yyyyMMddHHmmss + 5 số từ SEQUENCE
 * seq_notification_suffix; cả lượt gửi chung 1 batch_id 'NTFB...' (1 dòng ở
 * notification_batches — trang quản trị đọc bảng đó, khoá ngoại bắt buộc có lượt
 * gửi trước). Lượt gửi + mọi thông báo ghi trong 1 transaction. Trả số thông báo đã ghi.
 */
const insertNotifications = async (type, title, userIds, { message, refId, refType }) => {
	const pool = await getPool();
	const wanted = [...new Set(userIds.filter(Boolean).map(String))];
	const active = [];
	for (const part of chunks(wanted, CHUNK)) {
		// So cột BIT qua tham số: PG là boolean, không so được với số 1
		const req = pool.request().input('active', sql.Bit, true);
		const where = inClause(req, 'id', 'u', part, sql.VarChar(20));
		const r = await req.query(`SELECT id FROM users WHERE is_active = @active AND ${where}`);
		active.push(...r.recordset.map((x) => x.id));
	}
	if (!active.length) return 0;
	active.sort();
	const stamp = stampVN();
	const pad5 = (n) => String(n).padStart(5, '0');
	const seq = await db.nextSequenceValues(pool, 'seq_notification_suffix', active.length + 1);
	const batchId = `NTFB${stamp}${pad5(seq[0])}`;
	const withContent = (req) =>
		req
			.input('type', sql.VarChar(50), type)
			.input('title', sql.NVarChar(255), title)
			.input('message', sql.NVarChar(sql.MAX), message)
			.input('ref_id', sql.VarChar(30), refId)
			.input('ref_type', sql.VarChar(20), refType)
			.input('batch_id', sql.VarChar(30), batchId);
	await db.withTransaction(async (tx) => {
		await withContent(tx.request()).query(
			`INSERT INTO notification_batches (id, type, title, message, ref_id, ref_type)
			 VALUES (@batch_id, @type, @title, @message, @ref_id, @ref_type)`,
		);
		let k = 1;
		for (const part of chunks(active, CHUNK)) {
			const req = withContent(tx.request());
			const rows = part.map((uid, i) => {
				req.input(`i${i}`, sql.VarChar(30), `NTF${stamp}${pad5(seq[k++])}`);
				req.input(`u${i}`, sql.VarChar(20), uid);
				return `(@i${i}, @u${i}, @type, @title, @message, @ref_id, @ref_type, @batch_id)`;
			});
			// Vẫn chép tiêu đề / nội dung vào từng dòng (cùng giá trị với lượt gửi): DB chưa chạy
			// migration 2027-02-28_thong_bao_thoi_chep_noi_dung (production, dev) còn
			// notifications.title NOT NULL — bỏ 2 cột ở đây thì mọi lượt ghi lỗi "null value in
			// column title". Ghi thêm vẫn đúng sau migration đó (chỉ bỏ NOT NULL). Người đọc đọc
			// từ notification_batches (JOIN). Bước 3 (DROP COLUMN title, message) PHẢI bỏ
			// title / message khỏi câu INSERT này cùng lúc.
			await req.query(
				`INSERT INTO notifications (id, user_id, type, title, message, ref_id, ref_type, batch_id) VALUES ${rows.join(', ')}`,
			);
		}
	});
	return active.length;
};

/**
 * Push a notification to a list of user IDs.
 * Errors are swallowed so callers are never broken by notification failures.
 */
const push = async (
	type,
	title,
	userIds,
	{ message = null, refId = null, refType = null } = {},
) => {
	if (!userIds?.length) return;
	try {
		await insertNotifications(type, title, userIds, { message, refId, refType });
	} catch (err) {
		logger.error('[notification] push failed:', err.message);
	}
};

/**
 * Giống push(), nhưng gửi thêm email cho những người nhận có địa chỉ email
 * nếu email bật cho chức năng `mailEvent` (xem mailService.EVENT_DEFAULTS —
 * admin chọn ở Cấu hình hệ thống). Dùng cho các sự kiện quan trọng thay vì
 * mọi loại notification để tránh spam hộp thư cho các thông báo vặt.
 */
const pushWithEmail = async (
	type,
	title,
	userIds,
	{ message = null, refId = null, refType = null, mailEvent = undefined } = {},
) => {
	await push(type, title, userIds, { message, refId, refType });
	await queueEmails(title, message, userIds, mailEvent, { refId, refType });
};

// Trang mở từ email theo đối tượng của thông báo — cùng đường dẫn với nút ở trang Thông báo
// (frontend UserNotifications.tsx, router/privateRoutes.tsx). Loại khác / không có mã: trang chủ
// (đăng nhập xong vào cổng của người nhận).
// `who` = người nhận { trainee, canReadCourses } — trang khóa học / thực hành tuỳ cổng và quyền
// của từng người (giống refLink / practiceLink ở UserNotifications.tsx).
// Map chứ không phải object: refType đến từ dữ liệu ngoài, tra object bằng nó có thể trúng
// thuộc tính có sẵn (toString, constructor…) rồi gọi nhầm hàm đó.
const REF_ROUTES = new Map([
	['topic', (id) => `/user/my-topics/${id}`],
	['sign_request', (id) => `/user/trinh-ky/${id}`],
	['course', (id, who) => `${who.trainee ? '/hoc-vien' : '/user'}/khoa-hoc/${id}`],
	['practice_record', (id, who) => (who.canReadCourses ? `/admin/practice-records/${id}` : null)],
	[
		'practice_board',
		(_id, who) => (who.canReadCourses ? '/admin/practice-records?phase=switch' : null),
	],
	[
		'practice_completed',
		(_id, who) => (who.canReadCourses ? '/admin/practice-records?stage=completed' : null),
	],
]);

/** Đường dẫn tuyệt đối (APP_URL) tới trang của đối tượng thông báo. */
const notificationUrl = (refType, refId, who = {}) => {
	const base = (process.env.APP_URL || 'http://localhost:5173').replace(/\/$/, '');
	const route = refId != null && refId !== '' ? REF_ROUTES.get(refType) : undefined;
	const path = typeof route === 'function' ? route(encodeURIComponent(String(refId)), who) : null;
	return path ? `${base}${path}` : `${base}/`;
};

// Đường dẫn của loại thông báo này có tuỳ người nhận không (cần biết vai trò / quyền)
const PER_RECIPIENT_REFS = new Set([
	'course',
	'practice_record',
	'practice_board',
	'practice_completed',
]);

const recipientOf = async (roleId) => {
	if (!roleId) return {};
	const [traineeRoleId, perms] = await Promise.all([
		roleIdOf(ROLE.TRAINEE),
		permCache.load(roleId),
	]);
	return {
		trainee: roleId === traineeRoleId,
		canReadCourses: hasPermission({ permissions: perms.keys }, 'courses', 'read'),
	};
};

// Email kèm thông báo (nếu chức năng `mailEvent` bật gửi email) — chạy nền qua mailQueue
const queueEmails = async (
	title,
	message,
	userIds,
	mailEvent,
	{ refId = null, refType = null } = {},
) => {
	const perRecipient = PER_RECIPIENT_REFS.has(refType);
	const sharedUrl = perRecipient ? null : notificationUrl(refType, refId);
	if (!userIds?.length || !(await mailService.isEnabled(mailEvent))) return;

	// Không chờ SMTP — gửi tuần tự ở nền: thông báo chung có thể tới hàng trăm
	// người, mở song song từng ấy kết nối sẽ bị Gmail chặn.
	// Gmail giới hạn ~500 thư/ngày/tài khoản — tạm xoay vòng nhiều tài khoản gửi (smtpPool.js, Cấu hình hệ thống → Email).
	mailQueue.enqueue(`thông báo "${title}"`, async () => {
		const pool = await getPool();
		// Chỉ tài khoản đang hoạt động (giống insertNotifications) — xét lúc job chạy:
		// tài khoản đã khóa / hết hạn không được nhận tiếp nội dung qua email.
		// Tài khoản học viên mang email giả `@trainee.local` khi email hồ sơ chưa xác minh (không
		// làm kênh nhận OTP — traineeAccountService.grantAccounts) ⇒ thư thông báo gửi tới email
		// hồ sơ học viên, như thư trúng tuyển. Email giả khác (`@member.local`) không nhận được
		// thư ⇒ bỏ qua.
		const res = await pool
			.request()
			.input('active', sql.Bit, true)
			.input('user_ids', sql.NVarChar(sql.MAX), JSON.stringify(userIds)).query(`
				SELECT id, email, full_name, role_id FROM (
					SELECT u.id, u.full_name, u.role_id,
					       CASE WHEN u.email LIKE '%@trainee.local'
					            THEN (SELECT MIN(t.email) FROM trainees t WHERE t.user_id = u.id)
					            ELSE u.email END AS email
					FROM users u
					WHERE u.id IN ${jsonValues('@user_ids')}
					  AND u.is_active = @active
				) r
				WHERE email IS NOT NULL AND email <> '' AND email NOT LIKE '%.local'
			`);
		for (const u of res.recordset) {
			const url = perRecipient
				? notificationUrl(refType, refId, await recipientOf(u.role_id))
				: sharedUrl;
			await mailService.send({
				to: u.email,
				subject: title,
				html: mailService.renderNotificationEmail({ fullName: u.full_name, title, message, url }),
				// Công tắc chức năng đã xét ở đầu hàm — mã việc chỉ để chọn tài khoản gửi
				route: mailEvent || 'NOTIFICATION',
			});
		}
	});
};

const getUsersByTarget = async (targetType, targetIds = []) => {
	const pool = await getPool();
	if (targetType === 'all') {
		const res = await pool.request().query("SELECT id FROM users WHERE is_active = 'true'");
		return res.recordset.map((r) => r.id);
	}
	if (targetType === 'department') {
		if (!targetIds.length) return [];
		const res = await pool
			.request()
			.input('dept_ids', sql.NVarChar(sql.MAX), JSON.stringify(targetIds))
			.query(
				`SELECT id FROM users WHERE is_active = 'true'
         AND department_id IN ${jsonValues('@dept_ids')}`,
			);
		return res.recordset.map((r) => r.id);
	}
	return targetIds;
};

const sendBroadcast = async ({ type, title, message, refId, refType, targetType, targetIds }) => {
	const userIds = await getUsersByTarget(targetType, targetIds ?? []);
	if (!userIds.length) return { sent: 0 };
	// Không qua push() (nuốt lỗi): gửi thủ công thì người gửi phải biết ghi thất bại; và trả
	// đúng số thông báo ĐÃ lưu (chỉ tài khoản đang hoạt động), không phải số người được chọn
	const sent = await insertNotifications(type, title, userIds, {
		message: message ?? null,
		refId: refId ?? null,
		refType: refType ?? null,
	});
	await queueEmails(title, message ?? null, userIds, 'BROADCAST', {
		refId: refId ?? null,
		refType: refType ?? null,
	});
	return { sent };
};

/**
 * Mỗi lượt gửi 1 hàng (notification_batches), kèm số người nhận và số người đã đọc.
 * Cắt trang trên bảng lượt gửi TRƯỚC (ix_notif_batches_created), rồi mới đếm cho đúng
 * các lượt của trang (ix_notif_batch_read) — không gom cả bảng notifications như trước
 * (migration 2027-01-19_tong_hop_luot_gui_thong_bao). batch_key = id lượt gửi; dòng cũ
 * trước khi có batch_id đã được gán batch_id = id nên khoá client giữ không đổi.
 */
const adminGetAll = async ({ page = 1, limit = 20, type = undefined, search = undefined } = {}) => {
	const pool = await getPool();
	const offset = (page - 1) * limit;
	const conditions = [];
	const req = pool.request().input('offset', sql.Int, offset).input('limit', sql.Int, limit);
	if (type) {
		conditions.push('b.type = @type');
		req.input('type', sql.VarChar(50), type);
	}
	if (search) {
		conditions.push(`(${db.ilike('b.title', '@search')} OR ${db.ilike('b.message', '@search')})`);
		req.input('search', sql.NVarChar(255), `%${search}%`);
	}
	const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
	const sets = await db.queryAll(req, [
		`
    SELECT b.id AS batch_key, b.type, b.title, b.message, b.ref_id, b.ref_type, b.created_at,
           s.recipient_count, s.read_count
    FROM (
      SELECT b.* FROM notification_batches b
      ${where}
      ORDER BY b.created_at DESC, b.id DESC
      OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY
    ) b
    CROSS JOIN LATERAL (
      SELECT COUNT(*) AS recipient_count, COUNT(*) FILTER (WHERE n.is_read) AS read_count
      FROM notifications n WHERE n.batch_id = b.id
    ) s
    ORDER BY b.created_at DESC, b.id DESC
		`,
		`SELECT COUNT(*) AS total FROM notification_batches b ${where}`,
	]);
	return {
		data: sets[0],
		pagination: { page, limit, total: sets[1][0].total },
	};
};

const getBatchRecipients = async (batchKey) => {
	const pool = await getPool();
	const result = await pool.request().input('batch_key', sql.VarChar(30), batchKey).query(`
      SELECT u.id AS user_id, u.full_name, u.username, n.is_read
      FROM   notifications n
      JOIN   users u ON u.id = n.user_id
      WHERE  n.batch_id = @batch_key
      ORDER  BY u.full_name
    `);
	return result.recordset;
};

// Khoá ngoại ON DELETE CASCADE: xoá lượt gửi kéo theo mọi thông báo của lượt
const deleteBatch = async (batchKey) => {
	const pool = await getPool();
	const result = await pool
		.request()
		.input('batch_key', sql.VarChar(30), batchKey)
		.query('DELETE FROM notification_batches WHERE id = @batch_key');
	return result.rowsAffected[0] > 0;
};

// Xoá 1 thông báo; lượt gửi không còn người nhận nào thì xoá luôn lượt (không để
// dòng "0 người nhận" trên trang quản trị).
const deleteNotif = async (id) =>
	db.withTransaction(async (tx) => {
		const result = await tx
			.request()
			.input('id', sql.VarChar(30), id)
			.query('DELETE FROM notifications WHERE id = @id RETURNING batch_id');
		const batchId = result.recordset?.[0]?.batch_id;
		if (batchId) {
			await tx.request().input('batch_id', sql.VarChar(30), batchId).query(`
          DELETE FROM notification_batches b
          WHERE b.id = @batch_id
            AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.batch_id = b.id)`);
		}
		return result.rowsAffected[0] > 0;
	});

module.exports = {
	getForUser,
	getUnreadCount,
	markRead,
	markAllRead,
	push,
	pushWithEmail,
	sendBroadcast,
	adminGetAll,
	getBatchRecipients,
	deleteBatch,
	deleteNotif,
	notificationUrl,
};
