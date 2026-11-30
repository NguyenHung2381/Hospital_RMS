const { getPool, sql, withActorTransaction, withActor, nowSql } = require('../../config/db');
const { broadcast } = require('../events/eventService');
const { fmtDateVN: fmtDate } = require('../../utils/vnDate');
const { httpError } = require('../../utils/httpError');

// Những mục chủ nhiệm/thư ký được sửa trong cửa sổ "Bổ sung".
const SUPPLEMENT_FIELDS = ['title', 'description', 'members', 'files'];

const parseSupplementFields = (raw) => {
	if (!raw) return null;
	const list = String(raw)
		.split(',')
		.map((s) => s.trim())
		.filter((s) => SUPPLEMENT_FIELDS.includes(s));
	return list.length ? list : null;
};

const normalize = (r) => ({
	...r,
	start_date: r.start_date ? fmtDate(r.start_date) : null,
	deadline_date: fmtDate(r.deadline_date),
	supplement_fields:
		r.deadline_type === 'supplement' ? parseSupplementFields(r.supplement_fields) : null,
	created_at: fmtDate(r.created_at),
	updated_at: r.updated_at ? fmtDate(r.updated_at) : undefined,
});

// ID: "HN" + yearDot(5) + typeChar(1) + phase padded to 2 digits  (max 10 chars < varchar(12))
// deadlineType abbrev: R=topic_registration E=edit S=supplement N=report_submission
const TYPE_CHAR = {
	topic_registration: 'R',
	edit: 'E',
	supplement: 'S',
	report_submission: 'N',
};
const genId = (roundId, deadlineType, phase) =>
	`HN${roundId.slice(3)}${TYPE_CHAR[deadlineType] ?? 'X'}${String(phase).padStart(2, '0')}`;

const getByRoundId = async (roundId) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('round_id', sql.VarChar(10), roundId)
		.query('SELECT * FROM round_deadlines WHERE round_id = @round_id ORDER BY phase');
	return r.recordset.map(normalize);
};

const ALLOWED_DEADLINE_TYPES = ['topic_registration', 'edit', 'supplement', 'report_submission'];

// Cột DATE đọc ra Date "gắn nhãn UTC" ⇒ 'yyyy-mm-dd' để so với ngày gửi lên
const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : d ? String(d) : null);

const upsert = async (roundId, phase, data, actorId) => {
	const pool = await getPool();
	// Kiểm tra giống lúc tạo đợt (prepareBatch): ngày 'yyyy-mm-dd', bắt đầu ≤ hạn
	// cuối, nằm trong thời gian của đợt. Lỗi ⇒ 400 trước khi ghi.
	const roundRes = await pool
		.request()
		.input('round_id', sql.VarChar(10), roundId)
		.query('SELECT start_date, end_date FROM research_rounds WHERE id = @round_id');
	const round = roundRes.recordset[0];
	if (!round) throw httpError(404, 'Không tìm thấy đợt.');
	const row = checkDeadline(data, ymd(round.start_date), ymd(round.end_date), `Mốc ${phase}`);
	const deadlineType = row.deadline_type;
	const id = genId(roundId, deadlineType, phase);
	const startDate = row.start_date ? new Date(row.start_date) : null;

	// mode 'create' = chỉ thêm (số mốc đã có ⇒ 409, không âm thầm ghi đè mốc người khác vừa tạo /
	// mốc chưa tải được); 'update' = chỉ sửa (không có ⇒ 404). Không gửi mode: có thì sửa, chưa có
	// thì thêm như trước (client cũ).
	const mode = data?.mode === 'create' || data?.mode === 'update' ? data.mode : null;
	const bind = (req) =>
		req
			.input('actor_id', sql.VarChar(20), actorId)
			.input('id', sql.VarChar(12), id)
			.input('round_id', sql.VarChar(10), roundId)
			.input('phase', sql.TinyInt, phase)
			.input('name', sql.NVarChar(255), row.name)
			.input('start_date', sql.Date, startDate)
			.input('deadline_date', sql.Date, new Date(row.deadline_date))
			.input('deadline_type', sql.VarChar(30), deadlineType)
			.input('supplement_fields', sql.VarChar(120), row.supplement_fields);
	await withActorTransaction(actorId, async (tx) => {
		if (mode === 'create') {
			// Khóa dòng đợt: 2 lượt thêm cùng số mốc (khác loại mốc — ràng buộc duy nhất có cả
			// deadline_type) chạy lần lượt, lượt sau thấy mốc vừa thêm và nhận 409, không đè
			await tx
				.request()
				.input('round_id', sql.VarChar(10), roundId)
				.query('SELECT id FROM research_rounds WHERE id = @round_id FOR UPDATE');
			const taken = await tx
				.request()
				.input('round_id', sql.VarChar(10), roundId)
				.input('phase', sql.TinyInt, phase)
				.query('SELECT 1 AS x FROM round_deadlines WHERE round_id = @round_id AND phase = @phase');
			if (taken.recordset.length)
				throw httpError(
					409,
					`Mốc ${phase} đã có trong đợt (có thể người khác vừa thêm). Tải lại danh sách mốc rồi thử lại.`,
				);
			await bind(tx.request()).query(`
        INSERT INTO round_deadlines (id, round_id, phase, name, start_date, deadline_date, deadline_type, supplement_fields, created_by)
        VALUES (@id, @round_id, @phase, @name, @start_date, @deadline_date, @deadline_type, @supplement_fields, @actor_id)`);
			return;
		}
		const upd = await bind(tx.request()).query(`
        UPDATE round_deadlines
           SET name              = @name,
               start_date        = @start_date,
               deadline_date     = @deadline_date,
               deadline_type     = @deadline_type,
               supplement_fields = @supplement_fields,
               updated_at        = ${nowSql},
               updated_by        = @actor_id
         WHERE round_id = @round_id AND phase = @phase`);
		if (upd.rowsAffected[0]) return;
		if (mode === 'update')
			throw httpError(
				404,
				`Mốc ${phase} không còn trong đợt (có thể vừa bị xóa). Tải lại danh sách mốc.`,
			);
		await bind(tx.request()).query(`
        INSERT INTO round_deadlines (id, round_id, phase, name, start_date, deadline_date, deadline_type, supplement_fields, created_by)
        VALUES (@id, @round_id, @phase, @name, @start_date, @deadline_date, @deadline_type, @supplement_fields, @actor_id)`);
	});

	const r = await pool
		.request()
		.input('round_id', sql.VarChar(10), roundId)
		.input('phase', sql.TinyInt, phase)
		.query('SELECT * FROM round_deadlines WHERE round_id = @round_id AND phase = @phase');
	broadcast('update', { entity: 'round' });
	return r.recordset[0] ? normalize(r.recordset[0]) : null;
};

const remove = async (roundId, phase, actorId) => {
	const pool = await getPool();

	// deadline_actions.deadline_id không có ON DELETE CASCADE → chặn nếu mốc đã
	// phát sinh hành động (gia hạn tự động, khóa nộp...).
	const used = await pool
		.request()
		.input('round_id', sql.VarChar(10), roundId)
		.input('phase', sql.TinyInt, phase).query(`
      SELECT COUNT(*) AS cnt
      FROM deadline_actions da
      JOIN round_deadlines rd ON rd.id = da.deadline_id
      WHERE rd.round_id = @round_id AND rd.phase = @phase;
    `);
	if (used.recordset[0].cnt > 0) {
		throw httpError(
			409,
			`Không thể xóa mốc thời hạn vì đã có ${used.recordset[0].cnt} hành động được ghi nhận.`,
		);
	}

	await withActorTransaction(actorId, (tx) =>
		tx
			.request()
			.input('round_id', sql.VarChar(10), roundId)
			.input('phase', sql.TinyInt, phase)
			.input('actor_id', sql.VarChar(20), actorId).query(`
      DELETE FROM round_deadlines WHERE round_id = @round_id AND phase = @phase;
    `),
	);
	broadcast('update', { entity: 'round' });
};

// ─── Tạo mốc hàng loạt khi tạo đợt ──────────────────────────────────────────
// Chuẩn hóa + kiểm tra danh sách mốc gửi kèm lúc tạo đợt (ngày dạng
// 'yyyy-mm-dd', phải nằm trong [roundStart, roundEnd]). Giai đoạn đánh số lại
// 1..n theo thứ tự gửi lên. Lỗi ⇒ throw 400 trước khi ghi gì vào DB.
const MAX_PHASE = 9;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const fail = (msg) => {
	throw httpError(400, msg);
};

// Chuẩn hóa + kiểm tra 1 mốc (ngày 'yyyy-mm-dd' trong [roundStart, roundEnd]).
// Dùng cho cả tạo đợt (prepareBatch) lẫn sửa từng mốc (upsert). Lỗi ⇒ 400.
const checkDeadline = (d, roundStart, roundEnd, label) => {
	const name = String(d?.name ?? '').trim();
	const start = d?.start_date ? String(d.start_date) : null;
	const end = d?.deadline_date ? String(d.deadline_date) : '';
	if (!name) fail(`${label}: chưa nhập tên`);
	if (!end) fail(`${label}: chưa chọn hạn cuối`);
	if (!ISO_DATE.test(end)) fail(`${label}: hạn cuối không hợp lệ`);
	if (start && !ISO_DATE.test(start)) fail(`${label}: ngày bắt đầu không hợp lệ`);
	if (start && start > end) fail(`${label}: ngày bắt đầu phải trước hạn cuối`);
	if ([start, end].some((x) => x && ((roundStart && x < roundStart) || (roundEnd && x > roundEnd))))
		fail(`${label}: phải nằm trong khoảng thời gian của đợt`);
	const deadlineType = ALLOWED_DEADLINE_TYPES.includes(d.deadline_type) ? d.deadline_type : 'edit';
	const supplementFields =
		deadlineType === 'supplement'
			? parseSupplementFields(
					Array.isArray(d.supplement_fields) ? d.supplement_fields.join(',') : d.supplement_fields,
				)
			: null;
	return {
		name: name.slice(0, 255),
		start_date: start,
		deadline_date: end,
		deadline_type: deadlineType,
		supplement_fields: supplementFields ? supplementFields.join(',') : null,
	};
};

const prepareBatch = (list, roundStart, roundEnd) => {
	if (list == null) return [];
	if (!Array.isArray(list)) fail('Danh sách mốc thời gian không hợp lệ');
	if (list.length > MAX_PHASE) fail(`Tối đa ${MAX_PHASE} mốc thời gian cho một đợt`);
	return list.map((d, i) => ({
		phase: i + 1,
		...checkDeadline(d, roundStart, roundEnd, `Mốc ${i + 1}`),
	}));
};

// Ghi các mốc đã prepareBatch vào DB trong transaction của người gọi.
const insertBatch = async (tx, roundId, rows, actorId) => {
	await withActor(tx, actorId);
	for (const row of rows) {
		await new sql.Request(tx)
			.input('actor_id', sql.VarChar(20), actorId)
			.input('id', sql.VarChar(12), genId(roundId, row.deadline_type, row.phase))
			.input('round_id', sql.VarChar(10), roundId)
			.input('phase', sql.TinyInt, row.phase)
			.input('name', sql.NVarChar(255), row.name)
			.input('start_date', sql.Date, row.start_date ? new Date(row.start_date) : null)
			.input('deadline_date', sql.Date, new Date(row.deadline_date))
			.input('deadline_type', sql.VarChar(30), row.deadline_type)
			.input('supplement_fields', sql.VarChar(120), row.supplement_fields).query(`
        INSERT INTO round_deadlines (id, round_id, phase, name, start_date, deadline_date, deadline_type, supplement_fields, created_by)
        VALUES (@id, @round_id, @phase, @name, @start_date, @deadline_date, @deadline_type, @supplement_fields, @actor_id);
      `);
	}
};

module.exports = { getByRoundId, upsert, remove, prepareBatch, insertBatch };
