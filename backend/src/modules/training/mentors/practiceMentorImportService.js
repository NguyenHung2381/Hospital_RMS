/**
 * practiceMentorImportService.js — Nhập Phụ lục 1 "Danh sách người hướng dẫn thực hành" vào
 * practice_mentors: khớp nhân sự theo MNV ↔ users.staff_number (họ tên phải khớp), ghi khoa
 * hướng dẫn (cột "Khoa/phòng/TT") + số năm kinh nghiệm. Cột CCHN của Phụ lục 1 KHÔNG ghi: file ghi
 * tắt ("SYT Nghệ An"…), nguồn CCHN vẫn là file "Danh sách người hành nghề" ở màn Hồ sơ hành nghề.
 *
 * dry_run trả danh sách thêm mới / đổi / bỏ khỏi danh sách để xem trước; lúc ghi đọc lại file và
 * dữ liệu hiện tại rồi ghi trong 1 transaction.
 * remove_missing: Phụ lục 1 là danh sách đầy đủ đã duyệt ⇒ NHD không có trong file bị bỏ khỏi
 * danh sách (vòng đã gán người đó giữ nguyên).
 */
const { getPool, sql, withActorTransaction, jsonRows, nowSql } = require('../../../config/db');
const { broadcast } = require('../../events/eventService');
const { norm, normDept } = require('../../../utils/vietnameseText');
const { readSheet } = require('../../../utils/excelImport');

/** @param {string} h */
const isStaffNoHeader = (h) => h === 'mnv' || h === 'ma nv' || h.includes('ma nhan vien');
const COLUMN_MATCHERS = [
	['staff_no', isStaffNoHeader],
	['full_name', (h) => h === 'ho va ten' || h === 'ho ten'],
	['department', (h) => h.startsWith('khoa phong') || h.startsWith('k p tt') || h === 'khoa'],
	['experience_years', (h) => h.startsWith('so nam kinh nghiem')],
];

// Ô lỗi công thức (#N/A ở cột khoa của file thật) coi như ô trống
const EXCEL_ERROR = /^#(N\/A|REF!|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!)$/;

const words = (s) => normDept(s).split(' ').filter(Boolean);

/**
 * Tên khoa trong file → khoa trong hệ thống. File ghi tắt, khác cách viết ("Xquang" / "X-Quang",
 * "Vi rút" / "Virut", "Nội tiết" / "Nội Tiết - ĐTĐ") ⇒ chấm điểm:
 *  - bỏ dấu cách mà trùng nhau: khớp đúng (điểm 0);
 *  - mọi từ của tên ngắn có trong tên dài: điểm = số từ chênh lệch;
 * lấy khoa điểm thấp nhất; nhiều khoa cùng điểm thấp nhất thì ưu tiên khoa nhân sự, không có thì
 * coi là chưa xác định (người nhập chọn tay ở tab NHD).
 * @param {Array<{ id: string, name: string }>} depts
 */
const makeDeptResolver = (depts) => {
	const prepared = depts.map((d) => ({ ...d, w: words(d.name), flat: words(d.name).join('') }));
	const cache = new Map();
	return (raw, staffDeptId) => {
		const key = `${raw}\u0000${staffDeptId ?? ''}`;
		if (cache.has(key)) return cache.get(key);
		const w = words(raw);
		const flat = w.join('');
		const scored = [];
		for (const d of prepared) {
			if (d.flat === flat) {
				scored.push({ d, score: 0 });
				continue;
			}
			const [a, b] = [w, d.w].sort((p, q) => p.length - q.length);
			if (a.length && a.every((x) => b.includes(x)))
				scored.push({ d, score: b.length - a.length || 0.5 });
		}
		let out = null;
		if (scored.length) {
			const best = Math.min(...scored.map((s) => s.score));
			const top = scored.filter((s) => s.score === best).map((s) => s.d);
			const pick = top.length === 1 ? top[0] : top.find((d) => d.id === staffDeptId);
			out = pick
				? { id: pick.id, name: pick.name }
				: { id: null, candidates: top.map((d) => d.name) };
		}
		cache.set(key, out);
		return out;
	};
};

const toInt = (v) => (v == null || v === '' ? null : Number(v));

/**
 * @param {{ buffer: Buffer, dry_run: boolean, remove_missing?: boolean }} opts
 * @param {string} actorId
 */
const importExcel = async ({ buffer, dry_run, remove_missing = false }, actorId) => {
	const { cols, rows: sheetRows } = await readSheet(buffer, {
		matchers: COLUMN_MATCHERS,
		isValid: (c) => !!(c.staff_no && c.full_name),
		headerError: 'Không tìm thấy dòng tiêu đề (cần ít nhất cột "MNV" và "Họ và tên").',
		isEmpty: (get, row) => !get(row, 'staff_no') && !get(row, 'full_name'),
	});

	const pool = await getPool();
	const [usersRes, deptRes, mentorRes] = await Promise.all([
		pool.request().query(`
      SELECT u.id, u.staff_number, u.full_name, u.department_id, d.name AS department_name
      FROM users u LEFT JOIN departments d ON d.id = u.department_id
      WHERE u.staff_number IS NOT NULL
      ORDER BY u.is_active DESC`),
		pool.request().query('SELECT id, name FROM departments'),
		pool.request().query(`
      SELECT pm.user_id, pm.department_id, pm.experience_years, u.staff_number, u.full_name,
             u.department_id AS staff_department_id, d.name AS department_name
      FROM practice_mentors pm JOIN users u ON u.id = pm.user_id
      LEFT JOIN departments d ON d.id = COALESCE(pm.department_id, u.department_id)`),
	]);
	const byNo = new Map();
	for (const u of usersRes.recordset)
		if (!byNo.has(Number(u.staff_number))) byNo.set(Number(u.staff_number), u);
	const deptName = new Map(deptRes.recordset.map((d) => [d.id, d.name]));
	const mentors = new Map(mentorRes.recordset.map((m) => [m.user_id, m]));
	const resolveDept = makeDeptResolver(deptRes.recordset);

	const skipped = [];
	const warnings = [];
	/** @type {Map<string, { r: number, deptId: string|null, years: number|null }>} */
	const seen = new Map();
	const items = [];
	let unchanged = 0;

	for (const { r, row, get } of sheetRows) {
		const text = (f) => {
			const v = get(row, f);
			return EXCEL_ERROR.test(v) ? '' : v;
		};
		const staffRaw = text('staff_no');
		const fullName = text('full_name');
		const skip = (reason) =>
			skipped.push({ row: r, staff_no: staffRaw, full_name: fullName, reason });
		// Tiêu đề 2 tầng (ô gộp "Phạm vi hoạt động chuyên môn"): dòng tiêu đề thứ 2 lặp lại "MNV"
		if (isStaffNoHeader(norm(staffRaw))) continue;
		// MNV phải toàn số — "ĐHV3" không được hiểu thành MNV 3
		if (!/^\d+$/.test(staffRaw)) {
			skip(`MNV "${staffRaw}" không phải mã số nhân viên`);
			continue;
		}
		const user = byNo.get(Number(staffRaw));
		if (!user) {
			skip(`Chưa có nhân viên MNV ${staffRaw} trong hệ thống`);
			continue;
		}
		if (fullName && norm(fullName) !== norm(user.full_name)) {
			skip(
				`Tên trong file "${fullName}" khác tên của MNV ${staffRaw} trong hệ thống "${user.full_name}" — kiểm tra lại MNV / họ tên`,
			);
			continue;
		}
		const rowWarn = [];
		const cur = mentors.get(user.id);

		// Khoa hướng dẫn: không xác định được thì giữ khoa đang có (người mới: theo khoa nhân sự)
		const deptRaw = cols.department ? text('department') : '';
		let deptId = cur ? (cur.department_id ?? cur.staff_department_id) : user.department_id;
		if (deptRaw) {
			const hit = resolveDept(deptRaw, user.department_id);
			if (hit?.id) deptId = hit.id;
			else
				rowWarn.push(
					hit
						? `Khoa "${deptRaw}" khớp nhiều khoa (${hit.candidates.join(', ')}) — giữ khoa "${deptName.get(deptId) ?? '—'}", chọn lại ở tab NHD nếu sai`
						: `Không tìm thấy khoa "${deptRaw}" trong hệ thống — giữ khoa "${deptName.get(deptId) ?? '—'}"`,
				);
		} else if (cols.department) {
			rowWarn.push(`Ô khoa trống / lỗi — giữ khoa "${deptName.get(deptId) ?? '—'}"`);
		}

		const yearsRaw = cols.experience_years ? text('experience_years') : '';
		let years = cur ? toInt(cur.experience_years) : null;
		if (yearsRaw) {
			const n = Number(String(yearsRaw).replace(',', '.'));
			if (Number.isInteger(n) && n >= 0 && n <= 80) years = n;
			else rowWarn.push(`Số năm kinh nghiệm "${yearsRaw}" không hợp lệ — giữ nguyên`);
		}

		const prev = seen.get(user.id);
		if (prev) {
			if (prev.deptId !== deptId || prev.years !== years)
				skip(
					`Trùng MNV với dòng ${prev.r} nhưng khác khoa / số năm kinh nghiệm — giữ dòng ${prev.r}`,
				);
			continue;
		}
		seen.set(user.id, { r, deptId, years });

		// Khoa trùng khoa nhân sự ⇒ lưu NULL (theo khoa nhân sự), giống practiceMentorService
		const storeDept = deptId === user.department_id ? null : deptId;
		const changes = [];
		const curDept = cur ? (cur.department_id ?? cur.staff_department_id) : null;
		if (cur && curDept !== deptId)
			changes.push({
				field: 'department',
				old: deptName.get(curDept) ?? null,
				new: deptName.get(deptId) ?? null,
			});
		if (cur && toInt(cur.experience_years) !== years)
			changes.push({ field: 'experience_years', old: toInt(cur.experience_years), new: years });
		for (const w of rowWarn) warnings.push(`Dòng ${r} (MNV ${staffRaw}): ${w}`);
		if (cur && !changes.length) {
			unchanged += 1;
			continue;
		}
		items.push({
			row: r,
			user_id: user.id,
			staff_number: user.staff_number,
			full_name: user.full_name,
			status: cur ? 'changed' : 'new',
			department_id: storeDept,
			department_name: deptName.get(deptId) ?? null,
			staff_department_name: user.department_name,
			experience_years: years,
			changes,
			warnings: rowWarn,
		});
	}

	// Bỏ khỏi danh sách: chỉ khi file có ít nhất 1 dòng hợp lệ (file sai mẫu không xoá sạch danh sách)
	const removed =
		remove_missing && seen.size
			? [...mentors.values()]
					.filter((m) => !seen.has(m.user_id))
					.map((m) => ({
						user_id: m.user_id,
						staff_number: m.staff_number,
						full_name: m.full_name,
						department_name: m.department_name,
					}))
			: [];

	const summary = {
		total: sheetRows.length,
		new: items.filter((i) => i.status === 'new').length,
		changed: items.filter((i) => i.status === 'changed').length,
		unchanged,
		removed: removed.length,
		skipped: skipped.length,
	};
	if (dry_run) return { dry_run: true, summary, rows: items, removed, skipped, warnings };

	if (items.length || removed.length) {
		await withActorTransaction(actorId, async (tx) => {
			if (items.length)
				await tx
					.request()
					.input('actor_id', sql.VarChar(20), actorId)
					.input(
						'rows',
						sql.NVarChar(sql.MAX),
						JSON.stringify(
							items.map((i) => ({
								user_id: i.user_id,
								department_id: i.department_id,
								experience_years: i.experience_years,
							})),
						),
					).query(`
            INSERT INTO practice_mentors (user_id, department_id, experience_years, created_by)
            SELECT j.user_id, j.department_id, j.experience_years, @actor_id
            FROM ${jsonRows('@rows', 'j', [
							['user_id', 'VARCHAR(20)'],
							['department_id', 'VARCHAR(20)'],
							['experience_years', 'INT'],
						])}
            ON CONFLICT (user_id) DO UPDATE SET
              department_id = EXCLUDED.department_id,
              experience_years = EXCLUDED.experience_years,
              updated_at = ${nowSql}, updated_by = @actor_id`);
			if (removed.length)
				await tx
					.request()
					.input(
						'ids',
						sql.NVarChar(sql.MAX),
						JSON.stringify(removed.map((m) => ({ id: m.user_id }))),
					)
					.query(
						`DELETE FROM practice_mentors WHERE user_id IN (SELECT j.id FROM ${jsonRows('@ids', 'j', [['id', 'VARCHAR(20)']])})`,
					);
		});
		broadcast('update', { entity: 'practice_mentor' });
	}
	return {
		dry_run: false,
		summary,
		written: items.length,
		removed: removed.length,
		skipped,
		warnings,
	};
};

module.exports = { importExcel, makeDeptResolver, COLUMN_MATCHERS };
