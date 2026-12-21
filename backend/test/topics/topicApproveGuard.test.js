// /topics/:id/approve chỉ ra quyết định cho đề tài đang chờ duyệt — trước đây server không
// kiểm, gọi thẳng API là đổi được đề tài đã từ chối / đã duyệt (kèm thông báo + dòng tiến
// độ sai). Job tự từ chối đề tài quá hạn bổ sung khai báo from: ['supplement'].
// Lịch sử duyệt lấy người / lúc RA QUYẾT ĐỊNH (topic_progress), không phải người nộp.
//
// Có quy trình duyệt nhiều bước active (workflowEngineService.advance) — cùng luật đó:
//   - chỉ đề tài 'submitted' mới được quyết định; trước đây engine không đọc status đề tài và
//     ghi kết quả bằng topicService.update(..., true) (bỏ qua mọi kiểm tra) ⇒ đề tài đã từ
//     chối / đã huỷ / nháp / đang bổ sung bị duyệt, đề tài đã duyệt bị từ chối;
//   - kết quả cuối ghi bằng UPDATE có điều kiện status = 'submitted' trong CÙNG transaction
//     với quyết định của bước; không dòng nào đổi ⇒ 409, hoàn tác cả bước;
//   - đề tài bị quyết định ngoài engine (đường cũ, job quá hạn bổ sung) ⇒ đóng quy trình đang chạy;
//   - ký số phiếu duyệt kiểm "còn chờ duyệt" ở cả hai chế độ;
//   - kết quả cuối của engine chạy phần chốt dùng chung với đường cũ (finalizeTopicDecision):
//     phiếu duyệt + dòng topic_progress (lịch sử duyệt) trong transaction, thông báo
//     TOPIC_RESULT sau commit — trước đây engine không ghi lịch sử, không thông báo.
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

let topicStatus = 'submitted';
const topicTitle = 'Ứng dụng AI trong chẩn đoán hình ảnh';
// Quy trình duyệt giả (bộ nhớ, không giao dịch — kiểm hoàn tác qua log COMMIT / ROLLBACK)
const wf = {
	active: false,
	steps: [{ id: 'WFS1', step_order: 1, approver_role_id: 'R_DIR' }],
	/** @type {any} */ instance: null,
	/** @type {any[]} */ tasks: [],
	/** @type {string | null} trạng thái câu khoá dòng đề tài thấy (giả lập người khác vừa đổi) */
	lockStatus: null,
	/** UPDATE kết quả cuối không đổi dòng nào (đề tài đổi giữa lúc khoá và lúc ghi) */
	finalMisses: false,
	/** INSERT workflow_instances đụng UNIQUE (người khác vừa tạo) */
	insertConflict: false,
	/** @type {any[]} */ closed: [],
	/** INSERT topic_progress lỗi (giả lập lỗi ghi lịch sử duyệt) */
	progressFails: false,
};
const resetWf = (active = true) => {
	wf.active = active;
	wf.steps = [{ id: 'WFS1', step_order: 1, approver_role_id: 'R_DIR' }];
	wf.instance = null;
	wf.tasks = [];
	wf.lockStatus = null;
	wf.finalMisses = false;
	wf.insertConflict = false;
	wf.closed = [];
	wf.progressFails = false;
};

const log = install(async (text, inputs) => {
	// ── quy trình duyệt
	if (/SELECT 1 AS x WHERE EXISTS \(SELECT 1 FROM workflow_definitions/.test(text))
		return wf.active ? [{ x: 1 }] : [];
	if (/SELECT \* FROM workflow_definitions WHERE resource/.test(text))
		return wf.active ? [{ id: 'WFD1', resource: 'topics' }] : [];
	if (/SELECT \* FROM workflow_steps/.test(text)) return wf.steps;
	if (/SELECT \* FROM workflow_instances WHERE definition_id/.test(text))
		return wf.instance ? [wf.instance] : [];
	if (/SELECT \* FROM workflow_instances WHERE id = @id/.test(text))
		return wf.instance?.id === inputs.id ? [wf.instance] : [];
	if (/INSERT INTO workflow_instances/.test(text)) {
		if (wf.insertConflict) {
			wf.instance = { id: 'WFI_OTHER', status: 'in_progress', current_step: 1 };
			wf.tasks.push({ id: 'WFT_OTHER', status: 'pending', assignee_role_id: 'R_DIR' });
			return [];
		}
		wf.instance = { id: inputs.new_id, status: 'in_progress', current_step: 1 };
		return [{ id: inputs.new_id }];
	}
	if (/INSERT INTO workflow_tasks/.test(text)) {
		wf.tasks.push({
			id: inputs.new_id,
			status: 'pending',
			assignee_role_id: inputs.assignee_role_id,
		});
		return [{}];
	}
	if (
		/FROM workflow_tasks t[\s\S]*WHERE t\.instance_id = @instance_id AND t\.status = 'pending'/.test(
			text,
		)
	)
		return wf.tasks.filter((t) => t.status === 'pending').slice(-1);
	if (/UPDATE workflow_tasks SET status = @status, decided_by/.test(text)) {
		const t = wf.tasks.find((x) => x.id === inputs.id && x.status === 'pending');
		if (!t) return [];
		t.status = inputs.status;
		return [{ id: t.id }];
	}
	if (/UPDATE workflow_tasks SET status = @wf_status, decided_at/.test(text)) {
		wf.closed.push({ table: 'tasks', ...inputs });
		// closeOpenInstances chạy qua queryBatch — bản giả ghép cả lô thành 1 câu
		if (/UPDATE workflow_instances SET status = @wf_status/.test(text))
			wf.closed.push({ table: 'instances', ...inputs });
		return [{}];
	}
	if (/UPDATE workflow_instances SET status = @wf_status/.test(text)) {
		wf.closed.push({ table: 'instances', ...inputs });
		return [{}];
	}
	if (/UPDATE workflow_instances SET status = @status/.test(text)) {
		wf.instance.status = inputs.status;
		return [{}];
	}
	if (/UPDATE workflow_instances SET current_step/.test(text)) {
		wf.instance.current_step = inputs.step;
		return [{}];
	}
	// ── đề tài
	if (/SELECT status FROM topics WHERE id = @id FOR UPDATE/.test(text))
		return [{ status: wf.lockStatus ?? topicStatus }];
	if (/UPDATE topics SET status = @status, updated_at/.test(text)) {
		if (wf.finalMisses) return [];
		if (!/WHERE id = @id AND status = 'submitted'/.test(text) || topicStatus === 'submitted') {
			topicStatus = inputs.status;
			return [{}];
		}
		return [];
	}
	if (/SELECT 1 AS x FROM approvals/.test(text)) return [{ x: 1 }];
	if (/INSERT INTO topic_progress/.test(text) && wf.progressFails)
		throw new Error('progress insert failed');
	if (/UPDATE topics SET status = @decision/.test(text)) {
		const allowed = [...text.matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
		if (!allowed.includes(topicStatus)) return [];
		topicStatus = inputs.decision;
		return [{}];
	}
	if (/UPDATE topics SET status = 'submitted'[\s\S]*AND status = 'supplement'/.test(text)) {
		if (topicStatus !== 'supplement') return [];
		topicStatus = 'submitted';
		return [{}];
	}
	if (/SELECT status FROM topics/.test(text)) return [{ status: topicStatus }];
	if (/SELECT title FROM topics WHERE id = @topic_id/.test(text)) return [{ title: topicTitle }];
	return [];
});
require('../../src/utils/idGenerator').genProgressId = async () => 'TT_X_01';
const notif = require('../../src/modules/notifications/notificationService');
const pushed = [];
notif.pushWithEmail = async (type, title, ids, opts) => {
	pushed.push({ type, title, ids, opts });
};
require('../../src/modules/events/eventService').broadcast = () => {};
const svc = require('../../src/modules/topics/topicApprovalService');
const engine = require('../../src/modules/topics/workflowEngineService');
const signSvc = require('../../src/modules/topics/topicApprovalSignService');
const signCalls = [];
signSvc.signDecision = async (...a) => {
	signCalls.push(a);
	return { file: 'x' };
};
signSvc.attach = async () => null;
const ctrl = require('../../src/modules/topics/topicController');

const writes = (from) => log.slice(from).filter((l) => /^\s*(UPDATE|INSERT)/.test(l.text));
const idx = (from, re) => log.findIndex((l, i) => i >= from && re.test(l.text));

// Người duyệt được phân công bước (vai trò R_DIR), chỉ có topics:approve — không workflows:manage
const director = {
	id: 'U_DIR',
	role_id: 'R_DIR',
	permissions: new Set(['topics:read', 'topics:approve']),
	permissionScopes: new Map([
		['topics:read', 'all'],
		['topics:approve', 'all'],
	]),
};

test('đề tài đang chờ duyệt: ghi quyết định như cũ', async () => {
	resetWf(false);
	topicStatus = 'submitted';
	const r = await svc.approve('DT1', 'approved', 'Đạt', 'U1');
	assert.equal(r.decision, 'approved');
	assert.equal(topicStatus, 'approved');
});

for (const status of ['approved', 'rejected', 'supplement', 'draft']) {
	test(`đề tài "${status}": /approve bị chặn 409, không ghi phiếu / tiến độ`, async () => {
		resetWf(false);
		topicStatus = status;
		const from = log.length;
		await assert.rejects(svc.approve('DT1', 'approved', null, 'U1'), (e) => e.statusCode === 409);
		assert.equal(topicStatus, status);
		assert.deepEqual(
			writes(from).map((l) => l.text.trim().split(/\s+/).slice(0, 2).join(' ')),
			['UPDATE topics'],
		);
		await assert.rejects(svc.assertDecidable('DT1'), (e) => e.statusCode === 409);
	});
}

test('job quá hạn bổ sung: from supplement thì từ chối được, from không hợp lệ thì lỗi lập trình', async () => {
	resetWf(false);
	topicStatus = 'supplement';
	await svc.approve('DT1', 'rejected', 'Quá hạn', 'U1', { from: ['supplement'] });
	assert.equal(topicStatus, 'rejected');
	await assert.rejects(
		svc.approve('DT1', 'approved', null, 'U1', { from: ['approved'] }),
		/opts\.from/,
	);
});

test('nộp lại: đang bổ sung ⇒ chờ duyệt + báo người duyệt 1 lần; trạng thái khác ⇒ 409, không báo ai', async () => {
	pushed.length = 0;
	topicStatus = 'supplement';
	await svc.submit('DT1', 'U1');
	assert.equal(topicStatus, 'submitted');
	for (const status of ['submitted', 'approved', 'rejected', 'cancelled']) {
		topicStatus = status;
		const from = log.length;
		await assert.rejects(svc.submit('DT1', 'U1'), (e) => e.statusCode === 409);
		assert.equal(topicStatus, status);
		assert.ok(!writes(from).some((l) => /UPDATE approvals/.test(l.text)));
	}
	assert.deepEqual(
		pushed.map((p) => p.type),
		['topic_submitted'],
	);
});

test('lịch sử duyệt: dựng từ topic_progress (người / lúc quyết định) + phiếu đang chờ', async () => {
	const from = log.length;
	await svc.getApprovals('DT1');
	const sqlText = log[from].text;
	assert.match(sqlText, /FROM topic_progress tp/);
	assert.match(sqlText, /COALESCE\(a\.updated_by, a\.created_by\)/);
	assert.match(sqlText, /LEFT JOIN users u ON u\.id = h\.created_by/);
	assert.equal(log[from].inputs.l_approved, 'Đề tài được phê duyệt');
});

// ─── Có quy trình duyệt nhiều bước active ────────────────────────────────────────
for (const [status, decision] of [
	['rejected', 'approved'],
	['cancelled', 'approved'],
	['draft', 'approved'],
	['supplement', 'approved'],
	['approved', 'rejected'],
]) {
	test(`quy trình active, đề tài "${status}": advance ${decision} ⇒ 409, không tạo quy trình, không đổi đề tài`, async () => {
		resetWf();
		topicStatus = status;
		const from = log.length;
		await assert.rejects(
			engine.advance('topics', 'DT1', decision, director, null),
			(e) => e.statusCode === 409,
		);
		assert.equal(topicStatus, status);
		assert.equal(wf.instance, null);
		assert.deepEqual(writes(from), []);
	});

	test(`quy trình active, đề tài "${status}": đã có nhiệm vụ chờ (vd job vừa tự từ chối) ⇒ vẫn 409`, async () => {
		resetWf();
		topicStatus = status;
		wf.instance = { id: 'WFI1', status: 'in_progress', current_step: 1 };
		wf.tasks = [{ id: 'WFT1', status: 'pending', assignee_role_id: 'R_DIR' }];
		const from = log.length;
		await assert.rejects(
			engine.advance('topics', 'DT1', decision, director, null),
			(e) => e.statusCode === 409,
		);
		assert.equal(topicStatus, status);
		assert.equal(wf.tasks[0].status, 'pending');
		assert.deepEqual(writes(from), []);
	});
}

test('quy trình active, đề tài chờ duyệt: bước cuối ghi đề tài có điều kiện, cùng transaction với quyết định', async () => {
	resetWf();
	topicStatus = 'submitted';
	const from = log.length;
	const r = await engine.advance('topics', 'DT1', 'approved', director, 'Đạt');
	assert.equal(r.status, 'approved');
	assert.equal(topicStatus, 'approved');
	const decided = idx(from, /UPDATE workflow_tasks SET status = @status, decided_by/);
	const topicUpd = idx(from, /UPDATE topics SET status = @status, updated_at/);
	assert.ok(decided > 0 && topicUpd > decided);
	assert.match(log[topicUpd].text, /WHERE id = @id AND status = 'submitted'/);
	// không có COMMIT / ROLLBACK chen giữa ⇒ cùng 1 transaction
	const between = log.slice(decided, topicUpd).map((l) => l.text);
	assert.ok(!between.includes('COMMIT') && !between.includes('ROLLBACK'), between.join('\n'));
	// khoá dòng đề tài + người thao tác ghi đầu transaction đó
	const lock = idx(from, /SELECT status FROM topics WHERE id = @id FOR UPDATE/);
	assert.ok(lock > 0 && lock < decided);
	assert.ok(log.slice(lock, decided).every((l) => l.text !== 'COMMIT'));
	assert.ok(idx(from, /set_config\('app\.current_user_id'/) < lock);
	// phiếu duyệt ghi bằng phần chốt kết quả dùng chung với đường cũ (finalizeTopicDecision),
	// trong cùng transaction
	const apv = idx(from, /UPDATE approvals SET status = @decision, comment = @comment/);
	assert.ok(apv > topicUpd);
	assert.equal(log[apv].inputs.decision, 'approved');
	assert.equal(log[apv].inputs.comment, 'Đạt');
	assert.equal(log.slice(topicUpd, apv).filter((l) => l.text === 'COMMIT').length, 0);
});

// ─── Chốt kết quả dùng chung: engine ghi lịch sử duyệt + gửi thông báo như đường cũ ─────
const progressRows = (from) =>
	log.slice(from).filter((l) => /INSERT INTO topic_progress/.test(l.text));

test('quy trình active, bước cuối duyệt: ghi topic_progress (lịch sử duyệt) trước COMMIT, thông báo TOPIC_RESULT sau commit', async () => {
	resetWf();
	topicStatus = 'submitted';
	pushed.length = 0;
	const from = log.length;
	const pushedAt = [];
	const realPush = notif.pushWithEmail;
	notif.pushWithEmail = async (...a) => {
		pushedAt.push(log.length);
		return realPush(...a);
	};
	try {
		await engine.advance('topics', 'DT1', 'approved', director, 'Đạt yêu cầu');
	} finally {
		notif.pushWithEmail = realPush;
	}
	const rows = progressRows(from);
	assert.equal(rows.length, 1);
	assert.deepEqual(
		{
			status: rows[0].inputs.note_status,
			note: rows[0].inputs.comment,
			by: rows[0].inputs.actor_id,
			topic: rows[0].inputs.topic_id,
		},
		{ status: 'Đề tài được phê duyệt', note: 'Đạt yêu cầu', by: 'U_DIR', topic: 'DT1' },
	);
	const prog = idx(from, /INSERT INTO topic_progress/);
	const commit = log.findIndex((l, i) => i > prog && l.text === 'COMMIT');
	assert.ok(commit > prog);
	assert.ok(
		log
			.slice(idx(from, /UPDATE workflow_tasks SET status = @status/), prog)
			.every((l) => l.text !== 'COMMIT'),
		'ghi lịch sử cùng transaction với quyết định của bước',
	);
	// engine tự đóng quy trình của mình ⇒ không chạy câu "đóng quy trình ngoài engine"
	assert.deepEqual(wf.closed, []);
	assert.equal(pushed.length, 1);
	assert.equal(pushed[0].type, 'topic_approved');
	assert.equal(pushed[0].opts.mailEvent, 'TOPIC_RESULT');
	assert.equal(pushed[0].opts.message, 'Đạt yêu cầu');
	assert.equal(pushed[0].title, `Đề tài của bạn đã được phê duyệt: "${topicTitle}"`);
	assert.ok(pushedAt[0] > commit, 'thông báo gửi sau commit');
});

test('quy trình 2 bước: bước giữa không ghi lịch sử / không thông báo; từ chối ở bước 2 ⇒ ghi + thông báo từ chối', async () => {
	resetWf();
	wf.steps = [
		{ id: 'WFS1', step_order: 1, approver_role_id: 'R_DIR' },
		{ id: 'WFS2', step_order: 2, approver_role_id: 'R_DIR' },
	];
	topicStatus = 'submitted';
	pushed.length = 0;
	let from = log.length;
	await engine.advance('topics', 'DT1', 'approved', director, 'Khoa đồng ý');
	assert.equal(progressRows(from).length, 0);
	assert.equal(idx(from, /UPDATE approvals/), -1);
	assert.equal(pushed.length, 0);
	from = log.length;
	const r = await engine.advance('topics', 'DT1', 'rejected', director, 'Trùng đề tài khác');
	assert.equal(r.status, 'rejected');
	assert.equal(topicStatus, 'rejected');
	const rows = progressRows(from);
	assert.equal(rows.length, 1);
	assert.equal(rows[0].inputs.note_status, 'Đề tài bị từ chối');
	assert.equal(rows[0].inputs.comment, 'Trùng đề tài khác');
	assert.equal(pushed.length, 1);
	assert.equal(pushed[0].type, 'topic_rejected');
	assert.equal(pushed[0].opts.mailEvent, 'TOPIC_RESULT');
});

test('quy trình active: ghi lịch sử lỗi ⇒ ROLLBACK cả bước, không thông báo', async () => {
	resetWf();
	topicStatus = 'submitted';
	pushed.length = 0;
	wf.progressFails = true;
	const from = log.length;
	try {
		await assert.rejects(engine.advance('topics', 'DT1', 'approved', director, null), /progress/);
	} finally {
		wf.progressFails = false;
	}
	// (COMMIT trước đó là của transaction tạo quy trình + nhiệm vụ bước 1 — getOrCreateInstance)
	const decided = idx(from, /UPDATE workflow_tasks SET status = @status, decided_by/);
	assert.ok(decided > 0);
	const after = log.slice(decided).map((l) => l.text);
	assert.ok(after.includes('ROLLBACK'));
	assert.ok(!after.includes('COMMIT'));
	assert.equal(pushed.length, 0);
});

test('quy trình 2 bước: bước giữa không đổi đề tài; đề tài bị từ chối ngoài engine ⇒ bước sau 409', async () => {
	resetWf();
	wf.steps = [
		{ id: 'WFS1', step_order: 1, approver_role_id: 'R_DIR' },
		{ id: 'WFS2', step_order: 2, approver_role_id: 'R_DIR' },
	];
	topicStatus = 'submitted';
	const r1 = await engine.advance('topics', 'DT1', 'approved', director, null);
	assert.equal(r1.status, 'in_progress');
	assert.equal(topicStatus, 'submitted');
	// đề tài đổi trạng thái ngoài engine (vd quản trị sửa dữ liệu) — bước 2 không được quyết định
	topicStatus = 'rejected';
	const from = log.length;
	await assert.rejects(
		engine.advance('topics', 'DT1', 'approved', director, null),
		(e) => e.statusCode === 409,
	);
	assert.equal(topicStatus, 'rejected');
	assert.deepEqual(writes(from), []);
});

test('đua: kiểm trước thấy chờ duyệt nhưng lúc khoá đề tài đã bị từ chối ⇒ 409, ROLLBACK, bước chưa ghi', async () => {
	resetWf();
	topicStatus = 'submitted';
	wf.instance = { id: 'WFI1', status: 'in_progress', current_step: 1 };
	wf.tasks = [{ id: 'WFT1', status: 'pending', assignee_role_id: 'R_DIR' }];
	wf.lockStatus = 'rejected';
	const from = log.length;
	await assert.rejects(
		engine.advance('topics', 'DT1', 'approved', director, null),
		(e) => e.statusCode === 409,
	);
	assert.equal(wf.tasks[0].status, 'pending');
	assert.equal(topicStatus, 'submitted');
	assert.ok(log.slice(from).some((l) => l.text === 'ROLLBACK'));
	assert.equal(idx(from, /UPDATE workflow_tasks/), -1);
});

test('đua: UPDATE kết quả cuối không đổi dòng nào ⇒ 409 và ROLLBACK cả quyết định của bước', async () => {
	resetWf();
	topicStatus = 'submitted';
	wf.finalMisses = true;
	const from = log.length;
	await assert.rejects(
		engine.advance('topics', 'DT1', 'approved', director, null),
		(e) => e.statusCode === 409,
	);
	const decided = idx(from, /UPDATE workflow_tasks SET status = @status, decided_by/);
	assert.ok(decided > 0);
	const after = log.slice(decided).map((l) => l.text);
	assert.ok(after.indexOf('ROLLBACK') >= 0);
	assert.ok(after.indexOf('COMMIT') < 0 || after.indexOf('COMMIT') > after.indexOf('ROLLBACK'));
	assert.equal(topicStatus, 'submitted');
});

test('sai vai trò được phân công ⇒ 403 (đề tài chờ duyệt)', async () => {
	resetWf();
	topicStatus = 'submitted';
	const other = { ...director, id: 'U_OTHER', role_id: 'R_OTHER' };
	await assert.rejects(
		engine.advance('topics', 'DT1', 'approved', other, null),
		(e) => e.statusCode === 403,
	);
	assert.equal(topicStatus, 'submitted');
});

test('2 người tạo quy trình cùng lúc: INSERT đụng UNIQUE ⇒ dùng quy trình có sẵn, không tạo nhiệm vụ thứ 2', async () => {
	resetWf();
	topicStatus = 'submitted';
	wf.insertConflict = true;
	const from = log.length;
	const r = await engine.advance('topics', 'DT1', 'approved', director, null);
	assert.equal(r.instance_id, 'WFI_OTHER');
	const ins = log.slice(from).find((l) => /INSERT INTO workflow_instances/.test(l.text));
	assert.match(ins.text, /ON CONFLICT DO NOTHING RETURNING id/);
	assert.equal(idx(from, /INSERT INTO workflow_tasks/), -1);
	assert.equal(topicStatus, 'approved');
});

test('quyết định cuối ngoài engine (job quá hạn bổ sung từ chối) ⇒ đóng quy trình đang chạy trong cùng transaction', async () => {
	resetWf();
	topicStatus = 'supplement';
	const from = log.length;
	await svc.approve('DT1', 'rejected', 'Quá hạn', 'U_REQ', { from: ['supplement'] });
	assert.equal(topicStatus, 'rejected');
	assert.deepEqual(
		wf.closed.map((c) => [c.table, c.wf_status, c.wf_entity_id, c.wf_resource]),
		[
			['tasks', 'rejected', 'DT1', 'topics'],
			['instances', 'rejected', 'DT1', 'topics'],
		],
	);
	const close = idx(from, /UPDATE workflow_instances SET status = @wf_status/);
	const commit = log.findIndex((l, i) => i > from && l.text === 'COMMIT');
	assert.ok(close > 0 && close < commit, 'đóng quy trình trước COMMIT của quyết định');
});

test("'supplement' không phải quyết định cuối ⇒ không đóng quy trình (chờ nộp lại)", async () => {
	resetWf();
	topicStatus = 'submitted';
	await svc.approve('DT1', 'supplement', 'Bổ sung', 'U1');
	assert.equal(topicStatus, 'supplement');
	assert.deepEqual(wf.closed, []);
});

// ─── Controller: ký phiếu duyệt ─────────────────────────────────────────────────
const callApprove = async (body) => {
	const out = { status: 200, body: null };
	const res = {
		status(code) {
			out.status = code;
			return res;
		},
		json(b) {
			out.body = b;
			return res;
		},
	};
	let err = null;
	await ctrl.approve({ params: { id: 'DT1' }, body, user: director }, res, (e) => {
		err = e;
	});
	if (err) out.status = err.statusCode || err.status || 500;
	return out;
};

test('ký số khi có quy trình active: đề tài đã từ chối ⇒ 409 TRƯỚC khi ký phiếu', async () => {
	resetWf();
	topicStatus = 'rejected';
	signCalls.length = 0;
	const r = await callApprove({ status: 'approved', sign: true });
	assert.equal(r.status, 409);
	assert.equal(signCalls.length, 0);
	assert.equal(topicStatus, 'rejected');
});

test('ký số khi có quy trình active: đề tài chờ duyệt, đúng người ⇒ ký rồi ghi qua engine', async () => {
	resetWf();
	topicStatus = 'submitted';
	signCalls.length = 0;
	const r = await callApprove({ status: 'approved', sign: true });
	assert.equal(r.status, 200, JSON.stringify(r.body));
	assert.equal(signCalls.length, 1);
	assert.equal(topicStatus, 'approved');
});

// ─── Thông báo kết luận: kèm tên đề tài ─────────────────────────────────────────
test('thông báo / email kết luận ghi tên đề tài (trước chỉ "Đề tài của bạn…")', async () => {
	resetWf(false);
	topicStatus = 'submitted';
	pushed.length = 0;
	await svc.approve('DT1', 'supplement', 'Bổ sung dự toán', 'U1');
	assert.equal(pushed.length, 1);
	assert.equal(pushed[0].type, 'topic_supplement_requested');
	assert.equal(
		pushed[0].title,
		'Đề tài của bạn cần bổ sung thông tin: "Ứng dụng AI trong chẩn đoán hình ảnh"',
	);
	assert.deepEqual(
		{ refId: pushed[0].opts.refId, refType: pushed[0].opts.refType },
		{ refId: 'DT1', refType: 'topic' },
	);
});

test('withTopicName: tên dài cắt theo ký tự cho vừa NVarChar(255); không có tên thì giữ tiêu đề', () => {
	const prefix = 'Đề tài của bạn đã được phê duyệt';
	assert.equal(svc.withTopicName(prefix, null), prefix);
	assert.equal(svc.withTopicName(prefix, '   '), prefix);
	assert.equal(
		svc.withTopicName(prefix, ' Tên\n  có   xuống dòng '),
		`${prefix}: "Tên có xuống dòng"`,
	);
	const long = svc.withTopicName(prefix, 'Nghiên cứu '.repeat(60));
	assert.equal(Array.from(long).length, 255);
	assert.ok(long.endsWith('…"'));
	// Ký tự ngoài BMP không bị cắt đôi
	const astral = svc.withTopicName(prefix, '𝔸'.repeat(300));
	assert.equal(Array.from(astral).length, 255);
	assert.ok(astral.endsWith('𝔸…"'));
});
