/**
 * programDossierService.js — hồ sơ chương trình đào tạo, bồi dưỡng ngắn hạn theo Phụ lục III
 * Thông tư 32/2023/TT-BYT (Điều 4 khoản 1 điểm a, d, g):
 *   1. xác định nhu cầu (khảo sát) → 2. tổ soạn thảo + nội dung chương trình, tài liệu →
 *   3. hội đồng thẩm định (≥ 5 thành viên: chủ tịch, 2 ủy viên phản biện, thư ký, ủy viên; độc
 *   lập với tổ soạn thảo) → 4. quyết định ban hành → 5. công khai chương trình + tài liệu.
 * Chương trình của cơ sở khác (source_type 'external'): không thẩm định lại, cần văn bản đồng ý
 * cho sử dụng (điểm g) + quyết định áp dụng.
 *
 * Trạng thái: draft → appraising → issued ⇄ suspended (appraising → draft khi trả lại).
 * Ràng buộc chk_tp_issued_decision ở CSDL giữ: đã ban hành ⇒ có số + ngày quyết định (và văn
 * bản đồng ý nếu là chương trình cơ sở khác).
 */
const { getPool, sql, withTransaction, nowSql } = require('../../../config/db');
const { httpError } = require('../../../utils/httpError');
const { broadcast } = require('../../events/eventService');
const { norm } = require('../../../utils/vietnameseText');
const trainingFileService = require('../trainingFileService');

const STATUSES = ['draft', 'appraising', 'issued', 'suspended'];
const STATUS_LABEL = {
	draft: 'Đang xây dựng',
	appraising: 'Đang thẩm định',
	issued: 'Đã ban hành',
	suspended: 'Tạm ngừng áp dụng',
};
const COMMITTEES = ['drafting', 'appraisal'];
const ROLES = {
	drafting: ['head', 'deputy', 'member'],
	appraisal: ['chair', 'reviewer', 'secretary', 'member'],
};
// Tệp hồ sơ: loại ⇒ cột lưu mã tệp
const FILE_KINDS = {
	consent: 'consent_file_id',
	appraisal_minutes: 'appraisal_minutes_file_id',
	issue_decision: 'issue_decision_file_id',
};

const DOSSIER_FIELDS = {
	version: sql.NVarChar(30),
	objectives: sql.NVarChar(sql.MAX),
	assessment_method: sql.NVarChar(sql.MAX),
	completion_criteria: sql.NVarChar(sql.MAX),
	lecturer_requirements: sql.NVarChar(sql.MAX),
	lecturer_min_degree: sql.NVarChar(50),
	source_type: sql.VarChar(10),
	source_org: sql.NVarChar(255),
	consent_doc_no: sql.NVarChar(100),
	consent_date: sql.Date,
	appraisal_date: sql.Date,
	appraisal_conclusion: sql.NVarChar(500),
	appraisal_passed: sql.Bit,
	issue_decision_no: sql.NVarChar(100),
	issue_decision_date: sql.Date,
	needs_survey_id: sql.VarChar(20),
	needs_summary: sql.NVarChar(sql.MAX),
};

const blank = (v) => v === undefined || v === null || String(v).trim() === '';
const personKey = (m) => (m.user_id ? `u:${m.user_id}` : `n:${norm(String(m.full_name || ''))}`);

/**
 * Lỗi thành phần tổ soạn thảo / hội đồng thẩm định (Phụ lục III, phần III bước 2 và 4).
 * @param {{ committee: string, role: string, user_id?: string|null, full_name: string }[]} members
 * @returns {{ drafting: string[], appraisal: string[] }}
 */
const committeeIssues = (members) => {
	const of = (c) => members.filter((m) => m.committee === c);
	const drafting = of('drafting');
	const appraisal = of('appraisal');
	const out = { drafting: [], appraisal: [] };
	if (!drafting.length) out.drafting.push('Chưa có thành viên tổ soạn thảo.');
	else if (!drafting.some((m) => m.role === 'head'))
		out.drafting.push('Tổ soạn thảo chưa có trưởng ban / tổ trưởng.');
	const count = (r) => appraisal.filter((m) => m.role === r).length;
	if (appraisal.length < 5)
		out.appraisal.push(
			`Hội đồng thẩm định cần ít nhất 5 thành viên (hiện có ${appraisal.length}).`,
		);
	if (count('chair') !== 1) out.appraisal.push('Hội đồng cần đúng 1 chủ tịch.');
	if (count('reviewer') < 2) out.appraisal.push('Hội đồng cần ít nhất 2 ủy viên phản biện.');
	if (count('secretary') < 1) out.appraisal.push('Hội đồng cần 1 ủy viên thư ký.');
	const draftKeys = new Set(drafting.map(personKey));
	const overlap = appraisal.filter((m) => draftKeys.has(personKey(m)));
	if (overlap.length)
		out.appraisal.push(
			`Thành viên hội đồng phải độc lập với tổ soạn thảo: ${overlap.map((m) => m.full_name).join(', ')}.`,
		);
	return out;
};

/**
 * Danh mục kiểm tra hồ sơ theo các bước Phụ lục III — giao diện hiện từng dòng đạt / thiếu.
 * @param {Record<string, any>} p  dòng training_programs
 * @param {any[]} members
 * @param {number} docCount  số tài liệu của chương trình
 */
const checklist = (p, members, docCount) => {
	const issues = committeeIssues(members);
	const external = p.source_type === 'external';
	const items = [
		{
			key: 'needs',
			label: 'Xác định nhu cầu đào tạo',
			ok: !!p.needs_survey_id || !blank(p.needs_summary),
			hint: 'Gắn phiếu khảo sát nhu cầu hoặc ghi tóm tắt kết quả khảo sát.',
		},
		{
			key: 'content',
			label: 'Nội dung chương trình (Phụ lục III phần II)',
			ok:
				!blank(p.objectives) &&
				Number(p.theory_hours || 0) + Number(p.practice_hours || 0) > 0 &&
				!blank(p.lecturer_requirements) &&
				!blank(p.assessment_method) &&
				!blank(p.completion_criteria) &&
				!blank(p.target_audience),
			hint: 'Đối tượng, mục tiêu, số tiết LT/TH, yêu cầu giảng viên, phương pháp đánh giá, điều kiện hoàn thành.',
		},
		{
			key: 'documents',
			label: 'Tài liệu dạy - học',
			ok: docCount > 0,
			hint: 'Tải tài liệu ở tab Tài liệu của chương trình.',
		},
	];
	if (external) {
		items.push({
			key: 'consent',
			label: 'Văn bản đồng ý cho sử dụng chương trình (điểm g khoản 1 Điều 4)',
			ok:
				!blank(p.source_org) && !blank(p.consent_doc_no) && !!p.consent_date && !!p.consent_file_id,
			hint: 'Tên cơ sở ban hành, số / ngày văn bản và bản scan.',
		});
	} else {
		items.push(
			{
				key: 'drafting',
				label: 'Tổ soạn thảo',
				ok: !issues.drafting.length,
				hint: issues.drafting.join(' ') || 'Đã đủ.',
			},
			{
				key: 'appraisal_committee',
				label: 'Hội đồng thẩm định',
				ok: !issues.appraisal.length,
				hint: issues.appraisal.join(' ') || 'Đã đủ.',
			},
			{
				key: 'appraisal',
				label: 'Biên bản thẩm định, kết luận đạt',
				ok: !!p.appraisal_date && p.appraisal_passed === true && !!p.appraisal_minutes_file_id,
				hint: 'Ngày họp, kết luận "Đạt" và bản scan biên bản.',
			},
		);
	}
	items.push(
		{
			key: 'decision',
			label: external
				? 'Quyết định áp dụng chương trình'
				: 'Quyết định ban hành chương trình và tài liệu',
			ok: !blank(p.issue_decision_no) && !!p.issue_decision_date && !!p.issue_decision_file_id,
			hint: 'Số, ngày quyết định và bản scan.',
		},
		{
			key: 'published',
			label: 'Công khai chương trình và tài liệu (điểm d khoản 1 Điều 4)',
			ok: !!p.published_at,
			hint: 'Bấm "Công khai" sau khi ban hành — chương trình hiện trên trang công khai.',
		},
	);
	return items;
};

const loadProgram = async (runner, id, lock = false) => {
	const r = await runner
		.request()
		.input('id', sql.VarChar(20), id)
		.query(`SELECT * FROM training_programs WHERE id = @id${lock ? ' FOR UPDATE' : ''}`);
	if (!r.recordset[0]) throw httpError(404, 'Không tìm thấy chương trình đào tạo.');
	return r.recordset[0];
};

const loadMembers = async (runner, id) => {
	const r = await runner.request().input('id', sql.VarChar(20), id).query(`
    SELECT m.id, m.committee, m.role, m.user_id, m.full_name, m.position, m.qualification,
           m.review_file_id, m.display_order, f.file_name AS review_file_name, f.file_url AS review_file_url
    FROM program_committee_members m
    LEFT JOIN training_files f ON f.id = m.review_file_id AND f.is_deleted = 'false'
    WHERE m.program_id = @id
    ORDER BY m.committee, m.display_order, m.id`);
	return r.recordset;
};

const docCountOf = async (runner, id) => {
	const r = await runner
		.request()
		.input('id', sql.VarChar(20), id)
		.query('SELECT COUNT(*) AS n FROM program_documents WHERE program_id = @id');
	return Number(r.recordset[0]?.n || 0);
};

// Tài liệu của chương trình kèm cờ đăng trang công khai
const documentsOf = async (runner, id) => {
	const r = await runner
		.request()
		.input('id', sql.VarChar(20), id)
		.query(
			'SELECT id, title, public_web FROM program_documents WHERE program_id = @id ORDER BY title, id',
		);
	return r.recordset.map((d) => ({
		id: d.id,
		title: d.title,
		public_web: d.public_web === true || d.public_web === 'true',
	}));
};

const fileInfo = async (fileId) => {
	if (!fileId) return null;
	const f = await trainingFileService.getById(fileId);
	return f && f.is_deleted !== true && f.is_deleted !== 'true'
		? { id: f.id, file_name: f.file_name, file_url: f.file_url }
		: null;
};

const getDossier = async (programId) => {
	const pool = await getPool();
	const p = await loadProgram(pool, programId);
	const [members, documents, survey] = await Promise.all([
		loadMembers(pool, programId),
		documentsOf(pool, programId),
		p.needs_survey_id
			? pool
					.request()
					.input('id', sql.VarChar(20), p.needs_survey_id)
					.query('SELECT id, title, status FROM surveys WHERE id = @id')
					.then((r) => r.recordset[0] ?? null)
			: null,
	]);
	const files = {};
	for (const [kind, col] of Object.entries(FILE_KINDS)) files[kind] = await fileInfo(p[col]);
	const pick = Object.fromEntries(Object.keys(DOSSIER_FIELDS).map((k) => [k, p[k] ?? null]));
	return {
		program_id: p.id,
		program_name: p.name,
		dossier_status: p.dossier_status,
		status_label: STATUS_LABEL[p.dossier_status] ?? p.dossier_status,
		published_at: p.published_at,
		...pick,
		needs_survey: survey,
		files,
		members,
		documents,
		doc_count: documents.length,
		checklist: checklist(p, members, documents.length),
	};
};

/** Cập nhật các trường hồ sơ (gửi trường nào ghi trường đó). */
const updateDossier = async (programId, data, actorId) => {
	const pool = await getPool();
	await loadProgram(pool, programId);
	const req = pool
		.request()
		.input('id', sql.VarChar(20), programId)
		.input('actor_id', sql.VarChar(20), actorId);
	const sets = [];
	for (const [field, type] of Object.entries(DOSSIER_FIELDS)) {
		if (data[field] === undefined) continue;
		let v = data[field];
		if (field === 'source_type') {
			if (!['internal', 'external'].includes(v))
				throw httpError(400, 'Nguồn chương trình không hợp lệ.');
		} else if (field === 'appraisal_passed') {
			v = v === null || v === '' ? null : v === true || v === 'true' ? 1 : 0;
		} else if (typeof v === 'string') {
			v = v.trim() || null;
		}
		sets.push(`${field} = @${field}`);
		req.input(field, type, v);
	}
	if (!sets.length) return getDossier(programId);
	await req.query(`UPDATE training_programs SET ${sets.join(', ')},
      updated_at = ${nowSql}, updated_by = @actor_id WHERE id = @id`);
	broadcast('update', { entity: 'training_program' });
	return getDossier(programId);
};

/**
 * Thay toàn bộ thành viên 1 tổ / hội đồng.
 * @param {string} programId
 * @param {'drafting'|'appraisal'} committee
 * @param {{ id?: string, role: string, user_id?: string|null, full_name: string, position?: string, qualification?: string }[]} members
 * @param {string} actorId
 */
const setCommittee = async (programId, committee, members, actorId) => {
	if (!COMMITTEES.includes(committee)) throw httpError(400, 'Loại hội đồng không hợp lệ.');
	const list = (Array.isArray(members) ? members : []).slice(0, 50).map((m, i) => ({
		prev_id: m.id === undefined || m.id === null ? null : String(m.id),
		role: String(m.role || ''),
		user_id: m.user_id ? String(m.user_id) : null,
		full_name: String(m.full_name || '').trim(),
		position: String(m.position || '').trim() || null,
		qualification: String(m.qualification || '').trim() || null,
		display_order: i,
		review_file_id: /** @type {string | null} */ (null),
	}));
	for (const m of list) {
		if (!m.full_name) throw httpError(400, 'Mỗi thành viên phải có họ tên.');
		if (!ROLES[committee].includes(m.role))
			throw httpError(
				400,
				`Vai trò "${m.role}" không hợp lệ cho ${committee === 'drafting' ? 'tổ soạn thảo' : 'hội đồng thẩm định'}.`,
			);
	}
	await withTransaction(async (tx) => {
		const p = await loadProgram(tx, programId, true);
		if (p.dossier_status === 'issued' && committee === 'appraisal')
			throw httpError(409, 'Chương trình đã ban hành — không đổi hội đồng thẩm định.');
		// Phiếu phản biện đã tải lên đi theo thành viên cũ (khớp theo id) — danh sách được thay
		// toàn bộ nên phải mang review_file_id sang dòng mới; người bị bỏ khỏi danh sách thì
		// phiếu của họ bị đánh dấu xóa.
		const prev = await tx
			.request()
			.input('id', sql.VarChar(20), programId)
			.input('committee', sql.VarChar(10), committee)
			.query(
				'SELECT id, review_file_id FROM program_committee_members WHERE program_id = @id AND committee = @committee',
			);
		const reviewOf = new Map(prev.recordset.map((r) => [String(r.id), r.review_file_id]));
		const kept = new Set();
		for (const m of list) {
			const f = m.prev_id ? reviewOf.get(m.prev_id) : null;
			if (f && !kept.has(f)) {
				m.review_file_id = f;
				kept.add(f);
			}
		}
		for (const f of reviewOf.values()) {
			if (f && !kept.has(f)) await trainingFileService.softDelete(f, actorId, tx);
		}
		await tx
			.request()
			.input('id', sql.VarChar(20), programId)
			.input('committee', sql.VarChar(10), committee)
			.query(
				'DELETE FROM program_committee_members WHERE program_id = @id AND committee = @committee',
			);
		for (const m of list) {
			await tx
				.request()
				.input('program_id', sql.VarChar(20), programId)
				.input('committee', sql.VarChar(10), committee)
				.input('role', sql.VarChar(15), m.role)
				.input('user_id', sql.VarChar(20), m.user_id)
				.input('full_name', sql.NVarChar(150), m.full_name.slice(0, 150))
				.input('position', sql.NVarChar(150), m.position?.slice(0, 150) ?? null)
				.input('qualification', sql.NVarChar(150), m.qualification?.slice(0, 150) ?? null)
				.input('display_order', sql.Int, m.display_order)
				.input('review_file_id', sql.VarChar(20), m.review_file_id ?? null)
				.input('actor_id', sql.VarChar(20), actorId).query(`
          INSERT INTO program_committee_members
            (program_id, committee, role, user_id, full_name, position, qualification, display_order,
             review_file_id, created_by)
          VALUES (@program_id, @committee, @role, @user_id, @full_name, @position, @qualification, @display_order,
                  @review_file_id, @actor_id)`);
		}
	});
	broadcast('update', { entity: 'training_program' });
	return getDossier(programId);
};

/** Lưu tệp hồ sơ (văn bản đồng ý / biên bản thẩm định / quyết định ban hành). */
const saveFile = async (programId, kind, file, actorId) => {
	const col = FILE_KINDS[kind];
	if (!col) throw httpError(400, 'Loại tệp hồ sơ không hợp lệ.');
	if (!file) throw httpError(400, 'Chưa chọn tệp.');
	const pool = await getPool();
	const p = await loadProgram(pool, programId);
	const saved = await trainingFileService.saveUploadedFile(
		'program_dossier',
		programId,
		file,
		actorId,
	);
	await pool
		.request()
		.input('id', sql.VarChar(20), programId)
		.input('file_id', sql.VarChar(20), saved.id)
		.input('actor_id', sql.VarChar(20), actorId)
		.query(
			`UPDATE training_programs SET ${col} = @file_id, updated_at = ${nowSql}, updated_by = @actor_id WHERE id = @id`,
		);
	if (p[col]) await trainingFileService.softDelete(p[col], actorId);
	broadcast('update', { entity: 'training_program' });
	return getDossier(programId);
};

/** Phiếu nhận xét của ủy viên phản biện. */
const saveReviewFile = async (programId, memberId, file, actorId) => {
	if (!file) throw httpError(400, 'Chưa chọn tệp.');
	const pool = await getPool();
	const r = await pool
		.request()
		.input('id', sql.BigInt, Number(memberId) || 0)
		.input('program_id', sql.VarChar(20), programId)
		.query(
			'SELECT review_file_id FROM program_committee_members WHERE id = @id AND program_id = @program_id',
		);
	if (!r.recordset[0]) throw httpError(404, 'Không tìm thấy thành viên hội đồng.');
	const saved = await trainingFileService.saveUploadedFile(
		'program_dossier',
		programId,
		file,
		actorId,
	);
	await pool
		.request()
		.input('id', sql.BigInt, Number(memberId))
		.input('file_id', sql.VarChar(20), saved.id)
		.query('UPDATE program_committee_members SET review_file_id = @file_id WHERE id = @id');
	if (r.recordset[0].review_file_id)
		await trainingFileService.softDelete(r.recordset[0].review_file_id, actorId);
	broadcast('update', { entity: 'training_program' });
	return getDossier(programId);
};

// Chuyển trạng thái hợp lệ
const TRANSITIONS = {
	draft: ['appraising', 'issued'],
	appraising: ['draft', 'issued'],
	issued: ['suspended'],
	suspended: ['issued', 'draft'],
};

/**
 * Đổi trạng thái hồ sơ; chuyển sang 'issued' phải đủ các mục bắt buộc của danh mục kiểm tra
 * (trừ "Công khai" — công khai sau khi ban hành).
 */
const setStatus = async (programId, status, actorId) => {
	if (!STATUSES.includes(status)) throw httpError(400, 'Trạng thái không hợp lệ.');
	await withTransaction(async (tx) => {
		const p = await loadProgram(tx, programId, true);
		if (p.dossier_status === status) return;
		if (!TRANSITIONS[p.dossier_status]?.includes(status))
			throw httpError(
				409,
				`Không chuyển được từ "${STATUS_LABEL[p.dossier_status]}" sang "${STATUS_LABEL[status]}".`,
			);
		const external = p.source_type === 'external';
		if (status === 'appraising' && external)
			throw httpError(
				409,
				'Chương trình của cơ sở khác không thẩm định lại — chuyển thẳng sang ban hành (áp dụng).',
			);
		if (status === 'appraising' || status === 'issued') {
			const items = checklist(p, await loadMembers(tx, programId), await docCountOf(tx, programId));
			const need =
				status === 'appraising'
					? ['content', 'drafting', 'documents']
					: items.map((i) => i.key).filter((k) => k !== 'published');
			const missing = items.filter((i) => need.includes(i.key) && !i.ok);
			if (missing.length)
				throw httpError(
					409,
					`Hồ sơ chưa đủ để ${status === 'issued' ? 'ban hành' : 'đưa ra thẩm định'}: ${missing.map((m) => m.label).join('; ')}.`,
				);
		}
		await tx
			.request()
			.input('id', sql.VarChar(20), programId)
			.input('status', sql.VarChar(12), status)
			.input('actor_id', sql.VarChar(20), actorId).query(`
        UPDATE training_programs SET dossier_status = @status,
          -- Thôi áp dụng ⇒ gỡ khỏi trang công khai. Nhánh chọn ở JS: so @status với chuỗi
          -- trong SQL làm PG suy 2 kiểu cho cùng tham số ⇒ lỗi 42P08.
          ${status === 'issued' ? '' : 'published_at = NULL, published_by = NULL,'}
          updated_at = ${nowSql}, updated_by = @actor_id
        WHERE id = @id`);
	});
	broadcast('update', { entity: 'training_program' });
	return getDossier(programId);
};

/** Công khai / gỡ công khai (chỉ chương trình đã ban hành). */
const setPublished = async (programId, published, actorId) => {
	const pool = await getPool();
	const p = await loadProgram(pool, programId);
	if (published && p.dossier_status !== 'issued')
		throw httpError(409, 'Chỉ công khai được chương trình đã ban hành.');
	await pool
		.request()
		.input('id', sql.VarChar(20), programId)
		.input('actor_id', sql.VarChar(20), actorId)
		.query(
			published
				? `UPDATE training_programs SET published_at = COALESCE(published_at, ${nowSql}), published_by = COALESCE(published_by, @actor_id) WHERE id = @id`
				: 'UPDATE training_programs SET published_at = NULL, published_by = NULL WHERE id = @id',
		);
	broadcast('update', { entity: 'training_program' });
	return getDossier(programId);
};

/**
 * Chọn tài liệu đưa lên trang công khai (thay toàn bộ lựa chọn).
 * @param {string} programId
 * @param {string[]} ids
 */
const setPublicDocuments = async (programId, ids) => {
	const list = [...new Set((Array.isArray(ids) ? ids : []).filter(Boolean).map(String))].slice(
		0,
		500,
	);
	await withTransaction(async (tx) => {
		await loadProgram(tx, programId, true);
		await tx
			.request()
			.input('id', sql.VarChar(20), programId)
			.query("UPDATE program_documents SET public_web = 'false' WHERE program_id = @id");
		if (!list.length) return;
		const req = tx.request().input('id', sql.VarChar(20), programId);
		const inIds = list
			.map((d, i) => {
				req.input(`d${i}`, sql.VarChar(20), d);
				return `@d${i}`;
			})
			.join(',');
		await req.query(
			`UPDATE program_documents SET public_web = 'true' WHERE program_id = @id AND id IN (${inIds})`,
		);
	});
	broadcast('update', { entity: 'training_program' });
	return getDossier(programId);
};

module.exports = {
	getDossier,
	setPublicDocuments,
	updateDossier,
	setCommittee,
	saveFile,
	saveReviewFile,
	setStatus,
	setPublished,
	STATUS_LABEL,
	FILE_KINDS,
	_test: { committeeIssues, checklist },
};
