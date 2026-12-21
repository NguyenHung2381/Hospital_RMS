const { getPool, sql, withActorTransaction, actorRequest, queryAll } = require('../../config/db');
const { ilike, nowSql } = require('../../config/db');
const { genTopicId } = require('../../utils/idGenerator');
const { ensureApproval, withApprovalSync } = require('./approvalRecord');
const { broadcast } = require('../events/eventService');
const { paging } = require('../../utils/paging');
const { splitList, inClause, buildWhere } = require('../../utils/sqlFilters');
const { assertTopicActionWindow } = require('./deadlineGuard');
const { hasPermission } = require('../../permissions/authz');
const roundService = require('../rounds/roundService');
const { httpError } = require('../../utils/httpError');
const { computeAllowedActions, topicScope, inDepartmentScope } = require('./topicPolicy');
const formCustomValueService = require('../forms/formCustomValueService');
const { addSets } = require('../../utils/sqlUpdate');
const { removeUploadedFile } = require('../../utils/uploadPaths');

const getAll = async (filters, actor = null) => {
	const {
		page = 1,
		limit = 20,
		search,
		round_id,
		department_id,
		status,
		category_id,
		level_id,
		participant_id,
		year,
		article_type,
	} = filters || {};

	const pool = await getPool();
	const pg = paging(page, limit);

	const req = pool.request().input('offset', sql.Int, pg.offset).input('limit', sql.Int, pg.limit);
	// actor có là thành viên đề tài không — computeAllowedActions xét phạm vi 'own' của
	// quyền duyệt / sửa (không trả ra ngoài, xoá sau khi tính)
	const memberCol = actor
		? `CASE WHEN t.created_by = @me_id OR EXISTS (SELECT 1 FROM topic_members tmm WHERE tmm.topic_id = t.id AND tmm.user_id = @me_id)
             THEN 1 ELSE 0 END`
		: '0';
	if (actor) req.input('me_id', sql.VarChar(20), actor.id);

	// Giới hạn theo phạm vi vai trò — áp cho cả số liệu tổng quan (không phụ thuộc bộ lọc UI):
	// 'department' chỉ thấy khoa mình, 'own' chỉ thấy đề tài tham gia, 'all' không giới hạn.
	const scope = topicScope(actor);
	const actorClauses = [];
	if (actor) {
		if (scope === 'department') {
			actorClauses.push('t.department_id = @actor_dept');
			req.input('actor_dept', sql.VarChar(20), actor.department_id);
		} else if (scope === 'own') {
			// Người tạo cũng là người tham gia (khớp topicPolicy.assertTopicInScope)
			actorClauses.push(`(t.created_by = @actor_id OR EXISTS (
        SELECT 1 FROM topic_members WHERE topic_id = t.id AND user_id = @actor_id
      ))`);
			req.input('actor_id', sql.VarChar(20), actor.id);
		}
	}

	// Mệnh đề dùng chung — quyền + mọi bộ lọc UI TRỪ trạng thái
	const baseClauses = [...actorClauses];

	if (search) {
		// t.id để tìm theo mã đề tài; u.full_name để tìm theo người nộp (màn phê duyệt)
		const cols = ['t.title', 't.description', 't.id', 'u.full_name'];
		baseClauses.push(`(${cols.map((c) => ilike(c, '@search')).join(' OR ')})`);
		req.input('search', sql.NVarChar, `%${search}%`);
	}
	// scope 'all' được lọc theo participant_id tùy ý; các scope hẹp hơn chỉ được
	// tự lọc theo chính mình (vd. widget "đề tài của tôi") — không được soi người khác.
	if (participant_id && (scope === 'all' || (actor && participant_id === actor.id))) {
		baseClauses.push(`(t.created_by = @participant_id OR EXISTS (
      SELECT 1 FROM topic_members WHERE topic_id = t.id AND user_id = @participant_id
    ))`);
		req.input('participant_id', sql.VarChar(20), participant_id);
	}

	// Các bộ lọc multi-select: nhận 1 giá trị hoặc danh sách "a,b,c"
	baseClauses.push(
		inClause(req, 't.round_id', 'rnd', splitList(round_id), sql.VarChar(10)),
		inClause(req, 't.category_id', 'cat', splitList(category_id), sql.VarChar(6)),
		inClause(req, 't.level_id', 'lvl', splitList(level_id), sql.VarChar(5)),
		inClause(req, 't.article_type', 'atype', splitList(article_type), sql.VarChar(20)),
		inClause(
			req,
			'r.year',
			'yr',
			splitList(year).map((y) => parseInt(y, 10)),
			sql.Int,
		),
	);
	if (department_id && scope === 'all') {
		// phạm vi 'department' đã bị khóa cứng theo khoa; chỉ 'all' mới lọc theo department_id tùy ý
		baseClauses.push(
			inClause(req, 't.department_id', 'dept', splitList(department_id), sql.VarChar(20)),
		);
	}

	const statusClause = inClause(req, 't.status', 'st', splitList(status), sql.VarChar(15));

	const whereAll = buildWhere([...baseClauses, statusClause]);
	// Số liệu tổng quan (thẻ thống kê + số trên tab): chỉ theo quyền, KHÔNG theo bộ lọc UI
	// — giữ đúng hành vi cũ khi client còn tự đếm trên toàn bộ danh sách.
	const whereGlobal = buildWhere(actorClauses);

	const sets = await queryAll(req, [
		`
    SELECT t.id, t.title, t.description, t.status, t.created_at,
           t.round_id, r.name AS round_name, r.year AS round_year,
           t.category_id, c.name AS category_name,
           t.level_id, l.name AS level_name,
           t.department_id, d.name AS department_name,
           t.created_by, u.full_name AS created_by_name,
           t.article_type, t.journal_name, t.doi, t.publish_date, t.is_featured,
           t.is_legacy, t.acceptance_rating, t.acceptance_score, t.acceptance_date,
           (SELECT COUNT(*) FROM topic_members tm WHERE tm.topic_id = t.id) AS member_count,
           ${memberCol} AS is_member,
           0 AS progress
    FROM topics t
    LEFT JOIN research_rounds r ON r.id = t.round_id
    LEFT JOIN categories c ON c.id = t.category_id
    LEFT JOIN levels l ON l.id = t.level_id
    LEFT JOIN departments d ON d.id = t.department_id
    LEFT JOIN users u ON u.id = t.created_by
    ${whereAll}
    ORDER BY t.created_at DESC
    ${pg.fetchClause}
		`,
		`
    SELECT COUNT(*) AS total FROM topics t
    LEFT JOIN research_rounds r ON r.id = t.round_id
    LEFT JOIN users u ON u.id = t.created_by -- bộ lọc search có u.full_name
    ${whereAll}
		`,
		`
    SELECT t.status, COUNT(*) AS count FROM topics t
    ${whereGlobal}
    GROUP BY t.status
		`,
	]);

	const [rows, totalRows, globalStatusRows] = sets;
	const byStatus = Object.fromEntries(globalStatusRows.map((r) => [r.status, r.count]));
	// Trường tùy chỉnh của các dòng trang này — form sửa mở từ danh sách cần đủ
	// giá trị cũ, nếu không lưu lại sẽ ghi đè bằng rỗng
	const custom = await formCustomValueService.getMany(
		'topic',
		rows.map((r) => r.id),
	);
	rows.forEach((row) => {
		row.allowed_actions = computeAllowedActions(row, actor);
		delete row.is_member;
		row.custom = custom.get(row.id) ?? {};
	});

	return {
		data: rows,
		pagination: { page: pg.page, limit: pg.limit, total: totalRows[0].total },
		// Tổng quan theo trạng thái trên toàn bộ đề tài user được thấy (bỏ qua bộ lọc UI)
		global_stats: {
			total: globalStatusRows.reduce((s, r) => s + r.count, 0),
			submitted: byStatus.submitted ?? 0,
			approved: byStatus.approved ?? 0,
			rejected: byStatus.rejected ?? 0,
			supplement: byStatus.supplement ?? 0,
		},
	};
};

const getById = async (id, actor = null) => {
	const pool = await getPool();
	const result = await pool.request().input('id', sql.VarChar(15), id).query(`
      SELECT t.*, r.name AS round_name, c.name AS category_name,
             l.name AS level_name, d.name AS department_name,
             u.full_name AS created_by_name
      FROM topics t
      LEFT JOIN research_rounds r ON r.id = t.round_id
      LEFT JOIN categories c ON c.id = t.category_id
      LEFT JOIN levels l ON l.id = t.level_id
      LEFT JOIN departments d ON d.id = t.department_id
      LEFT JOIN users u ON u.id = t.created_by
      WHERE t.id = @id
    `);

	if (!result.recordset[0]) return null;
	const topic = result.recordset[0];

	// Kiểm tra quyền xem chi tiết theo phạm vi vai trò
	const detailScope = topicScope(actor);
	if (actor && detailScope !== 'all') {
		if (detailScope === 'department') {
			if (!inDepartmentScope(topic.department_id, actor)) {
				throw httpError(403, 'Không có quyền xem đề tài này');
			}
		} else if (topic.created_by !== actor.id) {
			// 'own': thành viên đề tài hoặc người tạo (khớp topicPolicy.assertTopicInScope / getAll)
			const access = await pool
				.request()
				.input('topic_id', sql.VarChar(15), id)
				.input('user_id', sql.VarChar(20), actor.id).query(`
          SELECT 1 AS ok FROM topic_members
          WHERE topic_id = @topic_id AND user_id = @user_id
        `);
			if (!access.recordset[0]) {
				throw httpError(403, 'Không có quyền xem đề tài này');
			}
		}
	}

	const [members, related, custom] = await Promise.all([
		pool.request().input('topic_id', sql.VarChar(15), id).query(`
      SELECT tm.id, tm.name AS ho_ten, tm.email, tm.phone_number AS so_dien_thoai, tm.position AS chuc_vu, tm.role,
             tm.department_id,
             md.name AS department_name,
             tm.account_granted, tm.user_id
      FROM topic_members tm
      LEFT JOIN departments md ON md.id = tm.department_id
      WHERE tm.topic_id = @topic_id
    `),
		// Chuyên ngành liên quan (đề tài liên ngành, VD kế toán tích hợp CNTT)
		pool.request().input('topic_id', sql.VarChar(15), id).query(`
      SELECT trd.department_id, d.name AS department_name
      FROM topic_related_departments trd
      LEFT JOIN departments d ON d.id = trd.department_id
      WHERE trd.topic_id = @topic_id
    `),
		// Giá trị trường tùy chỉnh (trang Cấu hình form)
		formCustomValueService.get('topic', id, pool),
	]);
	topic.members = members.recordset;
	topic.related_departments = related.recordset;
	topic.custom = custom;
	topic.allowed_actions = computeAllowedActions(topic, actor);

	return topic;
};

// Ghi đè danh sách chuyên ngành liên quan của đề tài. DELETE và INSERT là 2 lần
// query trên cùng tx — PostgreSQL không nhận nhiều câu trong 1 prepared statement (42601).
const setRelatedDepartments = async (tx, topicId, ids) => {
	await tx
		.request()
		.input('topic_id', sql.VarChar(15), topicId)
		.query('DELETE FROM topic_related_departments WHERE topic_id = @topic_id');
	if (!ids.length) return;
	const req = tx.request().input('topic_id', sql.VarChar(15), topicId);
	ids.forEach((d, i) => req.input(`d${i}`, sql.VarChar(20), d));
	await req.query(`
    INSERT INTO topic_related_departments (topic_id, department_id)
    VALUES ${ids.map((_, i) => `(@topic_id, @d${i})`).join(', ')}`);
};

// Cấp độ đề tài lấy theo đợt (mỗi đợt đúng 1 cấp độ) — form không hỏi nữa;
// bài báo không có cấp độ. Đợt chưa cấu hình cấp độ ⇒ null.
const levelForRound = (roundId, articleType) =>
	articleType === 'bai_bao' ? null : roundService.getRoundLevelId(roundId);

// opts.inTx(tx, id): ghi thêm trong CÙNG transaction tạo đề tài (vd nhập Excel thêm thành
// viên) — lỗi ở đó thì không để lại đề tài thiếu thành viên.
const create = async (data, actorId, { inTx = null } = {}) => {
	const levelId = await levelForRound(data.round_id, data.article_type);
	const newId = await withActorTransaction(actorId, async (tx) => {
		const id = await genTopicId(tx, data.category_id, data.round_id);
		await tx
			.request()
			.input('new_id', sql.VarChar(15), id)
			.input('actor_id', sql.VarChar(20), actorId)
			.input('title', sql.NVarChar(500), data.title)
			.input('description', sql.NVarChar(sql.MAX), data.description || null)
			.input('round_id', sql.VarChar(10), data.round_id)
			.input('category_id', sql.VarChar(6), data.category_id || null)
			.input('level_id', sql.VarChar(5), levelId)
			.input('department_id', sql.VarChar(20), data.department_id || null)
			.input('article_type', sql.VarChar(20), data.article_type || 'de_tai')
			.input('journal_name', sql.NVarChar(255), data.journal_name || null)
			.input('doi', sql.VarChar(100), data.doi || null)
			.input('publish_date', sql.Date, data.publish_date || null)
			.input('budget_estimated', sql.Decimal(18, 2), data.budget_estimated ?? null)
			// Đề tài nhập bổ sung (đã hoàn thành) — chỉ topicLegacyService truyền vào
			.input('is_legacy', sql.Bit, data.is_legacy ? 1 : 0)
			.input('acceptance_rating', sql.VarChar(20), data.acceptance_rating || null)
			.input('acceptance_score', sql.Decimal(5, 2), data.acceptance_score ?? null)
			.input('acceptance_date', sql.Date, data.acceptance_date || null).query(`
      INSERT INTO topics (id, title, description, round_id, category_id, level_id, department_id, status, created_by, article_type, journal_name, doi, publish_date, budget_estimated,
                          is_legacy, acceptance_rating, acceptance_score, acceptance_date)
      VALUES (@new_id, @title, @description, @round_id, @category_id, @level_id, @department_id, 'submitted', @actor_id, @article_type, @journal_name, @doi, @publish_date, @budget_estimated,
              @is_legacy, @acceptance_rating, @acceptance_score, @acceptance_date)
    `);
		await ensureApproval(tx, id, actorId); // đề tài mới luôn 'submitted'
		// cùng transaction: lỗi ở đây không để lại đề tài đã tạo mà người dùng tưởng chưa lưu
		if (Array.isArray(data.related_department_ids) && data.related_department_ids.length)
			await setRelatedDepartments(tx, id, data.related_department_ids);
		if (inTx) await inTx(tx, id);
		return id;
	});
	const topic = await getById(newId);
	broadcast('update', { entity: 'topic' });
	return topic;
};

// Phạm vi 'own' (chủ nhiệm / thư ký sửa từ cổng người dùng) chỉ được sửa các
// trường cổng gửi lên. Đề tài tiêu biểu, số quyết định, kinh phí, đợt, kết quả
// nghiệm thu... do phòng quản lý nhập — trước đây chủ nhiệm tự đặt được bằng
// payload tự chế, bất kể trạng thái đề tài.
const OWN_EDITABLE = ['title', 'description', 'category_id', 'department_id'];

const update = async (id, data, actorId, actor = null) => {
	// actor có thể là object (req.user), true (bỏ qua kiểm tra), hoặc null.
	const bypass = actor === true;
	const scope = bypass ? 'all' : topicScope(actor, 'update');
	if (!bypass && scope === 'own') {
		data = Object.fromEntries(
			OWN_EDITABLE.filter((k) => data[k] !== undefined).map((k) => [k, data[k]]),
		);
	}

	// Chỉ sửa được đề tài mình XEM được (cùng quy tắc phạm vi với getById):
	// 'own' phải là thành viên, 'department' phải cùng khoa. Trước đây gọi
	// getById(id) không kèm actor — chỉ 5 trường (tên, mô tả, loại, cấp, khoa)
	// có kiểm tra thành viên qua mốc thời gian, còn lại (đợt, kinh phí, tạp
	// chí...) ai có topics:update cũng sửa được đề tài BẤT KỲ theo id (IDOR).
	const current = await getById(id, bypass ? null : actor);
	if (!current) throw httpError(404, 'Đề tài không tồn tại.');
	// Phạm vi khoa không được chuyển đề tài sang khoa khác (ra ngoài phạm vi mình)
	if (
		scope === 'department' &&
		data.department_id !== undefined &&
		!inDepartmentScope(data.department_id, actor)
	) {
		throw httpError(403, 'Không thể chuyển đề tài sang khoa/phòng khác.');
	}

	// BR04: không cho đổi status qua đường PUT chung trừ khi actor thực sự có
	// quyền topics:approve — trước đây bất kỳ ai có topics:update (kể cả
	// phạm vi 'own'/'department') có thể set status='approved' bằng payload
	// tự chế, bỏ qua hẳn sp_approve_topic + quyền topics:approve. Đường hợp lệ
	// duy nhất để phê duyệt/từ chối/yêu cầu bổ sung là POST /topics/:id/approve;
	// route này (PUT) chỉ còn dùng cho các trường hợp admin có quyền approve
	// cần sửa trực tiếp (vd nhập liệu/data-fix qua ô chọn trạng thái ở
	// TopicModal.tsx).
	if (data.status !== undefined) {
		const VALID_STATUSES = ['submitted', 'approved', 'rejected', 'supplement', 'cancelled'];
		if (!VALID_STATUSES.includes(data.status)) {
			throw httpError(400, 'Trạng thái đề tài không hợp lệ.');
		}
		if (!bypass && !hasPermission(actor, 'topics', 'approve')) {
			throw httpError(
				403,
				'Bạn không có quyền thay đổi trạng thái đề tài trực tiếp. Dùng chức năng Phê duyệt/Yêu cầu bổ sung.',
			);
		}
		// Có quy trình duyệt active: status chỉ đổi qua engine (xem workflowEngineService.guardDirectStatusWrite)
		const wf = require('./workflowEngineService'); // trong hàm: engine cũng require topicService
		if (!bypass && (await wf.guardDirectStatusWrite(actor, data.status, current.status)))
			data = { ...data, status: undefined }; // gửi lại đúng status cũ — không phải thay đổi
	}

	if (!bypass && scope === 'own') {
		// Chủ nhiệm / thư ký: chỉ sửa được khi mốc "Sửa" / "Bổ sung" tương ứng đang mở.
		if (data.title !== undefined) await assertTopicActionWindow(id, actorId, 'edit-title');
		if (
			data.description !== undefined ||
			data.category_id !== undefined ||
			data.department_id !== undefined
		)
			await assertTopicActionWindow(id, actorId, 'edit-info');
	} else if (scope !== 'all') {
		if (current.status !== 'submitted' && current.status !== 'supplement') {
			throw httpError(403, 'Chỉ có thể chỉnh sửa đề tài ở trạng thái "Chờ duyệt" hoặc "Bổ sung".');
		}
	}

	const sets = [];
	const req = actorRequest(actorId)
		.input('id', sql.VarChar(15), id)
		.input('actor_id', sql.VarChar(20), actorId);

	addSets(req, sets, data, {
		title: sql.NVarChar(500),
		description: sql.NVarChar(sql.MAX),
		category_id: [sql.VarChar(6), { param: 'cat' }],
	});
	// level_id từ client bị bỏ qua: cấp độ theo đợt, tính lại khi đổi đợt / loại bài
	const roundChanged = data.round_id !== undefined && data.round_id !== current.round_id;
	const typeChanged = data.article_type !== undefined && data.article_type !== current.article_type;
	if (roundChanged || typeChanged) {
		sets.push('level_id = @lvl');
		req.input(
			'lvl',
			sql.VarChar(5),
			await levelForRound(
				data.round_id ?? current.round_id,
				data.article_type ?? current.article_type,
			),
		);
	}
	addSets(req, sets, data, {
		department_id: [sql.VarChar(20), { param: 'dept' }],
		round_id: sql.VarChar(10),
		status: sql.VarChar(15),
		article_type: sql.VarChar(20),
		journal_name: [sql.NVarChar(255), { orNull: true }],
		doi: [sql.VarChar(100), { orNull: true }],
		publish_date: [sql.Date, { orNull: true }],
		budget_estimated: sql.Decimal(18, 2),
		budget_actual: sql.Decimal(18, 2),
		approval_decision_no: [sql.NVarChar(100), { orNull: true }],
		approval_decision_date: [sql.Date, { orNull: true }],
		recognition_decision_no: [sql.NVarChar(100), { orNull: true }],
		recognition_decision_date: [sql.Date, { orNull: true }],
		acceptance_rating: [sql.VarChar(20), { orNull: true }],
	});
	if (data.acceptance_score !== undefined) {
		sets.push('acceptance_score = @acceptance_score');
		req.input(
			'acceptance_score',
			sql.Decimal(5, 2),
			data.acceptance_score === '' || data.acceptance_score == null ? null : data.acceptance_score,
		);
	}
	if (data.acceptance_date !== undefined) {
		sets.push('acceptance_date = @acceptance_date');
		req.input('acceptance_date', sql.Date, data.acceptance_date || null);
	}
	if (data.is_featured !== undefined) {
		sets.push('is_featured = @is_featured');
		req.input('is_featured', sql.Bit, data.is_featured ? 1 : 0);
	}

	const relatedChanged = Array.isArray(data.related_department_ids);
	if (relatedChanged)
		await withActorTransaction(actorId, (tx) =>
			setRelatedDepartments(tx, id, data.related_department_ids),
		);

	if (!sets.length) {
		if (relatedChanged) broadcast('update', { entity: 'topic' });
		return getById(id);
	}
	sets.push(`updated_at = ${nowSql}`, 'updated_by = @actor_id');

	// Đổi trạng thái ⇒ đồng bộ phiếu duyệt trong cùng transaction (approvalRecord.withApprovalSync)
	const updateSql = `UPDATE topics SET ${sets.join(', ')} WHERE id = @id`;
	const stmts = withApprovalSync(req, updateSql, id, data.status);
	// Đổi sang trạng thái cuối (duyệt / từ chối / hủy) ngoài engine — người có workflows:manage
	// sửa dữ liệu, nhập Excel — thì đóng luôn quy trình duyệt nhiều bước đang chạy của đề tài,
	// cùng transaction: không để lại nhiệm vụ "chờ duyệt" mồ côi.
	if (data.status !== undefined && data.status !== current.status) {
		const engine = require('./workflowEngineService'); // trong hàm: như chốt chặn status ở trên
		stmts.push(...engine.closeOpenInstancesSql(req, 'topics', id, data.status));
	}
	await req.query(stmts);
	const topic = await getById(id);
	broadcast('update', { entity: 'topic' });
	return topic;
};

// Chỉ xóa được đề tài CHƯA duyệt (nháp / chờ duyệt / chờ bổ sung / bị từ chối). Đã duyệt
// trở đi (đã duyệt, hoàn thành, đã hủy) là hồ sơ NCKH — không ai xóa được, kể cả quản trị
// hệ thống. Frontend giữ cùng danh sách này để ẩn nút "Xóa".
const DELETABLE_STATUSES = Object.freeze(['draft', 'submitted', 'supplement', 'rejected']);
const DELETE_BLOCKED_LABEL = { approved: 'Đã duyệt', completed: 'Hoàn thành', cancelled: 'Đã hủy' };

// `opts.skipStatusGuard` chỉ dành cho đường nội bộ (topicLegacyService hoàn tác đề tài vừa
// tạo dở) — route DELETE /topics/:id luôn qua chốt trạng thái.
const remove = async (id, actorId, opts = {}) => {
	let fileUrls = [];
	// Phải NULL hóa FK trên users trước khi xóa topic (cascade xóa topic_members).
	// Cùng 1 transaction có người thao tác: DELETE lỗi thì tài khoản giữ liên kết.
	await withActorTransaction(actorId, async (tx) => {
		// Khoá dòng: không để đề tài được duyệt xen giữa lúc kiểm và lúc xóa
		const cur = (
			await tx
				.request()
				.input('id', sql.VarChar(15), id)
				.query('SELECT status FROM topics WHERE id = @id FOR UPDATE')
		).recordset[0];
		if (!cur) throw httpError(404, 'Không tìm thấy đề tài');
		if (!opts.skipStatusGuard && !DELETABLE_STATUSES.includes(cur.status))
			throw httpError(
				409,
				`Đề tài đang ở trạng thái "${DELETE_BLOCKED_LABEL[cur.status] ?? cur.status}" — chỉ xóa được đề tài chưa được duyệt.`,
			);
		// File tài liệu (files xóa theo CASCADE) — xóa khỏi đĩa sau khi commit
		fileUrls = (
			await tx
				.request()
				.input('topic_id', sql.VarChar(15), id)
				.query('SELECT file_url FROM files WHERE topic_id = @topic_id AND file_url IS NOT NULL')
		).recordset.map((r) => r.file_url);
		await tx.request().input('topic_id', sql.VarChar(15), id).query(`
      UPDATE users SET topic_member_id = NULL
      WHERE topic_member_id IN (SELECT id FROM topic_members WHERE topic_id = @topic_id)
    `);
		await tx
			.request()
			.input('id', sql.VarChar(15), id)
			.input('actor_id', sql.VarChar(20), actorId)
			.query(`DELETE FROM topics WHERE id = @id`);
	});
	fileUrls.forEach(removeUploadedFile);
	await formCustomValueService.remove('topic', id);
	broadcast('update', { entity: 'topic' });
};

const getForExport = async (topicIds) => {
	if (!topicIds || topicIds.length === 0) return [];
	const pool = await getPool();

	const req = pool.request();
	topicIds.forEach((id, i) => req.input(`id${i}`, sql.VarChar(15), id));
	const idParams = topicIds.map((_, i) => `@id${i}`).join(',');

	const result = await req.query(`
    SELECT
      t.id, t.title, t.status, t.created_at,
      t.round_id, r.name AS round_name, r.year AS round_year,
      t.category_id, c.name AS category_name,
      t.level_id, l.name AS level_name,
      t.department_id, d.name AS department_name, d.specialty_group,
      t.created_by, u.full_name AS created_by_name,
      tm.id AS member_id, tm.name AS ho_ten, tm.role,
      tm.position AS chuc_vu, tm.email AS member_email, tm.phone_number AS so_dien_thoai,
      tm.staff_number
    FROM topics t
    LEFT JOIN research_rounds r ON r.id = t.round_id
    LEFT JOIN categories c ON c.id = t.category_id
    LEFT JOIN levels l ON l.id = t.level_id
    LEFT JOIN departments d ON d.id = t.department_id
    LEFT JOIN users u ON u.id = t.created_by
    LEFT JOIN topic_members tm ON tm.topic_id = t.id
    WHERE t.id IN (${idParams})
    ORDER BY t.created_at DESC,
      CASE tm.role WHEN 'leader' THEN 0 WHEN 'secretary' THEN 1 ELSE 2 END
  `);

	const topicsMap = new Map();
	for (const row of result.recordset) {
		if (!topicsMap.has(row.id)) {
			topicsMap.set(row.id, {
				id: row.id,
				title: row.title,
				status: row.status,
				created_at: row.created_at,
				round_id: row.round_id,
				round_name: row.round_name,
				round_year: row.round_year,
				category_id: row.category_id,
				category_name: row.category_name,
				level_id: row.level_id,
				level_name: row.level_name,
				department_id: row.department_id,
				department_name: row.department_name,
				specialty_group: row.specialty_group,
				created_by: row.created_by,
				created_by_name: row.created_by_name,
				members: [],
			});
		}
		if (row.member_id) {
			topicsMap.get(row.id).members.push({
				id: row.member_id,
				ho_ten: row.ho_ten,
				staff_number: row.staff_number,
				role: row.role,
				chuc_vu: row.chuc_vu,
				email: row.member_email,
				so_dien_thoai: row.so_dien_thoai,
			});
		}
	}

	return topicIds.map((id) => topicsMap.get(id)).filter(Boolean);
};

module.exports = {
	getAll,
	getById,
	create,
	update,
	remove,
	getForExport,
};
