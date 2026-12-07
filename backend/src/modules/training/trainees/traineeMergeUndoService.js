// Lịch sử gộp + hoàn tác gộp học viên (migration 2027-01-30_hoan_tac_gop_hoc_vien.sql).
//
// MỘT LẦN GỘP = các dòng trainee_merge_log cùng kept_id + merged_at (cùng transaction của
// traineeMergeService.merge). Hoàn tác cả lần gộp, trong 1 transaction:
//   - hồ sơ giữ lại: trả các trường về kept_before. Nhật ký mới có keep_after (hồ sơ ngay sau
//     khi gộp) → trường đã bị sửa tiếp sau khi gộp thì giữ giá trị hiện tại;
//   - hồ sơ bị gộp: mở lại (hidden_at, is_active, merged_into_id, CCCD, tài khoản như ảnh chụp);
//   - chuyển ngược các dòng trong moved_json (ghi danh, hồ sơ PDF + file, ngón vân tay, lượt
//     chấm, mã đã ghép trên máy); xoá mã ghép mà lần gộp tạo thêm; lượt chấm của các mã đó
//     nhận SAU khi gộp (đã tính cho hồ sơ giữ lại) cũng trả về — điểm danh theo ghi danh nên
//     tự đi theo ghi danh;
//   - hồ sơ từng gộp vào hồ sơ bị gộp (merged_into_id đã trỏ sang hồ sơ giữ lại) trỏ lại;
//   - hạn đẩy tay xuống máy + trường tùy chỉnh: trả lại nếu nhật ký có (manual_before,
//     custom_before); nhật ký cũ không có thì giữ nguyên và cảnh báo;
//   - đánh dấu undone_at; tùy chọn đánh dấu các hồ sơ là những người khác nhau.
// Chặn: đã hoàn tác; hồ sơ giữ lại đã bị gộp tiếp, hoặc còn lần gộp SAU vào nó chưa hoàn tác
// (hoàn tác theo thứ tự ngược); hồ sơ bị gộp đã bị đổi; CCCD / tài khoản của hồ sơ bị gộp nay
// đã thuộc hồ sơ khác.
const { getPool, sql, withActorTransaction, nowSql, jsonValues } = require('../../../config/db');
const { broadcast } = require('../../events/eventService');
const { httpError } = require('../../../utils/httpError');
const personService = require('../../persons/personService');
const {
	MERGE_FIELDS,
	KEEP_ACCOUNT_FIELDS,
	PIN_LINK_ENTITY,
	dateKey,
	parseJson,
	isBlank,
} = require('./traineeMergeService');
const { canReadSensitive, maskSensitive } = require('./traineeListService');

const RESTORE_FIELDS = [...MERGE_FIELDS, ...KEEP_ACCOUNT_FIELDS];
const BOOL_FIELDS = new Set(['account_granted', 'is_employee', 'is_active']);
const isDateField = (f) => f === 'dob' || f.endsWith('_date');

/** Giá trị đem so sánh (Date ↔ chuỗi ISO trong ảnh chụp jsonb, bool, số). */
const norm = (f, v) => {
	if (BOOL_FIELDS.has(f)) return v === true || v === 1 || v === 'true';
	if (isBlank(v)) return null;
	if (isDateField(f)) return dateKey(v);
	if (f === 'account_granted_at') return new Date(v).toISOString();
	return String(v);
};

/** Giá trị ghi xuống DB từ ảnh chụp jsonb. */
const toInput = (f, v) => {
	if (BOOL_FIELDS.has(f)) return norm(f, v);
	if (isBlank(v)) return null;
	if (isDateField(f)) return dateKey(v);
	if (f === 'account_granted_at') return new Date(v);
	return v;
};

/**
 * Trường của hồ sơ giữ lại sẽ trả về: set { trường: giá trị cũ }, kept = trường đã bị sửa sau
 * khi gộp (giữ nguyên). after null (nhật ký cũ) ⇒ trả mọi trường khác kept_before.
 */
const planKeep = (current, before, after) => {
	const set = {};
	const kept = [];
	for (const [f] of RESTORE_FIELDS) {
		const cur = norm(f, current[f]);
		if (cur === norm(f, before[f])) continue;
		if (after && cur !== norm(f, after[f])) kept.push(f);
		else set[f] = before[f] ?? null;
	}
	return { set, kept };
};

const BATCH_WHERE = `(l.kept_id, l.merged_at) = (SELECT x.kept_id, x.merged_at FROM trainee_merge_log x WHERE x.id = @id)`;

/** Dòng nhật ký của lần gộp chứa logId (đã parse jsonb). */
const loadBatch = async (runner, logId, lock) => {
	const rows = (
		await runner
			.request()
			.input('id', sql.BigInt, logId)
			.query(
				`SELECT l.* FROM trainee_merge_log l WHERE ${BATCH_WHERE} ORDER BY l.id${lock ? ' FOR UPDATE' : ''}`,
			)
	).recordset.map((r) => ({
		...r,
		merged_snapshot: parseJson(r.merged_snapshot) ?? {},
		kept_before: parseJson(r.kept_before) ?? {},
		moved_json: parseJson(r.moved_json) ?? {},
	}));
	if (!rows.length) throw httpError(404, 'Không tìm thấy lần gộp này.');
	return rows;
};

const loadTrainees = async (runner, ids, lock) =>
	new Map(
		(
			await runner
				.request()
				.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids))
				.query(
					`SELECT * FROM trainees WHERE id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })} ORDER BY id${lock ? ' FOR UPDATE' : ''}`,
				)
		).recordset.map((t) => [t.id, t]),
	);

/** Ai đang giữ CCCD / tài khoản (ngoài các hồ sơ của lần gộp). */
const holders = async (runner, col, values, excludeIds) => {
	if (!values.length) return [];
	return (
		await runner
			.request()
			.input('vals', sql.NVarChar(sql.MAX), JSON.stringify(values))
			.input('ex', sql.NVarChar(sql.MAX), JSON.stringify(excludeIds))
			.query(`SELECT id, full_name, ${col} AS v FROM trainees
			        WHERE ${col} IN ${jsonValues('@vals', { type: 'VARCHAR(20)' })}
			          AND id NOT IN ${jsonValues('@ex', { type: 'VARCHAR(20)' })}`)
	).recordset;
};

const label = (t) => `${t.full_name} (${t.id})`;

/** Kiểm tra + kế hoạch hoàn tác. runner = pool (xem trước) hoặc tx đã khóa dòng. */
const buildPlan = async (runner, logId, lock = false) => {
	const rows = await loadBatch(runner, logId, lock);
	const head = rows[0];
	const k = head.kept_id;
	const sourceIds = rows.map((r) => r.merged_id);
	const trainees = await loadTrainees(runner, [k, ...sourceIds], lock);
	const keep = trainees.get(k);
	const blockers = [];
	const warnings = [];

	if (rows.some((r) => r.undone_at)) blockers.push('Lần gộp này đã được hoàn tác.');
	if (!keep) blockers.push(`Không còn hồ sơ giữ lại ${k}.`);
	else if (keep.hidden_at)
		blockers.push(
			keep.merged_into_id
				? `Hồ sơ giữ lại ${label(keep)} đã được gộp tiếp vào ${keep.merged_into_id} — hoàn tác lần gộp đó trước.`
				: `Hồ sơ giữ lại ${label(keep)} đã bị xóa.`,
		);
	const later = (
		await runner.request().input('k', sql.VarChar(20), k).input('at', sql.DateTime2, head.merged_at)
			.query(`
        SELECT DISTINCT merged_at FROM trainee_merge_log
        WHERE kept_id = @k AND merged_at > @at AND undone_at IS NULL ORDER BY merged_at`)
	).recordset;
	if (later.length)
		blockers.push(
			`Sau lần này, hồ sơ ${k} còn được gộp thêm ${later.length} lần — hoàn tác các lần sau trước.`,
		);
	// Hồ sơ giữ lại đã gộp tiếp thì merged_into_id của hồ sơ bị gộp trỏ tới hồ sơ sau — lý do
	// chặn ở trên là đủ
	for (const r of keep && !keep.hidden_at ? rows : []) {
		const t = trainees.get(r.merged_id);
		if (!t) blockers.push(`Không còn hồ sơ ${r.merged_id}.`);
		else if (!t.hidden_at || t.merged_into_id !== k)
			blockers.push(`Hồ sơ ${label(t)} không còn ở trạng thái đã gộp vào ${k}.`);
	}

	// Hồ sơ giữ lại: nhật ký mới có keep_after, mọi dòng của lần gộp giống nhau
	const after = head.moved_json.keep_after ?? null;
	const keepPlan = keep ? planKeep(keep, head.kept_before, after) : { set: {}, kept: [] };
	const keepFinal = (f) => (f in keepPlan.set ? keepPlan.set[f] : keep?.[f]);

	// CCCD / tài khoản của hồ sơ bị gộp phải còn trống khi trả lại
	const batchIds = [k, ...sourceIds];
	const snaps = rows.map((r) => r.merged_snapshot);
	for (const [col, what] of [
		['national_id', 'CCCD'],
		['user_id', 'Tài khoản đăng nhập'],
		['staff_user_id', 'Tài khoản nhân viên'],
	]) {
		const vals = snaps.map((s) => s[col]).filter((v) => !isBlank(v));
		for (const h of await holders(runner, col, vals, batchIds))
			blockers.push(`${what} của hồ sơ bị gộp nay thuộc ${label(h)}.`);
		for (const s of snaps)
			if (!isBlank(s[col]) && keep && norm(col, keepFinal(col)) === norm(col, s[col]))
				blockers.push(
					`${what} của ${label(s)} đã được sửa lại ở hồ sơ giữ lại sau khi gộp — sửa hồ sơ ${k} trước.`,
				);
	}

	// Trường đã sửa sau khi gộp (keepPlan.kept) trả về kept_fields — giao diện tự đặt nhãn
	if (!after)
		warnings.push(
			'Lần gộp này ghi nhật ký theo cách cũ: mọi thông tin của hồ sơ giữ lại trở về như trước khi gộp, kể cả phần sửa sau đó; trường tùy chỉnh và hạn giữ trên máy chấm công giữ nguyên.',
		);
	if (keep) {
		const added = (
			await runner
				.request()
				.input('k', sql.VarChar(20), k)
				.input('at', sql.DateTime2, head.merged_at).query(`
          SELECT CAST((SELECT COUNT(*) FROM course_enrollments WHERE trainee_id = @k AND created_at > @at) AS INTEGER) AS enrollments,
                 CAST((SELECT COUNT(*) FROM trainee_documents WHERE trainee_id = @k AND created_at > @at) AS INTEGER) AS documents`)
		).recordset[0];
		if (added?.enrollments || added?.documents)
			warnings.push(
				`Ghi danh / hồ sơ PDF thêm vào sau khi gộp (${added.enrollments} ghi danh, ${added.documents} hồ sơ) ở lại hồ sơ ${k}.`,
			);
	}

	return {
		rows,
		k,
		keep,
		trainees,
		keepPlan,
		blockers: [...new Set(blockers)],
		warnings,
	};
};

const countsOf = (m) => ({
	enrollments: m.enrollments?.length ?? 0,
	documents: m.documents?.length ?? 0,
	fingers: m.fingers?.length ?? 0,
	punches: m.punches?.length ?? 0,
	account: !!m.account,
});

/** Xem trước hoàn tác: lý do chặn, cảnh báo, trường của hồ sơ giữ lại sẽ đổi, dữ liệu trả về.
 *  CCCD trong field_changes (cả from lẫn to) bị che như traineeMergeService.preview khi actor
 *  không có trainees:read_sensitive — actor=null cũng bị che. */
const previewUndo = async (logId, actor = null) => {
	const canSee = canReadSensitive(actor);
	const shown = (field, v) =>
		field === 'national_id' ? maskSensitive({ national_id: v }, canSee).national_id : v;
	const pool = await getPool();
	const p = await buildPlan(pool, logId);
	const head = p.rows[0];
	return {
		id: head.id,
		merged_at: head.merged_at,
		kept: p.keep ? { id: p.keep.id, full_name: p.keep.full_name } : { id: p.k, full_name: null },
		merged: p.rows.map((r) => ({
			id: r.merged_id,
			full_name: r.merged_snapshot.full_name ?? null,
			restore: countsOf(r.moved_json),
		})),
		field_changes: Object.entries(p.keepPlan.set).map(([field, to]) => ({
			field,
			from: shown(field, p.keep?.[field] ?? null),
			to: shown(field, to),
		})),
		kept_fields: p.keepPlan.kept,
		blockers: p.blockers,
		warnings: p.warnings,
	};
};

const pairsJson = (m) =>
	JSON.stringify(
		[...(m.pin_links ?? []), ...(m.device_pins ?? [])].map((x) => ({
			device_id: Number(x.device_id),
			pin: String(x.pin),
		})),
	);
const PAIRS_IN = `(device_id, pin) IN (SELECT CAST(x->>'device_id' AS INTEGER), x->>'pin'
                                      FROM jsonb_array_elements(CAST(@pairs AS jsonb)) x)`;

/** Chuyển ngược dữ liệu của 1 hồ sơ bị gộp (s) từ hồ sơ giữ lại (k). */
const moveBack = async (tx, k, s, m, actorId) => {
	const req = () =>
		tx
			.request()
			.input('k', sql.VarChar(20), k)
			.input('s', sql.VarChar(20), s)
			.input('actor', sql.VarChar(20), actorId || null);
	/** UPDATE <table> SET <col> = s WHERE <col> = k AND <key> IN list */
	const back = async (table, col, key, type, list, extra = '') => {
		if (!list?.length) return;
		await req()
			.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(list.map(String)))
			.query(
				`UPDATE ${table} SET ${col} = @s WHERE ${col} = @k AND ${key} IN ${jsonValues('@ids', { type })}${extra}`,
			);
	};
	await back('course_enrollments', 'trainee_id', 'id', 'VARCHAR(20)', m.enrollments);
	await back('trainee_documents', 'trainee_id', 'id', 'VARCHAR(20)', m.documents);
	await back(
		'training_files',
		'entity_id',
		'id',
		'VARCHAR(20)',
		m.files,
		" AND entity_type = 'trainee_document'",
	);
	await back('trainee_fingerprints', 'trainee_id', 'finger_index', 'SMALLINT', m.fingers);
	await back('attendance_punches', 'trainee_id', 'id', 'BIGINT', m.punches);
	await back('shift_assignments', 'trainee_id', 'id', 'INT', m.shift_assignments);
	await back('staff_attendance', 'trainee_id', 'id', 'INT', m.attendance);

	const pairs = pairsJson(m);
	if (m.pin_links?.length || m.device_pins?.length) {
		// Lượt chấm của các mã này nhận sau khi gộp đã tính cho k
		await req()
			.input('pairs', sql.NVarChar(sql.MAX), pairs)
			.query(`UPDATE attendance_punches SET trainee_id = @s WHERE trainee_id = @k AND ${PAIRS_IN}`);
		if (m.pin_links?.length)
			await req()
				.input('pairs', sql.NVarChar(sql.MAX), JSON.stringify(m.pin_links))
				.query(
					`UPDATE attendance_device_pin_links SET trainee_id = @s WHERE trainee_id = @k AND ${PAIRS_IN}`,
				);
		if (m.device_pins?.length)
			await req()
				.input('pairs', sql.NVarChar(sql.MAX), JSON.stringify(m.device_pins))
				.query(`DELETE FROM attendance_device_pin_links WHERE trainee_id = @k AND ${PAIRS_IN}`);
	}

	// Hạn giữ trên máy chấm công của hồ sơ bị gộp (giữ lại xử lý ở undo, 1 lần cho cả lần gộp)
	if (m.manual_before?.merged)
		await req().input('until', sql.Date, m.manual_before.merged)
			.query(`INSERT INTO attendance_device_manual (trainee_id, until_date, created_by)
			        VALUES (@s, @until, @actor) ON CONFLICT (trainee_id) DO NOTHING`);
};

/** Trả hồ sơ giữ lại về hạn giữ trên máy / trường tùy chỉnh trước khi gộp (nhật ký mới). */
const restoreKeepExtras = async (tx, k, first, actorId) => {
	const req = () =>
		tx
			.request()
			.input('k', sql.VarChar(20), k)
			.input('actor', sql.VarChar(20), actorId || null);
	const mb = first.manual_before;
	if (mb && 'kept' in mb) {
		if (mb.kept)
			await req().input('until', sql.Date, mb.kept).query(`
        INSERT INTO attendance_device_manual AS tgt (trainee_id, until_date, created_by) VALUES (@k, @until, @actor)
        ON CONFLICT (trainee_id) DO UPDATE SET until_date = EXCLUDED.until_date,
          updated_at = ${nowSql}, updated_by = @actor`);
		else await req().query('DELETE FROM attendance_device_manual WHERE trainee_id = @k');
	}
	const cb = first.custom_before;
	if (cb && 'kept' in cb) {
		if (cb.kept)
			await req().input('data', sql.NVarChar(sql.MAX), JSON.stringify(cb.kept)).query(`
        UPDATE form_custom_values SET data = CAST(@data AS jsonb), updated_at = ${nowSql}, updated_by = @actor
        WHERE form_key = 'trainee' AND record_id = @k`);
		else
			await req().query(
				"DELETE FROM form_custom_values WHERE form_key = 'trainee' AND record_id = @k",
			);
	}
};

/**
 * Hoàn tác lần gộp chứa logId.
 * @param {number} logId
 * @param {{ dismiss?: boolean }} [opts] dismiss: đánh dấu các hồ sơ là những người khác nhau
 * @param {string} [actorId]
 */
const undoMerge = async (logId, { dismiss = false } = {}, actorId) => {
	let result;
	try {
		result = await withActorTransaction(actorId, async (tx) => {
			const p = await buildPlan(tx, logId, true);
			if (p.blockers.length) throw httpError(409, p.blockers.join(' '));
			const { k, rows } = p;
			const actor = () => tx.request().input('actor', sql.VarChar(20), actorId || null);

			// 1. Hồ sơ giữ lại trước — trả CCCD / tài khoản để hồ sơ bị gộp nhận lại (UNIQUE)
			const setFields = Object.keys(p.keepPlan.set);
			if (setFields.length) {
				const upd = actor().input('k', sql.VarChar(20), k);
				for (const [f, type] of RESTORE_FIELDS)
					if (f in p.keepPlan.set) upd.input(f, type, toInput(f, p.keepPlan.set[f]));
				await upd.query(`UPDATE trainees SET ${setFields.map((f) => `${f} = @${f}`).join(', ')},
				                        updated_at = ${nowSql}, updated_by = @actor WHERE id = @k`);
			}

			for (const r of rows) {
				const s = r.merged_id;
				const snap = r.merged_snapshot;
				// 2. Mở lại hồ sơ bị gộp như ảnh chụp
				await actor()
					.input('s', sql.VarChar(20), s)
					.input('national_id', sql.VarChar(20), toInput('national_id', snap.national_id))
					.input('user_id', sql.VarChar(20), snap.user_id ?? null)
					.input('account_granted', sql.Bit, norm('account_granted', snap.account_granted))
					.input(
						'account_granted_at',
						sql.DateTime2,
						toInput('account_granted_at', snap.account_granted_at),
					)
					.input('staff_user_id', sql.VarChar(20), snap.staff_user_id ?? null)
					.input('is_active', sql.Bit, norm('is_active', snap.is_active))
					.input('merged_into_id', sql.VarChar(20), snap.merged_into_id ?? null)
					.query(`UPDATE trainees SET hidden_at = NULL, merged_into_id = @merged_into_id,
					               national_id = @national_id, user_id = @user_id, account_granted = @account_granted,
					               account_granted_at = @account_granted_at, staff_user_id = @staff_user_id,
					               is_active = @is_active, updated_at = ${nowSql}, updated_by = @actor
					        WHERE id = @s`);
				// 3. Dữ liệu đã chuyển
				await moveBack(tx, k, s, r.moved_json, actorId);
				// 4. Hồ sơ từng gộp vào s (trực tiếp hoặc qua nhiều lần) trỏ lại s
				await tx.request().input('k', sql.VarChar(20), k).input('s', sql.VarChar(20), s).query(`
            WITH RECURSIVE d AS (
              SELECT merged_id FROM trainee_merge_log WHERE kept_id = @s AND undone_at IS NULL
              UNION
              SELECT l.merged_id FROM trainee_merge_log l JOIN d ON l.kept_id = d.merged_id
              WHERE l.undone_at IS NULL
            )
            UPDATE trainees SET merged_into_id = @s
            WHERE merged_into_id = @k AND id IN (SELECT merged_id FROM d)`);
			}
			await restoreKeepExtras(tx, k, rows[0].moved_json, actorId);

			await actor().input('ids', sql.NVarChar(sql.MAX), JSON.stringify(rows.map((r) => r.id)))
				.query(`UPDATE trainee_merge_log SET undone_at = ${nowSql}, undone_by = @actor
				        WHERE id IN ${jsonValues('@ids', { type: 'BIGINT' })}`);

			const all = [k, ...rows.map((r) => r.merged_id)];
			if (dismiss)
				for (let i = 0; i < all.length; i++)
					for (let j = i + 1; j < all.length; j++) {
						const [a, b] = [all[i], all[j]].sort();
						await actor().input('a', sql.VarChar(20), a).input('b', sql.VarChar(20), b)
							.query(`INSERT INTO trainee_duplicate_dismissals (a_id, b_id, created_by) VALUES (@a, @b, @actor)
							        ON CONFLICT (a_id, b_id) DO NOTHING`);
					}
			return {
				kept_id: k,
				restored_ids: rows.map((r) => r.merged_id),
				kept_fields: p.keepPlan.kept,
			};
		});
	} catch (e) {
		// CCCD vừa bị hồ sơ khác dùng giữa lúc kiểm tra và ghi
		if (e && e.code === '23505')
			throw httpError(
				409,
				'CCCD của hồ sơ bị gộp đang thuộc hồ sơ khác — kiểm tra lại rồi thử lại.',
			);
		throw e;
	}

	for (const id of [result.kept_id, ...result.restored_ids])
		await personService.syncPerson('trainees', id, { actorId });
	// Máy chấm công: đẩy lại hồ sơ vừa mở (mã cũ + vân tay trả về), bỏ mã ghép tạm
	broadcast('update', { entity: PIN_LINK_ENTITY });
	broadcast('update', { entity: 'trainee' });
	return result;
};

/**
 * Các lần gộp gần đây (mới nhất trước), mỗi lần 1 dòng.
 * @param {{ trainee_id?: string, limit?: number }} [opts]
 */
const listMerges = async ({ trainee_id: traineeId, limit = 50 } = {}) => {
	const pool = await getPool();
	const n = Math.min(Math.max(Number(limit) || 50, 1), 200);
	const req = pool.request().input('n', sql.Int, n);
	if (traineeId) req.input('tid', sql.VarChar(20), String(traineeId));
	const rows = (
		await req.query(`
      SELECT MIN(l.id) AS id, l.kept_id, l.merged_at, MAX(l.merged_by) AS merged_by,
             MAX(l.undone_at) AS undone_at, MAX(l.undone_by) AS undone_by,
             jsonb_agg(jsonb_build_object('id', l.merged_id, 'full_name', l.merged_snapshot->>'full_name')
                       ORDER BY l.id) AS merged,
             t.full_name AS kept_name, ub.full_name AS merged_by_name, uu.full_name AS undone_by_name
      FROM trainee_merge_log l
      LEFT JOIN trainees t ON t.id = l.kept_id
      LEFT JOIN users ub ON ub.id = l.merged_by
      LEFT JOIN users uu ON uu.id = l.undone_by
      ${
				traineeId
					? `WHERE (l.kept_id, l.merged_at) IN (SELECT x.kept_id, x.merged_at FROM trainee_merge_log x
					                                     WHERE x.kept_id = @tid OR x.merged_id = @tid)`
					: ''
			}
      GROUP BY l.kept_id, l.merged_at, t.full_name, ub.full_name, uu.full_name
      ORDER BY l.merged_at DESC LIMIT @n`)
	).recordset;
	return rows.map((r) => ({ ...r, merged: parseJson(r.merged) ?? [] }));
};

module.exports = { listMerges, previewUndo, undoMerge, planKeep };
