/**
 * workflowEngineService.js — engine chạy SONG SONG với đường duyệt 1 bước cũ
 * (sp_approve_topic). Mặc định KHÔNG có workflow_definitions nào active nên
 * KHÔNG ảnh hưởng gì tới hành vi hiện tại — chỉ kích hoạt khi admin chủ động
 * tạo + bật 1 định nghĩa cho đúng resource (xem 2026-10-06_workflow_engine.sql).
 *
 * v1 chỉ hỗ trợ resource 'topics' ở bước cuối (gọi topicService.update để đổi
 * status thật) — muốn dùng cho resource khác cần thêm nhánh tương tự, KHÔNG
 * tự suy diễn generic vì mỗi resource có luật đổi trạng thái riêng.
 */
const { getPool, sql, updateReturning, nowSql, withTransaction } = require('../../config/db');
const { randomId } = require('../../utils/idGenerator');
const { isMissingTable } = require('../../utils/dbErrors');
const { broadcast } = require('../events/eventService');
const { httpError } = require('../../utils/httpError');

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

const updateDefinition = async (id, data, actorId) => {
	const current = await getDefinition(id);
	if (!current) return null;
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
		if (Array.isArray(data.steps)) await setSteps(id, data.steps, actorId, tx);
	});
	broadcast('update', { entity: 'workflow_definition' });
	return getDefinition(id);
};

const removeDefinition = async (id) => {
	const pool = await getPool();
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
	const instanceId = randomId('WFI', 17);
	// Instance + nhiệm vụ đầu trong 1 transaction: không để instance "đang chạy" mà không có việc chờ
	await withTransaction(async (tx) => {
		await tx
			.request()
			.input('definition_id', sql.VarChar(20), definition.id)
			.input('entity_id', sql.VarChar(20), entityId)
			.input('actor_id', sql.VarChar(20), actorId || null)
			.input('new_id', sql.VarChar(20), instanceId).query(`
      INSERT INTO workflow_instances (id, definition_id, entity_id, created_by) VALUES (@new_id, @definition_id, @entity_id, @actor_id);
    `);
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

	const instRes = await pool
		.request()
		.input('id', sql.VarChar(20), instanceId)
		.query('SELECT * FROM workflow_instances WHERE id = @id');
	return instRes.recordset[0];
};

const getCurrentTask = async (instanceId) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('instance_id', sql.VarChar(20), instanceId)
		.query(
			"SELECT * FROM workflow_tasks WHERE instance_id = @instance_id AND status = 'pending' ORDER BY id DESC",
		);
	return r.recordset[0] || null;
};

// Chỉ resource 'topics' được nối vào topicService ở v1 — resource khác nếu
// dùng workflow sẽ dừng lại ở trạng thái instance (approved/rejected) mà
// KHÔNG tự đổi status của đối tượng gốc (chưa có nhánh xử lý).
const applyOutcomeToEntity = async (resource, entityId, outcome, actorId) => {
	if (resource !== 'topics') return;
	// require trong hàm để tránh vòng lặp require ở đầu file (topicService không cần biết workflow engine)
	const topicService = require('./topicService');
	await topicService.update(entityId, { status: outcome }, actorId, true);
};

// Người gọi được quyết định bước đang chờ khi: giữ workflows:manage, bước không
// gán vai trò nào, hoặc đúng vai trò được phân công.
const assertAssigned = (assigneeRoleId, actor) => {
	// require trong hàm để tránh vòng lặp require ở đầu file (giống applyOutcomeToEntity)
	const { hasPermission } = require('../../permissions/authz');
	const authorized =
		hasPermission(actor, 'workflows', 'manage') ||
		!assigneeRoleId ||
		assigneeRoleId === actor.role_id;
	if (!authorized) {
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

// Đổi status đề tài bằng PUT /topics/:id (topicService.update) khi đang có quy trình
// duyệt active sẽ bỏ qua bước/người được phân công. Chỉ người có workflows:manage (sửa
// dữ liệu) được đổi thẳng; engine tự gọi update(..., true) nên không qua đây.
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
			await applyOutcomeToEntity(resource, entityId, decision, actor.id);
			return { status: decision, current_step: instance.current_step };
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
		return { status: 'in_progress', current_step: nextStep.step_order };
	});
	broadcast('update', { entity: 'workflow_instance' });
	return {
		instance_id: instance.id,
		...result,
		total_steps: definition.steps.length,
	};
};

const getStatusForEntity = async (resource, entityId) => {
	const pool = await getPool();
	const definition = await getActiveDefinition(resource);
	if (!definition) return null;
	const instRes = await pool
		.request()
		.input('definition_id', sql.VarChar(20), definition.id)
		.input('entity_id', sql.VarChar(20), entityId)
		.query(
			'SELECT * FROM workflow_instances WHERE definition_id = @definition_id AND entity_id = @entity_id ORDER BY created_at DESC OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY',
		);
	const instance = instRes.recordset[0];
	if (!instance)
		return {
			definition_name: definition.name,
			total_steps: definition.steps.length,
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
	guardDirectStatusWrite,
	getStatusForEntity,
};
