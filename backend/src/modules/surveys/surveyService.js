const {
	getPool,
	sql,
	queryAll,
	nowSql,
	ilike,
	withActorTransaction,
	actorRequest,
} = require('../../config/db');
const { groupBy } = require('../../utils/groupBy');
const { randomId } = require('../../utils/idGenerator');
const { isUniqueViolation } = require('../../utils/dbErrors');
const { parseJsonArray } = require('../../utils/sqlFilters');
const { broadcast } = require('../events/eventService');
const { paging } = require('../../utils/paging');
const { httpError } = require('../../utils/httpError');
const { addSets } = require('../../utils/sqlUpdate');

const QUESTION_TYPES = ['single_choice', 'multi_choice', 'text'];

const surveySelect = `
  SELECT s.*, r.name AS target_role_name,
         (SELECT COUNT(*) FROM survey_questions q WHERE q.survey_id = s.id) AS question_count,
         (SELECT COUNT(*) FROM survey_responses sr WHERE sr.survey_id = s.id) AS response_count
  FROM surveys s
  LEFT JOIN roles r ON r.id = s.target_role
`;

// INSERT nhiều dòng: mỗi lô INSERT_BATCH dòng 1 câu (cùng transaction `tx`) — PG giới hạn số
// tham số mỗi câu. bind(req, row, i) gắn tham số của dòng thứ i (hậu tố i) và trả bộ VALUES.
const INSERT_BATCH = 1000;
const insertRows = async (tx, insertHead, rows, bind) => {
	for (let start = 0; start < rows.length; start += INSERT_BATCH) {
		const req = tx.request();
		const values = rows.slice(start, start + INSERT_BATCH).map((row, i) => bind(req, row, i));
		await req.query(`${insertHead} VALUES ${values.join(', ')}`);
	}
};

const parseOptions = (row) =>
	row.options === undefined ? row : { ...row, options: parseJsonArray(row.options) };

// ─── Quản trị (admin) ────────────────────────────────────────────────────────
const getAll = async ({ page = 1, limit = 20, search = undefined, status = undefined } = {}) => {
	const pool = await getPool();
	const pg = paging(page, limit, 100);
	const where = ['1=1'];
	const req = pool.request().input('offset', sql.Int, pg.offset).input('limit', sql.Int, pg.limit);

	if (search) {
		where.push(`(${ilike('s.title', '@search')} OR ${ilike('s.description', '@search')})`);
		req.input('search', sql.NVarChar, `%${search}%`);
	}
	if (status) {
		where.push('s.status = @status');
		req.input('status', sql.VarChar(20), status);
	}
	const whereSql = `WHERE ${where.join(' AND ')}`;

	const sets = await queryAll(req, [
		`
    ${surveySelect} ${whereSql} ORDER BY s.created_at DESC
    ${pg.fetchClause}
		`,
		`
    SELECT COUNT(*) AS total FROM surveys s ${whereSql}
		`,
	]);
	return {
		data: sets[0],
		pagination: { page: pg.page, limit: pg.limit, total: sets[1][0].total },
	};
};

const listQuestions = async (surveyId) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('survey_id', sql.VarChar(20), surveyId)
		.query(
			'SELECT * FROM survey_questions WHERE survey_id = @survey_id ORDER BY sort_order ASC, created_at ASC',
		);
	return r.recordset.map(parseOptions);
};

const getById = async (id) => {
	const pool = await getPool();
	const result = await pool
		.request()
		.input('id', sql.VarChar(20), id)
		.query(`${surveySelect} WHERE s.id = @id`);
	const row = result.recordset[0];
	if (!row) return null;
	row.questions = await listQuestions(id);
	return row;
};

// Câu hỏi hợp lệ theo đúng thứ tự sẽ ghi (bỏ câu thiếu nội dung / sai loại);
// options là chuỗi JSON như cột lưu (câu tự luận: null).
const normalizeQuestions = (questions) =>
	(questions || [])
		.filter((q) => q && q.question_text && QUESTION_TYPES.includes(q.question_type))
		.map((q) => ({
			question_text: q.question_text,
			question_type: q.question_type,
			options:
				q.question_type === 'text' ? null : JSON.stringify((q.options || []).filter(Boolean)),
		}));

const sameQuestions = (a, b) =>
	a.length === b.length &&
	a.every(
		(q, i) =>
			q.question_text === b[i].question_text &&
			q.question_type === b[i].question_type &&
			(q.options ?? '[]') === (b[i].options ?? '[]'),
	);

// Ghi lại toàn bộ câu hỏi trong transaction `tx` (đã gắn người thao tác). Bộ câu hỏi
// không đổi ⇒ không ghi gì (form sửa luôn gửi kèm câu hỏi, kể cả khi chỉ đổi tiêu đề /
// trạng thái). Đã có phản hồi mà đổi câu hỏi ⇒ 409: survey_answers tham chiếu câu hỏi
// (fk_survans_question, không cascade) nên DELETE sẽ lỗi.
const writeQuestions = async (tx, surveyId, questions, actorId) => {
	const wanted = normalizeQuestions(questions);
	// Câu chọn đáp án mà không đủ lựa chọn thì người trả lời không chọn được gì
	const bad = wanted.findIndex(
		(q) => q.question_type !== 'text' && JSON.parse(q.options).length < 2,
	);
	if (bad !== -1)
		throw httpError(
			400,
			`Câu hỏi ${bad + 1} ("${wanted[bad].question_text}") cần ít nhất 2 lựa chọn.`,
		);
	const cur = await tx
		.request()
		.input('survey_id', sql.VarChar(20), surveyId)
		.query(
			'SELECT question_text, question_type, options FROM survey_questions WHERE survey_id = @survey_id ORDER BY sort_order ASC, created_at ASC',
		);
	const existing = cur.recordset.map((q) => ({
		...q,
		options: q.question_type === 'text' ? null : JSON.stringify(parseJsonArray(q.options)),
	}));
	if (sameQuestions(wanted, existing)) return;
	const answered = await tx
		.request()
		.input('survey_id', sql.VarChar(20), surveyId)
		.query('SELECT COUNT(*) AS n FROM survey_responses WHERE survey_id = @survey_id');
	if (Number(answered.recordset[0]?.n) > 0) {
		throw httpError(
			409,
			'Khảo sát đã có người trả lời nên không sửa được câu hỏi. Hãy tạo khảo sát mới nếu cần đổi câu hỏi.',
		);
	}
	await tx
		.request()
		.input('survey_id', sql.VarChar(20), surveyId)
		.query('DELETE FROM survey_questions WHERE survey_id = @survey_id');
	await insertRows(
		tx,
		'INSERT INTO survey_questions (id, survey_id, question_text, question_type, options, sort_order, created_by)',
		[...wanted.entries()],
		(req, [order, q], i) => {
			req
				.input('survey_id', sql.VarChar(20), surveyId)
				.input('actor_id', sql.VarChar(20), actorId || null)
				.input(`question_text${i}`, sql.NVarChar(500), q.question_text)
				.input(`question_type${i}`, sql.VarChar(20), q.question_type)
				.input(`options${i}`, sql.NVarChar(sql.MAX), q.options)
				.input(`sort_order${i}`, sql.Int, order)
				.input(`new_id${i}`, sql.VarChar(20), randomId('CH', 18));
			return `(@new_id${i}, @survey_id, @question_text${i}, @question_type${i}, @options${i}, @sort_order${i}, @actor_id)`;
		},
	);
};

const setQuestions = async (surveyId, questions, actorId) => {
	await withActorTransaction(actorId, (tx) => writeQuestions(tx, surveyId, questions, actorId));
	broadcast('update', { entity: 'survey' });
	return listQuestions(surveyId);
};

const create = async (data, actorId) => {
	const newId = randomId('KS', 18);
	// Khảo sát + câu hỏi trong 1 transaction có người thao tác
	await withActorTransaction(actorId, async (tx) => {
		await tx
			.request()
			.input('actor_id', sql.VarChar(20), actorId)
			.input('title', sql.NVarChar(255), data.title)
			.input('description', sql.NVarChar(sql.MAX), data.description || null)
			.input('status', sql.VarChar(20), data.status || 'draft')
			.input('target_role', sql.VarChar(20), data.target_role || null)
			.input('new_id', sql.VarChar(20), newId).query(`
        INSERT INTO surveys (id, title, description, status, target_role, created_by)
        VALUES (@new_id, @title, @description, @status, @target_role, @actor_id);
      `);
		if (Array.isArray(data.questions) && data.questions.length)
			await writeQuestions(tx, newId, data.questions, actorId);
	});
	broadcast('update', { entity: 'survey' });
	return getById(newId);
};

const update = async (id, data, actorId) => {
	// Thông tin + câu hỏi trong 1 transaction: 409 ở câu hỏi không để lại nửa thay đổi
	await withActorTransaction(actorId, async (tx) => {
		const sets = [`updated_at = ${nowSql}`, 'updated_by = @actor_id'];
		const req = tx
			.request()
			.input('id', sql.VarChar(20), id)
			.input('actor_id', sql.VarChar(20), actorId);
		addSets(req, sets, data, {
			title: sql.NVarChar(255),
			description: [sql.NVarChar(sql.MAX), { orNull: true }],
			status: sql.VarChar(20),
			target_role: [sql.VarChar(20), { orNull: true }],
		});
		if (sets.length > 2) await req.query(`UPDATE surveys SET ${sets.join(', ')} WHERE id = @id`);
		if (Array.isArray(data.questions)) await writeQuestions(tx, id, data.questions, actorId);
	});
	broadcast('update', { entity: 'survey' });
	return getById(id);
};

const remove = async (id, actorId) => {
	await actorRequest(actorId)
		.input('id', sql.VarChar(20), id)
		.query('DELETE FROM surveys WHERE id = @id');
	broadcast('update', { entity: 'survey' });
};

// Kết quả tổng hợp: câu chọn 1/nhiều -> đếm theo từng lựa chọn; câu tự luận ->
// danh sách câu trả lời thô (không có "đếm" ý nghĩa cho văn bản tự do).
const getResults = async (surveyId) => {
	const survey = await getById(surveyId);
	if (!survey) return null;
	const pool = await getPool();
	const answersRes = await pool.request().input('survey_id', sql.VarChar(20), surveyId).query(`
    SELECT a.question_id, a.answer_text, a.answer_options
    FROM survey_answers a
    JOIN survey_responses r ON r.id = a.response_id
    WHERE r.survey_id = @survey_id
  `);
	const answersByQuestion = groupBy(answersRes.recordset, (a) => a.question_id);

	const questions = survey.questions.map((q) => {
		const qAnswers = answersByQuestion.get(q.id) ?? [];
		if (q.question_type === 'text') {
			return {
				...q,
				texts: qAnswers.map((a) => a.answer_text).filter(Boolean),
			};
		}
		const counts = {};
		(q.options || []).forEach((opt) => {
			counts[opt] = 0;
		});
		qAnswers.forEach((a) => {
			parseJsonArray(a.answer_options).forEach((opt) => {
				counts[opt] = (counts[opt] || 0) + 1;
			});
		});
		return {
			...q,
			counts: Object.entries(counts).map(([option, count]) => ({ option, count })),
		};
	});

	return { ...survey, questions };
};

// ─── Người dùng nộp khảo sát ─────────────────────────────────────────────────
// Khảo sát đang mở, dành cho vai trò của actor (hoặc mở cho tất cả nếu
// target_role NULL), VÀ actor chưa từng nộp — UNIQUE(survey_id, respondent)
// nên chỉ cần LEFT JOIN loại bỏ những gì đã có response.
const listActiveForUser = async (actor) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('role_id', sql.VarChar(20), actor.role_id || null)
		.input('user_id', sql.VarChar(20), actor.id).query(`
      SELECT s.id, s.title, s.description, s.created_at
      FROM surveys s
      WHERE s.status = 'active'
        AND (s.target_role IS NULL OR s.target_role = @role_id)
        AND NOT EXISTS (
          SELECT 1 FROM survey_responses sr WHERE sr.survey_id = s.id AND sr.respondent_user_id = @user_id
        )
      ORDER BY s.created_at DESC
    `);
	return r.recordset;
};

const getForRespond = async (id, actor) => {
	const pool = await getPool();
	const survey = await pool.request().input('id', sql.VarChar(20), id).query(`
    SELECT id, title, description, status, target_role FROM surveys WHERE id = @id
  `);
	const row = survey.recordset[0];
	if (!row) return null;
	if (row.status !== 'active') {
		throw httpError(403, 'Khảo sát này hiện không mở nhận phản hồi.');
	}
	if (row.target_role && row.target_role !== actor.role_id) {
		throw httpError(403, 'Khảo sát này không dành cho vai trò của bạn.');
	}
	const existing = await pool
		.request()
		.input('survey_id', sql.VarChar(20), id)
		.input('user_id', sql.VarChar(20), actor.id)
		.query(
			'SELECT id FROM survey_responses WHERE survey_id = @survey_id AND respondent_user_id = @user_id',
		);
	if (existing.recordset[0]) {
		throw httpError(409, 'Bạn đã nộp khảo sát này rồi.');
	}
	row.questions = await listQuestions(id);
	return row;
};

// Lựa chọn hợp lệ của 1 câu chọn: chỉ giữ giá trị có trong question.options (bỏ
// trùng, giữ thứ tự gửi); câu chọn 1 giữ tối đa 1 lựa chọn. Không còn gì ⇒ null.
const pickOptions = (question, picked) => {
	if (!Array.isArray(picked)) return null;
	const allowed = new Set(question.options || []);
	const out = [...new Set(picked.filter((o) => allowed.has(o)))];
	const kept = question.question_type === 'single_choice' ? out.slice(0, 1) : out;
	return kept.length ? JSON.stringify(kept) : null;
};

const submitResponse = async (surveyId, answers, actor) => {
	// Validate lại toàn bộ điều kiện (trạng thái/vai trò/đã nộp chưa) ngay
	// trước khi ghi — tránh race giữa lúc mở form và lúc bấm nộp.
	const survey = await getForRespond(surveyId, actor);
	if (!survey) throw httpError(404, 'Không tìm thấy khảo sát.');
	// Câu trả lời phải ứng với ĐÚNG bộ câu hỏi hiện tại. Quản trị sửa câu hỏi (mã câu hỏi cấp
	// mới) khi người dùng đang mở form thì câu trả lời mang mã cũ — không được ghi thành
	// câu trả lời trống rồi đánh dấu "đã nộp" (UNIQUE sẽ chặn nộp lại).
	const currentIds = new Set(survey.questions.map((q) => q.id));
	if ((answers || []).some((a) => a && a.question_id && !currentIds.has(a.question_id))) {
		throw httpError(
			409,
			'Câu hỏi của khảo sát vừa được cập nhật. Vui lòng tải lại khảo sát và trả lời theo câu hỏi mới.',
		);
	}
	// Phiếu trống hoàn toàn không có giá trị thống kê mà lại khóa luôn việc nộp lại (UNIQUE).
	// Xét dữ liệu gửi lên (lựa chọn lạ vẫn tính là đã trả lời — pickOptions lọc lúc ghi).
	const answered = survey.questions.some((q) => {
		const ans = (answers || []).find((a) => a && a.question_id === q.id);
		return q.question_type === 'text'
			? !!String(ans?.answer_text ?? '').trim()
			: Array.isArray(ans?.answer_options) && ans.answer_options.length > 0;
	});
	if (survey.questions.length && !answered)
		throw httpError(400, 'Vui lòng trả lời ít nhất một câu hỏi trước khi nộp.');
	const responseId = randomId('PH', 18);
	// Phản hồi + mọi câu trả lời trong 1 transaction có người thao tác: lỗi giữa
	// chừng không để lại phản hồi thiếu câu trả lời (UNIQUE sẽ chặn nộp lại).
	await withActorTransaction(actor.id, async (tx) => {
		await tx
			.request()
			.input('survey_id', sql.VarChar(20), surveyId)
			.input('user_id', sql.VarChar(20), actor.id)
			.input('new_id', sql.VarChar(20), responseId)
			.query(
				`
      INSERT INTO survey_responses (id, survey_id, respondent_user_id, created_by)
      VALUES (@new_id, @survey_id, @user_id, @user_id);
    `,
			)
			.catch((err) => {
				if (isUniqueViolation(err)) {
					throw httpError(409, 'Bạn đã nộp khảo sát này rồi.');
				}
				throw err;
			});

		// Mỗi câu hỏi của khảo sát 1 dòng trả lời (câu bỏ trống vẫn có dòng)
		await insertRows(
			tx,
			'INSERT INTO survey_answers (id, response_id, question_id, answer_text, answer_options)',
			survey.questions,
			(req, question, i) => {
				const ans = (answers || []).find((a) => a.question_id === question.id);
				const isText = question.question_type === 'text';
				req
					.input('response_id', sql.VarChar(20), responseId)
					.input(`question_id${i}`, sql.VarChar(20), question.id)
					.input(`answer_text${i}`, sql.NVarChar(sql.MAX), isText ? ans?.answer_text || null : null)
					.input(
						`answer_options${i}`,
						sql.NVarChar(sql.MAX),
						isText ? null : pickOptions(question, ans?.answer_options),
					)
					.input(`new_id${i}`, sql.VarChar(20), randomId('DA', 18));
				return `(@new_id${i}, @response_id, @question_id${i}, @answer_text${i}, @answer_options${i})`;
			},
		);
	});
	broadcast('update', { entity: 'survey' });
	return { response_id: responseId };
};

module.exports = {
	getAll,
	getById,
	create,
	update,
	remove,
	setQuestions,
	getResults,
	listActiveForUser,
	getForRespond,
	submitResponse,
};
