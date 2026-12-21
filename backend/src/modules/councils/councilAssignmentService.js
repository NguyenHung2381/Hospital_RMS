const { getPool, sql, withActorTransaction, nowSql } = require('../../config/db');
const { broadcast } = require('../events/eventService');
const { httpError } = require('../../utils/httpError');
const { assertSeatUser } = require('./councilSeatGuard');

// ─── Topic assignment (many topics -> one council per round) ─────────────────

const getUnassignedTopics = async (roundId) => {
	const pool = await getPool();
	const result = await pool.request().input('round_id', sql.VarChar(10), roundId).query(`
      SELECT t.id, t.title, t.status, t.session, t.department_id, d.name AS department_name
      FROM topics t
      LEFT JOIN departments d ON d.id = t.department_id
      WHERE t.round_id = @round_id AND t.council_id IS NULL
      ORDER BY d.name, t.created_at
    `);
	return result.recordset;
};

const getTopics = async (councilId) => {
	const pool = await getPool();
	const result = await pool.request().input('council_id', sql.VarChar(15), councilId).query(`
      SELECT t.id, t.title, t.status, t.session, t.department_id, d.name AS department_name
      FROM topics t
      LEFT JOIN departments d ON d.id = t.department_id
      WHERE t.council_id = @council_id
      ORDER BY t.created_at
    `);
	return result.recordset;
};

// Chỉ gán được đề tài cùng đợt (round_id) với hội đồng và đang CHƯA có hội đồng
// (hoặc đã ở chính hội đồng này). Đề tài đã thuộc hội đồng khác ⇒ 409, không ghi gì:
// danh sách chọn ở giao diện có thể đã cũ (người khác vừa gán), không được âm thầm
// chuyển đề tài đi và xoá ghế thay thế người kia vừa đặt. Muốn chuyển thì bỏ gán ở
// hội đồng cũ trước. Đề tài mới vào hội đồng ⇒ xoá buổi bảo vệ cũ (nếu còn sót).
// opts.tx: chạy trong transaction của người gọi (đã gắn người thao tác), không broadcast.
const assignTopics = async (councilId, topicIds, actorId, { tx = null } = {}) => {
	if (!Array.isArray(topicIds) || topicIds.length === 0) return { assigned: 0 };
	const ids = [...new Set(topicIds)];
	const idParams = ids.map((_, i) => `@id${i}`).join(',');

	const write = async (tx) => {
		const req = () => {
			const r = tx
				.request()
				.input('actor_id', sql.VarChar(20), actorId)
				.input('council_id', sql.VarChar(15), councilId);
			ids.forEach((id, i) => r.input(`id${i}`, sql.VarChar(15), id));
			return r;
		};
		// Vế phải của SET đọc giá trị CŨ của dòng ⇒ session chỉ bị xoá với đề tài mới vào.
		// Hai người gán cùng lúc: câu sau chờ khoá dòng rồi xét lại WHERE trên bản mới
		// (council_id đã có) ⇒ không khớp ⇒ thiếu dòng ⇒ 409 bên dưới, cả lô rollback.
		const result = await req().query(`UPDATE topics SET council_id = @council_id,
        session = CASE WHEN council_id IS NULL THEN NULL ELSE session END
      WHERE id IN (${idParams})
        AND round_id = (SELECT round_id FROM councils WHERE id = @council_id)
        AND (council_id IS NULL OR council_id = @council_id)`);
		const assigned = result.rowsAffected[0] ?? 0;
		if (assigned < ids.length) {
			const taken = await req().query(`
        SELECT t.title, c.name AS council_name
        FROM topics t
        INNER JOIN councils c ON c.id = t.council_id
        WHERE t.id IN (${idParams}) AND t.council_id <> @council_id
        ORDER BY t.created_at`);
			throw httpError(409, conflictMessage(taken.recordset, ids.length - assigned), {
				code: 'TOPIC_ALREADY_ASSIGNED',
			});
		}
		return assigned;
	};
	const assigned = tx ? await write(tx) : await withActorTransaction(actorId, write);
	if (!tx) broadcast('update', { entity: 'topic' });
	return { assigned };
};

const conflictMessage = (taken, missing) => {
	const SHOW = 3;
	const head = taken
		.slice(0, SHOW)
		.map((t) => `“${t.title}” (đang ở ${t.council_name})`)
		.join('; ');
	const more = taken.length > SHOW ? ` và ${taken.length - SHOW} đề tài khác` : '';
	const what = taken.length
		? `Đề tài đã được gán vào hội đồng khác: ${head}${more}.`
		: `${missing} đề tài không còn thuộc đợt của hội đồng này.`;
	return `${what} Chưa gán đề tài nào — tải lại danh sách rồi chọn lại.`;
};

// Đề tài không còn ở hội đồng này (người khác vừa bỏ gán / chuyển đi) ⇒ 409,
// không báo thành công. Bỏ gán thì xoá luôn buổi bảo vệ (thuộc lịch hội đồng cũ).
const unassignTopic = async (councilId, topicId, actorId) => {
	const removed = await withActorTransaction(actorId, async (tx) => {
		const r = await tx
			.request()
			.input('actor_id', sql.VarChar(20), actorId)
			.input('council_id', sql.VarChar(15), councilId)
			.input('topic_id', sql.VarChar(15), topicId)
			.query(
				'UPDATE topics SET council_id = NULL, session = NULL WHERE id = @topic_id AND council_id = @council_id',
			);
		if (!r.rowsAffected[0]) return false;
		// Đề tài rời hội đồng ⇒ ghế thay thế theo đề tài hết hiệu lực
		await tx
			.request()
			.input('topic_id', sql.VarChar(15), topicId)
			.query('DELETE FROM council_seat_substitutes WHERE topic_id = @topic_id');
		return true;
	});
	if (!removed) {
		throw httpError(
			409,
			'Đề tài không còn thuộc hội đồng này (có thể vừa được bỏ gán hoặc chuyển sang hội đồng khác). Tải lại để xem tình trạng mới nhất.',
			{ code: 'TOPIC_NOT_IN_COUNCIL' },
		);
	}
	broadcast('update', { entity: 'topic' });
};

// Đặt buổi bảo vệ (sáng/chiều) cho một đề tài đã gán vào hội đồng.
// opts.tx: như assignTopics.
const setTopicSession = async (councilId, topicId, session, actorId, { tx = null } = {}) => {
	const write = (tx) =>
		tx
			.request()
			.input('actor_id', sql.VarChar(20), actorId)
			.input('council_id', sql.VarChar(15), councilId)
			.input('topic_id', sql.VarChar(15), topicId)
			.input('session', sql.VarChar(10), session || null).query(`
      UPDATE topics SET session = @session
      WHERE id = @topic_id AND council_id = @council_id
    `);
	const result = tx ? await write(tx) : await withActorTransaction(actorId, write);
	if (!result.rowsAffected[0]) {
		throw httpError(404, 'Đề tài không thuộc hội đồng này.');
	}
	if (!tx) broadcast('update', { entity: 'topic' });
};

// Đặt cùng một buổi bảo vệ cho nhiều đề tài bằng 1 câu UPDATE, trong transaction `tx` của
// người gọi. Chỉ dùng cho đề tài VỪA được assignTopics gán vào hội đồng trong cùng `tx` (đề
// tài nào không vào được thì assignTopics đã ném 409) ⇒ không có nhánh 404 như setTopicSession.
const setSessionsInTx = async (tx, councilId, topicIds, session) => {
	if (!topicIds.length) return;
	const req = tx
		.request()
		.input('council_id', sql.VarChar(15), councilId)
		.input('session', sql.VarChar(10), session || null);
	topicIds.forEach((id, i) => req.input(`id${i}`, sql.VarChar(15), id));
	await req.query(`
      UPDATE topics SET session = @session
      WHERE council_id = @council_id AND id IN (${topicIds.map((_, i) => `@id${i}`).join(',')})
    `);
};

// Ghế thay thế theo đề tài: với một đề tài cụ thể, thay người ngồi một ghế của
// hội đồng (thành viên gốc là tác giả, hoặc cần chuyên gia đúng ngành phản biện).
// opts.tx: như assignTopics.
const setSeatSubstitute = async (councilId, topicId, role, userId, actorId, { tx = null } = {}) => {
	const write = async (tx) => {
		const req = () =>
			tx
				.request()
				.input('actor_id', sql.VarChar(20), actorId)
				.input('topic_id', sql.VarChar(15), topicId)
				.input('role', sql.VarChar(15), role)
				.input('user_id', sql.VarChar(20), userId);
		const found = await req()
			.input('council_id', sql.VarChar(15), councilId)
			.query('SELECT 1 AS x FROM topics WHERE id = @topic_id AND council_id = @council_id');
		if (!found.recordset.length) return false;
		await assertSeatUser(tx, userId); // H047: chỉ tài khoản cá nhân đang hoạt động
		// Có ghế thay rồi thì sửa, chưa có thì thêm (cùng transaction).
		const upd = await req().query(`
        UPDATE council_seat_substitutes
        SET user_id = @user_id, created_by = @actor_id, updated_at = ${nowSql}, updated_by = @actor_id
        WHERE topic_id = @topic_id AND role = @role`);
		if (!upd.rowsAffected[0]) {
			await req().query(`
          INSERT INTO council_seat_substitutes (topic_id, role, user_id, created_by)
          VALUES (@topic_id, @role, @user_id, @actor_id)`);
		}
		return true;
	};
	const ok = tx ? await write(tx) : await withActorTransaction(actorId, write);
	if (!ok) {
		throw httpError(404, 'Đề tài không thuộc hội đồng này.');
	}
	if (!tx) broadcast('update', { entity: 'council' });
};

const removeSeatSubstitute = async (councilId, topicId, role, actorId) => {
	await withActorTransaction(actorId, (tx) =>
		tx
			.request()
			.input('actor_id', sql.VarChar(20), actorId)
			.input('council_id', sql.VarChar(15), councilId)
			.input('topic_id', sql.VarChar(15), topicId)
			.input('role', sql.VarChar(15), role).query(`
      DELETE FROM council_seat_substitutes
      WHERE topic_id = @topic_id AND role = @role
        AND topic_id IN (SELECT id FROM topics WHERE council_id = @council_id)
    `),
	);
	broadcast('update', { entity: 'council' });
};

module.exports = {
	getUnassignedTopics,
	getTopics,
	assignTopics,
	unassignTopic,
	setTopicSession,
	setSessionsInTx,
	setSeatSubstitute,
	removeSeatSubstitute,
};
