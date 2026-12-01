/**
 * topicImportService.js — Nhập danh sách đề tài NCKH hàng loạt từ Excel.
 * Mirror cmeRecordImportService (dò tiêu đề, khớp cột gần đúng, giá trị mặc định
 * chọn ở hộp thoại, dry_run trả preview).
 *
 * Bố cục: MỖI DÒNG 1 THÀNH VIÊN; mỗi đề tài là 1 khối dòng, các cột thông tin
 * đề tài gộp ô (file mẫu dựng sẵn khối 3 dòng: Chủ nhiệm / Thư ký / Thành viên).
 * Vai trò theo vị trí dòng trong khối. File không gộp ô: dòng để trống / trùng
 * Tên đề tài với dòng trên thuộc cùng đề tài (như file "Xuất Excel").
 */
const { lazyRequire } = require('../../utils/lazyRequire');
/** @type {typeof import('exceljs')} */
const ExcelJS = lazyRequire('exceljs');
const { getPool, sql, withActorTransaction } = require('../../config/db');
const { norm, normDept, stripQualification } = require('../../utils/vietnameseText');
const { parseStaffNumber, readSheet } = require('../../utils/excelImport');
const xl = require('../../utils/excelTemplate');
const topicService = require('./topicService');
const topicMemberService = require('./topicMemberService');
const { httpError } = require('../../utils/httpError');

const SHEET_COLUMNS = [
	{ key: 'stt', header: 'STT', width: 6 },
	{ key: 'department_raw', header: 'Khoa/phòng/TT', width: 22 },
	{ key: 'title', header: 'Tên Sáng kiến/Đề tài', width: 48 },
	{ key: 'category_raw', header: 'Thể loại', width: 18 },
	{ key: 'role_label', header: 'Vai trò', width: 12 },
	{ key: 'name', header: 'Họ và tên', width: 24 },
	{ key: 'position', header: 'Chức vụ', width: 16 },
	{ key: 'staff_number', header: 'MNV', width: 9 },
];

const COLUMN_MATCHERS = [
	['stt', (h) => h === 'stt' || h === 'tt'],
	['department_raw', (h) => h.startsWith('khoa') || h === 'don vi'],
	[
		'title',
		(h) =>
			h.startsWith('ten sang kien') || h.startsWith('ten de tai') || h === 'de tai' || h === 'ten',
	],
	['category_raw', (h) => h === 'the loai' || h === 'phan loai' || h === 'loai de tai'],
	['name', (h) => h === 'ho va ten' || h === 'ho ten' || h === 'thanh vien'],
	['position', (h) => h === 'chuc vu'],
	['staff_number', (h) => h === 'mnv' || h === 'ma nv' || h.includes('ma nhan vien')],
];

// Vai trò theo vị trí dòng trong khối đề tài: 1 = Chủ nhiệm, 2 = Thư ký, còn lại = Thành viên
const roleByOrder = (i) => (i === 0 ? 'leader' : i === 1 ? 'secretary' : 'member');
const SLOT_LABELS = ['Chủ nhiệm', 'Thư ký', 'Thành viên'];
const TEMPLATE_BLOCKS = 30;
// Cột thông tin đề tài — gộp ô theo khối
const TOPIC_KEYS = ['stt', 'department_raw', 'title', 'category_raw'];

const templateWorkbook = async () => {
	const pool = await getPool();
	const [cats, depts] = await Promise.all([
		pool.request().query('SELECT name FROM categories ORDER BY name'),
		pool.request().query('SELECT name FROM departments ORDER BY name'),
	]);
	const wb = new ExcelJS.Workbook();
	const ws = xl.buildSheet(wb, {
		sheetName: 'Đề tài',
		title: 'MẪU NHẬP DANH SÁCH ĐỀ TÀI NGHIÊN CỨU KHOA HỌC',
		subtitle:
			'Mỗi đề tài 1 khối 3 dòng (đã gộp ô sẵn): dòng 1 Chủ nhiệm, dòng 2 Thư ký, dòng 3 Thành viên — chỉ điền Họ và tên / Chức vụ / MNV, không cần nhập vai trò. Thêm thành viên: chèn dòng trong khối. Bắt buộc: Tên đề tài, Thể loại, Họ và tên hoặc MNV. Đợt nghiên cứu chọn ở hộp thoại nhập (áp cho cả file); cấp độ lấy theo đợt.',
		columns: SHEET_COLUMNS,
		letterhead: true,
	});
	ws.getRow(5).height = 30;
	// Dựng sẵn khối đề tài: cột thông tin đề tài gộp 3 dòng, cột thành viên để trống từng dòng
	const slots = SLOT_LABELS.length;
	const topicCols = TOPIC_KEYS.map((k) => SHEET_COLUMNS.findIndex((c) => c.key === k) + 1);
	const roleCol = SHEET_COLUMNS.findIndex((c) => c.key === 'role_label') + 1;
	for (let b = 0; b < TEMPLATE_BLOCKS; b++) {
		const top = ws.headRow + 1 + b * slots;
		for (let i = 0; i < slots; i++) {
			const row = ws.getRow(top + i);
			for (let c = 1; c <= SHEET_COLUMNS.length; c++) {
				row.getCell(c).border = xl.border;
				row.getCell(c).alignment = { vertical: 'middle', wrapText: true };
			}
			Object.assign(row.getCell(roleCol), {
				value: SLOT_LABELS[i],
				font: { italic: true, color: { argb: 'FF6B7280' } },
			});
		}
		for (const c of topicCols) {
			ws.mergeCells(top, c, top + slots - 1, c);
			ws.getCell(top, c).alignment = {
				vertical: 'middle',
				horizontal: c === topicCols[2] ? 'left' : 'center',
				wrapText: true,
			};
		}
		ws.getCell(top, 1).value = b + 1;
	}
	const range = (name, header, rows) => {
		const r = xl.addLookupSheet(
			wb,
			name,
			header,
			rows.map((x) => x.name),
		);
		return r ? { range: r } : null;
	};
	xl.addDropdowns(ws, SHEET_COLUMNS, {
		category_raw: range('DM_TheLoai', 'Thể loại', cats.recordset),
		department_raw: range('DM_Khoa', 'Khoa/phòng', depts.recordset),
	});
	return wb;
};

// Gom dòng thành viên → đề tài. Ô Tên đề tài gộp (merge), để trống hoặc trùng dòng trên = cùng đề tài.
const parseWorkbook = async (buffer) => {
	const { rows, cols } = await readSheet(buffer, {
		matchers: COLUMN_MATCHERS,
		isValid: (c) => !!c.title,
		headerError: 'Không tìm thấy dòng tiêu đề (cần cột "Tên Sáng kiến/Đề tài" hoặc "Tên đề tài").',
		isEmpty: (get, row) => !get(row, 'title') && !get(row, 'name') && !get(row, 'staff_number'),
	});
	const topics = [];
	let cur = null;
	for (const { r, row, get } of rows) {
		const title = get(row, 'title');
		// Ô Tên đề tài gộp: sang vùng gộp khác = khối đề tài mới (kể cả khi trùng tên khối trên).
		// Dòng đầu khối có thể trống (chưa có Chủ nhiệm) nên tính theo ô gốc, không theo dòng đầu đọc được.
		const tc = row.getCell(cols.title);
		const block = tc.isMerged ? tc.master.row : null;
		if (
			!cur ||
			(block != null && block !== cur.row) ||
			(title && norm(title) !== norm(cur.title))
		) {
			cur = {
				row: block ?? r,
				title,
				department_raw: get(row, 'department_raw') || null,
				category_raw: get(row, 'category_raw') || null,
				members: [],
			};
			topics.push(cur);
		}
		const name = get(row, 'name');
		const staffNumber = parseStaffNumber(get(row, 'staff_number'));
		if (name || staffNumber != null) {
			cur.members.push({
				row: r,
				name,
				staff_number: staffNumber,
				position: get(row, 'position') || null,
				role: roleByOrder(r - cur.row),
			});
		}
	}
	if (!topics.length) throw httpError(400, 'File không có dòng dữ liệu nào.');
	return topics;
};

const loadLookups = async () => {
	const pool = await getPool();
	const [cats, lvls, depts, rounds, users, existing, roundLevels] = await Promise.all([
		pool.request().query('SELECT id, name, abbr FROM categories'),
		pool.request().query('SELECT id, name FROM levels'),
		pool.request().query('SELECT id, name, code FROM departments'),
		pool.request().query('SELECT id, name, year FROM research_rounds'),
		pool
			.request()
			.query(
				"SELECT full_name, staff_number, department_id FROM users WHERE staff_number IS NOT NULL AND is_active = 'true'",
			),
		pool
			.request()
			.query('SELECT id, title, round_id, department_id, category_id, status FROM topics'),
		// Cấp độ ăn theo đợt — cùng quy tắc roundService.getAllowedLevelIds cho mọi đợt
		pool
			.request()
			.query(
				`SELECT round_id, level_id, 0 AS src FROM research_round_levels
				 UNION ALL
				 SELECT r.id, rtl.level_id, 1 FROM research_rounds r JOIN round_type_levels rtl ON rtl.round_type_id = r.round_type_id`,
			)
			.catch(() => ({ recordset: [] })), // bảng chưa tồn tại (migration chưa chạy) ⇒ không giới hạn
	]);
	// Đợt có cấu hình riêng thì dùng của đợt, không thì theo loại đợt; [] ⇒ không giới hạn
	const own = new Map();
	const byType = new Map();
	for (const x of roundLevels.recordset) {
		const m = x.src ? byType : own;
		if (!m.has(x.round_id)) m.set(x.round_id, []);
		m.get(x.round_id).push(x.level_id);
	}
	const byKey = (list, ...keys) => {
		const m = new Map();
		for (const x of list) for (const k of keys) if (x[k]) m.set(norm(x[k]), x);
		return m;
	};
	const deptByKey = byKey(depts.recordset, 'code', 'id');
	for (const d of depts.recordset) deptByKey.set(normDept(d.name), d);
	return {
		catById: new Map(cats.recordset.map((c) => [c.id, c])),
		catByKey: byKey(cats.recordset, 'name', 'abbr', 'id'),
		levelById: new Map(lvls.recordset.map((l) => [l.id, l])),
		allowedLevels: (roundId) => own.get(roundId) || byType.get(roundId) || [],
		deptByKey,
		roundById: new Map(rounds.recordset.map((r) => [r.id, r])),
		userByStaff: new Map(users.recordset.map((u) => [Number(u.staff_number), u])),
		// Giữ MỌI đề tài cùng đợt + tên: trong đợt có thể có 2 đề tài trùng tên (khác khoa / thể loại)
		existing: groupBy(existing.recordset, (t) => `${t.round_id}|${norm(t.title)}`),
	};
};

const groupBy = (list, keyOf) => {
	const m = new Map();
	for (const x of list) {
		const k = keyOf(x);
		if (!m.has(k)) m.set(k, []);
		m.get(k).push(x);
	}
	return m;
};

// Họ tên trong file và trong hồ sơ nhân sự: bỏ học vị, bỏ dấu, không phân biệt hoa thường
const sameName = (a, b) => norm(stripQualification(a)) === norm(stripQualification(b));

const STATUS_LABELS = {
	submitted: 'Chờ phê duyệt',
	approved: 'Đã phê duyệt',
	rejected: 'Không phê duyệt',
	supplement: 'Yêu cầu bổ sung',
	cancelled: 'Đã hủy',
};
const statusLabel = (s) => STATUS_LABELS[s] || s;
// Đề tài vừa tạo luôn 'submitted' rồi mới đặt trạng thái chọn ở hộp thoại. Nhập lại chỉ đặt
// tiếp khi đề tài còn ở mức ban đầu đó — không lùi / đổi ngang trạng thái đã có người xử lý.
const statusBehind = (current, target) =>
	!!target && target !== 'submitted' && current === 'submitted';

// H092: chỉ đề tài còn đang xét (chờ duyệt / yêu cầu bổ sung) mới được nhập Excel bổ sung
// thành viên — đề tài đã duyệt / từ chối / hủy giữ nguyên danh sách (sửa tay nếu cần).
const MEMBER_EDITABLE = ['submitted', 'supplement'];

const matchDept = (raw, lk) =>
	raw ? lk.deptByKey.get(norm(raw)) || lk.deptByKey.get(normDept(raw)) || null : null;

// defaults = chọn ở hộp thoại { round_id, category_id, article_type, status }:
// chỉ dùng khi ô tương ứng trong file để trống.
const buildPreview = (topics, lk, defaults = {}) => {
	const seen = new Set();
	return topics.map((t) => {
		const errors = [];
		const warnings = [];

		// Đợt chọn ở hộp thoại, áp cho cả file
		const round = lk.roundById.get(defaults.round_id);
		if (!round) errors.push('Chưa chọn đợt nghiên cứu');

		const cat = t.category_raw
			? lk.catByKey.get(norm(t.category_raw))
			: lk.catById.get(defaults.category_id);
		if (!cat)
			errors.push(t.category_raw ? `Không khớp thể loại "${t.category_raw}"` : 'Thiếu thể loại');
		else if (!cat.abbr)
			errors.push(`Thể loại "${cat.name}" chưa có ký hiệu viết tắt — bổ sung ở Danh mục`);

		// Cấp độ lấy theo đợt (mỗi đợt 1 cấp độ — topicService.create tự gán); bài báo không có
		let level = null;
		if (defaults.article_type !== 'bai_bao' && round) {
			const allowed = lk.allowedLevels(round.id);
			if (allowed.length === 1) level = lk.levelById.get(allowed[0]) || null;
			else warnings.push(`Đợt "${round.name}" chưa cấu hình cấp độ — đề tài để trống cấp độ`);
		}

		const dept = matchDept(t.department_raw, lk);
		if (t.department_raw && !dept)
			warnings.push(`Không khớp khoa/phòng "${t.department_raw}" — để trống`);

		if (!t.title) errors.push('Thiếu tên đề tài');

		const members = [];
		for (const m of t.members) {
			const user = m.staff_number != null ? lk.userByStaff.get(m.staff_number) : null;
			// MNV khớp người khác với họ tên trong file ⇒ không ghép tên người này với mã người kia
			if (user && m.name && !sameName(m.name, user.full_name)) {
				warnings.push(
					`Dòng ${m.row}: họ tên "${m.name}" không khớp MNV ${m.staff_number} (${user.full_name}) — bỏ qua thành viên, sửa họ tên hoặc MNV rồi nhập lại`,
				);
				continue;
			}
			// Khớp hồ sơ nhân sự ⇒ lưu theo hồ sơ (họ tên chuẩn, khoa của người đó)
			const name = user?.full_name || m.name || '';
			if (!name) {
				warnings.push(
					`Dòng ${m.row}: MNV ${m.staff_number} chưa có trong hệ thống và thiếu họ tên — bỏ qua thành viên`,
				);
				continue;
			}
			members.push({ ...m, name, department_id: user?.department_id || dept?.id || null });
		}
		if (members.length && !members.some((m) => m.role === 'leader'))
			warnings.push('Chưa có chủ nhiệm (dòng đầu của khối để trống)');
		if (!members.length) warnings.push('Chưa có thành viên');

		const key = round && `${round.id}|${norm(t.title)}`;
		// Lặp trong chính file ⇒ bỏ dòng sau. Đã có trong đợt (vd lần nhập trước tạo đề tài nhưng
		// thêm thành viên lỗi) ⇒ không bỏ cả dòng nữa mà chỉ bổ sung thành viên còn thiếu.
		const duplicate = !!key && seen.has(key);
		if (key) seen.add(key);
		// Đề tài đã có: cùng đợt + tên, thu hẹp theo khoa / thể loại của dòng (khi file có)
		const candidates = (!duplicate && key && lk.existing.get(key)) || [];
		const matches = candidates.filter(
			(c) =>
				(!dept || String(c.department_id) === String(dept.id)) &&
				(!cat || String(c.category_id) === String(cat.id)),
		);
		const existing = matches.length === 1 ? matches[0] : null;
		const statusUpdate =
			existing && statusBehind(existing.status, defaults.status) ? defaults.status : null;
		if (duplicate) warnings.push('Trùng tên với đề tài ở dòng trước trong file — sẽ bỏ qua');
		else if (matches.length > 1)
			errors.push(
				`Nhiều hồ sơ cùng khớp: ${matches.length} đề tài cùng tên, khoa, thể loại trong đợt (${matches.map((c) => c.id).join(', ')}) — bỏ qua dòng, không ghi gì`,
			);
		else if (candidates.length && !existing)
			errors.push(
				`Đã có đề tài cùng tên trong đợt nhưng khác khoa/thể loại (${candidates.map((c) => c.id).join(', ')}) — bỏ qua dòng, kiểm tra lại khoa/thể loại trong file`,
			);
		else if (existing && !MEMBER_EDITABLE.includes(existing.status))
			errors.push(
				`Đã có đề tài cùng tên trong đợt (${existing.id}) đang "${statusLabel(existing.status)}" — nhập Excel chỉ bổ sung thành viên cho đề tài "Chờ phê duyệt" / "Yêu cầu bổ sung"; bỏ qua dòng, không ghi gì`,
			);
		else if (existing) {
			warnings.push(
				`Đã có đề tài cùng tên trong đợt (${existing.id}) — chỉ bổ sung thành viên còn thiếu`,
			);
			if (statusUpdate)
				warnings.push(
					`Đề tài đang "${statusLabel(existing.status)}" — sẽ cập nhật trạng thái sang "${statusLabel(statusUpdate)}"`,
				);
		}
		const existingId = existing?.id || null;

		return {
			row: t.row,
			title: t.title,
			round_id: round?.id || null,
			round_name: round?.name || null,
			category_id: cat?.id || null,
			category_name: cat?.name || null,
			level_id: level?.id || null,
			level_name: level?.name || null,
			department_id: dept?.id || null,
			department_name: dept?.name || null,
			article_type: defaults.article_type || 'de_tai',
			members,
			errors,
			warnings,
			duplicate,
			existing_id: existingId,
			// Đề tài đã có còn ở trạng thái trước trạng thái chọn ⇒ nhập lại sẽ đặt tiếp
			status_update: statusUpdate,
			valid: !errors.length && !duplicate,
		};
	});
};

// actor: người gọi (req.user) — trạng thái đặt qua topicService.update với ĐÚNG người này
// (không còn chế độ bỏ qua kiểm tra `true`): quyền phê duyệt, phạm vi và chốt chặn quy trình
// duyệt nhiều bước (workflowEngineService.guardDirectStatusWrite) đều có hiệu lực.
const importExcel = async ({ buffer, dry_run, defaults }, actor) => {
	if (!actor || typeof actor !== 'object' || !actor.id)
		throw new Error('importExcel(): cần actor là người dùng đã xác thực (req.user)');
	const actorId = actor.id;
	const topics = await parseWorkbook(buffer);
	const rows = buildPreview(topics, await loadLookups(), defaults);
	const importable = rows.filter((r) => r.valid);
	const summary = {
		total: rows.length,
		importable: importable.length,
		members: importable.reduce((n, r) => n + r.members.length, 0),
		duplicates: rows.filter((r) => r.duplicate).length,
		existing: importable.filter((r) => r.existing_id).length,
		status_updates: importable.filter((r) => r.status_update).length,
		invalid: rows.filter((r) => r.errors.length).length,
	};
	if (dry_run) return { dry_run: true, summary, rows };

	// Tuần tự: genTopicId / genMemberId giữ khoá sinh mã theo đợt/đề tài
	let inserted = 0;
	let completed = 0;
	let statusUpdated = 0;
	let membersAdded = 0;
	const failures = [];
	// Không có MNV (cộng sự ngoài viện) ⇒ chống trùng theo họ tên đã chuẩn hoá
	const memberKey = (m) =>
		m.staff_number ? `s:${m.staff_number}` : `n:${norm(m.name ?? m.ho_ten)}`;
	const toMember = (m) => ({
		ho_ten: m.name,
		staff_number: m.staff_number,
		chuc_vu: m.position,
		department_id: m.department_id,
		role: m.role,
	});
	for (const r of importable) {
		const isNew = !r.existing_id;
		const label = `Dòng ${r.row} (${r.title})`;
		let topicId = r.existing_id;
		let memberIds = [];
		try {
			// Đề tài đã có: chỉ thêm người chưa có — nhập lại cùng file bổ sung được phần còn thiếu.
			// Người vừa đưa vào danh sách ghi cũng vào `have`: 1 người lặp trong khối chỉ ghi 1 lần.
			const have = new Set(
				isNew ? [] : (await topicMemberService.getMembers(topicId)).map(memberKey),
			);
			const todo = r.members.filter((m) => {
				const k = memberKey(m);
				if (have.has(k)) return false;
				have.add(k);
				return true;
			});
			// Đề tài + toàn bộ thành viên trong 1 transaction: 1 người lỗi ⇒ hoàn tác cả, không để
			// lại đề tài thiếu thành viên (và không đổi trạng thái bên dưới)
			const addAll = async (tx, id) => {
				const ids = [];
				for (const m of todo) {
					try {
						ids.push((await topicMemberService.insertMember(tx, id, toMember(m), actorId)).id);
					} catch (e) {
						throw new Error(`không thêm được thành viên ${m.name} (dòng ${m.row}) — ${e.message}`, {
							cause: e,
						});
					}
				}
				return ids;
			};
			if (isNew) {
				const inTx = async (tx, id) => {
					memberIds = await addAll(tx, id);
				};
				topicId = (await topicService.create(r, actorId, { inTx })).id;
			} else if (todo.length)
				memberIds = await withActorTransaction(actorId, async (tx) => {
					// Kiểm lại có khoá trong transaction: trạng thái đọc lúc xem trước có thể đã đổi
					// (vừa được duyệt) — không thêm thành viên vào đề tài đã quyết định (H092)
					const cur = (
						await tx
							.request()
							.input('id', sql.VarChar(15), topicId)
							.query('SELECT status FROM topics WHERE id = @id FOR UPDATE')
					).recordset[0];
					if (!cur || !MEMBER_EDITABLE.includes(cur.status))
						throw new Error(
							`đề tài ${cur ? `đang "${statusLabel(cur.status)}"` : 'không còn tồn tại'} — chỉ bổ sung thành viên cho đề tài "Chờ phê duyệt" / "Yêu cầu bổ sung"`,
						);
					return addAll(tx, topicId);
				});
		} catch (e) {
			failures.push(
				`${label}: ${e.message} — ${isNew ? 'chưa tạo đề tài' : `chưa bổ sung thành viên nào cho đề tài ${topicId}`}, sửa rồi nhập lại file`,
			);
			continue;
		}
		await topicMemberService.afterMembersAdded(memberIds, actorId);
		membersAdded += memberIds.length;
		if (isNew) inserted += 1;
		else if (memberIds.length) completed += 1;

		// Đề tài mới: đặt trạng thái chọn ở hộp thoại. Đề tài đã có còn ở mức trước đó (vd lần nhập
		// trước lỗi bước này): đặt tiếp — chỉ tiến lên, không lùi (buildPreview → status_update).
		const wanted = defaults.status && defaults.status !== 'submitted' ? defaults.status : null;
		const status = isNew ? wanted : r.status_update;
		if (!status) continue;
		// update() cũng đóng quy trình duyệt đang chạy của đề tài (cùng transaction) khi đặt trạng thái cuối
		try {
			await topicService.update(topicId, { status }, actorId, actor);
			if (!isNew) statusUpdated += 1;
		} catch (e) {
			failures.push(
				`${label}: ${isNew ? 'đã tạo' : 'đã có'} đề tài ${topicId} nhưng chưa đặt được trạng thái — ${e.message} — nhập lại file để đặt tiếp`,
			);
		}
	}
	return {
		dry_run: false,
		summary,
		inserted,
		completed,
		status_updated: statusUpdated,
		members_added: membersAdded,
		failures,
	};
};

module.exports = { importExcel, templateWorkbook };
