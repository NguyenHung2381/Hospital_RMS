// Gộp học viên trùng (migration 2027-01-27_gop_hoc_vien_trung.sql).
//
// Nghi trùng (GET /trainees/duplicates): hai hồ sơ đang hiện cùng tên (không dấu, bỏ khoảng
// trắng thừa) và cùng ngày sinh / SĐT / email, hoặc cùng SĐT + ngày sinh (tên gõ khác). CCCD
// đã UNIQUE nên không thể trùng. Cặp đã đánh dấu "không phải cùng một người"
// (trainee_duplicate_dismissals) không hiện lại. Các cặp nối nhau thành nhóm.
//
// GỘP (POST /trainees/merge) — 1 transaction, mọi hồ sơ bị gộp → hồ sơ giữ lại:
//   - ghi danh, hồ sơ PDF (+ training_files của nó), lượt chấm vân tay, mã đã ghép trên máy,
//     giá trị trường tùy chỉnh (khóa nào hồ sơ giữ lại đã có thì giữ), đẩy tay xuống máy;
//   - vân tay: ngón hồ sơ giữ lại chưa có thì chuyển sang;
//   - mã HV cũ đang nằm trên máy chấm công: ghép (attendance_device_pin_links) sang hồ sơ giữ
//     lại để lượt chấm tới trước khi máy xoá mã cũ vẫn tính đúng người; hồ sơ bị gộp tắt
//     (is_active = false) nên đồng bộ tự xoá mã cũ khỏi máy và đẩy hồ sơ giữ lại xuống;
//   - tài khoản đăng nhập / tài khoản nhân viên: chuyển sang nếu hồ sơ giữ lại chưa có;
//   - thông tin cá nhân: chọn từng trường (fields), mặc định giữ của hồ sơ giữ lại, trống thì
//     lấy của hồ sơ bị gộp tạo sớm nhất; ghi chú ghép nối;
//   - hồ sơ bị gộp: ẩn (hidden_at), is_active = false, bỏ CCCD (nhường UNIQUE), merged_into_id;
//     ảnh chụp trước khi gộp + các dòng đã chuyển + hồ sơ giữ lại sau khi gộp, hạn đẩy tay và
//     trường tùy chỉnh trước khi gộp ghi vào trainee_merge_log — hoàn tác ở
//     traineeMergeUndoService.js.
// Chặn: hai hồ sơ cùng có tài khoản đăng nhập (hoặc cùng gắn tài khoản nhân viên khác nhau),
// hai hồ sơ cùng ghi danh 1 khóa / chương trình (UNIQUE ghi danh — xử lý tay trước).
const {
	getPool,
	sql,
	withActorTransaction,
	nowSql,
	updateReturning,
} = require('../../../config/db');
const { broadcast } = require('../../events/eventService');
const { httpError } = require('../../../utils/httpError');
const { normalizeGender } = require('../../../utils/gender');
const personService = require('../../persons/personService');
const { canReadSensitive, maskSensitive } = require('./traineeListService');
const { DOC_STATE_SQL } = require('./traineeDocumentSql');
const { dateKey } = require('../../../utils/vnDate');

// Báo đồng bộ máy chấm công qua sự kiện (deviceSyncService nghe bằng onUpdate) — không
// require module attendanceDevices: nó đã phụ thuộc training, gọi thẳng là vòng 2 chiều.
// Gộp cũng chuyển mã đã ghép trên máy nên dùng chung sự kiện của devicePinLinkService.
const PIN_LINK_ENTITY = 'attendance_device_pin_link';

const MAX_MERGE = 10;
const REASONS = ['NAME_DOB', 'NAME_PHONE', 'NAME_EMAIL', 'PHONE_DOB'];

/** Trường thông tin chọn được khi gộp: [cột, kiểu SQL] */
const MERGE_FIELDS = [
	['full_name', sql.NVarChar(150)],
	['dob', sql.Date],
	['gender', sql.VarChar(10)],
	['national_id', sql.VarChar(20)],
	['national_id_issued_date', sql.Date],
	['national_id_issued_place', sql.NVarChar(200)],
	['phone', sql.VarChar(20)],
	['email', sql.VarChar(100)],
	['address', sql.NVarChar(255)],
	['permanent_address', sql.NVarChar(255)],
	['birth_province', sql.NVarChar(100)],
	['trainee_type_id', sql.VarChar(20)],
	['department_id', sql.VarChar(20)],
	['workplace', sql.NVarChar(200)],
	['position', sql.NVarChar(100)],
	['qualification', sql.NVarChar(150)],
	['graduated_school', sql.NVarChar(200)],
	['graduated_year', sql.SmallInt],
	['graduated_date', sql.Date],
	['degree_issued_date', sql.Date],
	['avatar_url', sql.NVarChar(500)],
	['legacy_code', sql.NVarChar(30)],
	['notes', sql.NVarChar(sql.MAX)],
];
const FIELD_NAMES = MERGE_FIELDS.map(([f]) => f);

// ─── Nghi trùng ──────────────────────────────────────────────────────────────

// Khóa so khớp của hồ sơ đang hiện. SĐT: chỉ giữ chữ số, 84… → 0…, ít nhất 9 số.
const KEYS_CTE = `
  WITH k AS (
    SELECT id,
           lower(unaccent(regexp_replace(btrim(full_name), '\\s+', ' ', 'g'))) AS nk,
           dob,
           CASE WHEN length(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g')) >= 9
                THEN regexp_replace(regexp_replace(phone, '\\D', '', 'g'), '^84', '0') END AS pk,
           NULLIF(lower(btrim(COALESCE(email, ''))), '') AS ek
    FROM trainees WHERE hidden_at IS NULL
  )`;

const PAIRS_SQL = `${KEYS_CTE}
  SELECT p.a_id, p.b_id, p.reason FROM (
    SELECT a.id AS a_id, b.id AS b_id, 'NAME_DOB' AS reason FROM k a JOIN k b ON b.nk = a.nk AND b.dob = a.dob AND a.id < b.id
    UNION ALL
    SELECT a.id, b.id, 'NAME_PHONE' FROM k a JOIN k b ON b.nk = a.nk AND b.pk = a.pk AND a.id < b.id
    UNION ALL
    SELECT a.id, b.id, 'NAME_EMAIL' FROM k a JOIN k b ON b.nk = a.nk AND b.ek = a.ek AND a.id < b.id
    UNION ALL
    SELECT a.id, b.id, 'PHONE_DOB' FROM k a JOIN k b ON b.pk = a.pk AND b.dob = a.dob AND b.nk <> a.nk AND a.id < b.id
  ) p
  WHERE NOT EXISTS (SELECT 1 FROM trainee_duplicate_dismissals d WHERE d.a_id = p.a_id AND d.b_id = p.b_id)
  ORDER BY p.a_id, p.b_id`;

/** Nối các cặp thành nhóm (union-find). @param {{a_id: string, b_id: string, reason: string}[]} pairs */
const groupPairs = (pairs) => {
	const parent = new Map();
	const find = (x) => {
		if (!parent.has(x)) parent.set(x, x);
		let r = x;
		while (parent.get(r) !== r) r = parent.get(r);
		parent.set(x, r);
		return r;
	};
	for (const p of pairs) {
		const ra = find(p.a_id);
		const rb = find(p.b_id);
		if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
	}
	const groups = new Map();
	for (const p of pairs) {
		const root = find(p.a_id);
		if (!groups.has(root)) groups.set(root, { ids: new Set(), pairs: [] });
		const g = groups.get(root);
		g.ids.add(p.a_id);
		g.ids.add(p.b_id);
		const same = g.pairs.find((x) => x.a_id === p.a_id && x.b_id === p.b_id);
		if (same) same.reasons.push(p.reason);
		else g.pairs.push({ a_id: p.a_id, b_id: p.b_id, reasons: [p.reason] });
	}
	return [...groups.values()].map((g) => ({ ids: [...g.ids].sort(), pairs: g.pairs }));
};

const idsJson = (ids) => JSON.stringify(ids);
const IN_IDS = (col) =>
	`${col} IN (SELECT value FROM jsonb_array_elements_text(CAST(@ids AS jsonb)))`;

// Hồ sơ kèm số dữ liệu đi theo (để chọn hồ sơ giữ lại)
const MEMBER_SELECT = `
  SELECT t.*, tt.name AS trainee_type_name, d.name AS department_name,
         au.username AS account_username, ${DOC_STATE_SQL('t')} AS doc_state,
         CAST((SELECT COUNT(*) FROM course_enrollments e WHERE e.trainee_id = t.id AND e.status <> 'rejected') AS INTEGER) AS enrollment_count,
         CAST((SELECT COUNT(*) FROM trainee_documents x WHERE x.trainee_id = t.id) AS INTEGER) AS document_count,
         CAST((SELECT COUNT(*) FROM trainee_fingerprints f WHERE f.trainee_id = t.id) AS INTEGER) AS fingerprint_count
  FROM trainees t
  LEFT JOIN trainee_types tt ON tt.id = t.trainee_type_id
  LEFT JOIN departments d ON d.id = t.department_id
  LEFT JOIN users au ON au.id = t.user_id`;

const loadMembers = async (runner, ids) =>
	(
		await runner
			.request()
			.input('ids', sql.NVarChar(sql.MAX), idsJson(ids))
			.query(`${MEMBER_SELECT} WHERE ${IN_IDS('t.id')} ORDER BY t.created_at, t.id`)
	).recordset;

/** Hồ sơ nên giữ lại: có tài khoản → nhiều ghi danh → nhiều hồ sơ PDF → tạo sớm nhất. */
const suggestKeep = (members) =>
	[...members].sort(
		(a, b) =>
			(b.user_id ? 1 : 0) - (a.user_id ? 1 : 0) ||
			b.enrollment_count - a.enrollment_count ||
			b.document_count - a.document_count ||
			new Date(a.created_at).getTime() - new Date(b.created_at).getTime() ||
			String(a.id).localeCompare(String(b.id)),
	)[0]?.id ?? null;

const listDuplicates = async (actor = null) => {
	const pool = await getPool();
	const pairs = (await pool.request().query(PAIRS_SQL)).recordset;
	const groups = groupPairs(pairs);
	if (!groups.length) return { groups: [], total: 0 };
	const allIds = groups.flatMap((g) => g.ids);
	const canSee = canReadSensitive(actor);
	const byId = new Map(
		(await loadMembers(pool, allIds)).map((m) => [m.id, maskSensitive(m, canSee)]),
	);
	const out = groups
		.map((g) => {
			const members = g.ids.map((id) => byId.get(id)).filter(Boolean);
			return {
				key: g.ids.join('-'),
				reasons: [...new Set(g.pairs.flatMap((p) => p.reasons))],
				pairs: g.pairs,
				members,
				suggested_keep_id: suggestKeep(members),
			};
		})
		.filter((g) => g.members.length > 1)
		// Nhóm có cùng tên + ngày sinh lên đầu, rồi nhóm mới tạo gần đây
		.sort(
			(a, b) =>
				Number(b.reasons.includes('NAME_DOB')) - Number(a.reasons.includes('NAME_DOB')) ||
				Math.max(...b.members.map((m) => new Date(m.created_at).getTime())) -
					Math.max(...a.members.map((m) => new Date(m.created_at).getTime())),
		);
	return { groups: out, total: out.length };
};

/** Đánh dấu các hồ sơ trong `ids` là những người khác nhau (mọi cặp). */
const dismissDuplicates = async (ids, actorId) => {
	const list = normalizeIds(ids);
	if (list.length < 2) throw httpError(400, 'Chọn ít nhất 2 học viên.');
	const pairs = [];
	for (let i = 0; i < list.length; i++)
		for (let j = i + 1; j < list.length; j++) pairs.push([list[i], list[j]].sort());
	await withActorTransaction(actorId, async (tx) => {
		for (const [a, b] of pairs)
			await tx
				.request()
				.input('a', sql.VarChar(20), a)
				.input('b', sql.VarChar(20), b)
				.input('actor', sql.VarChar(20), actorId || null)
				.query(`INSERT INTO trainee_duplicate_dismissals (a_id, b_id, created_by) VALUES (@a, @b, @actor)
				        ON CONFLICT (a_id, b_id) DO NOTHING`);
	});
	broadcast('update', { entity: 'trainee' });
	return { dismissed: pairs.length };
};

// ─── Xem trước / kiểm tra ────────────────────────────────────────────────────

const normalizeIds = (ids) => [
	...new Set((Array.isArray(ids) ? ids : []).map((x) => String(x ?? '').trim()).filter(Boolean)),
];

const isBlank = (v) => v == null || (typeof v === 'string' && v.trim() === '');
const nameKey = (s) =>
	String(s ?? '')
		.normalize('NFD')
		.replace(/[̀-ͯ]/g, '')
		.replace(/[đĐ]/g, 'd')
		.replace(/\s+/g, ' ')
		.trim()
		.toLowerCase();

/** Khóa / chương trình mà ≥ 2 hồ sơ cùng ghi danh — UNIQUE ghi danh chặn gộp. */
const enrollmentConflicts = async (runner, ids) =>
	(
		await runner.request().input('ids', sql.NVarChar(sql.MAX), idsJson(ids)).query(`
      SELECT e.course_id, e.program_id, c.name AS course_name, tp.name AS program_name,
             string_agg(e.trainee_id, ',' ORDER BY e.trainee_id) AS trainee_ids
      FROM course_enrollments e
      JOIN courses c ON c.id = e.course_id
      LEFT JOIN training_programs tp ON tp.id = e.program_id
      WHERE ${IN_IDS('e.trainee_id')}
      GROUP BY e.course_id, e.program_id, c.name, tp.name
      HAVING COUNT(DISTINCT e.trainee_id) > 1
      ORDER BY c.name`)
	).recordset;

/** Lý do chặn + cảnh báo cho 1 nhóm hồ sơ (members: dòng trainees đầy đủ, chưa che). */
const checkMembers = (members, conflicts, ids) => {
	const blockers = [];
	const warnings = [];
	const found = new Set(members.map((m) => m.id));
	const missing = ids.filter((id) => !found.has(id));
	if (missing.length) blockers.push(`Không tìm thấy học viên: ${missing.join(', ')}.`);
	const hidden = members.filter((m) => m.hidden_at);
	if (hidden.length)
		blockers.push(
			`Hồ sơ đã bị xóa hoặc đã gộp trước đó: ${hidden.map((m) => `${m.full_name} (${m.id})`).join(', ')}.`,
		);
	if (new Set(members.map((m) => m.user_id).filter(Boolean)).size > 1)
		blockers.push(
			'Có hơn một hồ sơ đã có tài khoản đăng nhập. Một người chỉ được có một tài khoản — hãy khóa / thu hồi bớt tài khoản trước khi gộp.',
		);
	if (new Set(members.map((m) => m.staff_user_id).filter(Boolean)).size > 1)
		blockers.push('Các hồ sơ đang gắn với các tài khoản nhân viên khác nhau.');
	for (const c of conflicts)
		blockers.push(
			`Cùng ghi danh "${c.course_name}${c.program_name ? ` — ${c.program_name}` : ''}" (${c.trainee_ids.split(',').join(', ')}): xóa bớt một lượt ghi danh trước khi gộp.`,
		);

	const distinct = (pick) => new Set(members.map(pick).filter((v) => v != null && v !== ''));
	if (distinct((m) => m.national_id).size > 1)
		warnings.push('Các hồ sơ có số CCCD khác nhau — rất có thể là những người khác nhau.');
	if (distinct((m) => dateKey(m.dob)).size > 1) warnings.push('Các hồ sơ có ngày sinh khác nhau.');
	if (distinct((m) => nameKey(m.full_name)).size > 1)
		warnings.push('Các hồ sơ có họ tên khác nhau.');
	return { blockers, warnings };
};

/** Các trường mà các hồ sơ có giá trị khác nhau (bỏ giá trị trống) — giao diện cho chọn. */
const fieldChoices = (members) => {
	const out = {};
	for (const f of FIELD_NAMES) {
		const vals = members
			.filter((m) => !isBlank(m[f]))
			.map((m) => ({
				trainee_id: m.id,
				value: f.endsWith('_date') || f === 'dob' ? dateKey(m[f]) : m[f],
			}));
		const keyOf = (v) => (f === 'full_name' ? String(v.value).trim() : String(v.value));
		if (new Set(vals.map(keyOf)).size > 1) out[f] = vals;
	}
	return out;
};

const preview = async (ids, actor = null) => {
	const list = normalizeIds(ids);
	if (list.length < 2) throw httpError(400, 'Chọn ít nhất 2 học viên để gộp.');
	if (list.length > MAX_MERGE) throw httpError(400, `Gộp tối đa ${MAX_MERGE} học viên mỗi lần.`);
	const pool = await getPool();
	const [members, conflicts] = await Promise.all([
		loadMembers(pool, list),
		enrollmentConflicts(pool, list),
	]);
	const { blockers, warnings } = checkMembers(members, conflicts, list);
	const canSee = canReadSensitive(actor);
	const choices = fieldChoices(members);
	if (!canSee && choices.national_id)
		choices.national_id = choices.national_id.map((c) => ({
			...c,
			value: maskSensitive({ national_id: c.value }, false).national_id,
		}));
	return {
		members: members.map((m) => maskSensitive(m, canSee)),
		suggested_keep_id: suggestKeep(members),
		field_choices: choices,
		blockers,
		warnings,
	};
};

// ─── Gộp ─────────────────────────────────────────────────────────────────────

/**
 * Giá trị cuối cùng của từng trường. fields[f] = mã học viên có giá trị được chọn.
 * Không chọn: hồ sơ giữ lại → hồ sơ bị gộp tạo sớm nhất; ghi chú thì ghép các ghi chú khác nhau.
 */
const resolveFields = (keep, others, fields = {}) => {
	const all = [keep, ...others];
	const final = {};
	for (const f of FIELD_NAMES) {
		const chosen = fields?.[f] ? all.find((m) => m.id === fields[f]) : null;
		if (chosen) final[f] = isBlank(chosen[f]) ? null : chosen[f];
		else if (f === 'notes') {
			const notes = [
				...new Set(
					all.map((m) => (isBlank(m.notes) ? null : String(m.notes).trim())).filter(Boolean),
				),
			];
			final.notes = notes.length ? notes.join('\n') : null;
		} else final[f] = all.find((m) => !isBlank(m[f]))?.[f] ?? null;
	}
	if (isBlank(final.full_name)) final.full_name = keep.full_name;
	final.gender = normalizeGender(final.gender);
	return final;
};

const colOf = (rs, col = 'id') => rs.recordset.map((r) => r[col]);
/** Cột json/jsonb đọc ra là chuỗi nguyên văn (pgParams) — mock test có thể trả sẵn object. */
const parseJson = (v) => (typeof v === 'string' ? JSON.parse(v) : (v ?? null));

/** Cột trên trainees mà gộp ghi đè ở hồ sơ giữ lại (ngoài MERGE_FIELDS). */
const KEEP_ACCOUNT_FIELDS = [
	['user_id', sql.VarChar(20)],
	['account_granted', sql.Bit],
	['account_granted_at', sql.DateTime2],
	['staff_user_id', sql.VarChar(20)],
	['is_employee', sql.Bit],
	['is_active', sql.Bit],
];

/** Chuyển dữ liệu của 1 hồ sơ bị gộp (s) sang hồ sơ giữ lại (k). Trả các dòng đã chuyển. */
const moveData = async (tx, k, s, actorId) => {
	const req = () =>
		tx
			.request()
			.input('k', sql.VarChar(20), k)
			.input('s', sql.VarChar(20), s)
			.input('actor', sql.VarChar(20), actorId || null);
	const moved = {};
	moved.enrollments = colOf(
		await req().query(
			updateReturning('UPDATE course_enrollments SET trainee_id = @k', 'trainee_id = @s', 'id'),
		),
	);
	moved.documents = colOf(
		await req().query(
			updateReturning('UPDATE trainee_documents SET trainee_id = @k', 'trainee_id = @s', 'id'),
		),
	);
	moved.files = colOf(
		await req().query(
			updateReturning(
				'UPDATE training_files SET entity_id = @k',
				"entity_type = 'trainee_document' AND entity_id = @s",
				'id',
			),
		),
	);
	// Ngón hồ sơ giữ lại đã có thì giữ mẫu của hồ sơ giữ lại
	moved.fingers = colOf(
		await req().query(
			updateReturning(
				'UPDATE trainee_fingerprints SET trainee_id = @k',
				'trainee_id = @s AND finger_index NOT IN (SELECT f.finger_index FROM trainee_fingerprints f WHERE f.trainee_id = @k)',
				'finger_index',
			),
		),
		'finger_index',
	);
	moved.punches = colOf(
		await req().query(
			updateReturning('UPDATE attendance_punches SET trainee_id = @k', 'trainee_id = @s', 'id'),
		),
	);
	// Phân ca + điểm danh ca gắn hồ sơ (2027-03-12_cham_cong_theo_ho_so_hoc_vien). Ô (ngày, ca) hồ sơ
	// giữ lại đã có thì giữ dòng của hồ sơ giữ lại; dòng còn lại theo hồ sơ bị gộp (đã ẩn).
	const freeCell = (table) =>
		`trainee_id = @s AND NOT EXISTS (SELECT 1 FROM ${table} x WHERE x.trainee_id = @k
       AND x.work_date = ${table}.work_date AND x.shift_id IS NOT DISTINCT FROM ${table}.shift_id)`;
	moved.shift_assignments = colOf(
		await req().query(
			updateReturning(
				'UPDATE shift_assignments SET trainee_id = @k',
				freeCell('shift_assignments'),
				'id',
			),
		),
	);
	moved.attendance = colOf(
		await req().query(
			updateReturning(
				'UPDATE staff_attendance SET trainee_id = @k',
				freeCell('staff_attendance'),
				'id',
			),
		),
	);
	moved.pin_links = (
		await req().query(
			updateReturning(
				'UPDATE attendance_device_pin_links SET trainee_id = @k',
				'trainee_id = @s',
				'device_id, pin',
			),
		)
	).recordset;
	// Mã HV cũ đang có trên máy → ghép sang hồ sơ giữ lại (lượt chấm trước khi máy xoá mã cũ)
	moved.device_pins = (
		await req().query(`
      INSERT INTO attendance_device_pin_links (device_id, pin, trainee_id, copy_fp, delete_old, status, created_by)
      SELECT u.device_id, u.pin, @k, false, false, 'done', @actor
      FROM attendance_device_users u WHERE u.trainee_id = @s
      ON CONFLICT (device_id, pin) WHERE old_deleted_at IS NULL DO NOTHING
      RETURNING device_id, pin`)
	).recordset;
	// Hạn đẩy tay + trường tùy chỉnh trước khi gộp — để hoàn tác trả lại đúng (traineeMergeUndoService)
	const manualRows = (
		await req().query(
			'SELECT trainee_id, until_date FROM attendance_device_manual WHERE trainee_id IN (@k, @s)',
		)
	).recordset;
	const untilOf = (id) => dateKey(manualRows.find((r) => r.trainee_id === id)?.until_date);
	moved.manual_before = { kept: untilOf(k), merged: untilOf(s) };
	const customRow = (
		await req().query(
			"SELECT data FROM form_custom_values WHERE form_key = 'trainee' AND record_id = @k",
		)
	).recordset[0];
	moved.custom_before = { kept: customRow ? parseJson(customRow.data) : null };
	moved.manual =
		(
			await req().query(`
      INSERT INTO attendance_device_manual AS tgt (trainee_id, until_date, created_by)
      SELECT @k, m.until_date, @actor FROM attendance_device_manual m WHERE m.trainee_id = @s
      ON CONFLICT (trainee_id) DO UPDATE SET
        until_date = GREATEST(tgt.until_date, EXCLUDED.until_date),
        updated_at = ${nowSql}, updated_by = @actor
      RETURNING until_date`)
		).recordset.length > 0;
	if (moved.manual) await req().query('DELETE FROM attendance_device_manual WHERE trainee_id = @s');
	// Trường tùy chỉnh: khóa nào hồ sơ giữ lại đã có thì giữ (jsonb ||: vế phải thắng)
	moved.custom =
		(
			await req().query(`
      INSERT INTO form_custom_values AS tgt (form_key, record_id, data, created_by)
      SELECT v.form_key, @k, v.data, @actor FROM form_custom_values v
      WHERE v.form_key = 'trainee' AND v.record_id = @s
      ON CONFLICT (form_key, record_id) DO UPDATE SET
        data = EXCLUDED.data || tgt.data, updated_at = ${nowSql}, updated_by = @actor
      RETURNING record_id`)
		).recordset.length > 0;
	return moved;
};

/**
 * Gộp merge_ids vào keep_id.
 * @param {{ keep_id?: string, merge_ids?: string[], fields?: Record<string, string> }} [body]
 * @param {string} [actorId]
 */
const merge = async ({ keep_id: keepId, merge_ids: mergeIds, fields = {} } = {}, actorId) => {
	const k = String(keepId ?? '').trim();
	const sources = normalizeIds(mergeIds).filter((id) => id !== k);
	if (!k) throw httpError(400, 'Chọn hồ sơ giữ lại.');
	if (!sources.length) throw httpError(400, 'Chọn ít nhất 1 hồ sơ để gộp vào.');
	if (sources.length + 1 > MAX_MERGE)
		throw httpError(400, `Gộp tối đa ${MAX_MERGE} học viên mỗi lần.`);
	const all = [k, ...sources];
	for (const [f, id] of Object.entries(fields || {})) {
		if (!FIELD_NAMES.includes(f)) throw httpError(400, `Trường không hợp lệ: ${f}`);
		if (id && !all.includes(String(id)))
			throw httpError(400, `Giá trị chọn cho ${f} không thuộc các hồ sơ đang gộp.`);
	}

	const result = await withActorTransaction(actorId, async (tx) => {
		// Khóa các dòng — gộp đồng thời cùng hồ sơ thì chạy lần lượt
		await tx
			.request()
			.input('ids', sql.NVarChar(sql.MAX), idsJson(all))
			.query(`SELECT id FROM trainees WHERE ${IN_IDS('id')} ORDER BY id FOR UPDATE`);
		const members = await loadMembers(tx, all);
		const { blockers } = checkMembers(members, await enrollmentConflicts(tx, all), all);
		if (blockers.length) throw httpError(409, blockers.join(' '));
		const keep = members.find((m) => m.id === k);
		const others = sources.map((id) => members.find((m) => m.id === id));
		const final = resolveFields(keep, others, fields);
		const account = [keep, ...others].find((m) => m.user_id) ?? null;
		const staffUser = [keep, ...others].find((m) => m.staff_user_id)?.staff_user_id ?? null;
		const isEmployee = [keep, ...others].some((m) => m.is_employee);
		const isActive = [keep, ...others].some((m) => m.is_active);
		// Hồ sơ giữ lại sau khi gộp — hoàn tác chỉ trả lại trường chưa bị sửa tiếp sau đó
		const keepAfter = {
			...final,
			user_id: account?.user_id ?? null,
			account_granted: !!account?.account_granted,
			account_granted_at: account?.account_granted_at ?? null,
			staff_user_id: staffUser,
			is_employee: isEmployee,
			is_active: isActive,
		};

		const movedAll = {};
		for (const src of others) {
			const moved = await moveData(tx, k, src.id, actorId);
			moved.account = !!src.user_id;
			moved.keep_after = keepAfter;
			// Hồ sơ bị gộp: ẩn, tắt, bỏ CCCD / tài khoản (đã chuyển), trỏ sang hồ sơ giữ lại
			await tx
				.request()
				.input('s', sql.VarChar(20), src.id)
				.input('k', sql.VarChar(20), k)
				.input('actor', sql.VarChar(20), actorId || null)
				.query(`UPDATE trainees SET hidden_at = ${nowSql}, is_active = false, merged_into_id = @k,
				               national_id = NULL, user_id = NULL, account_granted = false, account_granted_at = NULL,
				               staff_user_id = NULL, updated_at = ${nowSql}, updated_by = @actor
				        WHERE id = @s`);
			await tx
				.request()
				.input('s', sql.VarChar(20), src.id)
				.input('k', sql.VarChar(20), k)
				.query('UPDATE trainees SET merged_into_id = @k WHERE merged_into_id = @s');
			await tx
				.request()
				.input('k', sql.VarChar(20), k)
				.input('s', sql.VarChar(20), src.id)
				.input('snap', sql.NVarChar(sql.MAX), JSON.stringify(src))
				.input('before', sql.NVarChar(sql.MAX), JSON.stringify(keep))
				.input('moved', sql.NVarChar(sql.MAX), JSON.stringify(moved))
				.input('actor', sql.VarChar(20), actorId || null)
				.query(`INSERT INTO trainee_merge_log (kept_id, merged_id, merged_snapshot, kept_before, moved_json, merged_by)
				        VALUES (@k, @s, CAST(@snap AS jsonb), CAST(@before AS jsonb), CAST(@moved AS jsonb), @actor)`);
			movedAll[src.id] = {
				enrollments: moved.enrollments.length,
				documents: moved.documents.length,
				fingers: moved.fingers.length,
				punches: moved.punches.length,
				account: moved.account,
			};
		}

		// Hồ sơ giữ lại: thông tin đã chọn + tài khoản chuyển sang (CCCD bị gộp đã bỏ ở trên)
		const upd = tx
			.request()
			.input('k', sql.VarChar(20), k)
			.input('actor', sql.VarChar(20), actorId || null);
		const setCols = [...MERGE_FIELDS, ...KEEP_ACCOUNT_FIELDS];
		for (const [f, type] of setCols) upd.input(f, type, keepAfter[f] ?? null);
		await upd.query(`UPDATE trainees SET ${setCols.map(([f]) => `${f} = @${f}`).join(', ')},
		                        updated_at = ${nowSql}, updated_by = @actor
		                 WHERE id = @k`);
		return { kept_id: k, merged_ids: sources, moved: movedAll };
	});

	await personService.syncPerson('trainees', k, { actorId });
	// Máy chấm công: xoá mã cũ (hồ sơ đã tắt), đẩy hồ sơ giữ lại + vân tay vừa chuyển
	broadcast('update', { entity: PIN_LINK_ENTITY });
	broadcast('update', { entity: 'trainee' });
	return result;
};

module.exports = {
	listDuplicates,
	dismissDuplicates,
	preview,
	merge,
	groupPairs,
	resolveFields,
	REASONS,
	// dùng chung với traineeMergeUndoService
	MERGE_FIELDS,
	KEEP_ACCOUNT_FIELDS,
	PIN_LINK_ENTITY,
	dateKey,
	parseJson,
	isBlank,
};
