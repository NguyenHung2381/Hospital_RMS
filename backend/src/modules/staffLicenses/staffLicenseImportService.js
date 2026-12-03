/**
 * staffLicenseImportService.js — Cập nhật hồ sơ CCHN hàng loạt từ file Excel
 * "Danh sách người hành nghề" (xuất từ phần mềm Sở Y tế). Khớp nhân sự theo
 * MNV ↔ users.staff_number; KHÔNG tạo tài khoản mới (MNV chưa có → bỏ qua, báo
 * lại). Chỉ ghi các trường KHÁC dữ liệu đang có; dry_run trả danh sách dòng mới/thay đổi.
 * Dòng có họ tên lệch MNV, hoặc các dòng cùng MNV mâu thuẫn nhau, bị bỏ qua (không gộp).
 * Ngoài hồ sơ CCHN còn bổ sung ngày sinh / giới tính vào users (dùng cho bản
 * chụp người hướng dẫn thực hành trên Phiếu nhận xét).
 */
const { createHash } = require('node:crypto');
const { getPool, sql, withActorTransaction, nowSql } = require('../../config/db');
const { isUniqueViolation } = require('../../utils/dbErrors');
const { randomId } = require('../../utils/idGenerator');
const { broadcast } = require('../events/eventService');
const { norm, normDept } = require('../../utils/vietnameseText');
const { normalizeGender } = require('../../utils/gender');
const { readSheet, parseDateCell, parseDateText } = require('../../utils/excelImport');
const personService = require('../persons/personService');
const { fieldDefs } = require('./staffLicenseService');
const { lazyRequire } = require('../../utils/lazyRequire');
/** @type {typeof import('exceljs')} */
const ExcelJS = lazyRequire('exceljs');
const xl = require('../../utils/excelTemplate');

// Cột "Nơi cấp khác Nghệ An" để trống nghĩa là cấp tại Nghệ An
const DEFAULT_AUTHORITY = 'Sở Y tế Nghệ An';

// Tiêu đề file thật (2.xlsx, 09/2026): TT | MNV | Mã nhân viên | CCCD | Họ và tên |
// K/P/TT đến T8.2026 | Văn bằng chuyên môn T8.2025 | Ngày tháng năm sinh |
// Phạm vi hành nghề NỐI cả QĐ bổ sung PV | Phạm vi hành nghề ĐƠN | Số CCHN |
// Nơi cấp khác Nghệ An | Ngày cấp chứng chỉ hành nghề | Quyết định bổ sung phạm vi |
// Điều chỉnh phạm vi HĐCM trong CCHN | Mã hóa phạm vi điều chỉnh theo 2148 (BHXH) |
// Ngày điều chỉnh phạm vi | Nơi cấp QĐ điều chỉnh
//  - Cột "Mã nhân viên" thực chất chứa SỐ CCHN: mỗi trường lấy cột khớp ĐẦU TIÊN,
//    "MNV" đứng trước nên staff_no đúng (test giữ hành vi này).
//  - CCCD cố ý không nhận: không mẫu giấy tờ nào cần CCCD của nhân sự.
const COLUMN_MATCHERS = [
	['staff_no', (h) => h === 'mnv' || h === 'ma nv' || h.includes('ma nhan vien')],
	['full_name', (h) => h === 'ho va ten' || h === 'ho ten'],
	['license_no', (h) => h === 'so cchn' || h.includes('so chung chi hanh nghe')],
	['issued_date', (h) => h.startsWith('ngay cap')],
	['issuing_authority', (h) => h === 'noi cap' || h.includes('co quan cap')],
	['issuing_authority_other', (h) => h.startsWith('noi cap khac')],
	// "…NỐI cả QĐ bổ sung PV" đã gộp phạm vi bổ sung → ưu tiên hơn cột "…ĐƠN"
	[
		'practice_scope',
		(h) =>
			h === 'pham vi hanh nghe' ||
			h === 'pham vi hoat dong chuyen mon' ||
			h.startsWith('pham vi hanh nghe noi'),
	],
	['practice_scope_single', (h) => h.startsWith('pham vi hanh nghe don')],
	['scope_code', (h) => h.startsWith('ma hoa pham vi')],
	['scope_decision_no', (h) => h.includes('quyet dinh bo sung')],
	['adjusted_scope', (h) => h.startsWith('dieu chinh pham vi')],
	['scope_adjusted_date', (h) => h.startsWith('ngay dieu chinh')],
	['cme_specialty', (h) => h.includes('cap nhat kien thuc')],
	['primary_specialty', (h) => h === 'chuyen khoa' || h === 'chuyen khoa chinh'],
	['qualification', (h) => h.includes('van bang')],
	['title', (h) => h === 'chuc danh'],
	['dob', (h) => h === 'ngay sinh' || h === 'ngay thang nam sinh'],
	['gender', (h) => h === 'gioi tinh'],
	// Phụ lục 1 "Danh sách người hướng dẫn thực hành"
	['experience_years', (h) => h.startsWith('so nam kinh nghiem')],
	// "K/P/TT đến T8.2026" / "Khoa/phòng/TT" (Phụ lục 1): chỉ để cảnh báo khi lệch khoa,
	// không đổi khoa của nhân sự
	['department_hint', (h) => h.startsWith('k p tt') || h.startsWith('khoa phong')],
];

const DATE_FIELDS = new Set(['issued_date', 'scope_adjusted_date']);
const typeOf = Object.fromEntries(fieldDefs);

// Cột của users ghi kèm: [cột DB, kiểu, trường trong file]
/** @type {Array<[string, any, string]>} */
const USER_FIELDS = [
	['date_of_birth', sql.Date, 'dob'],
	['gender', sql.VarChar(10), 'gender'],
];

// Ô lỗi công thức (file thật có #N/A ở cột khoa / ngày sinh) coi như ô trống
const EXCEL_ERROR = /^#(N\/A|REF!|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!)$/;

const toYmd = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : (v ?? null));

// Mã của 1 thay đổi (người, trường, giá trị cũ → mới) trả về lúc xem trước. Lúc xác nhận,
// giao diện gửi lại các mã đã thấy (`expected`) thay vì cả giá trị — gọn, không vượt giới
// hạn ô form của multer khi file dài và phạm vi hành nghề dài.
const changeToken = (userId, field, oldV, newV) =>
	createHash('sha256')
		.update(JSON.stringify([userId, field, oldV, newV]))
		.digest('base64url')
		.slice(0, 16);

// Cùng khoa khi mọi từ của tên ngắn đều có trong tên dài: file ghi tắt
// "Nội hô hấp" = "Khoa Nội Dị Ứng - Hô Hấp"; "Nội tim mạch 1" ≠ "… 2".
const sameDepartment = (a, b) => {
	const [x, y] = [normDept(a).split(' '), normDept(b).split(' ')].sort(
		(p, q) => p.length - q.length,
	);
	return x.every((w) => y.includes(w));
};

// Ô có nhiều ngày ("01/06/2020;15/03/2023" — phạm vi điều chỉnh nhiều lần) → ngày gần nhất.
const latestDate = (raw) => {
	const parts = raw.split(/[;,\n]+/).filter((p) => p.trim());
	if (parts.length < 2) return null;
	const dates = parts.map(parseDateText);
	return dates.every(Boolean) ? dates.sort().at(-1) : null;
};

// Tên trường để báo lý do bỏ qua (dòng trùng MNV mâu thuẫn)
const FIELD_LABELS = {
	license_no: 'Số CCHN',
	issued_date: 'Ngày cấp',
	issuing_authority: 'Nơi cấp',
	practice_scope: 'Phạm vi hành nghề',
	primary_specialty: 'Chuyên khoa',
	cme_specialty: 'Chuyên khoa cập nhật KTYK',
	qualification: 'Văn bằng chuyên môn',
	title: 'Chức danh',
	notes: 'Ghi chú',
	scope_decision_no: 'QĐ bổ sung phạm vi',
	adjusted_scope: 'Điều chỉnh phạm vi',
	scope_adjusted_date: 'Ngày điều chỉnh phạm vi',
	scope_code: 'Mã hóa phạm vi 2148',
	experience_years: 'Số năm kinh nghiệm',
	mentor_eligible: 'Người hướng dẫn đủ điều kiện',
	date_of_birth: 'Ngày sinh',
	gender: 'Giới tính',
};

// Trường mà các dòng cùng MNV ghi giá trị khác nhau (ô trống không tính là mâu thuẫn)
const conflictsOf = (/** @type {Array<{ values: object, userValues: object }>} */ rows) => {
	const seen = new Map();
	const out = new Set();
	for (const { values, userValues } of rows)
		for (const [f, v] of Object.entries({ ...values, ...userValues })) {
			if (!seen.has(f)) seen.set(f, v);
			else if (seen.get(f) !== v) out.add(f);
		}
	return [...out];
};

/**
 * @param {{ buffer: Buffer, dry_run: boolean, expected?: string[], mark_mentor?: boolean }} opts
 *   expected: mã (`changes[].token`) các thay đổi người dùng đã thấy lúc xem trước. Có thì
 *   chỉ ghi thay đổi trùng mã — trường bị người khác sửa sau lúc xem trước được giữ nguyên.
 *   mark_mentor: file là danh sách người hướng dẫn thực hành đủ điều kiện (Phụ lục 1) ⇒
 *   mọi nhân sự khớp được đánh dấu mentor_eligible (+ số năm kinh nghiệm); các cột CCHN /
 *   ngày sinh của file này KHÔNG ghi. Người không có trong file giữ nguyên (bỏ đánh dấu bằng
 *   tay ở màn CCHN).
 * @param {string} actorId
 */
const importExcel = async ({ buffer, dry_run, expected, mark_mentor = false }, actorId) => {
	const { cols, rows: sheetRows } = await readSheet(buffer, {
		matchers: COLUMN_MATCHERS,
		isValid: (c) => !!(c.staff_no && c.license_no),
		headerError: 'Không tìm thấy dòng tiêu đề (cần ít nhất cột "MNV" và "Số CCHN").',
		isEmpty: (get, row) => !get(row, 'staff_no') && !get(row, 'full_name'),
	});
	// Phụ lục 1 (mark_mentor) chỉ ghi "NHD đủ điều kiện" + số năm kinh nghiệm: cột CCHN của danh
	// sách này ghi tắt ("SYT Nghệ An"…) — nguồn CCHN vẫn là file "Danh sách người hành nghề".
	const MENTOR_ONLY = new Set(['mentor_eligible', 'experience_years']);
	const fields = fieldDefs
		.map(([f]) => f)
		.filter((f) => !mark_mentor || MENTOR_ONLY.has(f))
		.filter(
			(f) =>
				cols[f] ||
				(f === 'issuing_authority' && cols.issuing_authority_other) ||
				(f === 'practice_scope' && cols.practice_scope_single) ||
				(f === 'mentor_eligible' && mark_mentor),
		);
	const userFields = mark_mentor ? [] : USER_FIELDS.filter(([, , src]) => cols[src]);

	const pool = await getPool();
	const existing = await pool.request().query(`
    SELECT u.id AS user_id, u.staff_number, u.full_name, d.name AS department_name,
           sl.id AS license_id
           ${fields.map((f) => `, sl.${f}`).join('')}
           ${userFields.map(([c]) => `, u.${c}`).join('')}
    FROM users u
    LEFT JOIN staff_practice_licenses sl ON sl.user_id = u.id
    LEFT JOIN departments d ON d.id = u.department_id
    WHERE u.staff_number IS NOT NULL
    ORDER BY u.is_active DESC`);
	const byNo = new Map();
	for (const u of existing.recordset) if (!byNo.has(u.staff_number)) byNo.set(u.staff_number, u);

	const skipped = [];
	const warnings = [];
	// Gom theo MNV: file thật có người xuất hiện 2 dòng (1 dòng trống, 1 dòng có CCHN).
	// Họ tên đối chiếu TỪNG dòng trước khi gom; gộp chỉ khi các dòng không mâu thuẫn.
	/** @type {Map<number, { user: any, rows: Array<{ r: number, fullName: string, values: Record<string, any>, userValues: Record<string, any>, warnings: string[] }> }>} */
	const byStaff = new Map();
	for (const { r, row, get } of sheetRows) {
		const text = (f) => {
			const v = get(row, f);
			return EXCEL_ERROR.test(v) ? '' : v;
		};
		const staffRaw = text('staff_no');
		const fullName = text('full_name');
		const skip = (reason) =>
			skipped.push({ row: r, staff_no: staffRaw, full_name: fullName, reason });

		// MNV phải toàn số — "ĐHV3" không được hiểu thành MNV 3
		if (!/^\d+$/.test(staffRaw)) {
			skip(`MNV "${staffRaw}" không phải mã số nhân viên`);
			continue;
		}
		const staffNo = parseInt(staffRaw, 10);
		const user = byNo.get(staffNo);
		if (!user) {
			skip(`Chưa có nhân viên MNV ${staffRaw} trong hệ thống`);
			continue;
		}
		// Tên lệch MNV: không biết file nhầm mã hay nhầm tên → không ghi gì cho nhân sự của MNV đó
		if (fullName && norm(fullName) !== norm(user.full_name)) {
			skip(
				`Tên trong file "${fullName}" khác tên của MNV ${staffRaw} trong hệ thống "${user.full_name}" — kiểm tra lại MNV / họ tên`,
			);
			continue;
		}

		const rawOf = (f) => {
			if (f === 'practice_scope') return text('practice_scope') || text('practice_scope_single');
			if (f === 'issuing_authority' && !cols.issuing_authority) {
				// Chỉ điền mặc định cho dòng có số CCHN
				return text('issuing_authority_other') || (text('license_no') ? DEFAULT_AUTHORITY : '');
			}
			return text(f);
		};

		// Ô trống KHÔNG xóa dữ liệu cũ — muốn xóa thì sửa tay trên giao diện
		const values = {};
		const userValues = {};
		const rowWarnings = [];
		for (const f of fields) {
			if (f === 'mentor_eligible') {
				values[f] = true;
				continue;
			}
			const raw = rawOf(f);
			if (!raw) continue;
			if (f === 'experience_years') {
				const n = Number(String(raw).replace(',', '.'));
				if (Number.isInteger(n) && n >= 0 && n <= 80) values[f] = n;
				else rowWarnings.push(`Số năm kinh nghiệm "${raw}" không hợp lệ — giữ nguyên dữ liệu cũ`);
			} else if (DATE_FIELDS.has(f)) {
				const d = parseDateCell(row.getCell(cols[f])) ?? latestDate(raw);
				if (d) values[f] = d;
				else rowWarnings.push(`Ngày "${raw}" không hợp lệ — giữ nguyên dữ liệu cũ`);
			} else {
				values[f] = raw;
			}
		}
		const dobRaw = cols.dob ? text('dob') : '';
		if (dobRaw) {
			const d = parseDateCell(row.getCell(cols.dob));
			if (d) userValues.date_of_birth = d;
			else rowWarnings.push(`Ngày sinh "${dobRaw}" không hợp lệ — giữ nguyên dữ liệu cũ`);
		}
		const genderRaw = cols.gender ? text('gender') : '';
		if (genderRaw) {
			const g = normalizeGender(genderRaw);
			if (g) userValues.gender = g;
			else rowWarnings.push(`Giới tính "${genderRaw}" không nhận diện được — bỏ qua`);
		}
		const deptRaw = cols.department_hint ? text('department_hint') : '';
		if (deptRaw && !(user.department_name && sameDepartment(deptRaw, user.department_name))) {
			rowWarnings.push(
				user.department_name
					? `Khoa trong file "${deptRaw}" khác khoa trong hệ thống "${user.department_name}" — không đổi khoa`
					: `Nhân sự chưa có khoa trong hệ thống (file ghi "${deptRaw}")`,
			);
		}

		const group = byStaff.get(staffNo) ?? { user, rows: [] };
		group.rows.push({ r, fullName, values, userValues, warnings: rowWarnings });
		byStaff.set(staffNo, group);
	}

	const entries = [];
	for (const [staffNo, { user, rows }] of byStaff) {
		const rowList = rows.map((x) => x.r).join(', ');
		const fullName = rows.find((x) => x.fullName)?.fullName ?? '';
		// Các dòng cùng MNV ghi 2 giá trị khác nhau cho 1 trường → không biết dòng nào đúng,
		// ghép lại sẽ ra hồ sơ lẫn dữ liệu 2 người: bỏ qua cả nhóm, người nhập sửa file.
		const conflicts = conflictsOf(rows);
		if (conflicts.length) {
			const reason = `MNV ${staffNo} có ${rows.length} dòng (${rowList}) ghi khác nhau ở: ${conflicts
				.map((f) => FIELD_LABELS[f] ?? f)
				.join(', ')} — không gộp, sửa file cho thống nhất rồi nhập lại`;
			for (const x of rows)
				skipped.push({ row: x.r, staff_no: String(staffNo), full_name: x.fullName, reason });
			continue;
		}
		entries.push({
			row: rows[0].r,
			staffNo,
			fullName,
			user,
			values: Object.assign({}, ...rows.map((x) => x.values)),
			userValues: Object.assign({}, ...rows.map((x) => x.userValues)),
			warnings: [
				...(rows.length > 1
					? [`Trùng MNV ở các dòng ${rowList} — đã gộp ${rows.length} dòng (không mâu thuẫn)`]
					: []),
				...rows.flatMap((x) => x.warnings),
			],
		});
	}

	const items = [];
	const seenLicense = new Map();
	let unchanged = 0;
	for (const entry of entries) {
		const { row, staffNo, fullName, user, values, userValues, warnings: rowWarnings } = entry;
		if (values.license_no) {
			const dupRow = seenLicense.get(values.license_no);
			if (dupRow) {
				skipped.push({
					row,
					staff_no: String(staffNo),
					full_name: fullName,
					reason: `Số CCHN ${values.license_no} trùng với dòng ${dupRow}`,
				});
				continue;
			}
			seenLicense.set(values.license_no, row);
		}
		const diff = (obj) =>
			Object.keys(obj)
				.filter((f) => toYmd(user[f]) !== obj[f])
				.map((f) => {
					const old = toYmd(user[f]);
					return { field: f, old, new: obj[f], token: changeToken(user.user_id, f, old, obj[f]) };
				});
		const licenseChanges = diff(values);
		const changes = [...licenseChanges, ...diff(userValues)];
		if (!changes.length) {
			if (user.license_id) unchanged += 1;
			continue;
		}
		for (const w of rowWarnings) warnings.push(`Dòng ${row} (MNV ${staffNo}): ${w}`);
		items.push({
			row,
			staff_number: staffNo,
			user_id: user.user_id,
			full_name: user.full_name,
			license_id: user.license_id,
			// "new" = tạo hồ sơ CCHN mới; dòng chỉ bổ sung ngày sinh/giới tính tính là "changed"
			status: user.license_id || !licenseChanges.length ? 'changed' : 'new',
			values,
			user_values: userValues,
			changes,
			warnings: rowWarnings,
		});
	}

	const summarize = (/** @type {typeof items} */ list) => ({
		total: sheetRows.length,
		new: list.filter((i) => i.status === 'new').length,
		changed: list.filter((i) => i.status === 'changed').length,
		unchanged,
		skipped: skipped.length,
	});
	const columns = [...fields, ...userFields.map(([c]) => c)];
	if (dry_run) {
		return { dry_run: true, summary: summarize(items), rows: items, skipped, warnings, columns };
	}

	const approved = expected ? new Set(expected) : null;
	const done = [];
	const touchedUsers = [];
	for (const it of items) {
		const skipItem = (reason) => {
			skipped.push({
				row: it.row,
				staff_no: String(it.staff_number),
				full_name: it.full_name,
				reason,
			});
			warnings.push(
				`Dòng ${it.row} (MNV ${it.staff_number}): ${reason} — bỏ qua, không đổi gì của nhân sự này`,
			);
		};
		// Chỉ ghi trường KHÁC dữ liệu vừa đọc (`changes`): ô trong file trùng giá trị cũ không
		// được ghi lại, kẻo đè chỉnh sửa người khác vừa làm ở trường đó. Có `expected` thì thêm
		// điều kiện: thay đổi phải y như lúc xem trước — giá trị cũ khác (người khác vừa sửa
		// trường đó) hoặc thay đổi mới xuất hiện (vd. ô file vốn trùng, nay trong hệ thống đã
		// bị sửa) thì giữ nguyên dữ liệu trong hệ thống.
		const writable = approved ? it.changes.filter((c) => approved.has(c.token)) : it.changes;
		const stale = it.changes.filter((c) => !writable.includes(c));
		for (const c of stale)
			warnings.push(
				`Dòng ${it.row} (MNV ${it.staff_number}): ${FIELD_LABELS[c.field] ?? c.field} trong hệ thống đã đổi sau khi xem trước (hiện là "${c.old ?? '—'}") — giữ nguyên, không ghi giá trị trong file`,
			);
		if (!writable.length) {
			skipItem('Dữ liệu trong hệ thống đã đổi sau khi xem trước, không còn thay đổi nào đã duyệt');
			continue;
		}
		const changed = new Set(writable.map((c) => c.field));
		const licKeys = fields.filter((f) => changed.has(f));
		const userCols = userFields.filter(([c]) => changed.has(c));
		try {
			// Hồ sơ CCHN và ngày sinh / giới tính của 1 dòng: cùng 1 giao dịch, cùng thành hoặc cùng hỏng
			await withActorTransaction(actorId, async (tx) => {
				if (licKeys.length) {
					const req = tx
						.request()
						.input('actor_id', sql.VarChar(20), actorId)
						.input('user_id', sql.VarChar(20), it.user_id);
					for (const f of licKeys) req.input(f, typeOf[f], it.values[f]);
					if (!it.license_id) req.input('new_id', sql.VarChar(20), randomId('LIC', 17));
					await req.query(
						it.license_id
							? `UPDATE staff_practice_licenses SET ${licKeys.map((f) => `${f} = @${f}`).join(', ')},
							     updated_at = ${nowSql}, updated_by = @actor_id WHERE user_id = @user_id`
							: `INSERT INTO staff_practice_licenses (id, user_id, ${licKeys.join(', ')}, created_by)
							   VALUES (@new_id, @user_id, ${licKeys.map((f) => `@${f}`).join(', ')}, @actor_id)`,
					);
				}
				if (userCols.length) {
					const req = tx
						.request()
						.input('actor_id', sql.VarChar(20), actorId)
						.input('user_id', sql.VarChar(20), it.user_id);
					for (const [c, type] of userCols) req.input(c, type, it.user_values[c]);
					await req.query(`UPDATE users SET ${userCols.map(([c]) => `${c} = @${c}`).join(', ')},
					    updated_at = ${nowSql}, updated_by = @actor_id WHERE id = @user_id`);
				}
			});
		} catch (err) {
			// 23505: số CCHN đã thuộc nhân sự khác (UQ_stafflic_license_no) — cả dòng đã hoàn tác
			if (!isUniqueViolation(err)) throw err;
			skipItem(
				licKeys.includes('license_no')
					? `Số CCHN ${it.values.license_no} đã gán cho nhân sự khác`
					: 'Hồ sơ CCHN trùng với dữ liệu đã có',
			);
			continue;
		}
		done.push(it);
		if (userCols.length) touchedUsers.push(it.user_id);
	}
	// Ngày sinh / giới tính của users là nguồn cho persons — đồng bộ lại
	if (touchedUsers.length) await personService.syncPersons('users', touchedUsers, { actorId });
	if (done.length) broadcast('update', { entity: 'staff_license' });
	return { dry_run: false, summary: summarize(done), written: done.length, skipped, warnings };
};

// File mẫu: các cột hay dùng, tên cột khớp COLUMN_MATCHERS ở trên.
const TEMPLATE_COLUMNS = [
	{ key: 'stt', header: 'STT', width: 6 },
	{ key: 'staff_no', header: 'MNV', width: 10 },
	{ key: 'full_name', header: 'Họ và tên', width: 24 },
	{ key: 'license_no', header: 'Số CCHN', width: 16 },
	{ key: 'issued_date', header: 'Ngày cấp', width: 13 },
	{ key: 'issuing_authority', header: 'Nơi cấp', width: 20 },
	{ key: 'practice_scope', header: 'Phạm vi hành nghề', width: 34 },
	{ key: 'primary_specialty', header: 'Chuyên khoa', width: 18 },
	{ key: 'qualification', header: 'Văn bằng chuyên môn', width: 20 },
	{ key: 'title', header: 'Chức danh', width: 16 },
	{ key: 'dob', header: 'Ngày sinh', width: 13 },
	{ key: 'gender', header: 'Giới tính', width: 10 },
	{ key: 'experience_years', header: 'Số năm kinh nghiệm', width: 12 },
];

const templateWorkbook = () => {
	const wb = new ExcelJS.Workbook();
	const ws = xl.buildSheet(wb, {
		sheetName: 'CCHN',
		title: 'MẪU CẬP NHẬT CHỨNG CHỈ HÀNH NGHỀ',
		subtitle:
			'Bắt buộc: MNV và Số CCHN. Ngày ghi dd/mm/yyyy. Nơi cấp, ví dụ: Sở Y tế Nghệ An. Ô để trống giữ nguyên dữ liệu đang có.',
		columns: TEMPLATE_COLUMNS,
	});
	for (const key of ['staff_no', 'issued_date', 'dob']) ws.getColumn(key).numFmt = '@';
	xl.addDropdowns(ws, TEMPLATE_COLUMNS, { gender: ['Nam', 'Nữ'] });
	return wb;
};

module.exports = { importExcel, templateWorkbook, COLUMN_MATCHERS };
