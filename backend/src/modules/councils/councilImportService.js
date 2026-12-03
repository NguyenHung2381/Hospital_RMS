/**
 * councilImportService.js — Nhập hội đồng từ file Excel lịch bảo vệ
 * (layout theo file chuẩn bệnh viện, cùng format với councilExportController:
 * mỗi dòng 1 đề tài, 3 cột hội đồng multi-line: tên / khoa / vai trò).
 *
 * Luồng: parse file → gom các dòng cùng bộ 5 ghế thành hội đồng → match người
 * với users/external_reviewers, match đề tài (đã có sẵn trong đợt) theo tên →
 * dry_run trả preview; commit tạo hội đồng draft + 5 ghế + gán đề tài & phiên (bộ 5
 * người trùng hội đồng đã có thì bổ sung đề tài vào hội đồng đó, không tạo mới).
 */
const { getPool, sql, withActorTransaction } = require('../../config/db');
const { broadcast } = require('../events/eventService');
const councilService = require('./councilService');
const councilAssignmentService = require('./councilAssignmentService');
const { ROLE, inputRoleId } = require('../access/roleCodes');
const { norm, normDept, stripQualification } = require('../../utils/vietnameseText');
const { httpError } = require('../../utils/httpError');
const {
	loadWorkbook,
	charBudget,
	MAX_CELL_CHARS,
	MAX_EXTRACTED_CHARS,
} = require('../../utils/excelImport');
const { matchPerson, matchTopic } = require('./councilImportMatcher');
const { lazyRequire } = require('../../utils/lazyRequire');
/** @type {typeof import('exceljs')} */
const ExcelJS = lazyRequire('exceljs');
const xl = require('../../utils/excelTemplate');

const SEAT_ORDER = ['chairman', 'secretary', 'reviewer1', 'reviewer2', 'member'];
const ROLE_BY_NORM = {
	'chu tich': 'chairman',
	'chu tich hd': 'chairman',
	'thu ky': 'secretary',
	'phan bien 1': 'reviewer1',
	'phan bien 2': 'reviewer2',
	'thanh vien': 'member',
};

// ─── Đọc file Excel ──────────────────────────────────────────────────────────
// Bản riêng (không dùng excelImport.cellText): giữ xuống dòng cho ô "Hội đồng" nhiều
// dòng. Vẫn áp cùng trần độ dài ô như bản chung (chống ô khổng lồ / shared string nhân bản).
const cellText = (cell) => {
	if (!cell) return '';
	let raw;
	// cell.text xử lý sẵn richText/formula-result; formula lỗi thì trả ''
	try {
		raw = String(cell.text ?? '');
	} catch {
		return '';
	}
	if (raw.length > MAX_CELL_CHARS)
		throw httpError(400, `Có ô dài quá ${MAX_CELL_CHARS} ký tự — file không hợp lệ.`);
	return raw.trim();
};

const splitLines = (s) =>
	String(s)
		.split('\n')
		.map((x) => x.trim())
		.filter(Boolean);

// Tìm sheet + dòng header — file thật có 3-4 dòng tiêu đề văn bản phía trên
// nên không đọc cứng từ dòng 1. Hỗ trợ 2 layout:
//  1. Cột "Hội đồng" gộp multi-line (tên/khoa/vai trò) — file lịch bảo vệ.
//  2. 5 cột ghế riêng "Chủ tịch/Thư ký/Phản biện 1/Phản biện 2/Thành viên"
//     — file HD_Decuong (không có khoa ghế, phiên, địa điểm).
const findHeader = (workbook) => {
	for (const ws of workbook.worksheets) {
		const scanMax = Math.min(ws.rowCount, 30);
		for (let r = 1; r <= scanMax; r++) {
			const row = ws.getRow(r);
			let sttCol = 0;
			let councilCol = 0;
			let titleCol = 0;
			let sessionCol = 0;
			let locationCol = 0;
			const roleCols = {};
			// Ô merged (VD "Hội đồng" phủ 3 cột) trả cùng text cho mọi cột con —
			// chỉ nhận cột ĐẦU TIÊN match cho mỗi header.
			row.eachCell({ includeEmpty: false }, (cell, col) => {
				const h = norm(cellText(cell));
				if (h === 'stt' && !sttCol) sttCol = col;
				else if (h === 'hoi dong' && !councilCol) councilCol = col;
				else if (
					h.startsWith('ten') &&
					(h.includes('de tai') || h.includes('sang kien')) &&
					!titleCol
				)
					titleCol = col;
				else if (h === 'phien' && !sessionCol) sessionCol = col;
				else if (h === 'dia diem' && !locationCol) locationCol = col;
				else if (ROLE_BY_NORM[h] && !roleCols[ROLE_BY_NORM[h]]) roleCols[ROLE_BY_NORM[h]] = col;
			});
			if (sttCol && titleCol && (councilCol || Object.keys(roleCols).length === 5)) {
				return {
					ws,
					headerRow: r,
					sttCol,
					councilCol,
					titleCol,
					sessionCol,
					locationCol,
					roleCols: councilCol ? null : roleCols,
				};
			}
		}
	}
	return null;
};

const parseSession = (s) => {
	const n = norm(s);
	if (!n) return null;
	if (n.includes('phien 2') || n.includes('chieu')) return 'afternoon';
	if (n.includes('phien 1') || n.includes('sang')) return 'morning';
	return null;
};

// Parse toàn bộ file → danh sách dòng đề tài kèm 5 ghế hội đồng thô
const parseWorkbook = async (buffer) => {
	const workbook = await loadWorkbook(buffer);
	const header = findHeader(workbook);
	if (!header) {
		throw Object.assign(
			new Error(
				'Không tìm thấy dòng tiêu đề (cần cột STT, Tên đề tài, và cột Hội đồng hoặc 5 cột Chủ tịch/Thư ký/Phản biện 1/Phản biện 2/Thành viên).',
			),
			{ status: 400 },
		);
	}
	const { ws, headerRow, councilCol, titleCol, sessionCol, locationCol, roleCols } = header;

	const rows = [];
	// Một shared string được hàng nghìn ô tham chiếu ⇒ mỗi ô một bản sao; đếm tổng ký tự
	// đọc ra. Mỗi ô chỉ đọc một lần nên dùng đúng trần của /excel/parse — file lịch bảo
	// vệ thật chỉ vài trăm dòng (~vài trăm nghìn ký tự).
	const take = charBudget(MAX_EXTRACTED_CHARS);
	const text = (cell) => take(cellText(cell));
	let emptyStreak = 0;
	// dims file thật có thể "ảo" tới cả triệu dòng — dừng khi gặp 30 dòng trống liên tiếp
	for (let r = headerRow + 1; r <= ws.rowCount && emptyStreak < 30; r++) {
		const row = ws.getRow(r);
		const title = text(row.getCell(titleCol)).replace(/\s+/g, ' ').trim();
		let seats;
		if (roleCols) {
			// Layout 2: mỗi ghế một cột, mỗi ô 1 tên (không có khoa ghế)
			seats = SEAT_ORDER.map((role) => ({
				role,
				raw_name: text(row.getCell(roleCols[role])).replace(/\s+/g, ' ').trim(),
				raw_dept: '',
			})).filter((s) => s.raw_name);
		} else {
			const names = splitLines(text(row.getCell(councilCol)));
			const depts = splitLines(text(row.getCell(councilCol + 1)));
			const roleLabels = splitLines(text(row.getCell(councilCol + 2)));
			seats = names.slice(0, 5).map((rawName, i) => ({
				role: ROLE_BY_NORM[norm(roleLabels[i])] || SEAT_ORDER[i],
				raw_name: rawName,
				raw_dept: depts[i] || '',
			}));
		}
		if (!title && !seats.length) {
			emptyStreak++;
			continue;
		}
		emptyStreak = 0;
		if (!title || !seats.length) continue; // dòng ghi chú / dở dang

		rows.push({
			row: r,
			raw_title: title,
			session: sessionCol ? parseSession(text(row.getCell(sessionCol))) : null,
			location: locationCol ? text(row.getCell(locationCol)) : '',
			seats,
		});
	}
	if (!rows.length) {
		throw httpError(400, 'File không có dòng dữ liệu nào.');
	}
	return rows;
};

// ─── Match người / đề tài với DB ─────────────────────────────────────────────
const loadDb = async (roundId) => {
	const pool = await getPool();
	const [usersRes, extRes, topicsRes, existingRes] = await Promise.all([
		(await inputRoleId(pool.request(), 'dept_head_role', ROLE.DEPT_HEAD)).query(`
			SELECT u.id, u.full_name, u.department_id, d.name AS department_name,
			       d.specialty_group, q.code AS qualification
			FROM users u
			LEFT JOIN departments d ON d.id = u.department_id
			LEFT JOIN qualifications q ON q.id = u.qualification_id
			WHERE u.is_active = 'true' AND u.role_id <> @dept_head_role -- loại tài khoản khoa dùng chung (vai trò dept_head)
		`),
		pool.request().query(`
			SELECT id, full_name, organization FROM external_reviewers WHERE is_active = 'true'
		`),
		pool.request().input('round_id', sql.VarChar(10), roundId).query(`
			SELECT t.id, t.title, t.council_id FROM topics t WHERE t.round_id = @round_id
		`),
		pool.request().input('round_id', sql.VarChar(10), roundId).query(`
			SELECT cm.council_id, cm.user_id, cm.external_reviewer_id
			FROM council_members cm
			INNER JOIN councils c ON c.id = cm.council_id
			WHERE c.round_id = @round_id
			  AND (cm.user_id IS NOT NULL OR cm.external_reviewer_id IS NOT NULL)
		`),
	]);

	const usersByName = new Map();
	for (const u of usersRes.recordset) {
		const key = norm(u.full_name);
		if (!usersByName.has(key)) usersByName.set(key, []);
		usersByName.get(key).push(u);
	}
	const externalsByName = new Map();
	for (const e of extRes.recordset) {
		const key = norm(e.full_name);
		if (!externalsByName.has(key)) externalsByName.set(key, []);
		externalsByName.get(key).push(e);
	}
	// Bộ người 5 ghế (cả trong viện lẫn chuyên gia ngoài viện) của các hội đồng đã
	// có trong đợt — chống nhập trùng. Khóa cùng dạng personKey bên dưới.
	const existingSeatSets = new Map();
	for (const m of existingRes.recordset) {
		if (!existingSeatSets.has(m.council_id)) existingSeatSets.set(m.council_id, new Set());
		existingSeatSets
			.get(m.council_id)
			.add(m.user_id ? `user:${m.user_id}` : `external:${m.external_reviewer_id}`);
	}
	return {
		usersByName,
		externalsByName,
		topics: topicsRes.recordset.map((t) => ({ ...t, norm_title: norm(t.title) })),
		existingSeatSets,
	};
};

// ─── Gom nhóm + build preview ────────────────────────────────────────────────
// Quy luật bệnh viện (như lịch bảo vệ 2025/2026): 1 hội đồng / địa điểm; bộ ghế
// gốc = bộ 5 người xuất hiện NHIỀU NHẤT trong nhóm; dòng nào lệch ghế so với bộ
// gốc là ghế thay thế theo đề tài (council_seat_substitutes), không phải hội
// đồng mới.
//
// Ghế so theo NGƯỜI đã đối chiếu (id tài khoản / chuyên gia), không chỉ theo tên:
// hai cán bộ cùng tên ở hai khoa là hai người khác nhau. Ghế chưa đối chiếu được
// thì so theo tên kèm đơn vị ghi trong file.
const personKey = (s) =>
	s.matched
		? `${s.matched.type}:${s.matched.id}`
		: `name:${norm(stripQualification(s.raw_name))}|${normDept(s.raw_dept)}`;

const buildPreview = (rows, db) => {
	// Đối chiếu người cho mọi ghế của mọi dòng trước khi gom nhóm (cache theo tên + đơn vị)
	const matchCache = new Map();
	const matchedRows = rows.map((r) => ({
		...r,
		seats: r.seats.map((s) => {
			const k = `${s.raw_name}\u0000${s.raw_dept}`;
			if (!matchCache.has(k)) matchCache.set(k, matchPerson(s, db));
			return { ...s, ...matchCache.get(k) };
		}),
	}));

	// 2 hội đồng có thể dùng chung địa điểm (khác ngày — file không có cột ngày),
	// nên trong cùng địa điểm còn tách cụm theo độ giống bộ ghế: dòng chung >= 3/5
	// ghế với cụm thì là cùng hội đồng (dòng lệch 1-2 ghế = ghế thay thế).
	// ponytail: đại diện cụm = bộ ghế của dòng đầu tiên, đủ tốt vì file thật xếp
	// các dòng cùng hội đồng liền nhau; nếu gặp file xáo trộn thì nâng lên so với
	// bộ ghế đa số của cụm.
	const byLocation = new Map();
	for (const r of matchedRows) {
		const locKey = normDept(r.location) || '(khong co dia diem)';
		if (!byLocation.has(locKey)) byLocation.set(locKey, []);
		const clusters = byLocation.get(locKey);
		const keys = new Set(r.seats.map(personKey));
		let target = clusters.find((cl) => cl.repKeys.filter((k) => keys.has(k)).length >= 3);
		if (!target) {
			target = { location: r.location || null, repKeys: [...keys], rows: [] };
			clusters.push(target);
		}
		target.rows.push(r);
	}
	const groups = [...byLocation.values()].flat();

	const usedTopicIds = new Map();
	const councils = groups.map((g, i) => {
		// Bộ ghế gốc: người xuất hiện nhiều nhất cho từng vai trò trong nhóm
		const seats = SEAT_ORDER.map((role) => {
			const counts = new Map();
			for (const r of g.rows) {
				const seat = r.seats.find((s) => s.role === role);
				if (!seat) continue;
				const k = personKey(seat);
				if (!counts.has(k)) counts.set(k, { seat, count: 0 });
				counts.get(k).count++;
			}
			let best = null;
			for (const c of counts.values()) {
				if (!best || c.count > best.count) best = c;
			}
			return best ? { ...best.seat, role } : null;
		}).filter(Boolean);
		const baseKeyByRole = new Map(seats.map((s) => [s.role, personKey(s)]));

		const topics = g.rows.map((r) => ({
			row: r.row,
			raw_title: r.raw_title,
			session: r.session,
			// Ghế của dòng này lệch bộ gốc → ghế thay thế cho riêng đề tài này
			substitutes: r.seats.filter(
				(s) => baseKeyByRole.has(s.role) && personKey(s) !== baseKeyByRole.get(s.role),
			),
			...matchTopic(r.raw_title, r.row, db, usedTopicIds),
		}));

		// Chống nhập trùng: đợt đã có hội đồng với đúng bộ 5 người này (tính cả
		// chuyên gia ngoài viện). Trùng thì không tạo mới mà bổ sung đề tài mới vào
		// hội đồng đã có.
		const seatKeys = new Set(seats.filter((s) => s.matched).map(personKey));
		let duplicateOf = null;
		if (seatKeys.size >= SEAT_ORDER.length) {
			for (const [councilId, set] of db.existingSeatSets) {
				if (set.size === seatKeys.size && [...seatKeys].every((k) => set.has(k))) {
					duplicateOf = councilId;
					break;
				}
			}
		}

		const chairman = seats.find((s) => s.role === 'chairman');
		return {
			name: `Hội đồng ${i + 1}`,
			location: g.location,
			specialty_group: chairman?.matched?.specialty_group || null,
			duplicate: !!duplicateOf,
			duplicate_of: duplicateOf,
			// Số đề tài sẽ thực sự được gán (hội đồng mới) hoặc bổ sung (hội đồng trùng)
			topics_to_assign: topics.filter((t) => t.matched && !t.skip_assign).length,
			seats,
			topics,
		};
	});

	return councils;
};

// ─── API chính: dry_run trả preview, commit tạo dữ liệu ──────────────────────
const importExcel = async ({ buffer, round_id, dry_run }, actorId) => {
	const pool = await getPool();
	const roundRes = await pool
		.request()
		.input('id', sql.VarChar(10), round_id)
		.query('SELECT id FROM research_rounds WHERE id = @id');
	if (!roundRes.recordset.length) {
		throw httpError(404, 'Đợt nghiên cứu không tồn tại.');
	}

	const rows = await parseWorkbook(buffer);
	const db = await loadDb(round_id);
	const councils = buildPreview(rows, db);

	const warnings = [];
	for (const c of councils) {
		if (c.duplicate) {
			warnings.push(
				c.topics_to_assign
					? `${c.name}: đợt này đã có hội đồng ${c.duplicate_of} với đúng bộ 5 người này — không tạo mới, bổ sung ${c.topics_to_assign} đề tài vào hội đồng đó.`
					: `${c.name}: đợt này đã có hội đồng ${c.duplicate_of} với đúng bộ 5 người này, không có đề tài mới — sẽ bỏ qua khi nhập.`,
			);
		} else if (!c.topics_to_assign) {
			warnings.push(`${c.name}: không có đề tài nào sẽ được gán — sẽ không tạo hội đồng này.`);
		}
		for (const s of c.seats) {
			if (s.error) warnings.push(`${c.name} — ghế ${s.role}: ${s.error}`);
			else if (s.warning) warnings.push(`${c.name} — ghế ${s.role}: ${s.warning}`);
		}
		for (const t of c.topics) {
			if (t.warning)
				warnings.push(`${c.name} — dòng ${t.row} "${t.raw_title.slice(0, 60)}…": ${t.warning}`);
			for (const s of t.substitutes) {
				if (s.error) {
					warnings.push(`${c.name} — dòng ${t.row}, ghế thay thế ${s.role}: ${s.error}`);
				} else if (s.matched?.type === 'external') {
					warnings.push(
						`${c.name} — dòng ${t.row}, ghế thay thế ${s.role}: "${s.matched.full_name}" là chuyên gia ngoài viện — hệ thống chỉ hỗ trợ ghế thay thế trong viện, cần xử lý tay.`,
					);
				} else if (s.warning) {
					warnings.push(`${c.name} — dòng ${t.row}, ghế thay thế ${s.role}: ${s.warning}`);
				}
			}
		}
	}

	if (dry_run) {
		return {
			dry_run: true,
			councils,
			topics_total: rows.length,
			// Số đề tài sẽ thực sự được gán (hội đồng mới) hoặc bổ sung (hội đồng đã có)
			topics_matched: councils.reduce((n, c) => n + c.topics_to_assign, 0),
			warnings,
		};
	}

	// Commit — cả file trong MỘT transaction có người thao tác: lỗi giữa chừng thì
	// không để lại hội đồng thiếu ghế / đề tài gán dở; sửa file rồi nhập lại.
	let councilsCreated = 0;
	let councilsExtended = 0;
	let topicsAssigned = 0;
	await withActorTransaction(actorId, async (tx) => {
		const opts = { tx };
		for (const c of councils) {
			const assignable = c.topics.filter((t) => t.matched && !t.skip_assign);
			// Không còn đề tài nào thực sự gán ⇒ không tạo hội đồng rỗng (vd nhập lại
			// file: mọi đề tài đã thuộc hội đồng cũ) và không đụng hội đồng trùng.
			if (!assignable.length) continue;

			let councilId = c.duplicate_of;
			if (councilId) {
				councilsExtended++;
			} else {
				const council = await councilService.create(
					{
						round_id,
						name: c.name,
						specialty_group: c.specialty_group,
						location: c.location,
					},
					actorId,
					opts,
				);
				councilId = council.id;
				councilsCreated++;

				for (const s of c.seats) {
					if (!s.matched) continue; // ghế lỗi để trống — đã có warning, bổ sung tay
					await councilService.addMember(
						councilId,
						{
							user_id: s.matched.type === 'user' ? s.matched.id : null,
							external_reviewer_id: s.matched.type === 'external' ? s.matched.id : null,
							role: s.role,
						},
						actorId,
						opts,
					);
				}
			}

			await councilAssignmentService.assignTopics(
				councilId,
				assignable.map((t) => t.matched.id),
				actorId,
				opts,
			);
			for (const t of assignable) {
				if (t.session) {
					await councilAssignmentService.setTopicSession(
						councilId,
						t.matched.id,
						t.session,
						actorId,
						opts,
					);
				}
				for (const s of t.substitutes) {
					// Ghế thay thế chỉ hỗ trợ người trong viện (bảng chỉ có user_id)
					if (s.matched?.type === 'user') {
						await councilAssignmentService.setSeatSubstitute(
							councilId,
							t.matched.id,
							s.role,
							s.matched.id,
							actorId,
							opts,
						);
					}
				}
			}
			topicsAssigned += assignable.length;
		}
	});
	if (councilsCreated || councilsExtended) {
		broadcast('update', { entity: 'council' });
		if (topicsAssigned) broadcast('update', { entity: 'topic' });
	}

	return {
		dry_run: false,
		councils_created: councilsCreated,
		councils_extended: councilsExtended,
		topics_assigned: topicsAssigned,
		warnings,
	};
};

// ─── File mẫu ────────────────────────────────────────────────────────────────
// Bố cục 2 của findHeader (mỗi ghế một cột) — dễ điền hơn ô "Hội đồng" nhiều dòng.
// Điền sẵn đề tài của đợt chưa có hội đồng: người dùng chỉ cần ghi tên 5 người.
const TEMPLATE_COLUMNS = [
	{ key: 'stt', header: 'STT', width: 6 },
	{ key: 'title', header: 'Tên đề tài', width: 50 },
	{ key: 'session', header: 'Phiên', width: 10 },
	{ key: 'location', header: 'Địa điểm', width: 18 },
	{ key: 'chairman', header: 'Chủ tịch', width: 22 },
	{ key: 'secretary', header: 'Thư ký', width: 22 },
	{ key: 'reviewer1', header: 'Phản biện 1', width: 22 },
	{ key: 'reviewer2', header: 'Phản biện 2', width: 22 },
	{ key: 'member', header: 'Thành viên', width: 22 },
];

const templateWorkbook = async (roundId) => {
	const pool = await getPool();
	const { recordset: topics } = await pool
		.request()
		.input('round_id', sql.VarChar(10), roundId)
		.query(
			'SELECT title FROM topics WHERE round_id = @round_id AND council_id IS NULL ORDER BY title',
		);
	const wb = new ExcelJS.Workbook();
	const ws = xl.buildSheet(wb, {
		sheetName: 'Hội đồng',
		title: 'MẪU NHẬP HỘI ĐỒNG',
		subtitle:
			'Mỗi dòng 1 đề tài. Ghi họ tên 5 người của hội đồng. Các đề tài có cùng 5 người sẽ được gom vào 1 hội đồng.',
		columns: TEMPLATE_COLUMNS,
	});
	topics.forEach((t, i) => ws.addRow({ stt: i + 1, title: t.title }));
	xl.styleBody(ws);
	xl.addDropdowns(ws, TEMPLATE_COLUMNS, { session: ['Sáng', 'Chiều'] });
	return wb;
};

module.exports = { importExcel, templateWorkbook };
// ponytail: xuất nội bộ chỉ để test parse offline (test/importParse.test.js)
