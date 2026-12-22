/**
 * traineeImportService.js — Nhập danh sách học viên hàng loạt từ file Excel.
 * Mirror cơ chế seminarImportService.js (dò dòng tiêu đề, khớp cột gần đúng,
 * dry_run trả preview, commit mới ghi DB) — đối chiếu QLNCKHDTCDT-main
 * (DM_HocVien::importExcel) vốn có tính năng này nhưng RMS trước đây chưa có.
 *
 * Nhận được cả sổ thực hành GPHN (3.xlsx): cột "CMT/CCCD", giới tính ghi
 * "ông"/"bà", "Hộ khẩu thường trú", "Ngày cấp"/"Nơi cấp" (CCCD — khác "Ngày
 * cấp bằng", "Ngày cấp CCHN n"), "Nơi sinh (Tỉnh)", "Mã học viên".
 * Học viên đã có CCCD trong hệ thống thì CẬP NHẬT (chỉ các ô có giá trị),
 * nên nhập lại cùng một file nhiều lần vẫn an toàn.
 */
const { getPool } = require('../../../config/db');
const { norm, normDept } = require('../../../utils/vietnameseText');
const { parseDob, parseDateCell, readSheet } = require('../../../utils/excelImport');
const { normalizeGender } = require('../../../utils/gender');
const traineeService = require('./traineeService');
const { httpError } = require('../../../utils/httpError');
const logger = require('../../../config/logger');
const formConfigService = require('../../forms/formConfigService');
const { validateValues } = require('../../forms/fieldRules');
const { lazyRequire } = require('../../../utils/lazyRequire');
/** @type {typeof import('exceljs')} */
const ExcelJS = lazyRequire('exceljs');
const xl = require('../../../utils/excelTemplate');

const COLUMN_MATCHERS = [
	['stt', (h) => h === 'stt' || h === 'tt' || h === 'so tt'],
	['legacy_code', (h) => h === 'ma hoc vien'],
	['full_name', (h) => h === 'ho va ten' || h === 'ho ten' || h === 'ten hoc vien'],
	['dob', (h) => h.includes('ngay sinh') || h === 'sinh ngay' || h === 'nam sinh'],
	['gender', (h) => h === 'gioi tinh' || h === 'phai'],
	[
		'national_id',
		(h) =>
			h === 'cccd' ||
			h === 'so cccd' ||
			h.includes('can cuoc') ||
			h === 'cmnd' ||
			h === 'so cmnd' ||
			h === 'cmt' ||
			h === 'cmt cccd' ||
			h === 'cmnd cccd',
	],
	// Khớp ĐÚNG chữ — tránh nhầm "Ngày cấp bằng", "Ngày cấp CCHN 1", "Nơi cấp QĐ…"
	['national_id_issued_date', (h) => h === 'ngay cap' || h === 'ngay cap cccd'],
	['national_id_issued_place', (h) => h === 'noi cap' || h === 'noi cap cccd'],
	['phone', (h) => h === 'so dien thoai' || h === 'dien thoai' || h === 'sdt'],
	['email', (h) => h === 'email' || h === 'gmail' || h === 'thu dien tu'],
	// Form Google của phòng Đào tạo: 'Địa chỉ liên hệ', 'Địa chỉ thường thú' (gõ nhầm 'trú')
	[
		'address',
		(h) =>
			h === 'dia chi' ||
			h === 'dia chi lien he' ||
			h === 'dia chi hien tai' ||
			h === 'noi o hien nay' ||
			h === 'cho o hien nay',
	],
	[
		'permanent_address',
		(h) =>
			h.includes('dia chi thuong tru') ||
			h.includes('dia chi thuong thu') ||
			h === 'ho khau thuong tru' ||
			h === 'noi thuong tru',
	],
	['birth_province', (h) => h.startsWith('noi sinh')],
	['trainee_type_raw', (h) => h.includes('doi tuong hoc vien') || h === 'doi tuong'],
	[
		'department_raw',
		(h) =>
			h === 'khoa phong' ||
			h === 'khoa' ||
			h === 'phong ban' ||
			// 'Khoa/Phòng/TT đang công tác' (form Google)
			h.startsWith('khoa phong '),
	],
	// Đơn vị công tác: khớp khoa/phòng trong hệ thống thì dùng làm khoa (khi không có cột khoa
	// riêng), không thì ghi vào Đơn vị công tác (buildPreview).
	[
		'workplace_raw',
		(h) => h === 'don vi cong tac' || h === 'co quan cong tac' || h === 'noi cong tac',
	],
	['qualification', (h) => h.includes('trinh do chuyen mon') || h === 'trinh do'],
	['graduated_school', (h) => h.includes('truong dao tao') || h.includes('truong tot nghiep')],
	['graduated_year', (h) => h.includes('nam tot nghiep')],
	['graduated_date', (h) => h === 'ngay tot nghiep'],
	['degree_issued_date', (h) => h === 'ngay cap bang'],
	// 'Chọn đối tượng phù hợp' (form Google: 'Học viên nội viện (…)' / 'Học viên ngoại viện(…)'),
	// 'Nội viện / Ngoại viện', 'Là nhân viên BV'
	[
		'is_employee_raw',
		(h) =>
			h.includes('la nhan vien') ||
			h === 'nhan vien' ||
			h.startsWith('chon doi tuong') ||
			h.includes('noi vien') ||
			h.includes('ngoai vien'),
	],
	['notes', (h) => h === 'ghi chu'],
];

const NEGATIVE_TEXT = new Set(['khong', 'k', '0', 'no', 'false']);
/**
 * Ô 'Là nhân viên' / 'Đối tượng' → true (nội viện) | false (ngoại viện) | null (ô trống — không
 * biết). 'Học viên ngoại viện(Cán bộ KHÔNG làm việc tại …)' phải ra false nên xét 'ngoại viện'
 * trước 'nội viện' (trước đây mọi chữ khác 'không' đều thành nhân viên; còn cột đối tượng của
 * form Google không được nhận nên cả lớp nội viện thành ngoại viện).
 */
const parseIsEmployee = (raw) => {
	const v = norm(raw || '').trim();
	if (!v) return null;
	if (/\bngoai (vien|bv)\b/.test(v) || /\bkhong lam viec\b/.test(v)) return false;
	if (/\bnoi (vien|bv)\b/.test(v)) return true;
	return !NEGATIVE_TEXT.has(v);
};

// CCCD hay bị Excel lưu dạng số (mất số 0 đầu) hoặc chèn khoảng trắng — chỉ giữ chữ số/chữ cái.
const cleanNationalId = (s) => {
	const t = String(s || '').replace(/[\s.'-]/g, '');
	if (!t) return null;
	return /^\d{11}$/.test(t) ? `0${t}` : t; // CCCD 12 số bị mất số 0 đầu
};

// extraMatchers: cột riêng của nơi gọi (vd "Mã NV", "Chương trình" khi nhập vào khóa
// học) — đặt SAU cột học viên; giá trị chữ của ô ghi vào row[field].
const parseWorkbook = async (buffer, { extraMatchers = [] } = {}) => {
	const { cols, rows: sheetRows } = await readSheet(buffer, {
		matchers: [...COLUMN_MATCHERS, ...extraMatchers],
		isValid: (c) => !!c.full_name,
		headerError:
			'Không tìm thấy dòng tiêu đề (cần ít nhất cột "Họ và tên"; các cột nhận diện: Ngày sinh, Giới tính, CCCD, SĐT, Email, Địa chỉ, Đối tượng học viên, Khoa/phòng, Trình độ, Trường đào tạo, Năm tốt nghiệp, Ghi chú).',
		isEmpty: (get, row) => !get(row, 'full_name'),
	});
	const dateOf = (row, field) => (cols[field] ? parseDateCell(row.getCell(cols[field])) : null);

	const rows = [];
	for (const { r, row, get } of sheetRows) {
		const fullName = get(row, 'full_name');
		const { dob, dob_text } = parseDob(cols.dob ? row.getCell(cols.dob) : null);
		const graduatedYearRaw = get(row, 'graduated_year');
		rows.push({
			row: r,
			full_name: fullName,
			dob,
			dob_text,
			gender: normalizeGender(get(row, 'gender')),
			national_id: cleanNationalId(get(row, 'national_id')),
			national_id_issued_date: dateOf(row, 'national_id_issued_date'),
			national_id_issued_place: get(row, 'national_id_issued_place') || null,
			phone: get(row, 'phone') || null,
			email: get(row, 'email') || null,
			address: get(row, 'address') || null,
			permanent_address: get(row, 'permanent_address') || null,
			birth_province: get(row, 'birth_province') || null,
			trainee_type_raw: get(row, 'trainee_type_raw') || null,
			department_raw: get(row, 'department_raw') || null,
			workplace_raw: get(row, 'workplace_raw') || null,
			qualification: get(row, 'qualification') || null,
			graduated_school: get(row, 'graduated_school') || null,
			graduated_year: /^\d{4}$/.test(graduatedYearRaw) ? Number(graduatedYearRaw) : null,
			graduated_date: dateOf(row, 'graduated_date'),
			degree_issued_date: dateOf(row, 'degree_issued_date'),
			legacy_code: get(row, 'legacy_code') || null,
			is_employee: parseIsEmployee(get(row, 'is_employee_raw')),
			notes: get(row, 'notes') || null,
			...Object.fromEntries(extraMatchers.map(([f]) => [f, get(row, f) || null])),
		});
	}
	if (!rows.length) {
		throw httpError(400, 'File không có dòng dữ liệu nào.');
	}
	return { rows, matchedColumns: Object.keys(cols) };
};

const loadLookups = async () => {
	const pool = await getPool();
	const [types, depts, existing] = await Promise.all([
		pool.request().query('SELECT id, name FROM trainee_types'),
		pool.request().query('SELECT id, name FROM departments'),
		pool
			.request()
			.query(
				'SELECT id, national_id, hidden_at, is_employee, staff_user_id FROM trainees WHERE national_id IS NOT NULL ORDER BY created_at',
			),
	]);
	const typeByName = new Map(types.recordset.map((t) => [norm(t.name), t.id]));
	const deptByName = new Map(depts.recordset.map((d) => [normDept(d.name), d.id]));
	const traineeByNationalId = new Map();
	for (const t of existing.recordset)
		if (!traineeByNationalId.has(t.national_id)) traineeByNationalId.set(t.national_id, t);
	return { typeByName, deptByName, traineeByNationalId };
};

/**
 * File không có cột "Đối tượng học viên" (vd form Google chỉ có "Trình độ": "Bác sĩ y khoa",
 * "Cử nhân điều dưỡng", "Bác sĩ chuyên khoa I"…) ⇒ suy đối tượng từ trình độ: tên đối tượng trong
 * danh mục nằm trọn trong chữ trình độ (khớp nguyên từ), nhiều đối tượng khớp thì lấy tên DÀI nhất
 * ("Cử nhân điều dưỡng" khớp cả "Cử nhân" lẫn "Điều dưỡng" ⇒ Điều dưỡng). Không khớp ⇒ null.
 */
const inferTraineeType = (qualification, typeByName) => {
	const text = ` ${norm(qualification || '')} `;
	if (!text.trim()) return null;
	let best = null;
	for (const [name, id] of typeByName ?? []) {
		if (name && text.includes(` ${name} `) && (!best || name.length > best.name.length))
			best = { name, id };
	}
	return best?.id ?? null;
};

const buildPreview = (rows, lookups) => {
	const seenNationalIds = new Map(); // CCCD → dòng đầu tiên trong file
	return rows.map((row) => {
		const warnings = [];
		const traineeTypeId = row.trainee_type_raw
			? lookups.typeByName.get(norm(row.trainee_type_raw))
			: inferTraineeType(row.qualification, lookups.typeByName);
		if (row.trainee_type_raw && !traineeTypeId) {
			warnings.push(`Không khớp đối tượng học viên "${row.trainee_type_raw}" — để trống.`);
		}
		const deptOf = (raw) => (raw ? lookups.deptByName.get(normDept(raw)) : null);
		// Khoa: cột khoa/phòng; file chỉ có "Đơn vị công tác" thì thử khớp cột đó.
		const departmentId = deptOf(row.department_raw) || deptOf(row.workplace_raw) || null;
		// Không khớp khoa/phòng trong hệ thống — thường là đơn vị bên ngoài (vd "Bệnh viện
		// đa khoa …") → giữ nguyên tên trong file ở "Đơn vị công tác" thay vì bỏ mất.
		const workplaceText =
			row.workplace_raw && !deptOf(row.workplace_raw)
				? row.workplace_raw
				: row.department_raw && !departmentId
					? row.department_raw
					: null;
		const workplace = workplaceText ? workplaceText.slice(0, 200) : null;
		if (row.department_raw && !deptOf(row.department_raw)) {
			warnings.push(
				`Không có khoa/phòng "${row.department_raw}" trong hệ thống${
					row.workplace_raw ? '' : ' — ghi vào Đơn vị công tác'
				}.`,
			);
		}
		if (!row.dob && row.dob_text) {
			warnings.push(`Ngày sinh "${row.dob_text}" không đủ dạng ngày — bỏ qua.`);
		}
		if (row.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) {
			warnings.push(`Email "${row.email}" không hợp lệ — bỏ qua.`);
			row.email = null;
		}

		// Học viên đã có (theo CCCD) → cập nhật; CCCD lặp lại trong file (1 người nhiều
		// hồ sơ thực hành) → các dòng sau chỉ cập nhật lại cùng 1 học viên.
		const existing = row.national_id ? lookups.traineeByNationalId.get(row.national_id) : null;
		const firstRow = row.national_id ? seenNationalIds.get(row.national_id) : undefined;
		let action = existing ? 'update' : 'new';
		if (firstRow !== undefined) {
			action = 'duplicate';
			warnings.push(`Trùng CCCD với dòng ${firstRow} — cập nhật chung 1 học viên.`);
		} else if (row.national_id) seenNationalIds.set(row.national_id, row.row);
		if (existing?.hidden_at) warnings.push('Học viên này đang bị ẩn khỏi danh sách.');

		return {
			...row,
			action,
			trainee_id: existing?.id ?? null,
			trainee_type_id: traineeTypeId || null,
			department_id: departmentId || null,
			workplace,
			warnings,
		};
	});
};

const WRITE_FIELDS = [
	'full_name',
	'dob',
	'gender',
	'national_id',
	'national_id_issued_date',
	'national_id_issued_place',
	'phone',
	'email',
	'address',
	'permanent_address',
	'birth_province',
	'trainee_type_id',
	'department_id',
	'workplace',
	'qualification',
	'graduated_school',
	'graduated_year',
	'graduated_date',
	'degree_issued_date',
	'legacy_code',
	'notes',
];

// Cập nhật: chỉ ghi ô có giá trị — ô trống trong file không xóa dữ liệu đang có.
const filledFields = (p) =>
	Object.fromEntries(WRITE_FIELDS.filter((f) => p[f] != null && p[f] !== '').map((f) => [f, p[f]]));

// H090: PUT /trainees/:id kiểm body theo Cấu hình form 'trainee' (formConfigGuard, mode update —
// ràng buộc admin đặt: độ dài, mẫu regex, khoảng ngày / số...). Nhập Excel ghi qua
// traineeService.update / create nên phải kiểm như vậy, nếu không file nhập vượt được ràng buộc
// mà form sửa đã chặn. Dùng mode 'update' cho cả dòng mới: chỉ kiểm ô có giá trị, không bắt
// buộc thêm cột mà file không có (như sửa từng phần). Lỗi đọc cấu hình (chưa migrate…) thì bỏ
// qua như formConfigGuard — không chặn nghiệp vụ chính.
const loadTraineeFormConfig = async () => {
	try {
		return await formConfigService.getResolved('trainee', 'admin');
	} catch (err) {
		logger.error(`[trainee_import] lỗi đọc cấu hình form trainee: ${err?.message ?? err}`);
		return null;
	}
};
/** Lỗi theo Cấu hình form của 1 dòng (chuỗi gộp) hoặc null. */
const formRuleError = (resolved, p) => {
	if (!resolved) return null;
	const { errors } = validateValues(resolved, filledFields(p), { mode: 'update' });
	const msgs = Object.values(errors);
	return msgs.length ? msgs.join('; ') : null;
};

/**
 * Ghi các dòng đã xem trước: CCCD đã có → cập nhật, chưa có → thêm mới; CCCD lặp
 * trong file → cùng 1 học viên. Trả idByRow (số dòng Excel → id học viên) để
 * nơi gọi gắn tiếp dữ liệu khác (vd sổ thực hành GPHN).
 */
// Dòng lỗi không dừng cả lô: trước đây lỗi ở dòng giữa làm cả lượt "thất bại" trong khi các dòng
// trước đã lưu — người dùng nhập lại cả file và dòng KHÔNG có CCCD (không nhận diện lại được) bị
// tạo thêm lần nữa. Nay trả `failed` (số dòng Excel + lý do) để chỉ nhập lại đúng các dòng đó.
const writeTrainees = async (preview, actorId) => {
	let inserted = 0;
	let updated = 0;
	const idByNationalId = new Map();
	const idByRow = new Map();
	const failed = [];
	const formConfig = await loadTraineeFormConfig();
	for (const p of preview) {
		const targetId = p.trainee_id ?? (p.national_id ? idByNationalId.get(p.national_id) : null);
		const ruleError = formRuleError(formConfig, p);
		if (ruleError) {
			failed.push({ row: p.row, full_name: p.full_name, reason: ruleError });
			continue;
		}
		try {
			if (targetId) {
				await traineeService.update(
					targetId,
					{
						...filledFields(p),
						// File ghi rõ nội / ngoại viện ⇒ sửa cờ của hồ sơ có sẵn (vd lần nhập trước đọc
						// sai cột đối tượng); ô trống ⇒ giữ nguyên
						...(p.is_employee != null && { is_employee: p.is_employee }),
					},
					actorId,
				);
				idByRow.set(p.row, targetId);
				updated += 1;
				continue;
			}
			const created = await traineeService.create(
				{ ...filledFields(p), is_employee: !!p.is_employee },
				actorId,
				{ fetch: false },
			);
			if (p.national_id) idByNationalId.set(p.national_id, created.id);
			idByRow.set(p.row, created.id);
			inserted += 1;
		} catch (err) {
			logger.warn(`[trainee_import] dòng ${p.row} lỗi — ${err?.message ?? err}`);
			failed.push({
				row: p.row,
				full_name: p.full_name,
				reason: err?.statusCode ? err.message : 'lỗi hệ thống',
			});
		}
	}
	return { inserted, updated, idByRow, failed };
};

/** Dòng sẽ bị từ chối khi nhập vì không đạt Cấu hình form (H090): [{ row, message }] — cho bản xem trước. */
const previewRuleErrors = async (preview) => {
	const formConfig = await loadTraineeFormConfig();
	return preview.flatMap((p) => {
		const err = formRuleError(formConfig, p);
		return err
			? [{ row: p.row, message: `Không đạt cấu hình form học viên — sẽ bỏ qua: ${err}` }]
			: [];
	});
};

const failedWarnings = (failed) =>
	failed.length
		? [
				`Chưa lưu được ${failed.length} dòng (đã lưu các dòng còn lại — KHÔNG nhập lại cả file, nhất là dòng không có CCCD sẽ bị tạo trùng; chỉ nhập lại các dòng này): ${failed
					.map((f) => `dòng ${f.row} (${f.full_name}): ${f.reason}`)
					.join('; ')}`,
			]
		: [];

// Học viên có sẵn chỉ khớp theo CCCD: xem trước (action / trainee_id / cảnh báo hồ sơ ẩn) lẫn nhập
// thật (inserted / updated, ghi đè hồ sơ có sẵn) đều cho biết CCCD nào đã có hồ sơ — tải file thử
// nhiều CCCD là dò ra CCCD đầy đủ, điều mà danh sách học viên chỉ cho người có read_sensitive. Nên
// file có CCCD chỉ nhận từ người có trainees:read_sensitive (hoặc system:manage), chặn TRƯỚC khi
// đọc hồ sơ học viên nào; file không có CCCD vẫn nhập được (mọi dòng là thêm mới). Như nhập danh
// sách vào khóa (enrollmentImportService) và nhập sổ thực hành.
/** sensitive: người gọi có trainees:read_sensitive (hoặc system:manage). */
const importExcel = async ({ buffer, dry_run, sensitive = false }, actorId) => {
	const { rows: rawRows } = await parseWorkbook(buffer);
	if (!sensitive && rawRows.some((r) => r.national_id))
		throw httpError(
			403,
			'File có cột CCCD — cần quyền xem dữ liệu nhạy cảm của học viên. Để trống cột CCCD hoặc nhờ người có quyền nhập.',
		);
	const lookups = await loadLookups();
	const preview = buildPreview(rawRows, lookups);

	const warnings = [];
	// Báo trước ở bản xem trước dòng sẽ bị từ chối khi nhập vì không đạt Cấu hình form (H090)
	if (dry_run) {
		const byRow = new Map(preview.map((p) => [p.row, p]));
		for (const e of await previewRuleErrors(preview)) byRow.get(e.row).warnings.push(e.message);
	}
	for (const p of preview) {
		for (const w of p.warnings) {
			warnings.push(`Dòng ${p.row} (${p.full_name}): ${w}`);
		}
	}

	const summary = {
		total: preview.length,
		new: preview.filter((p) => p.action === 'new').length,
		update: preview.filter((p) => p.action !== 'new').length,
		matched_type: preview.filter((p) => p.trainee_type_id).length,
		matched_department: preview.filter((p) => p.department_id).length,
	};

	if (dry_run) {
		return { dry_run: true, rows: preview, summary, warnings };
	}

	const { inserted, updated, failed } = await writeTrainees(preview, actorId);
	return {
		dry_run: false,
		inserted,
		updated,
		failed,
		warnings: [...failedWarnings(failed), ...warnings],
	};
};

// File mẫu: tên cột khớp COLUMN_MATCHERS; Đối tượng / Khoa chọn từ danh mục (khoa gõ tự do được).
const TEMPLATE_COLUMNS = [
	{ key: 'stt', header: 'STT', width: 6 },
	{ key: 'full_name', header: 'Họ và tên', width: 26 },
	{ key: 'dob', header: 'Ngày sinh', width: 13 },
	{ key: 'gender', header: 'Giới tính', width: 10 },
	{ key: 'national_id', header: 'CCCD', width: 16 },
	{ key: 'phone', header: 'Số điện thoại', width: 14 },
	{ key: 'email', header: 'Email', width: 26 },
	{ key: 'address', header: 'Địa chỉ', width: 30 },
	{ key: 'trainee_type', header: 'Đối tượng học viên', width: 20 },
	{ key: 'department', header: 'Khoa/phòng', width: 26 },
	{ key: 'qualification', header: 'Trình độ chuyên môn', width: 20 },
	{ key: 'school', header: 'Trường đào tạo', width: 26 },
	{ key: 'graduated_year', header: 'Năm tốt nghiệp', width: 12 },
	{ key: 'notes', header: 'Ghi chú', width: 24 },
];

const templateWorkbook = async () => {
	const pool = await getPool();
	const [types, depts] = await Promise.all([
		pool.request().query('SELECT name FROM trainee_types ORDER BY name'),
		pool.request().query('SELECT name FROM departments ORDER BY name'),
	]);
	const wb = new ExcelJS.Workbook();
	const ws = xl.buildSheet(wb, {
		sheetName: 'Học viên',
		title: 'MẪU NHẬP HỌC VIÊN',
		subtitle:
			'Bắt buộc: Họ và tên. Ngày ghi dd/mm/yyyy. Học viên đã có (trùng CCCD) sẽ được cập nhật, không tạo mới.',
		columns: TEMPLATE_COLUMNS,
	});
	// CCCD / SĐT / ngày sinh dạng chữ: không mất số 0 đầu, không bị Excel đổi kiểu ngày
	for (const key of ['dob', 'national_id', 'phone']) ws.getColumn(key).numFmt = '@';
	const typeRange = xl.addLookupSheet(
		wb,
		'DM_DoiTuong',
		'Đối tượng học viên',
		types.recordset.map((t) => t.name),
	);
	const deptRange = xl.addLookupSheet(
		wb,
		'DM_Khoa',
		'Khoa/phòng',
		depts.recordset.map((d) => d.name),
	);
	xl.addDropdowns(ws, TEMPLATE_COLUMNS, {
		gender: ['Nam', 'Nữ'],
		trainee_type: typeRange && { range: typeRange },
		department: deptRange && { range: deptRange, freeText: true },
	});
	return wb;
};

module.exports = {
	templateWorkbook,
	importExcel,
	COLUMN_MATCHERS,
	parseWorkbook,
	buildPreview,
	inferTraineeType,
	loadLookups,
	writeTrainees,
	previewRuleErrors,
	failedWarnings,
};
