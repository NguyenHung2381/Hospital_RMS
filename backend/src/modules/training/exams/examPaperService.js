const {
	getPool,
	sql,
	withTransaction,
	jsonValues,
	newIdSql,
	nowSql,
} = require('../../../config/db');
const { randomId } = require('../../../utils/idGenerator');
const { broadcast } = require('../../events/eventService');
const { httpError } = require('../../../utils/httpError');
const { seededRandom } = require('./examGen');
const { pushPendingTheory } = require('./examGradingService');
const {
	POOLS,
	CODE_MODES,
	PAPER_QUESTION_TYPE,
	parseOptions,
	isRandom,
	bankOf,
	drawSet,
} = require('./examShared');

// ─── Đề thi ──────────────────────────────────────────────────────────────────
const paperSelect = `
  SELECT p.*, c.name AS course_name, s.title AS subject_name, tp.code AS program_code, tp.name AS program_name,
         (SELECT COUNT(*) FROM exam_paper_questions epq WHERE epq.paper_id = p.id AND COALESCE(epq.code_no, 1) = 1) AS question_count,
         (SELECT COUNT(*) FROM exam_attempts a WHERE a.paper_id = p.id) AS attempt_count,
         (SELECT STRING_AGG(g.lecturer_id, ',') FROM exam_paper_graders g WHERE g.paper_id = p.id) AS grader_ids,
         (SELECT STRING_AGG(l.full_name, ', ') FROM exam_paper_graders g JOIN lecturers l ON l.id = g.lecturer_id
          WHERE g.paper_id = p.id) AS grader_names
  FROM exam_papers p
  JOIN courses c ON c.id = p.course_id
  LEFT JOIN program_lessons s ON s.id = p.subject_id
  LEFT JOIN training_programs tp ON tp.id = p.program_id
`;

const withGraders = (row) => ({
	...row,
	grader_ids: row.grader_ids ? row.grader_ids.split(',') : [],
	weight: row.weight == null ? null : Number(row.weight),
});

const listPapers = async (courseId) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('course_id', sql.VarChar(20), courseId)
		.query(`${paperSelect} WHERE p.course_id = @course_id ORDER BY p.purpose, p.created_at DESC`);
	return r.recordset.map(withGraders);
};

// Câu hỏi trong đề — bản ĐẦY ĐỦ (có correct_option/points), chỉ dùng cho màn
// quản trị (tạo/sửa đề, xem lại). Bản cho học viên làm bài PHẢI qua
// startAttempt (ẩn correct_option). Đề nhiều mã: code_no = mã đề.
const listPaperQuestionsFull = async (paperId) => {
	const pool = await getPool();
	const r = await pool.request().input('paper_id', sql.VarChar(20), paperId).query(`
    SELECT epq.id AS link_id, epq.sort_order, epq.code_no, q.*
    FROM exam_paper_questions epq
    JOIN question_bank q ON q.id = epq.question_id
    WHERE epq.paper_id = @paper_id
    ORDER BY COALESCE(epq.code_no, 0), epq.sort_order ASC
  `);
	return r.recordset.map(parseOptions);
};

const getPaper = async (id) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('id', sql.VarChar(20), id)
		.query(`${paperSelect} WHERE p.id = @id`);
	const row = r.recordset[0];
	if (!row) return null;
	row.questions = await listPaperQuestionsFull(id);
	return withGraders(row);
};

// Người chấm của đề (GV). Danh sách rỗng = mặc định GV được phân công bài học của đề.
const setPaperGraders = async (paperId, lecturerIds, actorId) => {
	const ids = [...new Set((lecturerIds || []).filter(Boolean))];
	await withTransaction(async (tx) => {
		await new sql.Request(tx)
			.input('paper_id', sql.VarChar(20), paperId)
			.query('DELETE FROM exam_paper_graders WHERE paper_id = @paper_id');
		// 1 câu INSERT cho cả danh sách; id không có trong danh mục giảng viên thì bỏ qua
		if (ids.length)
			await new sql.Request(tx)
				.input('paper_id', sql.VarChar(20), paperId)
				.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids))
				.input('actor_id', sql.VarChar(20), actorId || null).query(`
          INSERT INTO exam_paper_graders (paper_id, lecturer_id, created_by)
          SELECT @paper_id, l.id, @actor_id
          FROM ${jsonValues('@ids', { type: 'VARCHAR(20)' })} j JOIN lecturers l ON l.id = j.value
        `);
	});
};

// 1 câu INSERT cho cả bộ (trước đây 1 round-trip / câu hỏi). sort_order = vị trí
// trong ids; id không có trong ngân hàng / sai loại câu thì bỏ qua. Ghi trong transaction tx.
const insertPaperQuestions = async (tx, paperId, ids, codeNo, actorId, onlyType = null) => {
	if (!ids.length) return;
	await tx
		.request()
		.input('paper_id', sql.VarChar(20), paperId)
		.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids))
		.input('only_type', sql.VarChar(20), onlyType)
		.input('code_no', sql.Int, codeNo)
		.input('actor_id', sql.VarChar(20), actorId || null).query(`
      INSERT INTO exam_paper_questions (id, paper_id, question_id, sort_order, code_no, created_by)
      SELECT ${newIdSql('EPQ', 17)}, @paper_id, q.id, j.idx, @code_no, @actor_id
      FROM ${jsonValues('@ids', { withIndex: true })} j
      JOIN question_bank q ON q.id = j.value
      WHERE @only_type IS NULL OR q.question_type = @only_type
    `);
};

// Xóa bộ câu cũ của đề trong transaction tx
const deletePaperQuestions = (tx, paperId) =>
	tx
		.request()
		.input('paper_id', sql.VarChar(20), paperId)
		.query('DELETE FROM exam_paper_questions WHERE paper_id = @paper_id');

// Đề chọn câu tay. Xóa bộ cũ + ghi bộ mới trong 1 transaction: lỗi giữa chừng thì đề giữ bộ cũ.
const setPaperQuestions = async (paperId, questionIds, actorId) => {
	const pool = await getPool();
	const paperType = (
		await pool
			.request()
			.input('id', sql.VarChar(20), paperId)
			.query('SELECT paper_type FROM exam_papers WHERE id = @id')
	).recordset[0]?.paper_type;
	const ids = [...new Set((questionIds || []).filter(Boolean))];
	await withTransaction(async (tx) => {
		await deletePaperQuestions(tx, paperId);
		await insertPaperQuestions(
			tx,
			paperId,
			ids,
			null,
			actorId,
			PAPER_QUESTION_TYPE[paperType] || null,
		);
	});
	broadcast('update', { entity: 'exam_paper' });
	return listPaperQuestionsFull(paperId);
};

// Đề chung (shuffled) / nhiều mã đề (codes): bốc sẵn khi lưu đề. Mỗi HV 1 đề (per_trainee):
// bốc lúc bắt đầu làm — ở đây chỉ kiểm tra ngân hàng đủ câu (và xóa bộ câu cũ).
// Bốc xong hết mới ghi: xóa bộ cũ + ghi bộ mới trong 1 transaction (lỗi ghi giữa chừng thì
// đề giữ bộ cũ). Ngân hàng không đủ câu ⇒ vẫn xóa bộ cũ rồi báo lỗi: updatePaper đã lưu cấu
// hình mới, bộ câu cũ không còn khớp ⇒ để đề trống (chặn thi) thay vì thi theo bộ cũ.
const generatePaperQuestions = async (paperId, actorId) => {
	const pool = await getPool();
	const paper = (
		await pool
			.request()
			.input('id', sql.VarChar(20), paperId)
			.query('SELECT * FROM exam_papers WHERE id = @id')
	).recordset[0];
	const bank = await bankOf(paper);
	const rand = seededRandom(`${paperId}:${Date.now()}`);
	/** @type {string[][]} bộ câu của từng mã đề (mã k = sets[k - 1]) */
	const sets = [];
	try {
		if (paper.code_mode === 'per_trainee') {
			drawSet(paper, bank, new Set(), rand);
		} else {
			const codes = paper.code_mode === 'codes' ? Math.max(1, paper.code_count || 2) : 1;
			const used = new Set();
			for (let k = 1; k <= codes; k++) {
				const ids = drawSet(paper, bank, used, rand); // các mã đề khác nhau nhiều nhất có thể
				ids.forEach((id) => used.add(id));
				sets.push(ids);
			}
		}
	} catch (err) {
		await withTransaction((tx) => deletePaperQuestions(tx, paperId));
		throw err;
	}
	await withTransaction(async (tx) => {
		await deletePaperQuestions(tx, paperId);
		for (const [i, ids] of sets.entries())
			await insertPaperQuestions(
				tx,
				paperId,
				ids,
				paper.code_mode === 'codes' ? i + 1 : null,
				actorId,
			);
	});
};

const GEN_FIELDS = [
	'program_id',
	'purpose',
	'paper_type',
	'gen_mc_count',
	'gen_essay_count',
	'code_mode',
	'code_count',
];

const normPaper = (data) => {
	const random = (Number(data.gen_mc_count) || 0) + (Number(data.gen_essay_count) || 0) > 0;
	if (random && !data.program_id)
		throw httpError(400, 'Đề ngẫu nhiên cần chọn lớp (chương trình) để lấy ngân hàng câu hỏi.');
	return {
		random,
		code_mode: random
			? CODE_MODES.includes(data.code_mode)
				? data.code_mode
				: 'per_trainee'
			: null,
	};
};

const createPaper = async (data, actorId) => {
	const { random, code_mode } = normPaper(data);
	const pool = await getPool();
	const newId = randomId('EP', 18);
	await pool
		.request()
		.input('course_id', sql.VarChar(20), data.course_id)
		.input('subject_id', sql.VarChar(20), data.subject_id || null)
		.input('title', sql.NVarChar(255), data.title)
		// Đề hỗn hợp TN + TL: paper_type NULL
		.input(
			'paper_type',
			sql.VarChar(20),
			data.paper_type === null ? null : data.paper_type || 'multiple_choice',
		)
		.input('duration_minutes', sql.Int, data.duration_minutes || 45)
		.input('status', sql.VarChar(20), data.status || 'draft')
		.input('exam_part', sql.VarChar(10), data.exam_part || 'theory')
		.input('blind_grading', sql.Bit, data.blind_grading ? 1 : 0)
		.input('purpose', sql.VarChar(10), POOLS.includes(data.purpose) ? data.purpose : 'final')
		.input('program_id', sql.VarChar(20), data.program_id || null)
		.input('gen_mc_count', sql.Int, random ? Number(data.gen_mc_count) || 0 : null)
		.input('gen_essay_count', sql.Int, random ? Number(data.gen_essay_count) || 0 : null)
		.input('code_mode', sql.VarChar(12), code_mode)
		.input(
			'code_count',
			sql.Int,
			code_mode === 'codes' ? Math.max(2, Number(data.code_count) || 2) : null,
		)
		.input(
			'weight',
			sql.Decimal(5, 2),
			data.weight === '' || data.weight == null ? null : Number(data.weight),
		)
		.input('actor_id', sql.VarChar(20), actorId)
		.input('new_id', sql.VarChar(20), newId).query(`
      INSERT INTO exam_papers (id, course_id, subject_id, title, paper_type, duration_minutes, status, exam_part, blind_grading,
                               purpose, program_id, gen_mc_count, gen_essay_count, code_mode, code_count, weight, created_by)
      VALUES (@new_id, @course_id, @subject_id, @title, @paper_type, @duration_minutes, @status, @exam_part, @blind_grading,
              @purpose, @program_id, @gen_mc_count, @gen_essay_count, @code_mode, @code_count, @weight, @actor_id);
    `);
	const id = newId;
	try {
		if (random) await generatePaperQuestions(id, actorId);
		else if (Array.isArray(data.question_ids) && data.question_ids.length)
			await setPaperQuestions(id, data.question_ids, actorId);
	} catch (err) {
		// Ngân hàng không đủ câu ⇒ không để lại đề rỗng
		await pool
			.request()
			.input('id', sql.VarChar(20), id)
			.query('DELETE FROM exam_papers WHERE id = @id');
		throw err;
	}
	if (Array.isArray(data.grader_ids)) await setPaperGraders(id, data.grader_ids, actorId);
	broadcast('update', { entity: 'exam_paper' });
	return getPaper(id);
};

// data.regenerate = true ⇒ bốc lại câu (đề chung / nhiều mã), chỉ khi chưa ai làm bài.
const updatePaper = async (id, data, actorId) => {
	const current = await getPaper(id);
	if (!current) return null;
	const merged = { ...current, ...data };
	const { random, code_mode } = normPaper(merged);
	const genChanged =
		GEN_FIELDS.some(
			(f) => data[f] !== undefined && String(data[f] ?? '') !== String(current[f] ?? ''),
		) ||
		(random && !!data.regenerate);
	if (genChanged && current.attempt_count > 0)
		throw httpError(
			409,
			'Đề đã có bài làm — không đổi cách ra đề / bốc lại câu được. Hãy tạo đề mới.',
		);

	const pool = await getPool();
	const sets = [`updated_at = ${nowSql}`, 'updated_by = @actor_id'];
	const req = pool
		.request()
		.input('id', sql.VarChar(20), id)
		.input('actor_id', sql.VarChar(20), actorId);
	const fields = {
		subject_id: sql.VarChar(20),
		title: sql.NVarChar(255),
		duration_minutes: sql.Int,
		status: sql.VarChar(20),
		paper_type: sql.VarChar(20),
		exam_part: sql.VarChar(10),
		purpose: sql.VarChar(10),
		program_id: sql.VarChar(20),
		weight: sql.Decimal(5, 2),
	};
	for (const [f, type] of Object.entries(fields)) {
		if (data[f] === undefined) continue;
		sets.push(`${f} = @${f}`);
		req.input(f, type, data[f] === '' ? null : data[f]);
	}
	if (data.blind_grading !== undefined) {
		sets.push('blind_grading = @blind_grading');
		req.input('blind_grading', sql.Bit, data.blind_grading ? 1 : 0);
	}
	sets.push(
		'gen_mc_count = @gen_mc_count',
		'gen_essay_count = @gen_essay_count',
		'code_mode = @code_mode',
		'code_count = @code_count',
	);
	req
		.input('gen_mc_count', sql.Int, random ? Number(merged.gen_mc_count) || 0 : null)
		.input('gen_essay_count', sql.Int, random ? Number(merged.gen_essay_count) || 0 : null)
		.input('code_mode', sql.VarChar(12), code_mode)
		.input(
			'code_count',
			sql.Int,
			code_mode === 'codes' ? Math.max(2, Number(merged.code_count) || 2) : null,
		);
	await req.query(`UPDATE exam_papers SET ${sets.join(', ')} WHERE id = @id`);

	if (random) {
		if (genChanged || !isRandom(current)) await generatePaperQuestions(id, actorId);
	} else if (isRandom(current)) {
		// Chuyển từ ngẫu nhiên sang chọn tay
		await setPaperQuestions(id, Array.isArray(data.question_ids) ? data.question_ids : [], actorId);
	} else {
		// Đổi loại đề mà không gửi danh sách câu → lọc lại câu hiện có theo loại mới
		const questionIds = Array.isArray(data.question_ids)
			? data.question_ids
			: data.paper_type !== undefined
				? (current.questions ?? []).map((q) => q.id)
				: null;
		if (questionIds) await setPaperQuestions(id, questionIds, actorId);
	}
	if (Array.isArray(data.grader_ids)) await setPaperGraders(id, data.grader_ids, actorId);
	broadcast('update', { entity: 'exam_paper' });
	await pushPendingTheory(current.course_id, actorId);
	return getPaper(id);
};

const removePaper = async (id, actorId) => {
	const courseId = await withTransaction(async (tx) => {
		const req = () => tx.request().input('id', sql.VarChar(20), id);
		// Khoá đề trước khi đếm: học viên bấm "Làm bài" cùng lúc phải chờ, không bị xoá theo (FK cascade)
		const paper = await req().query('SELECT course_id FROM exam_papers WHERE id = @id FOR UPDATE');
		const used = await req().query(
			'SELECT 1 AS used WHERE EXISTS (SELECT 1 FROM exam_attempts WHERE paper_id = @id)',
		);
		if (used.recordset.length)
			throw httpError(409, 'Đề đã có bài làm, không xóa được. Hãy chuyển đề sang "Đã đóng".');
		await req().query('DELETE FROM exam_papers WHERE id = @id');
		return paper.recordset[0]?.course_id;
	});
	broadcast('update', { entity: 'exam_paper' });
	if (courseId) await pushPendingTheory(courseId, actorId);
};

module.exports = {
	listPapers,
	getPaper,
	setPaperQuestions,
	createPaper,
	updatePaper,
	removePaper,
};
