// Yêu cầu của người đăng ký khóa đào tạo về dữ liệu cá nhân của mình (quyền của chủ thể dữ liệu —
// Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15): rút đơn, rút lại sự đồng ý, xóa, cung cấp bản sao,
// hạn chế / phản đối xử lý, yêu cầu khác. Bảng registration_data_requests là sổ theo dõi: lúc
// nhận, hạn phản hồi, ai xử lý, kết quả — để Bệnh viện chứng minh đã phản hồi đúng hạn.
//
// Người đăng ký gửi ở trang Tra cứu (mã đăng ký + CCCD / download_token + captcha — controller
// kiểm). Phòng Đào tạo thực hiện việc được yêu cầu bằng các chức năng sẵn có (từ chối ghi danh,
// xóa / thay file, sửa hồ sơ...) rồi đóng yêu cầu ở trang "Yêu cầu về dữ liệu cá nhân" kèm ghi
// chú kết quả — ghi chú này được gửi thư lại cho người đăng ký và hiện ở trang Tra cứu.
const { getPool, sql, nowSql } = require('../../../config/db');
const { httpError, badRequest } = require('../../../utils/httpError');
const { broadcast } = require('../../events/eventService');
const mailService = require('../../notifications/mailService');
const mailQueue = require('../../notifications/mailQueue');
const { DATA_REQUEST_DUE_DAYS } = require('./registrationPrivacyNotice');
const { ASSIGNED_EXISTS_SQL, courseScope } = require('../courses/coursePolicy');
const anonymizer = require('./registrationAnonymizeService');
const { isFeatureEnabled } = require('../../settings/featureFlags');

// Phạm vi 'assigned' của quyền duyệt khóa học ⇒ chỉ yêu cầu thuộc khóa được phân công
const scopeOf = (actor) =>
	actor && courseScope(actor, 'approve') === 'assigned' ? actor.id : null;

const REQUEST_TYPES = Object.freeze({
	withdraw_registration: 'Rút đơn đăng ký',
	withdraw_consent: 'Rút lại sự đồng ý xử lý dữ liệu cá nhân',
	delete: 'Xóa dữ liệu cá nhân',
	copy: 'Cung cấp bản sao dữ liệu cá nhân',
	restrict: 'Hạn chế / phản đối xử lý dữ liệu',
	other: 'Yêu cầu khác',
});
const TYPE_KEYS = Object.keys(REQUEST_TYPES);
const STATUSES = ['open', 'done', 'rejected'];
const RESOLVED = ['done', 'rejected'];
const CONTENT_MAX = 1000;
// Mỗi bản khai tối đa ngần này yêu cầu đang chờ cùng lúc (chặn spam một đơn)
const MAX_OPEN_PER_REGISTRATION = 3;
const ENTITY = 'registration_data_request';

const typeLabel = (t) => REQUEST_TYPES[t] ?? t;

const clean = (v) => {
	const s = String(v ?? '').trim();
	return s || null;
};

const vnTime = (d) =>
	d ? new Date(d).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : '';

/**
 * Yêu cầu của 1 bản khai — hiện ở trang Tra cứu (không có IP / người xử lý).
 * @param {string} enrollmentId
 */
const listForRegistration = async (enrollmentId) => {
	// Công tắc FEATURE_DATA_REQUESTS tắt ⇒ null: trang tra cứu công khai ẩn mục gửi yêu cầu
	if (!(await isFeatureEnabled('DATA_REQUESTS'))) return null;
	const pool = await getPool();
	const r = await pool.request().input('id', sql.VarChar(20), enrollmentId).query(`
		SELECT id, request_type, content, status, due_at, resolution, handled_at, created_at
		FROM registration_data_requests
		WHERE enrollment_id = @id
		ORDER BY created_at DESC, id DESC`);
	return r.recordset.map((x) => ({
		id: Number(x.id),
		type: x.request_type,
		type_label: typeLabel(x.request_type),
		content: x.content ?? null,
		status: x.status,
		due_at: x.due_at,
		created_at: x.created_at,
		handled_at: x.handled_at ?? null,
		resolution: x.resolution ?? null,
	}));
};

/**
 * Người đăng ký gửi 1 yêu cầu.
 * @param {Record<string, any>} reg dòng courseRegistrationService.getByCode (đã qua yếu tố thứ hai)
 * @param {{ type: string, content?: string | null }} input
 * @param {{ ip?: string | null, userAgent?: string | null } | null} [client]
 */
const create = async (reg, input, client = null) => {
	const type = String(input?.type ?? '');
	if (!TYPE_KEYS.includes(type)) throw badRequest('Loại yêu cầu không hợp lệ.');
	const content = clean(input?.content);
	if (content && content.length > CONTENT_MAX)
		throw badRequest(`Nội dung tối đa ${CONTENT_MAX} ký tự.`);
	if (type === 'other' && !content) throw badRequest('Vui lòng ghi rõ nội dung yêu cầu.');

	const pool = await getPool();
	const open = await pool.request().input('id', sql.VarChar(20), reg.enrollment_id).query(`
		SELECT request_type FROM registration_data_requests
		WHERE enrollment_id = @id AND status = 'open'`);
	if (open.recordset.some((x) => x.request_type === type && type !== 'other'))
		throw httpError(
			409,
			`Bạn đã gửi yêu cầu "${typeLabel(type)}" và yêu cầu đó đang chờ xử lý. Kết quả sẽ hiện ở trang này.`,
		);
	if (open.recordset.length >= MAX_OPEN_PER_REGISTRATION)
		throw httpError(
			409,
			'Bạn đang có nhiều yêu cầu chờ xử lý. Vui lòng đợi Trung tâm Đào tạo và Chỉ đạo tuyến phản hồi trước khi gửi thêm.',
		);

	const r = await pool
		.request()
		.input('id', sql.VarChar(20), reg.enrollment_id)
		.input('type', sql.VarChar(30), type)
		.input('content', sql.NVarChar(CONTENT_MAX), content)
		.input('days', sql.Int, DATA_REQUEST_DUE_DAYS)
		.input('ip', sql.VarChar(45), client?.ip ?? null)
		.input('ua', sql.NVarChar(300), client?.userAgent ?? null).query(`
			INSERT INTO registration_data_requests (
				enrollment_id, request_type, content, status, due_at, request_ip, request_user_agent, created_at
			) VALUES (
				@id, @type, @content, 'open', ${nowSql} + make_interval(days => @days), @ip, @ua, ${nowSql}
			)
			RETURNING id, created_at, due_at`);
	const row = r.recordset[0];
	broadcast('update', { entity: ENTITY });
	notifyReceived(reg.verified_email || snapshotEmailOf(reg.snapshot), {
		fullName: reg.snapshot?.full_name ?? null,
		courseName: reg.course_name,
		type,
		dueAt: row.due_at,
	});
	return {
		id: Number(row.id),
		type,
		type_label: typeLabel(type),
		status: 'open',
		created_at: row.created_at,
		due_at: row.due_at,
	};
};

const SELECT_ADMIN = `
	SELECT q.id, q.enrollment_id, q.request_type, q.content, q.status, q.due_at, q.created_at,
	       q.resolution, q.handled_at, q.handled_by, hu.full_name AS handled_by_name,
	       r.registration_code, r.source, r.verified_email, r.snapshot, r.anonymized_at,
	       e.course_id, e.program_id, e.status AS enrollment_status,
	       c.name AS course_name, tp.name AS program_name
	FROM registration_data_requests q
	JOIN course_registrations r ON r.enrollment_id = q.enrollment_id
	JOIN course_enrollments e ON e.id = q.enrollment_id
	JOIN courses c ON c.id = e.course_id
	LEFT JOIN training_programs tp ON tp.id = e.program_id
	LEFT JOIN users hu ON hu.id = q.handled_by`;

const snapshotField = (snapshot, key) => {
	try {
		const s = typeof snapshot === 'string' ? JSON.parse(snapshot) : snapshot;
		return s?.[key] ?? null;
	} catch {
		return null;
	}
};
const fullNameOf = (snapshot) => snapshotField(snapshot, 'full_name');
const snapshotEmailOf = (snapshot) => snapshotField(snapshot, 'email');

// Loại yêu cầu được kèm "ẩn danh hồ sơ ngay" khi đánh dấu đã thực hiện
const ERASABLE = ['delete', 'withdraw_consent', 'withdraw_registration'];

const adminRow = (x) => ({
	id: Number(x.id),
	enrollment_id: x.enrollment_id,
	registration_code: x.registration_code,
	source: x.source,
	full_name: fullNameOf(x.snapshot),
	course_id: x.course_id,
	course_name: x.course_name,
	program_id: x.program_id ?? null,
	program_name: x.program_name ?? null,
	enrollment_status: x.enrollment_status,
	type: x.request_type,
	type_label: typeLabel(x.request_type),
	content: x.content ?? null,
	status: x.status,
	created_at: x.created_at,
	due_at: x.due_at,
	overdue: x.status === 'open' && new Date(x.due_at).getTime() < Date.now(),
	resolution: x.resolution ?? null,
	handled_at: x.handled_at ?? null,
	handled_by_name: x.handled_by_name ?? null,
	// Cùng địa chỉ notifyReceived / notifyResolved gửi tới (đơn mới không còn email xác minh OTP)
	has_email: !!(x.verified_email || snapshotEmailOf(x.snapshot)),
	/** Hồ sơ đã xóa giấy tờ + ẩn danh (hết hạn lưu / theo yêu cầu) */
	anonymized: !!x.anonymized_at,
	/** Đánh dấu đã thực hiện được kèm "ẩn danh hồ sơ ngay" (chưa ẩn danh, đơn chưa được nhận học) */
	erasable:
		ERASABLE.includes(x.request_type) && !x.anonymized_at && x.enrollment_status !== 'approved',
});

/**
 * Danh sách cho Phòng Đào tạo. status: 'open' (mặc định — hạn gần nhất trước) | 'resolved' | 'all'.
 * @param {{ status?: string }} [filter]
 * @param {any} [actor] người xem — phạm vi 'assigned' chỉ thấy khóa được phân công
 */
const list = async ({ status = 'open' } = {}, actor = null) => {
	const where = [];
	if (status === 'resolved') where.push(`q.status IN ('done', 'rejected')`);
	else if (status !== 'all') where.push(`q.status = 'open'`);
	const scoped = scopeOf(actor);
	if (scoped) where.push(ASSIGNED_EXISTS_SQL);
	const order =
		status === 'open' ? 'ORDER BY q.due_at, q.id' : 'ORDER BY q.created_at DESC, q.id DESC';
	// Đã xử lý: chỉ 500 yêu cầu gần nhất (sổ đầy đủ vẫn nằm trong CSDL)
	const limit = status === 'open' ? '' : 'LIMIT 500';
	const request = (await getPool()).request();
	if (scoped) request.input('actor_id', sql.VarChar(20), scoped);
	const r = await request.query(
		`${SELECT_ADMIN} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ${order} ${limit}`,
	);
	return r.recordset.map(adminRow);
};

/**
 * Số yêu cầu đang chờ / quá hạn — huy hiệu ở menu quản trị
 * @param {any} [actor]
 */
const countOpen = async (actor = null) => {
	const scoped = scopeOf(actor);
	const request = (await getPool()).request();
	if (scoped) request.input('actor_id', sql.VarChar(20), scoped);
	const r = await request.query(`
		SELECT COUNT(*) AS n,
		       COUNT(*) FILTER (WHERE q.due_at < ${nowSql}) AS overdue
		FROM registration_data_requests q
		JOIN course_enrollments e ON e.id = q.enrollment_id
		JOIN courses c ON c.id = e.course_id
		WHERE q.status = 'open' ${scoped ? `AND ${ASSIGNED_EXISTS_SQL}` : ''}`);
	return { open: Number(r.recordset[0]?.n ?? 0), overdue: Number(r.recordset[0]?.overdue ?? 0) };
};

const loadAdminRow = async (id) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('id', sql.BigInt, id)
		.query(`${SELECT_ADMIN} WHERE q.id = @id`);
	return r.recordset[0] ?? null;
};

/**
 * Đóng 1 yêu cầu: đã thực hiện (done) hoặc từ chối (rejected) — luôn kèm ghi chú kết quả.
 * erase = true (chỉ khi done, loại xóa / rút đồng ý / rút đơn): xóa giấy tờ + ẩn danh bản khai
 * NGAY (registrationAnonymizeService) trước khi đóng yêu cầu; thư báo kết quả vẫn tới email
 * đã xác minh lấy từ trước lúc ẩn danh.
 * @param {number} id
 * @param {{ status: string, resolution: string, erase?: boolean }} input
 * @param {string} actorId
 */
const resolve = async (id, input, actorId) => {
	if (!RESOLVED.includes(input?.status)) throw badRequest('Trạng thái xử lý không hợp lệ.');
	const resolution = clean(input?.resolution);
	if (!resolution) throw badRequest('Vui lòng ghi kết quả xử lý (sẽ gửi cho người đăng ký).');
	if (resolution.length > CONTENT_MAX) throw badRequest(`Ghi chú tối đa ${CONTENT_MAX} ký tự.`);
	let before = null;
	if (input.erase === true) {
		if (input.status !== 'done') throw badRequest('Chỉ ẩn danh hồ sơ khi đánh dấu đã thực hiện.');
		before = await loadAdminRow(id);
		if (!before) throw httpError(404, 'Không tìm thấy yêu cầu.');
		if (before.status !== 'open') throw httpError(409, 'Yêu cầu này đã được xử lý.');
		if (!ERASABLE.includes(before.request_type))
			throw badRequest('Loại yêu cầu này không kèm việc ẩn danh hồ sơ.');
		await anonymizer.anonymize(before.enrollment_id, {
			actorId,
			reason: `Người đăng ký gửi yêu cầu: ${typeLabel(before.request_type)}.`,
		});
	}
	const pool = await getPool();
	const up = await pool
		.request()
		.input('id', sql.BigInt, id)
		.input('status', sql.VarChar(10), input.status)
		.input('resolution', sql.NVarChar(CONTENT_MAX), resolution)
		.input('actor', sql.VarChar(20), actorId).query(`
			UPDATE registration_data_requests
			SET status = @status, resolution = @resolution, handled_by = @actor, handled_at = ${nowSql}
			WHERE id = @id AND status = 'open'
			RETURNING id`);
	if (!up.recordset.length) {
		const exists = await pool
			.request()
			.input('id', sql.BigInt, id)
			.query('SELECT status FROM registration_data_requests WHERE id = @id');
		if (!exists.recordset.length) throw httpError(404, 'Không tìm thấy yêu cầu.');
		throw httpError(409, 'Yêu cầu này đã được xử lý.');
	}
	const row = await loadAdminRow(id);
	broadcast('update', { entity: ENTITY });
	const contact = before ?? row;
	notifyResolved(contact.verified_email || snapshotEmailOf(contact.snapshot), {
		fullName: fullNameOf(contact.snapshot),
		courseName: row.course_name,
		type: row.request_type,
		status: row.status,
		resolution,
	});
	return adminRow(row);
};

// ─── Thư ─────────────────────────────────────────────────────────────────────
// Gửi tới email đã xác minh (bản khai cũ, trước khi bỏ OTP) hoặc email của bản khai (không có thì
// người đăng ký xem kết quả ở trang Tra cứu). Thư không chứa CCCD / ngày sinh.
const p = (html, color = '#1f2937', size = 15) =>
	`<p style="margin:0 0 12px;font-size:${size}px;line-height:1.6;color:${color};">${html}</p>`;
const esc = mailService.escapeHtml;

const notifyReceived = (to, { fullName, courseName, type, dueAt }) => {
	if (!to) return;
	mailQueue.enqueue('báo đã nhận yêu cầu về dữ liệu cá nhân', () =>
		mailService.send({
			to,
			subject: 'Đã nhận yêu cầu về dữ liệu cá nhân',
			html: mailService.renderShell(
				'Đã nhận yêu cầu về dữ liệu cá nhân',
				`<tr><td style="padding:0 32px 28px;">
					${p(`Xin chào ${esc(fullName || 'bạn')},`)}
					${p(`Trung tâm Đào tạo và Chỉ đạo tuyến đã nhận yêu cầu <strong>${esc(typeLabel(type))}</strong> cho bản đăng ký khóa <strong>${esc(courseName || '')}</strong>.`)}
					${p(`Bệnh viện sẽ phản hồi chậm nhất ngày <strong>${esc(vnTime(dueAt))}</strong>. Kết quả được gửi qua email này và hiện ở trang Tra cứu đăng ký.`, '#4b5563', 14)}
					${p('Nếu không phải bạn gửi yêu cầu này, hãy liên hệ ngay Trung tâm Đào tạo và Chỉ đạo tuyến.', '#4b5563', 14)}
				</td></tr>`,
			),
			attachments: [mailService.LOGO_ATTACHMENT],
			event: 'COURSE_ENROLLMENT',
		}),
	);
};

const notifyResolved = (to, { fullName, courseName, type, status, resolution }) => {
	if (!to) return;
	const verdict = status === 'done' ? 'đã được thực hiện' : 'không được chấp nhận';
	mailQueue.enqueue('báo kết quả yêu cầu về dữ liệu cá nhân', () =>
		mailService.send({
			to,
			subject: 'Kết quả yêu cầu về dữ liệu cá nhân',
			html: mailService.renderShell(
				'Kết quả yêu cầu về dữ liệu cá nhân',
				`<tr><td style="padding:0 32px 28px;">
					${p(`Xin chào ${esc(fullName || 'bạn')},`)}
					${p(`Yêu cầu <strong>${esc(typeLabel(type))}</strong> cho bản đăng ký khóa <strong>${esc(courseName || '')}</strong> ${verdict}.`)}
					<div style="margin:0 0 12px;padding:12px 16px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;font-size:14px;line-height:1.6;white-space:pre-line;">${esc(resolution)}</div>
					${p('Nếu chưa đồng ý với kết quả, bạn có thể gửi yêu cầu khác ở trang Tra cứu đăng ký hoặc khiếu nại theo quy định pháp luật.', '#4b5563', 14)}
				</td></tr>`,
			),
			attachments: [mailService.LOGO_ATTACHMENT],
			event: 'COURSE_ENROLLMENT',
		}),
	);
};

module.exports = {
	REQUEST_TYPES,
	TYPE_KEYS,
	STATUSES,
	RESOLVED,
	CONTENT_MAX,
	MAX_OPEN_PER_REGISTRATION,
	listForRegistration,
	create,
	list,
	countOpen,
	resolve,
};
