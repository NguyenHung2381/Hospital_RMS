const { getPool, sql, withActorTransaction } = require('../../config/db');
const { randomId } = require('../../utils/idGenerator');
const { broadcast } = require('../events/eventService');
const { badRequest } = require('../../utils/httpError');

const MAX_LEN = 255; // cột author_name / affiliation

const listAuthors = async (topicId) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('topic_id', sql.VarChar(15), topicId)
		.query(
			'SELECT * FROM topic_authors WHERE topic_id = @topic_id ORDER BY author_order ASC, created_at ASC',
		);
	return r.recordset;
};

// Xóa hết rồi chèn lại toàn bộ danh sách tác giả theo đúng thứ tự mảng gửi lên
// (mirror surveyService.setQuestions) — đơn giản
// hơn diff từng dòng, phù hợp vì số tác giả/bài báo nhỏ.
const setAuthors = async (topicId, authors, actorId) => {
	const list = (authors || []).filter((a) => a?.author_name);
	if (
		list.some((a) => [a.author_name, a.affiliation].some((v) => String(v ?? '').length > MAX_LEN))
	)
		throw badRequest(`Tên tác giả và đơn vị tối đa ${MAX_LEN} ký tự`);
	await withActorTransaction(actorId, async (tx) => {
		const req = () => tx.request().input('topic_id', sql.VarChar(15), topicId);
		// 2 người lưu cùng lúc: chờ nhau, không trộn 2 danh sách
		await req().query('SELECT id FROM topics WHERE id = @topic_id FOR UPDATE');
		await req().query('DELETE FROM topic_authors WHERE topic_id = @topic_id');
		for (const [order, a] of list.entries())
			await req()
				.input('author_name', sql.NVarChar(255), a.author_name)
				.input('affiliation', sql.NVarChar(255), a.affiliation || null)
				.input('author_order', sql.Int, order)
				.input('is_corresponding', sql.Bit, a.is_corresponding ? 1 : 0)
				.input('actor_id', sql.VarChar(20), actorId)
				.input('new_id', sql.VarChar(20), randomId('TG', 18)).query(`
        INSERT INTO topic_authors (id, topic_id, author_name, affiliation, author_order, is_corresponding, created_by)
        VALUES (@new_id, @topic_id, @author_name, @affiliation, @author_order, @is_corresponding, @actor_id);
      `);
	});
	broadcast('update', { entity: 'topic_author' });
	return listAuthors(topicId);
};

module.exports = { listAuthors, setAuthors };
