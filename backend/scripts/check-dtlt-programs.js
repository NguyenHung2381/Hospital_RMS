#!/usr/bin/env node
// Đối chiếu file chương trình ĐTLT của phòng Đào tạo với DB — CHỈ ĐỌC, không ghi gì.
// Nhận bao nhiêu file .xlsx cũng được; mỗi sheet tự nhận dạng theo dòng tiêu đề:
//  - "Chi tiết chương trình học ĐTLT" (TT | Chương trình học | Khoa/phòng | Thời gian | Tối thiểu
//    | Tối đa | Đối tượng | Số tiết (Tổng) | Lý thuyết | Thực hành)
//      → khoa, thời lượng, sĩ số, đối tượng (chữ + danh mục), số tiết LT/TH.
//  - "TỔNG HỢP CHƯƠNG TRÌNH" (TT | Tên chương trình | Khoa, phòng | Đối tượng | Thời gian
//    | Học phí | Số lượng học viên tối thiểu | … tối đa)
//      → khoa, thời lượng, sĩ số, học phí, đối tượng (chỉ so danh mục — chữ trong file này
//        dài hơn bản đã nhập vào DB).
//  - Danh sách bài học (TT | Nội dung bài giảng / Tên bài | LT | TH | Giảng viên | Trợ giảng)
//      → bài học của chương trình (tên, số tiết), tổng tiết so với chương trình, giảng viên
//        có trong danh mục chưa. Sheet không ghi tên chương trình: tự đoán theo tên bài
//        ("SIÊU ÂM …" → "Siêu âm cơ bản"), đoán sai/không ra thì chỉ định --bai-hoc.
// Ngoài ra: hai file ghi khác nhau cho cùng 1 chương trình, chương trình ĐTLT có trong DB
// nhưng không có trong file nào.
// Khớp chương trình theo tên (bỏ dấu), không được thì theo PROGRAM_ALIAS (scripts/lib).
//
//   node scripts/check-dtlt-programs.js "<Chi tiết…xlsx>" "<TỔNG HỢP…xlsx>" [--bai-hoc "Sheet2=ĐTLT_5"] [--all]
//     --all       in cả chương trình đã khớp hết (mặc định chỉ in chỗ lệch)
//     --bai-hoc   <tên sheet>=<mã chương trình>, lặp lại được
// Chạy trên máy host được: DB_SERVER=host.docker.internal (cấu hình cho container) tự đổi
// thành localhost. Mã thoát 1 khi có chỗ lệch.
require('../src/config/loadEnv');
const fs = require('fs');
const path = require('path');

if (process.env.DB_SERVER === 'host.docker.internal' && !fs.existsSync('/.dockerenv')) {
	process.env.DB_SERVER = 'localhost';
}

const { getPool } = require('../src/config/db');
const { norm, stripQualification } = require('../src/utils/vietnameseText');
const { loadWorkbook } = require('../src/utils/excelImport');
const { parseDuration, formatDuration } = require('../src/utils/trainingDuration');
const { createDepartmentMatcher } = require('../src/utils/departmentMatch');
const { parseTraineeTypes } = require('../src/utils/traineeTypeMatch');
const { PROGRAM_ALIAS } = require('./lib/dtltProgramAlias');

const DTLT_TYPE = 'TRNTP-DTLT';

// ---------- tham số ----------
const args = process.argv.slice(2);
const showAll = args.includes('--all');
const lessonOverride = new Map();
const files = [];
for (let i = 0; i < args.length; i++) {
	if (args[i] === '--bai-hoc') {
		const [sheet, code] = String(args[++i] ?? '').split('=');
		if (!sheet || !code) throw new Error('--bai-hoc cần dạng "<tên sheet>=<mã chương trình>"');
		lessonOverride.set(norm(sheet), code.trim());
	} else if (!args[i].startsWith('--')) files.push(args[i]);
}

// ---------- đọc ô ----------
// Công thức → kết quả (lỗi #N/A → rỗng); rich text → nối; ngày → yyyy-mm-dd.
const cellText = (cell) => {
	let v = cell.value;
	if (v && typeof v === 'object' && 'formula' in v) v = v.result;
	if (v == null) return '';
	if (v instanceof Date) return v.toISOString().slice(0, 10);
	if (typeof v === 'object') {
		if (v.error) return '';
		if (v.richText) return v.richText.map((r) => r.text).join('');
		if (v.text) return String(v.text);
		return '';
	}
	return String(v);
};

const sheetRows = (ws) => {
	const rows = [];
	ws.eachRow({ includeEmpty: true }, (row, n) => {
		const cells = [];
		for (let c = 1; c <= row.cellCount; c++) cells.push(cellText(row.getCell(c)));
		rows[n - 1] = cells;
	});
	return Array.from(rows, (r) => r ?? []);
};

const clean = (s) =>
	String(s ?? '')
		.replace(/\s+/g, ' ')
		.trim();
const intOrNull = (s) => (/^\d+$/.test(clean(s)) ? Number(clean(s)) : null);
// "10,000,000" / "8.000.000" / 8000000 → 8000000
const moneyOrNull = (s) => {
	const digits = clean(s).replace(/[.,\s]/g, '');
	return /^\d+$/.test(digits) ? Number(digits) : null;
};
const fmtMoney = (n) => (n == null ? '—' : Number(n).toLocaleString('vi-VN'));
const show = (v) => (v == null || v === '' ? '—' : String(v));

// ---------- nhận dạng sheet ----------
// Mỗi loại: cột bắt buộc để nhận dạng + tên cột (norm của tiêu đề) cho từng trường.
const PROGRAM_SHEETS = {
	detail: {
		label: 'Chi tiết chương trình',
		require: ['chuong trinh hoc', 'ly thuyet'],
		cols: {
			tt: ['tt'],
			name: ['chuong trinh hoc'],
			department: ['khoa phong'],
			duration: ['thoi gian'],
			min_capacity: ['toi thieu'],
			max_capacity: ['toi da'],
			target_audience: ['doi tuong'],
			total_hours: ['so tiet tong'],
			theory_hours: ['ly thuyet'],
			practice_hours: ['thuc hanh'],
		},
		compareAudienceText: true,
	},
	summary: {
		label: 'Tổng hợp chương trình',
		require: ['ten chuong trinh', 'hoc phi'],
		cols: {
			tt: ['tt'],
			name: ['ten chuong trinh'],
			department: ['khoa phong'],
			duration: ['thoi gian'],
			tuition_fee: ['hoc phi'],
			min_capacity: ['so luong hoc vien toi thieu', 'toi thieu'],
			max_capacity: ['so luong hoc vien toi da', 'toi da'],
			target_audience: ['doi tuong'],
		},
		compareAudienceText: false,
	},
};
const LESSON_TITLE_HEADERS = ['noi dung bai giang', 'ten bai'];

// Cột đầu tiên có tiêu đề khớp (sheet Tổng hợp có 2 cột "Đối tượng" gộp ô → lấy cột đầu).
const columnMap = (header, cols) => {
	const keys = header.map((h) => norm(h));
	const out = {};
	for (const [field, names] of Object.entries(cols)) {
		const i = keys.findIndex((k) => names.includes(k));
		if (i >= 0) out[field] = i;
	}
	return out;
};

const detectSheet = (rows) => {
	for (let h = 0; h < Math.min(rows.length, 10); h++) {
		const keys = rows[h].map((c) => norm(c));
		for (const [kind, spec] of Object.entries(PROGRAM_SHEETS)) {
			if (spec.require.every((r) => keys.includes(r))) return { kind, h };
		}
		if (keys.some((k) => LESSON_TITLE_HEADERS.includes(k))) return { kind: 'lessons', h };
	}
	return null;
};

const readProgramSheet = (rows, h, spec) => {
	const col = columnMap(rows[h], spec.cols);
	const at = (r, f) => (col[f] == null ? '' : clean(r[col[f]]));
	// Cột không tiêu đề ngay sau "tối đa" thường là ghi chú tay ("ko có số lượng tối đa").
	const noteCol =
		col.max_capacity != null && !clean(rows[h][col.max_capacity + 1]) ? col.max_capacity + 1 : null;
	return rows
		.slice(h + 1)
		.map((r, i) => ({ r, line: h + 2 + i }))
		.filter(({ r }) => at(r, 'name'))
		.map(({ r, line }) => ({
			line,
			tt: at(r, 'tt'),
			name: at(r, 'name'),
			department: at(r, 'department'),
			duration: at(r, 'duration'),
			min_capacity: intOrNull(at(r, 'min_capacity')),
			max_capacity: intOrNull(at(r, 'max_capacity')),
			target_audience: at(r, 'target_audience') || null,
			...(col.theory_hours != null && {
				theory_hours: intOrNull(at(r, 'theory_hours')),
				practice_hours: intOrNull(at(r, 'practice_hours')),
				total_hours: intOrNull(at(r, 'total_hours')),
			}),
			...(col.tuition_fee != null && { tuition_fee: moneyOrNull(at(r, 'tuition_fee')) }),
			note: noteCol != null ? clean(r[noteCol]) : '',
		}));
};

// Tiêu đề có thể 2 tầng: "Số tiết" gộp ô ở dòng h, "LT | TH" ở dòng h+1.
const readLessonSheet = (rows, h) => {
	const top = rows[h].map((c) => norm(c));
	const sub = (rows[h + 1] ?? []).map((c) => norm(c));
	const find = (names, from = 0) => {
		for (const keys of [top, sub]) {
			const i = keys.findIndex((k, idx) => idx >= from && names.includes(k));
			if (i >= 0) return i;
		}
		return -1;
	};
	const title = top.findIndex((k) => LESSON_TITLE_HEADERS.includes(k));
	const col = {
		tt: Math.max(0, top.indexOf('tt')),
		title,
		theory: find(['lt', 'ly thuyet']),
		practice: find(['th', 'thuc hanh']),
		lecturer: find(['giang vien']),
		assistant: find(['tro giang']),
	};
	const bodyStart = sub.some((k) => ['lt', 'th', 'ly thuyet', 'thuc hanh'].includes(k))
		? h + 2
		: h + 1;
	const lessons = [];
	for (let i = bodyStart; i < rows.length; i++) {
		const r = rows[i];
		const t = clean(r[col.title]);
		if (!t || norm(t) === 'tong' || norm(t) === 'tong cong') continue;
		if (!/^\d+$/.test(clean(r[col.tt])) && lessons.length) continue;
		lessons.push({
			line: i + 1,
			title: t,
			theory_hours: col.theory >= 0 ? (intOrNull(r[col.theory]) ?? 0) : null,
			practice_hours: col.practice >= 0 ? (intOrNull(r[col.practice]) ?? 0) : null,
			lecturers: col.lecturer >= 0 ? clean(r[col.lecturer]) : '',
			assistants: col.assistant >= 0 ? clean(r[col.assistant]) : '',
		});
	}
	// Bảng danh sách giảng viên đặt cạnh (STT | Họ và tên | Trình độ …) — cùng dòng tiêu đề.
	const nameCol = top.findIndex((k, idx) => idx > title && k === 'ho va ten');
	const roster = [];
	if (nameCol >= 0) {
		for (let i = h + 1; i < rows.length; i++) {
			const n = clean(rows[i][nameCol]);
			if (n && norm(n) !== 'ho va ten') roster.push({ line: i + 1, name: n });
		}
	}
	return { lessons, roster };
};

// "Nguyễn Văn A, Bs.Hoàng" → ["Nguyễn Văn A", "Hoàng"]; bỏ "Liên hệ …".
const splitNames = (s) =>
	String(s || '')
		.split(/[,;/\n]| và /)
		.map((x) => clean(stripQualification(clean(x))))
		.filter((x) => x && !/^lien he/.test(norm(x)));
// Danh mục giảng viên ghi kèm học vị ("PGS.TS Phạm Quang Vinh") → so theo phần tên.
const personKey = (s) => norm(stripQualification(s));

// ---------- so sánh ----------
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

(async () => {
	if (!files.length) {
		console.error(
			'Cách dùng: node scripts/check-dtlt-programs.js "<file.xlsx>" ["<file.xlsx>" …] [--bai-hoc "Sheet2=ĐTLT_5"] [--all]',
		);
		process.exit(2);
	}
	const pool = await getPool();
	const q = async (sqlText) => (await pool.request().query(sqlText)).recordset;
	const [programs, departments, traineeTypes, lecturers] = await Promise.all([
		q(`SELECT p.id, p.code, p.name, p.department_id, p.department_note, p.duration_value,
		          p.duration_unit, p.target_audience, p.theory_hours, p.practice_hours, p.tuition_fee,
		          p.min_capacity, p.max_capacity, p.training_type_id,
		          (SELECT string_agg(x.trainee_type_id, ',' ORDER BY x.display_order)
		             FROM program_trainee_types x WHERE x.program_id = p.id) AS trainee_type_ids
		   FROM training_programs p WHERE p.code IS NOT NULL`),
		q('SELECT id, name FROM departments'),
		q('SELECT id, name FROM trainee_types'),
		q('SELECT id, full_name FROM lecturers'),
	]);
	const byCode = new Map(programs.map((p) => [p.code, p]));
	const byName = new Map(programs.map((p) => [norm(p.name), p]));
	const deptName = new Map(departments.map((d) => [d.id, d.name]));
	const ttName = new Map(traineeTypes.map((t) => [t.id, t.name]));
	const lecturerByName = new Map(lecturers.map((l) => [personKey(l.full_name), l]));
	const matchDept = createDepartmentMatcher(departments);
	const ttList = (ids) => (ids.length ? ids.map((id) => ttName.get(id) || id).join(', ') : '—');

	let problems = 0;
	const seenCodes = new Set();
	// code → [{ source, row }] để so 2 file với nhau
	const fileValues = new Map();

	const findProgram = (name) => byName.get(norm(name)) || byCode.get(PROGRAM_ALIAS[norm(name)]);

	const compareProgram = (row, p, spec) => {
		const diffs = [];
		const notes = [];
		const diff = (label, file, db) => diffs.push(`${label}: file ${show(file)} ≠ DB ${show(db)}`);

		// Khoa: khớp được danh mục → so department_id; không khớp → so ghi chú khoa.
		if (row.department) {
			const d = matchDept(row.department);
			if (d?.ambiguous)
				notes.push(`khoa "${row.department}" khớp nhiều khoa: ${d.ambiguous.join(', ')}`);
			else if (d?.id) {
				if (d.id !== p.department_id)
					diff('khoa', `${row.department} (→ ${d.name})`, deptName.get(p.department_id));
			} else if (norm(row.department) !== norm(p.department_note)) {
				diff(
					'khoa (không có trong danh mục, so ghi chú khoa)',
					row.department,
					p.department_note || deptName.get(p.department_id),
				);
			}
		}
		if (row.duration) {
			const dur = parseDuration(row.duration);
			if (!dur) notes.push(`thời lượng "${row.duration}" không đọc được`);
			else if (Number(dur.value) !== Number(p.duration_value) || dur.unit !== p.duration_unit) {
				diff(
					'thời lượng',
					row.duration,
					p.duration_value != null
						? formatDuration(Number(p.duration_value), p.duration_unit)
						: null,
				);
			}
		}
		for (const f of ['min_capacity', 'max_capacity']) {
			const label = f === 'min_capacity' ? 'sĩ số tối thiểu' : 'sĩ số tối đa';
			if (row[f] != null && row[f] !== p[f]) diff(label, row[f], p[f]);
		}
		if ('theory_hours' in row) {
			if (row.theory_hours !== p.theory_hours) diff('số tiết LT', row.theory_hours, p.theory_hours);
			if (row.practice_hours !== p.practice_hours)
				diff('số tiết TH', row.practice_hours, p.practice_hours);
			if (
				row.total_hours != null &&
				row.theory_hours != null &&
				row.practice_hours != null &&
				row.total_hours !== row.theory_hours + row.practice_hours
			) {
				notes.push(
					`file tự lệch: tổng ${row.total_hours} ≠ LT ${row.theory_hours} + TH ${row.practice_hours}`,
				);
			}
		}
		if ('tuition_fee' in row && row.tuition_fee != null) {
			const db = p.tuition_fee == null ? null : Number(p.tuition_fee);
			if (row.tuition_fee !== db) diff('học phí', fmtMoney(row.tuition_fee), fmtMoney(db));
		}
		if (row.target_audience) {
			if (spec.compareAudienceText && norm(row.target_audience) !== norm(p.target_audience)) {
				diff(
					'đối tượng (chữ)',
					`"${row.target_audience}"`,
					p.target_audience ? `"${p.target_audience}"` : null,
				);
			}
			const parsed = parseTraineeTypes(row.target_audience);
			const dbIds = p.trainee_type_ids ? p.trainee_type_ids.split(',') : [];
			if (parsed.ids.length && !sameSet(parsed.ids, dbIds))
				diff('đối tượng (danh mục)', ttList(parsed.ids), ttList(dbIds));
			if (parsed.unknown?.length)
				notes.push(`đối tượng không nhận ra: ${parsed.unknown.join(' | ')}`);
		}
		if (p.training_type_id !== DTLT_TYPE) diff('loại hình', DTLT_TYPE, p.training_type_id);
		if (row.note) notes.push(`ghi chú trong file: "${row.note}"`);
		return { diffs, notes };
	};

	const checkProgramSheet = (fileLabel, rows, h, spec) => {
		const list = readProgramSheet(rows, h, spec);
		console.log(`\n=== ${fileLabel} — ${spec.label}, ${list.length} chương trình ===`);
		let ok = 0;
		const seenHere = new Map();
		for (const row of list) {
			const p = findProgram(row.name);
			if (!p) {
				problems++;
				const alias = PROGRAM_ALIAS[norm(row.name)];
				console.log(
					alias
						? `  ✗ dòng ${row.line} "${row.name}" → ${alias}: mã này KHÔNG có trong DB`
						: `  ✗ dòng ${row.line} "${row.name}": KHÔNG tìm thấy chương trình (thêm vào scripts/lib/dtltProgramAlias.js nếu tên khác)`,
				);
				continue;
			}
			if (seenHere.has(p.code)) {
				problems++;
				console.log(
					`  ✗ dòng ${row.line} "${row.name}" trùng ${p.code} với dòng ${seenHere.get(p.code)}`,
				);
			}
			seenHere.set(p.code, row.line);
			seenCodes.add(p.code);
			if (!fileValues.has(p.code)) fileValues.set(p.code, []);
			fileValues.get(p.code).push({ source: `${fileLabel} dòng ${row.line}`, row });

			const { diffs, notes } = compareProgram(row, p, spec);
			const renamed = norm(p.name) !== norm(row.name) ? ` (file: "${row.name}")` : '';
			if (!diffs.length) ok++;
			if (diffs.length || notes.length || showAll) {
				console.log(`  ${diffs.length ? '✗' : '✓'} ${p.code.padEnd(8)} ${p.name}${renamed}`);
				for (const d of diffs) console.log(`      ✗ ${d}`);
				for (const n of notes) console.log(`      · ${n}`);
			}
			problems += diffs.length;
		}
		console.log(`  → ${ok}/${list.length} chương trình khớp hoàn toàn với DB`);
	};

	// Đoán chương trình của sheet bài học: tên chương trình (bỏ "cơ bản") nằm trong ≥ 1/2 tên bài.
	const guessLessonProgram = (lessons) => {
		const titles = lessons.map((l) => norm(l.title));
		const scored = programs
			.map((p) => {
				const core = norm(p.name)
					.replace(/\b(co ban|nang cao)\b/g, '')
					.trim();
				if (core.length < 4) return null;
				const hits = titles.filter((t) => ` ${t} `.includes(` ${core} `)).length;
				return { p, hits };
			})
			.filter((x) => x && x.hits * 2 >= titles.length)
			.sort((a, b) => b.hits - a.hits);
		if (scored.length === 1 || (scored.length > 1 && scored[0].hits > scored[1].hits))
			return scored[0].p;
		return null;
	};

	const checkLessonSheet = async (fileLabel, sheetName, rows, h) => {
		const { lessons, roster } = readLessonSheet(rows, h);
		console.log(
			`\n=== ${fileLabel} — sheet "${sheetName}": danh sách bài học, ${lessons.length} bài ===`,
		);
		if (!lessons.length) return;
		const code = lessonOverride.get(norm(sheetName));
		const p = code ? byCode.get(code) : guessLessonProgram(lessons);
		if (!p) {
			problems++;
			console.log(
				code
					? `  ✗ --bai-hoc: không có chương trình ${code} trong DB`
					: `  ✗ không đoán được chương trình — chạy lại với --bai-hoc "${sheetName}=<mã chương trình>"`,
			);
			return;
		}
		console.log(
			`  Chương trình: ${p.code} ${p.name}${code ? '' : ' (tự đoán theo tên bài; sai thì dùng --bai-hoc)'}`,
		);

		const sumT = lessons.reduce((s, l) => s + (l.theory_hours ?? 0), 0);
		const sumP = lessons.reduce((s, l) => s + (l.practice_hours ?? 0), 0);
		if (sumT !== p.theory_hours || sumP !== p.practice_hours) {
			console.log(
				`  · tổng tiết các bài trong file ${sumT} LT + ${sumP} TH ≠ số tiết chương trình trong DB ${show(p.theory_hours)} + ${show(p.practice_hours)}`,
			);
		}

		const dbLessons = await q(`
			SELECT pl.id, pl.code, pl.title, pl.theory_hours, pl.practice_hours, lp.display_order
			FROM lesson_programs lp JOIN program_lessons pl ON pl.id = lp.lesson_id
			WHERE lp.program_id = '${p.id.replace(/'/g, "''")}'
			ORDER BY lp.display_order, pl.code`);
		if (!dbLessons.length) {
			problems++;
			console.log(
				`  ✗ DB chưa có bài học nào cho ${p.code} (file có ${lessons.length} bài, ${sumT} LT + ${sumP} TH)`,
			);
		} else {
			const dbByTitle = new Map(dbLessons.map((l) => [norm(l.title), l]));
			const fileTitles = new Set(lessons.map((l) => norm(l.title)));
			let okCount = 0;
			for (const l of lessons) {
				const d = dbByTitle.get(norm(l.title));
				if (!d) {
					problems++;
					console.log(`  ✗ dòng ${l.line} "${l.title}": chưa có trong DB`);
					continue;
				}
				const diffs = [];
				if (l.theory_hours != null && l.theory_hours !== d.theory_hours)
					diffs.push(`LT file ${l.theory_hours} ≠ DB ${d.theory_hours}`);
				if (l.practice_hours != null && l.practice_hours !== d.practice_hours)
					diffs.push(`TH file ${l.practice_hours} ≠ DB ${d.practice_hours}`);
				if (diffs.length) {
					problems += diffs.length;
					console.log(`  ✗ dòng ${l.line} "${l.title}" (${d.code}): ${diffs.join('; ')}`);
				} else okCount++;
			}
			for (const d of dbLessons.filter((x) => !fileTitles.has(norm(x.title)))) {
				problems++;
				console.log(`  ✗ DB có bài "${d.title}" (${d.code}) nhưng file không có`);
			}
			console.log(`  → ${okCount}/${lessons.length} bài khớp; DB có ${dbLessons.length} bài`);
		}

		// Giảng viên: tên trong cột Giảng viên/Trợ giảng + bảng danh sách bên cạnh có trong danh mục chưa.
		const names = new Map();
		for (const n of [
			...lessons.flatMap((l) => [...splitNames(l.lecturers), ...splitNames(l.assistants)]),
			...roster.map((r) => r.name),
		]) {
			if (!names.has(personKey(n))) names.set(personKey(n), n);
		}
		const missing = [...names.entries()].filter(([k]) => !lecturerByName.has(k)).map(([, n]) => n);
		if (names.size) {
			console.log(
				`  Giảng viên: ${names.size - missing.length}/${names.size} tên có trong danh mục giảng viên`,
			);
			if (missing.length) {
				problems += missing.length;
				console.log(`      ✗ chưa có (hoặc viết tắt/khác chính tả): ${missing.join(', ')}`);
			}
		}
	};

	for (const file of files) {
		const fileLabel = path.basename(file);
		const wb = await loadWorkbook(fs.readFileSync(file));
		for (const ws of wb.worksheets) {
			const rows = sheetRows(ws);
			const found = detectSheet(rows);
			if (!found) {
				console.log(`\n(${fileLabel} — bỏ qua sheet "${ws.name}": không nhận ra dạng bảng)`);
				continue;
			}
			if (found.kind === 'lessons') await checkLessonSheet(fileLabel, ws.name, rows, found.h);
			else checkProgramSheet(fileLabel, rows, found.h, PROGRAM_SHEETS[found.kind]);
		}
	}

	// Hai nguồn ghi khác nhau cho cùng chương trình (khoa, thời lượng, sĩ số).
	const conflicts = [];
	for (const [code, entries] of fileValues) {
		if (entries.length < 2) continue;
		const fields = [
			['khoa', (r) => r.department, (v) => norm(v)],
			['thời lượng', (r) => r.duration, (v) => JSON.stringify(parseDuration(v))],
			['sĩ số tối thiểu', (r) => r.min_capacity, String],
			['sĩ số tối đa', (r) => r.max_capacity, String],
		];
		for (const [label, get, key] of fields) {
			const vals = entries.filter((e) => get(e.row) != null && get(e.row) !== '');
			if (new Set(vals.map((e) => key(get(e.row)))).size > 1) {
				conflicts.push(
					`  ${code.padEnd(8)} ${label}: ${vals.map((e) => `${show(get(e.row))} (${e.source})`).join(' ≠ ')}`,
				);
			}
		}
	}
	if (conflicts.length) {
		console.log(`\n=== Các file ghi khác nhau (${conflicts.length}) ===`);
		for (const c of conflicts) console.log(c);
	}

	const notInFiles = programs
		.filter((p) => p.training_type_id === DTLT_TYPE && !seenCodes.has(p.code))
		.sort((a, b) => a.code.localeCompare(b.code, 'vi', { numeric: true }));
	if (notInFiles.length && fileValues.size) {
		console.log(
			`\n=== Chương trình ĐTLT có trong DB nhưng không có trong file nào (${notInFiles.length}) ===`,
		);
		for (const p of notInFiles) console.log(`  ${p.code.padEnd(8)} ${p.name}`);
	}

	console.log(
		problems
			? `\nTổng cộng ${problems} chỗ lệch (✗).`
			: '\nTất cả dữ liệu trong file đã khớp với DB.',
	);
	process.exit(problems ? 1 : 0);
})().catch((e) => {
	console.error(e);
	process.exit(2);
});
