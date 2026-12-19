/**
 * workflowEngineService.js — engine chạy SONG SONG với đường duyệt 1 bước cũ
 * (sp_approve_topic). Mặc định KHÔNG có workflow_definitions nào active nên
 * KHÔNG ảnh hưởng gì tới hành vi hiện tại — chỉ kích hoạt khi admin chủ động
 * tạo + bật 1 định nghĩa cho đúng resource (xem 2026-10-06_workflow_engine.sql).
 *
 * v1 chỉ hỗ trợ resource 'topics' ở bước cuối (applyOutcomeToEntity đổi status
 * thật, có điều kiện 'submitted', trong cùng transaction) — muốn dùng cho resource
 * khác cần thêm nhánh tương tự, KHÔNG tự suy diễn generic vì mỗi resource có luật
 * đổi trạng thái riêng.
 */
const {
	getPool,
	sql,
	updateReturning,
	nowSql,
	withTransaction,
	withActor,
} = require('../../config/db');
const { randomId } = require('../../utils/idGenerator');
const { isMissingTable } = require('../../utils/dbErrors');
const { broadcast } = require('../events/eventService');
const { httpError } = require('../../utils/httpError');
const logger = require('../../config/logger');

// GỌI Ở ĐẦU MỌI LUỒNG DUYỆT (topicController.approve) — phải fail-safe tuyệt
// đối về "không có workflow" nếu bảng chưa tồn tại (migration
// 2026-10-06_workflow_engine.sql chưa chạy), nếu không toàn bộ tính năng
// duyệt đề tài hiện có (không liên quan gì tới workflow) sẽ bị lỗi 500 lây —
// đã xác nhận bằng test sống, đây KHÔNG phải giả định lý thuyết.
const hasActiveDefinition = async (resource) => {
	const pool = await getPool();
	try {
		const r = await pool
			.request()
			.input('resource', sql.VarChar(50), resource)
			.query(
				"SELECT 1 AS x WHERE EXISTS (SELECT 1 FROM workflow_definitions WHERE resource = @resource AND is_active = 'true')",
			);
		return !!r.recordset[0];
	} catch (err) {
		if (isMissingTable(err)) return false; // Invalid object name — bảng chưa migrate
		throw err;
	}
};

const getActiveDefinition = async (resource) => {
	const pool = await getPool();
	const defRes = await pool
		.request()
		.input('resource', sql.VarChar(50), resource)
		.query(
			"SELECT * FROM workflow_definitions WHERE resource = @resource AND is_active = 'true' ORDER BY created_at DESC, id OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY",
		);
	const def = defRes.recordset[0];
	if (!def) return null;
	const stepsRes = await pool
		.request()
		.input('definition_id', sql.VarChar(20), def.id)
		.query(
			'SELECT * FROM workflow_steps WHERE definition_id = @definition_id ORDER BY step_order ASC',
		);
	def.steps = stepsRes.recordset;
	return def;
};

// ─── Quản lý định nghĩa (admin) ──────────────────────────────────────────────
const listDefinitions = async (resource) => {
	const pool = await getPool();
	const req = pool.request();
	const where = resource ? 'WHERE resource = @resource' : '';
	if (resource) req.input('resource', sql.VarChar(50), resource);
	const r = await req.query(`
    SELECT d.*, (SELECT COUNT(*) FROM workflow_steps s WHERE s.definition_id = d.id) AS step_count
    FROM workflow_definitions d ${where}
    ORDER BY d.created_at DESC
  `);
	return r.recordset;
};

const getDefinition = async (id) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('id', sql.VarChar(20), id)
		.query('SELECT * FROM workflow_definitions WHERE id = @id');
	const def = r.recordset[0];
	if (!def) return null;
	const stepsRes = await pool
		.request()
		.input('definition_id', sql.VarChar(20), id)
		.query(
			'SELECT * FROM workflow_steps WHERE definition_id = @definition_id ORDER BY step_order ASC',
		);
	def.steps = stepsRes.recordset;
	return def;
};

// `tx`: ghi chung transaction của người gọi (tạo / sửa định nghĩa); không truyền thì tự mở 1 transaction
// — xóa bước cũ rồi ghi bước mới không bao giờ để lại quy trình không có bước nào.
const setSteps = async (definitionId, steps, actorId, tx = null) => {
	if (!tx) {
		await withTransaction((own) => setSteps(definitionId, steps, actorId, own));
		broadcast('update', { entity: 'workflow_definition' });
		return;
	}
	await tx
		.request()
		.input('definition_id', sql.VarChar(20), definitionId)
		.query('DELETE FROM workflow_steps WHERE definition_id = @definition_id');
	let order = 0;
	for (const s of steps || []) {
		if (!s || !s.name) continue;
		order += 1;
		const newId = randomId('WFS', 17);
		await tx
			.request()
			.input('definition_id', sql.VarChar(20), definitionId)
			.input('step_order', sql.Int, order)
			.input('name', sql.NVarChar(255), s.name)
			.input('approver_role_id', sql.VarChar(20), s.approver_role_id || null)
			.input('sla_days', sql.Int, s.sla_days || null)
			.input('actor_id', sql.VarChar(20), actorId || null)
			.input('new_id', sql.VarChar(20), newId).query(`
        INSERT INTO workflow_steps (id, definition_id, step_order, name, approver_role_id, sla_days, created_by)
        VALUES (@new_id, @definition_id, @step_order, @name, @approver_role_id, @sla_days, @actor_id);
      `);
	}
};

// CHỈ CHO PHÉP 1 định nghĩa active / resource tại 1 thời điểm — bật cái này
// tự tắt các cái khác cùng resource, tránh xung đột 2 workflow chạy song song
// trên cùng loại đối tượng.
const createDefinition = async (data, actorId) => {
	const newId = randomId('WFD', 17);
	// Định nghĩa + tắt định nghĩa cũ + các bước trong 1 transaction: ghi bước lỗi thì định nghĩa cũ
	// vẫn còn bật (trước đây: cũ đã tắt mà mới chưa có bước nào ⇒ gián đoạn phê duyệt)
	await withTransaction(async (tx) => {
		await tx
			.request()
			.input('resource', sql.VarChar(50), data.resource)
			.input('name', sql.NVarChar(255), data.name)
			.input('is_active', sql.Bit, data.is_active ? 1 : 0)
			.input('actor_id', sql.VarChar(20), actorId)
			.input('new_id', sql.VarChar(20), newId).query(`
      INSERT INTO workflow_definitions (id, resource, name, is_active, created_by)
      VALUES (@new_id, @resource, @name, @is_active, @actor_id);
    `);
		if (data.is_active) await deactivateOthers(newId, data.resource, tx);
		if (Array.isArray(data.steps)) await setSteps(newId, data.steps, actorId, tx);
	});
	broadcast('update', { entity: 'workflow_definition' });
	return getDefinition(newId);
};

const deactivateOthers = async (keepId, resource, tx) => {
	await tx
		.request()
		.input('keep_id', sql.VarChar(20), keepId)
		.input('resource', sql.VarChar(50), resource)
		.query(
			"UPDATE workflow_definitions SET is_active = 'false' WHERE id <> @keep_id AND resource = @resource",
		);
};

// Định nghĩa đã có hồ sơ chạy theo (workflow_instances) ⇒ các bước của nó đã được tham chiếu
// bởi nhiệm vụ (fk_wftask_step, không cascade) và nhiệm vụ đang chờ giữ bản chụp vai trò duyệt.
const countInstances = async (executor, definitionId) =>
	Number(
		(
			await executor
				.request()
				.input('definition_id', sql.VarChar(20), definitionId)
				.query('SELECT COUNT(*) AS n FROM workflow_instances WHERE definition_id = @definition_id')
		).recordset[0]?.n ?? 0,
	);

// Các bước gửi lên có khác các bước đang lưu không (so tên, vai trò duyệt, số ngày xử lý theo
// đúng thứ tự; bỏ bước không tên như setSteps). Form sửa luôn gửi kèm `steps` — chỉ đổi tên
// hoặc bật/tắt thì các bước giữ nguyên, không được coi là sửa bước.
const sameSteps = (current, next) => {
	const key = (list) =>
		JSON.stringify(
			(list || [])
				.filter((s) => s && s.name)
				.map((s) => [String(s.name), s.approver_role_id || null, Number(s.sla_days) || null]),
		);
	return key(current) === key(next);
};

const definitionInUse = (n, what) =>
	httpError(409, `Quy trình đã được dùng cho ${n} hồ sơ — ${what}`, {
		code: 'WORKFLOW_DEFINITION_IN_USE',
	});

const updateDefinition = async (id, data, actorId) => {
	const current = await getDefinition(id);
	if (!current) return null;
	// H087: trước đây setSteps xóa rồi ghi lại các bước kể cả khi đã có hồ sơ chạy theo ⇒ lỗi
	// khóa ngoại thô từ CSDL (fk_wftask_step), hoặc — nếu chưa nhiệm vụ nào tham chiếu bước bị
	// xóa — hồ sơ đang chạy nhảy sang bộ bước mới giữa chừng. Giờ: bước giữ nguyên thì bỏ qua;
	// đổi bước trên định nghĩa đã dùng ⇒ 409 rõ ràng, quản trị tạo định nghĩa (phiên bản) mới.
	const stepsChanged = Array.isArray(data.steps) && !sameSteps(current.steps, data.steps);
	// Cùng lý do với createDefinition: bật + thay bước cùng thành / cùng hỏng
	await withTransaction(async (tx) => {
		const sets = [`updated_at = ${nowSql}`, 'updated_by = @actor_id'];
		const req = tx
			.request()
			.input('id', sql.VarChar(20), id)
			.input('actor_id', sql.VarChar(20), actorId);
		if (data.name !== undefined) {
			sets.push('name = @name');
			req.input('name', sql.NVarChar(255), data.name);
		}
		if (data.is_active !== undefined) {
			sets.push('is_active = @is_active');
			req.input('is_active', sql.Bit, data.is_active ? 1 : 0);
		}
		await req.query(`UPDATE workflow_definitions SET ${sets.join(', ')} WHERE id = @id`);
		if (data.is_active) await deactivateOthers(id, current.resource, tx);
		if (stepsChanged) {
			// Khóa dòng định nghĩa rồi mới đếm: hồ sơ không kịp bắt đầu chạy giữa lúc đếm và lúc ghi bước
			await tx
				.request()
				.input('id', sql.VarChar(20), id)
				.query('SELECT id FROM workflow_definitions WHERE id = @id FOR UPDATE');
			const used = await countInstances(tx, id);
			if (used > 0)
				throw definitionInUse(
					used,
					'không sửa được các bước (hồ sơ đang chạy giữ theo các bước cũ). Tạo quy trình mới với các bước mong muốn rồi bật nó (quy trình này sẽ tự tắt).',
				);
			await setSteps(id, data.steps, actorId, tx);
		}
	});
	broadcast('update', { entity: 'workflow_definition' });
	return getDefinition(id);
};

const removeDefinition = async (id) => {
	const pool = await getPool();
	// Hồ sơ đã chạy theo định nghĩa (fk_wfinst_definition, không cascade) ⇒ 409 rõ ràng thay
	// cho lỗi khóa ngoại thô; muốn ngừng dùng thì tắt định nghĩa.
	const used = await countInstances(pool, id);
	if (used > 0) throw definitionInUse(used, 'không xóa được, chỉ tắt được.');
	await pool
		.request()
		.input('id', sql.VarChar(20), id)
		.query('DELETE FROM workflow_definitions WHERE id = @id');
	broadcast('update', { entity: 'workflow_definition' });
};

// ─── Vận hành (dùng khi có ai đó thao tác "phê duyệt") ──────────────────────
const getOrCreateInstance = async (definition, entityId, actorId) => {
	const pool = await getPool();
	const existing = await pool
		.request()
		.input('definition_id', sql.VarChar(20), definition.id)
		.input('entity_id', sql.VarChar(20), entityId)
		.query(
			'SELECT * FROM workflow_instances WHERE definition_id = @definition_id AND entity_id = @entity_id ORDER BY created_at DESC OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY',
		);
	if (existing.recordset[0]) return existing.recordset[0];

	const firstStep = definition.steps[0];
	let instanceId = randomId('WFI', 17);
	// Instance + nhiệm vụ đầu trong 1 transaction: không để instance "đang chạy" mà không có việc chờ.
	// 2 người bấm duyệt lần đầu cùng lúc: UNIQUE (definition_id, entity_id) (migration
	// 2027-02-07) + ON CONFLICT DO NOTHING ⇒ người sau không tạo quy trình thứ 2, dùng lại cái có sẵn.
	await withTransaction(async (tx) => {
		const ins = await tx
			.request()
			.input('definition_id', sql.VarChar(20), definition.id)
			.input('entity_id', sql.VarChar(20), entityId)
			.input('actor_id', sql.VarChar(20), actorId || null)
			.input('new_id', sql.VarChar(20), instanceId).query(`
      INSERT INTO workflow_instances (id, definition_id, entity_id, created_by) VALUES (@new_id, @definition_id, @entity_id, @actor_id)
      ON CONFLICT DO NOTHING RETURNING id;
    `);
		if (!ins.recordset.length) {
			instanceId = null; // người khác vừa tạo — đọc lại bên dưới
			return;
		}
		if (firstStep)
			await tx
				.request()
				.input('instance_id', sql.VarChar(20), instanceId)
				.input('step_id', sql.VarChar(20), firstStep.id)
				.input('assignee_role_id', sql.VarChar(20), firstStep.approver_role_id || null)
				.input('actor_id', sql.VarChar(20), actorId || null)
				.input('new_id', sql.VarChar(20), randomId('WFT', 17)).query(`
        INSERT INTO workflow_tasks (id, instance_id, step_id, assignee_role_id, created_by)
        VALUES (@new_id, @instance_id, @step_id, @assignee_role_id, @actor_id);
      `);
	});

	if (!instanceId) {
		const again = await pool
			.request()
			.input('definition_id', sql.VarChar(20), definition.id)
			.input('entity_id', sql.VarChar(20), entityId)
			.query(
				'SELECT * FROM workflow_instances WHERE definition_id = @definition_id AND entity_id = @entity_id ORDER BY created_at DESC OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY',
			);
		if (!again.recordset[0])
			throw httpError(409, 'Quy trình duyệt vừa thay đổi, vui lòng thử lại.');
		return again.recordset[0];
	}
	const instRes = await pool
		.request()
		.input('id', sql.VarChar(20), instanceId)
		.query('SELECT * FROM workflow_instances WHERE id = @id');
	return instRes.recordset[0];
};

// Nhiệm vụ đang chờ của quy trình. Bất biến: mỗi quy trình có TỐI ĐA 1 nhiệm vụ 'pending'
// (advance đóng nhiệm vụ cũ rồi mới tạo nhiệm vụ bước kế, cùng transaction). Trước đây lấy
// dòng đầu theo `ORDER BY id DESC` — id là chuỗi ngẫu nhiên nên nếu bất biến bị vỡ (đọc
// current_step cũ khi duyệt đồng thời, sửa tay CSDL) thì nhiệm vụ được chọn là tùy ý, có thể
// là bước sau ⇒ người của bước sau duyệt thay. Giờ: sắp theo thứ tự bước rồi thời điểm tạo,
// và có hơn 1 nhiệm vụ chờ thì dừng hẳn (409) — không đoán, chờ quản trị xử lý (H086).
const getCurrentTask = async (instanceId) => {
	const pool = await getPool();
	const r = await pool.request().input('instance_id', sql.VarChar(20), instanceId).query(`
      SELECT t.*, s.step_order
      FROM workflow_tasks t
      LEFT JOIN workflow_steps s ON s.id = t.step_id
      WHERE t.instance_id = @instance_id AND t.status = 'pending'
      ORDER BY s.step_order ASC, t.created_at ASC, t.id ASC`);
	if (r.recordset.length > 1) {
		logger.error(
			`workflow: quy trình ${instanceId} có ${r.recordset.length} nhiệm vụ đang chờ (${r.recordset.map((t) => t.id).join(', ')}) — cần xử lý tay`,
		);
		throw httpError(
			409,
			'Quy trình duyệt của hồ sơ đang có nhiều bước cùng chờ duyệt — liên hệ quản trị để kiểm tra trước khi duyệt tiếp.',
			{ code: 'WORKFLOW_MULTIPLE_PENDING' },
		);
	}
	return r.recordset[0] || null;
};

// Trạng thái đề tài được ra quyết định qua engine — cùng luật với đường duyệt cũ
// (topicApprovalService: chỉ đề tài đang chờ duyệt). Trước đây engine không đọc status
// đề tài: đề tài đã từ chối / đã huỷ / nháp / đang bổ sung / đã duyệt vẫn bị đổi qua
// /approve khi có quy trình active (kể cả đề tài job quá hạn bổ sung vừa tự từ chối).
const TOPIC_DECIDABLE = 'submitted';

// Khoá dòng đề tài trong transaction của engine rồi kiểm còn chờ duyệt: người duyệt
// đường cũ / job / quyết định khác đổi status cùng lúc thì phải chờ, thấy status mới.
const lockDecidableTopic = async (tx, entityId) => {
	const r = await tx
		.request()
		.input('id', sql.VarChar(15), entityId)
		.query('SELECT status FROM topics WHERE id = @id FOR UPDATE');
	const row = r.recordset[0];
	if (!row) throw httpError(404, 'Không tìm thấy đề tài');
	if (row.status !== TOPIC_DECIDABLE) {
		const { notDecidable } = require('./topicApprovalService');
		throw notDecidable(row.status);
	}
};

// Chỉ resource 'topics' được nối vào hồ sơ gốc ở v1 — resource khác nếu dùng workflow sẽ
// dừng lại ở trạng thái instance (approved/rejected) mà KHÔNG tự đổi status của đối tượng
// gốc (chưa có nhánh xử lý).
// Ghi trong transaction của engine, có điều kiện status = 'submitted' (không còn gọi
// topicService.update(..., true) — chế độ bỏ qua mọi kiểm tra, chạy transaction riêng):
// không dòng nào đổi ⇒ 409, cả quyết định của bước bị hoàn tác.
// Sau đó chạy phần chốt kết quả DÙNG CHUNG với đường duyệt 1 bước
// (topicApprovalService.finalizeTopicDecision: phiếu duyệt + dòng topic_progress) — cùng
// transaction. Thông báo kết quả gửi sau commit (advance).
const applyOutcomeToEntity = async (tx, resource, entityId, outcome, actorId, comment) => {
	if (resource !== 'topics') return;
	const moved = await tx
		.request()
		.input('id', sql.VarChar(15), entityId)
		.input('status', sql.VarChar(15), outcome)
		.input('actor_id', sql.VarChar(20), actorId)
		.query(`UPDATE topics SET status = @status, updated_at = ${nowSql}, updated_by = @actor_id
		 WHERE id = @id AND status = '${TOPIC_DECIDABLE}'`);
	if (!moved.rowsAffected[0]) {
		throw httpError(409, 'Đề tài không còn ở trạng thái chờ duyệt — quyết định không được ghi.');
	}
	// require trong hàm để tránh vòng lặp require ở đầu file
	const { finalizeTopicDecision } = require('./topicApprovalService');
	// Quy trình của engine đã được advance đóng (status = kết quả) trước khi gọi tới đây
	await finalizeTopicDecision(tx, entityId, outcome, comment, actorId, { closeWorkflow: false });
};

// Trạng thái cuối của hồ sơ ⇒ quy trình đang chạy phải đóng ('supplement' / 'submitted' thì không)
const CLOSING_OUTCOMES = ['approved', 'rejected', 'cancelled'];

// Đề tài được quyết định / đóng NGOÀI engine (đường duyệt cũ, job tự từ chối quá hạn bổ
// sung, PUT /topics/:id của người có workflows:manage, nhập Excel trạng thái cuối) ⇒ đóng
// quy trình đang chạy của đề tài: không để lại nhiệm vụ "chờ duyệt" mồ côi mà người được
// phân công còn bấm được, và lần quyết định sau không tạo / đi tiếp trên quy trình cũ.
// Instance chỉ có approved | rejected | in_progress ⇒ 'cancelled' đóng thành 'rejected'.
//
// Dựng câu kiểu approvalRecord.withApprovalSync: thêm tham số vào `req` (cần sẵn @actor_id;
// tham số riêng mang tiền tố wf_ để không đụng @id / @status của câu ghi hồ sơ đi kèm), trả
// danh sách câu — người gọi chạy lần lượt trong CÙNG transaction với câu đổi trạng thái.
// `outcome` không phải trạng thái cuối ⇒ [] (không đóng gì).
const closeOpenInstancesSql = (req, resource, entityId, outcome) => {
	if (!CLOSING_OUTCOMES.includes(outcome)) return [];
	req
		.input('wf_resource', sql.VarChar(50), resource)
		.input('wf_entity_id', sql.VarChar(20), entityId)
		.input('wf_status', sql.VarChar(20), outcome === 'approved' ? 'approved' : 'rejected')
		.input(
			'wf_comment',
			sql.NVarChar(sql.MAX),
			'Đóng tự động: hồ sơ đã được quyết định ngoài quy trình duyệt.',
		);
	const openInstances = `SELECT i.id FROM workflow_instances i
	       JOIN workflow_definitions d ON d.id = i.definition_id
	       WHERE d.resource = @wf_resource AND i.entity_id = @wf_entity_id AND i.status = 'in_progress'`;
	return [
		`UPDATE workflow_tasks SET status = @wf_status, decided_at = ${nowSql}, comment = @wf_comment,
        updated_at = ${nowSql}, updated_by = @actor_id
      WHERE status = 'pending' AND instance_id IN (${openInstances})`,
		`UPDATE workflow_instances SET status = @wf_status, updated_at = ${nowSql}, updated_by = @actor_id
      WHERE id IN (${openInstances})`,
	];
};

// Như trên, chạy luôn. `tx`: transaction của người gọi (đóng cùng lúc với quyết định);
// null ⇒ tự mở 1 transaction.
const closeOpenInstances = async (tx, resource, entityId, outcome, actorId) => {
	if (!tx) {
		return withTransaction((own) => closeOpenInstances(own, resource, entityId, outcome, actorId));
	}
	/** @type {any[][]} */
	const inputs = [];
	const params = {
		input(/** @type {any[]} */ ...args) {
			inputs.push(args);
			return params;
		},
	};
	params.input('actor_id', sql.VarChar(20), actorId || null);
	for (const text of closeOpenInstancesSql(params, resource, entityId, outcome)) {
		const r = tx.request();
		for (const a of inputs) r.input(...a);
		await r.query(text);
	}
};

// Người gọi được quyết định bước đang chờ khi: giữ workflows:manage, bước không
// gán vai trò nào, hoặc đúng vai trò được phân công.
const isAssigned = (assigneeRoleId, actor) => {
	// require trong hàm để tránh vòng lặp require ở đầu file (giống applyOutcomeToEntity)
	const { hasPermission } = require('../../permissions/authz');
	return (
		hasPermission(actor, 'workflows', 'manage') ||
		!assigneeRoleId ||
		assigneeRoleId === actor.role_id
	);
};
const assertAssigned = (assigneeRoleId, actor) => {
	if (!isAssigned(assigneeRoleId, actor)) {
		throw httpError(403, 'Bạn không thuộc vai trò được phân công duyệt bước này.');
	}
};

// Kiểm tra quyền quyết định (chỉ đọc, không tạo instance) cho quyết định đi NGOÀI
// engine — hiện là 'supplement' (workflow_tasks không có trạng thái này nên
// topicController.approve chuyển sang topicApprovalService): vẫn phải đúng người được
// phân công bước hiện tại, nếu không mọi người có topics:approve đều đẩy được đề tài
// ra khỏi quy trình. Không có định nghĩa active ⇒ không kiểm (đường duyệt cũ).
const assertActorMayDecide = async (resource, entityId, actor) => {
	const definition = await getActiveDefinition(resource);
	if (!definition || !definition.steps.length) return;
	const pool = await getPool();
	const instRes = await pool
		.request()
		.input('definition_id', sql.VarChar(20), definition.id)
		.input('entity_id', sql.VarChar(20), entityId)
		.query(
			'SELECT * FROM workflow_instances WHERE definition_id = @definition_id AND entity_id = @entity_id ORDER BY created_at DESC OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY',
		);
	const instance = instRes.recordset[0];
	if (!instance) {
		// Chưa có instance: bước đầu sẽ được tạo khi có người quyết định lần đầu
		assertAssigned(definition.steps[0].approver_role_id, actor);
		return;
	}
	if (instance.status !== 'in_progress') {
		const { hasPermission } = require('../../permissions/authz');
		if (hasPermission(actor, 'workflows', 'manage')) return;
		throw httpError(409, 'Quy trình duyệt của đề tài đã kết thúc.');
	}
	const task = await getCurrentTask(instance.id);
	if (!task) throw httpError(409, 'Không tìm thấy nhiệm vụ duyệt đang chờ.');
	assertAssigned(task.assignee_role_id, actor);
};

// "Việc của tôi" (portal/myTasksService): trong `entityIds` (hồ sơ đang chờ duyệt mà actor có
// quyền duyệt), giữ lại hồ sơ actor được quyết định NGAY — cùng luật với assertActorMayDecide /
// advance (chặn 403 / 409 ở /approve), tính theo lô:
//   - không có định nghĩa active (hoặc bảng chưa migrate) ⇒ giữ tất cả: đường duyệt 1 bước;
//   - chưa có quy trình ⇒ theo vai trò duyệt của bước 1;
//   - quy trình đã kết thúc ⇒ chỉ người có workflows:manage;
//   - đúng 1 nhiệm vụ chờ ⇒ theo vai trò được phân công của nhiệm vụ đó;
//   - không có / hơn 1 nhiệm vụ chờ ⇒ bỏ (route trả 409 cho mọi người).
// Trước đây "Việc của tôi" chỉ xét quyền topics:approve ⇒ khi bật quy trình nhiều bước, ai có
// quyền duyệt cũng thấy mọi đề tài chờ duyệt, bấm vào thì bị 403 vì không phải bước của mình.
const filterDecidableIds = async (resource, entityIds, actor) => {
	const ids = [...new Set(entityIds)];
	if (!ids.length) return ids;
	let definition;
	try {
		definition = await getActiveDefinition(resource);
	} catch (err) {
		if (isMissingTable(err)) return ids;
		throw err;
	}
	if (!definition || !definition.steps.length) return ids;
	const pool = await getPool();
	const req = pool.request().input('definition_id', sql.VarChar(20), definition.id);
	ids.forEach((id, i) => req.input(`e${i}`, sql.VarChar(20), id));
	const r = await req.query(`
      SELECT DISTINCT ON (i.entity_id) i.entity_id, i.status,
             (SELECT COUNT(*) FROM workflow_tasks t
              WHERE t.instance_id = i.id AND t.status = 'pending') AS pending_count,
             (SELECT MIN(t.assignee_role_id) FROM workflow_tasks t
              WHERE t.instance_id = i.id AND t.status = 'pending') AS assignee_role_id
      FROM workflow_instances i
      WHERE i.definition_id = @definition_id
        AND i.entity_id IN (${ids.map((_, i) => `@e${i}`).join(', ')})
      ORDER BY i.entity_id, i.created_at DESC`);
	const byEntity = new Map(r.recordset.map((row) => [row.entity_id, row]));
	const { hasPermission } = require('../../permissions/authz');
	return ids.filter((id) => {
		const inst = byEntity.get(id);
		if (!inst) return isAssigned(definition.steps[0].approver_role_id, actor);
		if (inst.status !== 'in_progress') return hasPermission(actor, 'workflows', 'manage');
		if (Number(inst.pending_count) !== 1) return false;
		return isAssigned(inst.assignee_role_id, actor);
	});
};

// Đổi status đề tài bằng PUT /topics/:id (topicService.update) khi đang có quy trình
// duyệt active sẽ bỏ qua bước/người được phân công. Chỉ người có workflows:manage (sửa
// dữ liệu) được đổi thẳng; engine tự ghi status trong transaction riêng của nó nên không qua đây.
// Trả true nếu status gửi lên trùng status hiện tại (form sửa luôn gửi kèm ⇒ bỏ qua
// trường này), false nếu không cần chặn; ném 409 nếu là thay đổi thật bị cấm.
const guardDirectStatusWrite = async (actor, newStatus, currentStatus) => {
	const { hasPermission } = require('../../permissions/authz');
	if (newStatus === undefined || hasPermission(actor, 'workflows', 'manage')) return false;
	if (!(await hasActiveDefinition('topics'))) return false;
	if (newStatus === currentStatus) return true;
	throw httpError(
		409,
		'Đề tài đang áp dụng quy trình duyệt nhiều bước — dùng chức năng Phê duyệt để đổi trạng thái.',
	);
};

// decision: 'approved' | 'rejected'. Trả về trạng thái mới nhất của instance.
const advance = async (resource, entityId, decision, actor, comment) => {
	if (!['approved', 'rejected'].includes(decision)) {
		throw httpError(400, 'Quyết định không hợp lệ cho quy trình duyệt (chỉ approved/rejected).');
	}
	const definition = await getActiveDefinition(resource);
	if (!definition || !definition.steps.length) {
		throw httpError(400, 'Chưa cấu hình quy trình duyệt hợp lệ cho loại đối tượng này.');
	}
	// Đề tài không còn chờ duyệt thì báo ngay — không tạo quy trình / nhiệm vụ mới cho nó.
	// Kiểm lại có khoá trong transaction bên dưới.
	if (resource === 'topics') {
		const { assertDecidable } = require('./topicApprovalService');
		await assertDecidable(entityId, [TOPIC_DECIDABLE]);
	}

	const instance = await getOrCreateInstance(definition, entityId, actor.id);
	if (instance.status !== 'in_progress') {
		return {
			instance_id: instance.id,
			status: instance.status,
			current_step: instance.current_step,
			total_steps: definition.steps.length,
		};
	}

	const task = await getCurrentTask(instance.id);
	if (!task) {
		throw httpError(409, 'Không tìm thấy nhiệm vụ duyệt đang chờ.');
	}

	assertAssigned(task.assignee_role_id, actor);

	// Ghi quyết định + chuyển trạng thái quy trình + tạo nhiệm vụ kế tiếp trong 1 transaction:
	// lỗi giữa chừng thì quay lui hết — nhiệm vụ vẫn 'pending', bấm duyệt lại chạy lại đủ các bước
	// (trước đây: đóng nhiệm vụ / đổi bước xong mà tạo nhiệm vụ mới lỗi ⇒ kẹt, không còn việc chờ).
	// Kết quả cuối (duyệt / từ chối) ghi vào hồ sơ TRƯỚC khi commit: ghi hồ sơ lỗi ⇒ rollback, quy
	// trình không bị đánh dấu xong khi hồ sơ chưa đổi (lần thử lại trước đây trả 'approved' và bỏ qua).
	const result = await withTransaction(async (tx) => {
		// Người thao tác cho trigger audit (approvals.updated_by...)
		await withActor(tx, actor.id);
		if (resource === 'topics') await lockDecidableTopic(tx, entityId);
		// Chỉ ghi quyết định khi bước vẫn đang chờ — 2 người bấm duyệt cùng lúc thì
		// người sau nhận 409, không đẩy quy trình đi thêm 1 bước ngoài ý muốn.
		const decided = await tx
			.request()
			.input('id', sql.VarChar(20), task.id)
			.input('status', sql.VarChar(20), decision)
			.input('decided_by', sql.VarChar(20), actor.id)
			.input('comment', sql.NVarChar(sql.MAX), comment || null).query(`
			${updateReturning(
				`UPDATE workflow_tasks SET status = @status, decided_by = @decided_by, decided_at = ${nowSql},
				comment = @comment, updated_at = ${nowSql}, updated_by = @decided_by`,
				"id = @id AND status = 'pending'",
				[['new.id', 'id', 'VARCHAR(20)']],
			)}`);
		if (decided.recordset.length !== 1) {
			throw httpError(409, 'Bước duyệt này vừa được người khác xử lý, vui lòng tải lại.');
		}

		const nextStep =
			decision === 'approved'
				? definition.steps.find((s) => s.step_order === instance.current_step + 1)
				: null;
		if (!nextStep) {
			// Kết thúc: từ chối, hoặc duyệt ở bước cuối
			await tx
				.request()
				.input('id', sql.VarChar(20), instance.id)
				.input('status', sql.VarChar(20), decision)
				.input('actor_id', sql.VarChar(20), actor.id)
				.query(
					`UPDATE workflow_instances SET status = @status, updated_at = ${nowSql}, updated_by = @actor_id WHERE id = @id`,
				);
			await applyOutcomeToEntity(tx, resource, entityId, decision, actor.id, comment);
			return { status: decision, current_step: instance.current_step, finished: true };
		}

		await tx
			.request()
			.input('id', sql.VarChar(20), instance.id)
			.input('step', sql.Int, nextStep.step_order)
			.input('actor_id', sql.VarChar(20), actor.id)
			.query(
				`UPDATE workflow_instances SET current_step = @step, updated_at = ${nowSql}, updated_by = @actor_id WHERE id = @id`,
			);
		await tx
			.request()
			.input('instance_id', sql.VarChar(20), instance.id)
			.input('step_id', sql.VarChar(20), nextStep.id)
			.input('assignee_role_id', sql.VarChar(20), nextStep.approver_role_id || null)
			.input('actor_id', sql.VarChar(20), actor.id)
			.input('new_id', sql.VarChar(20), randomId('WFT', 17)).query(`
        INSERT INTO workflow_tasks (id, instance_id, step_id, assignee_role_id, created_by)
        VALUES (@new_id, @instance_id, @step_id, @assignee_role_id, @actor_id);
      `);
		return { status: 'in_progress', current_step: nextStep.step_order, finished: false };
	});
	const { finished, ...state } = result;
	// Kết quả cuối đã ghi vào đề tài ⇒ thông báo cho người tạo + thành viên (TOPIC_RESULT) như
	// đường duyệt 1 bước — sau commit, ngoài transaction.
	if (finished && resource === 'topics') {
		const { notifyTopicDecision } = require('./topicApprovalService');
		await notifyTopicDecision(entityId, decision, comment);
		broadcast('update', { entity: 'topic' });
	}
	broadcast('update', { entity: 'workflow_instance' });
	return {
		instance_id: instance.id,
		...state,
		total_steps: definition.steps.length,
	};
};

const getStatusForEntity = async (resource, entityId) => {
	const pool = await getPool();
	// Màn Phê duyệt gọi cho mọi đề tài chờ duyệt ⇒ bảng chưa migrate thì coi như không có quy trình
	const definition = await getActiveDefinition(resource).catch((err) => {
		if (isMissingTable(err)) return null;
		throw err;
	});
	if (!definition) return null;
	const instRes = await pool
		.request()
		.input('definition_id', sql.VarChar(20), definition.id)
		.input('entity_id', sql.VarChar(20), entityId)
		.query(
			'SELECT * FROM workflow_instances WHERE definition_id = @definition_id AND entity_id = @entity_id ORDER BY created_at DESC OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY',
		);
	const instance = instRes.recordset[0];
	// Tên các bước để màn Phê duyệt hiện "Bước 2/3 · Giám đốc duyệt"
	const steps = definition.steps.map((s) => ({ step_order: s.step_order, name: s.name }));
	if (!instance)
		return {
			definition_name: definition.name,
			total_steps: definition.steps.length,
			steps,
			status: null,
			current_step: null,
		};
	const tasksRes = await pool
		.request()
		.input('instance_id', sql.VarChar(20), instance.id)
		.query('SELECT * FROM workflow_tasks WHERE instance_id = @instance_id ORDER BY id ASC');
	return {
		definition_name: definition.name,
		total_steps: definition.steps.length,
		steps,
		status: instance.status,
		current_step: instance.current_step,
		tasks: tasksRes.recordset,
	};
};

module.exports = {
	hasActiveDefinition,
	listDefinitions,
	getDefinition,
	createDefinition,
	updateDefinition,
	removeDefinition,
	advance,
	assertActorMayDecide,
	filterDecidableIds,
	guardDirectStatusWrite,
	closeOpenInstances,
	closeOpenInstancesSql,
	getStatusForEntity,
};
