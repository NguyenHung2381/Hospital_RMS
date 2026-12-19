/**
 * seminarImportService.js — Nhập danh sách người tham dự của MỘT hội thảo từ
 * file Excel (mẫu "Danh sách cấp CME nội/ngoại viện" — file 1.2 / 1.3 trong
 * docs/). Tự dò dòng tiêu đề + khớp tên cột gần đúng (như councilImportService).
 *
 * Luồng: parse file → mỗi dòng 1 người, khớp cán bộ nội viện theo MNV rồi họ tên
 * → dry_run trả preview; commit bulk-insert vào seminar_participants, và nếu
 * chọn "cấp CME" thì sinh dải số quyết định (SQĐ) tuần tự cho toàn bộ người vừa
 * nhập (qua seminarCmeService.issueCme).
 */
const { getPool, sql } = require('../../config/db');
const { norm, normDept, stripQualification } = require('../../utils/vietnameseText');
const {
	cellText,
	parseDob,
	parseCredits,
	parseStaffNumber,
	readSheet,
} = require('../../utils/excelImport');
const { normalizeGender } = require('../../utils/gender');
const seminarCmeService = require('./seminarCmeService');
const seminarParticipantService = require('./seminarParticipantService');
const { ROLE, inputRoleId } = require('../access/roleCodes');
const { httpError } = require('../../utils/httpError');
const { creditsMismatch } = require('../cme/cmeConversion');

// ─── Khớp tên cột: header đã norm() → field nội bộ ──────────────────────────
// Duyệt từ mẫu cụ thể tới chung chung; chỉ nhận cột ĐẦU TIÊN match mỗi field.
const COLUMN_MATCHERS = [
	['stt', (h) => h === 'stt' || h === 'tt' || h === 'so tt'],
	[
		'sqd_raw',
		(h) =>
			h === 'sqd' ||
			h.includes('so quyet dinh') ||
			h.includes('so chung nhan') ||
			h === 'so cn' ||
			h === 'so qd',
	],
	['title_prefix', (h) => h === 'ong ba' || h === 'danh xung' || h === 'ong'],
	[
		'full_name',
		(h) =>
			h === 'ho va ten' ||
			h === 'ho ten' ||
			h === 'ho va ten dem' ||
			h === 'ho ten dem' ||
			h === 'ten dai bieu' ||
			h === 'ho va ten khai sinh',
	],
	[
		'dob',
		(h) =>
			h.includes('ngay sinh') ||
			h === 'sinh ngay' ||
			h.includes('ngay thang nam sinh') ||
			h === 'nam sinh' ||
			h === 'ngay thang nam sinh',
	],
	['gender', (h) => h === 'gioi tinh' || h === 'phai'],
	[
		'organization',
		(h) =>
			h.includes('don vi cong tac') ||
			h === 'don vi' ||
			h === 'co quan' ||
			h === 'noi cong tac' ||
			h.includes('don vi cong tac hien tai'),
	],
	[
		'department_raw',
		(h) =>
			h === 'khoa phong' ||
			h === 'khoa' ||
			h.includes('khoa phong tt') ||
			h === 'phong ban' ||
			h.includes('khoa phong don vi'),
	],
	[
		'staff_number',
		(h) =>
			h === 'mnv' ||
			h === 'ma nv' ||
			h.includes('ma nhan vien') ||
			h === 'ma so nv' ||
			h === 'ma so nhan vien' ||
			h === 'ma cb',
	],
	[
		'qualification_raw',
		(h) =>
			h === 'tdcm' ||
			h.includes('trinh do chuyen mon') ||
			h === 'trinh do' ||
			h === 'hoc vi' ||
			h === 'hoc ham hoc vi',
	],
	[
		'cme_credits',
		(h) => h.includes('so tin chi') || h === 'tin chi' || h === 'so tc' || h === 'tc',
	],
	['participation_type', (h) => h === 'vai tro' || h === 'chuc danh'],
	['source', (h) => h === 'nguon' || h === 'pham vi' || h === 'doi tuong'],
	['is_foreign', (h) => h === 'quoc tich' || h.includes('nuoc ngoai') || h === 'quoc gia'],
	[
		'notes',
		(h) =>
			h === 'ghi chu' ||
			h === 'sua doi' ||
			h.includes('ky nhan cme') ||
			h === 'ky nhan' ||
			h === 'chu thich',
	],
];

const ROLE_BY_NORM = {
	'dai bieu': 'attendee',
	'tham du': 'attendee',
	'hoc vien': 'trainee',
	'bao cao vien': 'speaker',
	'giang vien': 'speaker',
	'chu toa': 'chair',
	'chu tich': 'chair',
	'chu tri': 'chair',
	'ban to chuc': 'organizer',
	'to chuc': 'organizer',
};

// Nhận "Nam"/"Nữ"/"Khác" trong file → mã lưu DB (xem utils/gender).
const normGender = normalizeGender;

// Tách "Ông Nguyễn Văn A" / "Bà. Trần Thị B" → { title_prefix, full_name }
const splitTitlePrefix = (name, prefixCol) => {
	let full = String(name || '')
		.replace(/\s+/g, ' ')
		.trim();
	let prefix = String(prefixCol || '')
		.replace(/\s+/g, ' ')
		.trim();
	const m = full.match(/^(Ông|Bà|Ong|Ba|Anh|Chị|Chi|Bác|Bac)[\s.,]+(.+)$/i);
	if (m) {
		if (!prefix) prefix = /^b/i.test(m[1]) && !/^bac/i.test(m[1]) ? 'Bà' : 'Ông';
		full = m[2].trim();
	}
	if (/^ong$/i.test(prefix)) prefix = 'Ông';
	else if (/^ba$/i.test(prefix)) prefix = 'Bà';
	return { title_prefix: prefix || null, full_name: full };
};

const parseRole = (s) => {
	const n = norm(s);
	if (!n) return 'attendee';
	if (ROLE_BY_NORM[n]) return ROLE_BY_NORM[n];
	for (const [k, v] of Object.entries(ROLE_BY_NORM)) {
		if (n.includes(k)) return v;
	}
	return 'attendee';
};

const isForeignValue = (s) => {
	const n = norm(s);
	if (!n) return false;
	if (n === 'viet nam' || n === 'vn' || n === 'vietnam' || n === 'khong') return false;
	return true;
};

// ─── Đọc toàn bộ file → mảng dòng thô ──────────────────────────────────────
// staffOnly: nhận cả dòng chỉ có MNV (cán bộ nội viện — họ tên, ngày sinh lấy từ tài khoản
// khi khớp, xem buildPreview). Chỉ luồng nhập người tham dự bật; in giấy chứng nhận từ file
// (seminarCertificateService) vẫn cần họ tên trên từng dòng.
const parseWorkbook = async (buffer, { staffOnly = false } = {}) => {
	const { cols, rows: sheetRows } = await readSheet(buffer, {
		matchers: COLUMN_MATCHERS,
		isValid: (c) => !!c.full_name || (staffOnly && !!c.staff_number),
		headerError: staffOnly
			? 'Không tìm thấy dòng tiêu đề (cần cột "Họ và tên" hoặc "MNV"; các cột nhận diện: SQĐ, Ông/Bà, Ngày sinh, Giới tính, Đơn vị công tác, Khoa/phòng, MNV, Số tín chỉ, Vai trò, Ghi chú).'
			: 'Không tìm thấy dòng tiêu đề (cần ít nhất cột "Họ và tên"; các cột nhận diện: SQĐ, Ông/Bà, Ngày sinh, Giới tính, Đơn vị công tác, Khoa/phòng, MNV, Số tín chỉ, Vai trò, Ghi chú).',
		isEmpty: (get, row) =>
			!get(row, 'full_name') && !(staffOnly && parseStaffNumber(get(row, 'staff_number')) != null),
	});

	const rows = [];
	for (const { r, row, get } of sheetRows) {
		const rawName = get(row, 'full_name');

		// Dòng ví dụ của file mẫu (ghi chú "Dòng ví dụ…") — bỏ qua nếu quên xóa
		if (/^dong vi du/.test(norm(get(row, 'notes')))) continue;

		// File thực tế hay để cột Ông/Bà KHÔNG có tiêu đề, ngay trước "Họ và tên" → nhận
		// ô bên trái nếu đúng là danh xưng
		let prefixCell = get(row, 'title_prefix');
		if (!cols.title_prefix && cols.full_name > 1) {
			const left = cellText(row.getCell(cols.full_name - 1)).trim();
			if (/^(ông|bà|ong|ba)\.?$/i.test(left)) prefixCell = left.replace('.', '');
		}
		const { title_prefix, full_name } = splitTitlePrefix(rawName, prefixCell);
		const staffNumber = parseStaffNumber(get(row, 'staff_number'));
		if (!full_name && !(staffOnly && staffNumber != null)) continue;

		const { dob, dob_text } = parseDob(cols.dob ? row.getCell(cols.dob) : null);
		rows.push({
			row: r,
			raw_name: rawName || `MNV ${staffNumber}`,
			title_prefix,
			full_name,
			dob,
			dob_text,
			gender: normGender(get(row, 'gender')),
			organization: get(row, 'organization') || null,
			department_raw: get(row, 'department_raw') || null,
			staff_number: staffNumber,
			qualification_raw: get(row, 'qualification_raw') || null,
			cme_credits: parseCredits(get(row, 'cme_credits')),
			participation_type: parseRole(get(row, 'participation_type')),
			source_raw: get(row, 'source'),
			is_foreign: cols.is_foreign ? isForeignValue(get(row, 'is_foreign')) : false,
			notes: get(row, 'notes') || null,
			sqd_raw: get(row, 'sqd_raw') || null,
		});
	}
	if (!rows.length) {
		throw httpError(400, 'File không có dòng dữ liệu nào.');
	}
	return { rows, matchedColumns: Object.keys(cols) };
};

// ─── Khớp cán bộ nội viện ──────────────────────────────────────────────────
const nameKey = (s) => norm(stripQualification(s || ''));

const loadUsers = async () => {
	const pool = await getPool();
	// Loại tài khoản khoa dùng chung (vai trò dept_head) — không phải một người
	const r = await (
		await inputRoleId(pool.request(), 'dept_head_role', ROLE.DEPT_HEAD)
	).query(`
		SELECT u.id, u.full_name, u.staff_number, u.date_of_birth, u.gender, d.name AS department_name
		FROM users u
		LEFT JOIN departments d ON d.id = u.department_id
		WHERE u.is_active = 'true' AND u.role_id <> @dept_head_role
	`);
	const byStaff = new Map();
	const byName = new Map();
	for (const u of r.recordset) {
		if (u.staff_number != null) byStaff.set(Number(u.staff_number), u);
		const key = nameKey(u.full_name);
		if (!byName.has(key)) byName.set(key, []);
		byName.get(key).push(u);
	}
	return { byStaff, byName };
};

// MNV chỉ được tin khi họ tên cũng khớp: MNV của B đi với họ tên của A ⇒ KHÔNG liên kết
// (trước đây chọn B ⇒ hồ sơ trộn: tên + tài khoản của B, ngày sinh / tín chỉ của A), cũng
// không thử khớp theo tên — dữ liệu dòng đã mâu thuẫn, để cán bộ kiểm tra lại.
// Dòng chỉ ghi MNV (không họ tên) ⇒ tin MNV: cán bộ nội viện chỉ cần nhập mã nhân viên.
const matchUser = (row, db) => {
	if (row.staff_number != null && db.byStaff.has(row.staff_number)) {
		const u = db.byStaff.get(row.staff_number);
		if (!row.full_name) return { user: u, by: 'staff_only' };
		if (nameKey(u.full_name) === nameKey(row.full_name)) return { user: u, by: 'staff_number' };
		return { user: null, staffConflict: u };
	}
	if (!row.full_name) return { user: null, staffMissing: true };
	const key = nameKey(row.full_name);
	const cands = db.byName.get(key) || [];
	if (cands.length === 1) return { user: cands[0], by: 'name' };
	if (cands.length > 1) {
		// Trùng tên — thử phân xử bằng khoa ghi trong file.
		const dKey = normDept(row.department_raw || row.organization || '');
		if (dKey) {
			const byDept = cands.filter((u) => {
				const ud = normDept(u.department_name || '');
				return ud && ud === dKey;
			});
			if (byDept.length === 1) return { user: byDept[0], by: 'name+dept' };
		}
		return { user: null, ambiguous: cands.length };
	}
	return { user: null };
};

// ─── Build preview ─────────────────────────────────────────────────────────
const SOURCE_FROM_RAW = (raw) => {
	const n = norm(raw);
	if (!n) return null;
	if (n.includes('noi vien') || n === 'internal' || n.includes('trong vien')) {
		return 'internal';
	}
	if (n.includes('ngoai vien') || n === 'external' || n.includes('ngoai')) {
		return 'external';
	}
	return null;
};

const buildPreview = (rows, db) => {
	return rows.map((row) => {
		const warnings = [];
		const match = matchUser(row, db);
		const declared = SOURCE_FROM_RAW(row.source_raw);
		// Chỉ có MNV mà không có cán bộ đang làm việc mang mã đó ⇒ không có họ tên để lưu
		if (match.staffMissing) {
			return {
				row: row.row,
				raw_name: row.raw_name,
				staff_number: row.staff_number,
				invalid: true,
				warnings: [
					`Không có cán bộ đang làm việc mang MNV ${row.staff_number} — bỏ qua dòng này (ghi thêm họ tên nếu là ngoại viện).`,
				],
			};
		}
		if (match.ambiguous) {
			warnings.push(
				`Trùng tên với ${match.ambiguous} cán bộ — không tự liên kết, sẽ lưu dạng ngoại viện.`,
			);
		}
		if (match.staffConflict) {
			warnings.push(
				`MNV ${row.staff_number} là của cán bộ ${match.staffConflict.full_name}, khác họ tên trong file — không liên kết tài khoản, không lưu MNV này. Kiểm tra lại MNV hoặc họ tên.`,
			);
		}
		// File ghi rõ "Ngoại viện" ⇒ luôn giữ ngoại viện, không liên kết tài khoản — kể cả khi
		// khớp MNV + họ tên (cán bộ tự kiểm tra lại nếu thật ra là nội viện).
		const keepExternal = !!match.user && declared === 'external';
		if (keepExternal) {
			const u = match.user;
			warnings.push(
				`Ghi "Ngoại viện" nhưng ${match.by === 'name' || match.by === 'name+dept' ? 'họ tên' : match.by === 'staff_only' ? 'MNV' : 'MNV + họ tên'} khớp cán bộ ${u.full_name} (${u.department_name || 'không rõ khoa'}) — giữ ngoại viện, không liên kết tài khoản.`,
			);
		}
		// Chỉ có MNV thì không có họ tên để lưu dạng ngoại viện ⇒ vẫn liên kết cán bộ (đã cảnh báo)
		const user = keepExternal && match.by !== 'staff_only' ? null : match.user;
		// Có liên kết cán bộ thì luôn là nội viện.
		const source = user ? 'internal' : (declared ?? 'external');
		// File để trống ngày sinh / giới tính ⇒ lấy theo tài khoản cán bộ. Cột date của pg về
		// dạng Date 0h UTC ⇒ đổi về 'YYYY-MM-DD' như ngày đọc từ file (parseDob).
		const userDob = user?.date_of_birth;
		const dob =
			row.dob ??
			(userDob && !row.dob_text
				? userDob instanceof Date
					? userDob.toISOString().slice(0, 10)
					: String(userDob).slice(0, 10)
				: null);
		const gender = row.gender ?? (user ? (user.gender ?? null) : null);

		if (!row.dob && row.dob_text) {
			warnings.push(`Ngày sinh "${row.dob_text}" không đủ dạng ngày — lưu dạng chữ.`);
		}
		if (source === 'internal' && !user) {
			warnings.push('Ghi nội viện nhưng không tìm thấy cán bộ trùng khớp.');
		}

		return {
			row: row.row,
			raw_name: row.raw_name,
			title_prefix: row.title_prefix,
			full_name: user ? user.full_name : row.full_name,
			dob,
			dob_text: row.dob_text,
			gender,
			organization: source === 'external' ? row.organization : null,
			department_raw: row.department_raw,
			staff_number: match.staffConflict
				? null
				: (row.staff_number ?? (user ? user.staff_number : null)),
			qualification_raw: row.qualification_raw,
			cme_credits: row.cme_credits,
			participation_type: row.participation_type,
			source,
			is_foreign: row.is_foreign,
			notes: row.notes,
			matched_user: user
				? {
						id: user.id,
						full_name: user.full_name,
						department_name: user.department_name || null,
					}
				: null,
			warnings,
		};
	});
};

const previewToParticipant = (p) => ({
	user_id: p.matched_user ? p.matched_user.id : null,
	title_prefix: p.title_prefix,
	full_name: p.full_name,
	dob: p.dob,
	dob_text: p.dob_text,
	gender: p.gender,
	organization: p.organization,
	department_raw: p.department_raw,
	staff_number: p.staff_number,
	qualification_raw: p.qualification_raw,
	source: p.source,
	is_foreign: p.is_foreign,
	participation_type: p.participation_type,
	cme_credits: p.cme_credits,
	notes: p.notes ?? null,
});

// ─── API chính ─────────────────────────────────────────────────────────────
// Chuẩn hóa { vai_trò: số tín chỉ } gửi từ client — bỏ key lạ / giá trị không hợp lệ
const normalizeCreditsByRole = (raw) => {
	let obj = raw;
	if (typeof raw === 'string') {
		try {
			obj = JSON.parse(raw);
		} catch {
			obj = null;
		}
	}
	const out = {};
	if (!obj || typeof obj !== 'object') return out;
	for (const role of Object.values(ROLE_BY_NORM)) {
		const n = parseCredits(obj[role]);
		if (n != null && n >= 0 && n < 1000) out[role] = n;
	}
	return out;
};

const importExcel = async (
	{ buffer, seminar_id, dry_run, issue_cme, credits_by_role, canCme = false },
	actorId,
) => {
	const pool = await getPool();
	const semRes = await pool
		.request()
		.input('id', sql.VarChar(20), seminar_id)
		.query(
			'SELECT id, event_year, grants_cme, cme_default_credits, event_type, session_count FROM seminars WHERE id = @id',
		);
	if (!semRes.recordset.length) {
		throw httpError(404, 'Hội thảo/hội nghị không tồn tại.');
	}
	const seminar = semRes.recordset[0];

	const { rows: rawRows } = await parseWorkbook(buffer, { staffOnly: true });
	const db = await loadUsers();
	const built = buildPreview(rawRows, db);
	// Dòng MNV không khớp ai: chỉ báo trong cảnh báo, không đưa vào bản xem trước / không nhập
	const preview = built.filter((p) => !p.invalid);
	const invalidRows = built.filter((p) => p.invalid);
	if (!preview.length && invalidRows.length) {
		throw httpError(
			400,
			`Không dòng nào nhập được: ${invalidRows.length} MNV không khớp cán bộ đang làm việc (${invalidRows
				.slice(0, 5)
				.map((p) => p.staff_number)
				.join(', ')}${invalidRows.length > 5 ? '…' : ''}).`,
		);
	}

	// Số tín chỉ: ô trong file được ưu tiên; ô trống lấy mặc định theo vai trò
	// người dùng nhập ở màn hình nhập (VD đại biểu 3, báo cáo viên 6). Số gõ tay được GIỮ
	// (quyết định 19/12/2026); lệch mức Phụ lục I (cmeConversion) chỉ cảnh báo ở bản xem trước.
	const creditsByRole = normalizeCreditsByRole(credits_by_role);
	for (const p of preview) {
		if (p.cme_credits != null) p.credits_source = 'file';
		else if (creditsByRole[p.participation_type] != null) {
			p.cme_credits = creditsByRole[p.participation_type];
			p.credits_source = 'default';
		} else p.credits_source = null;
		const off =
			p.credits_source &&
			creditsMismatch({
				credits: p.cme_credits,
				participationType: p.participation_type ?? 'attendee',
				eventType: seminar.event_type,
				sessionCount: seminar.session_count,
				defaultCredits: seminar.cme_default_credits,
			});
		if (off) {
			p.credits_off_scale = true;
			p.warnings.push(
				`Số giờ tín chỉ ${String(p.cme_credits).replace('.', ',')} khác mức quy đổi Phụ lục I TT 32/2023 (${off.formula}: ${off.expected}) — vẫn lưu số đã nhập.`,
			);
		}
	}

	// Người đã có trong hội nghị (cùng tài khoản, hoặc không tài khoản mà cùng họ tên + ngày
	// sinh / đơn vị): không thêm lại — nhập lại cùng tệp không sinh bản sao (bulkAdd skipKnown
	// kiểm lại trong giao dịch có khoá). Ở đây chỉ để báo trước trong bản xem trước.
	const known = await seminarParticipantService.loadKnown(pool, seminar_id);
	for (const p of preview) {
		p.existing = !!seminarParticipantService.knownId(known, previewToParticipant(p));
		if (p.existing) p.warnings.push('Đã có trong danh sách người tham dự — không thêm lại.');
	}

	const warnings = [];
	for (const p of [...invalidRows, ...preview].sort((a, b) => a.row - b.row)) {
		for (const w of p.warnings) {
			warnings.push(`Dòng ${p.row} (${p.raw_name}): ${w}`);
		}
	}

	// Cấp số CME (cme_year/cme_seq) chỉ cho actor có seminars:cme_manage — người chỉ có
	// seminars:import vẫn nhập được danh sách nhưng không tự cấp số được (M-04).
	const wantCme = !!issue_cme && !!canCme && !!seminar.grants_cme;
	if (issue_cme && !canCme) {
		warnings.push('Bạn không có quyền cấp số CME — đã nhập người nhưng bỏ qua yêu cầu cấp số.');
	} else if (issue_cme && !seminar.grants_cme) {
		warnings.push('Hội thảo này không cấp CME — bỏ qua yêu cầu cấp số CME.');
	}
	if (wantCme && !seminar.event_year) {
		warnings.push(
			'Chưa đặt "Năm sự kiện" cho hội nghị — sẽ nhập người nhưng không cấp được số CME.',
		);
	}

	const summary = {
		total: preview.length,
		matched: preview.filter((p) => p.matched_user).length,
		internal: preview.filter((p) => p.source === 'internal').length,
		external: preview.filter((p) => p.source === 'external').length,
		with_credits: preview.filter((p) => p.cme_credits != null).length,
		credits_off_scale: preview.filter((p) => p.credits_off_scale).length,
		existing: preview.filter((p) => p.existing).length,
		skipped_invalid: invalidRows.length,
	};

	if (dry_run) {
		return { dry_run: true, rows: preview, summary, warnings };
	}

	// Commit — bulk insert rồi (nếu cần) cấp SQĐ tuần tự theo thứ tự file.
	const { inserted, rowIds } = await seminarParticipantService.bulkAdd(
		seminar_id,
		preview.map(previewToParticipant),
		actorId,
		{ skipKnown: true },
	);
	const skippedExisting = rowIds.length - inserted;
	if (skippedExisting > 0) {
		warnings.push(
			`${skippedExisting} dòng đã có trong danh sách người tham dự (hoặc lặp lại trong file) — không thêm lại.`,
		);
	}

	// Xét cấp CME cho MỌI người trong file — cả người đã nhập ở lần trước (vd. lần trước cấp CME
	// lỗi, nhập lại cùng tệp): issueCme chỉ cấp cho người chưa có số và đủ điều kiện.
	const cmeIds = [...new Set(rowIds.filter(Boolean))];
	let cme = { issued: 0, from: null, to: null, year: null };
	if (wantCme && seminar.event_year && cmeIds.length) {
		try {
			cme = await seminarCmeService.issueCme(seminar_id, cmeIds, actorId, {
				year: seminar.event_year,
			});
		} catch (e) {
			// Người đã nhập xong — chỉ bước cấp số CME lỗi, để người dùng cấp lại
			// từ nút "Cấp CME" trên danh sách.
			warnings.push(
				`Đã nhập người nhưng chưa cấp được số CME: ${e.message}. Hãy chọn các dòng và bấm "Cấp CME".`,
			);
		}
	}

	return {
		dry_run: false,
		inserted,
		skipped_existing: skippedExisting,
		cme_issued: cme.issued,
		cme_from: cme.from,
		cme_to: cme.to,
		cme_year: cme.year,
		warnings,
	};
};

const { templateWorkbook } = require('./seminarImportTemplate');

// parseWorkbook: dùng lại cho xuất giấy chứng nhận CME từ file Excel (seminarCertificateService)
module.exports = { importExcel, templateWorkbook, parseWorkbook };
