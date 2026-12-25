/**
 * programCatalogImportService.js — Nhập danh mục chương trình đào tạo + vòng
 * thực hành từ file Excel của phòng Đào tạo (mẫu 1.xlsx):
 *   - Sheet "Mã CT": mỗi dòng 1 chương trình (ĐTLT_1…, GPHN_BS_1…).
 *   - Sheet "Bài học": dòng có mã GPHN_* = mở chương trình; dòng có mã khác
 *     (TH_BS_HSCC…) = 1 vòng thuộc chương trình đang mở; dòng không mã chỉ có
 *     nội dung = 1 khoa được chọn của vòng ngay trên.
 * Cập nhật theo MÃ (chương trình: training_programs.code, vòng:
 * program_lessons.code) nên nhập lại nhiều lần an toàn. Ô trống trong file
 * không xóa dữ liệu đang có. dry_run trả bản xem trước, không ghi DB.
 */
const { getPool, withActorTransaction } = require('../../../config/db');
const { norm } = require('../../../utils/vietnameseText');
const { loadWorkbook, findHeader, cellText, cellLines } = require('../../../utils/excelImport');
const { parseDuration, formatDuration, toDays } = require('../../../utils/trainingDuration');
const { createDepartmentMatcher } = require('../../../utils/departmentMatch');
const { parseTraineeTypes } = require('../../../utils/traineeTypeMatch');
const { badRequest } = require('../../../utils/httpError');
const { broadcast } = require('../../events/eventService');
const programService = require('./trainingProgramService');
const { OBJECTIVES_MAX } = require('./programLessonService');
const { lazyRequire } = require('../../../utils/lazyRequire');
/** @type {typeof import('exceljs')} */
const ExcelJS = lazyRequire('exceljs');
const xl = require('../../../utils/excelTemplate');

const PROGRAM_MATCHERS = [
	['code', (h) => h.startsWith('ma chuong trinh') || h === 'ma ct'],
	['name', (h) => h.startsWith('ten chuong trinh')],
	['theory_hours', (h) => h === 'ly thuyet'],
	['practice_hours', (h) => h === 'thuc hanh'],
	['credit_hours', (h) => h.includes('tin chi')],
	['duration', (h) => h === 'thoi luong' || h === 'thoi gian'],
	['target_audience', (h) => h.startsWith('doi tuong')],
	['tuition_fee', (h) => h === 'hoc phi'],
	['department', (h) => h.startsWith('khoa phu trach')],
];

const LESSON_MATCHERS = [
	['code', (h) => h === 'ma'],
	['title', (h) => h === 'noi dung' || h === 'ten bai hoc'],
	['duration', (h) => h === 'thoi gian' || h === 'thoi luong'],
	['objectives', (h) => h.startsWith('muc tieu')],
];

// Tiền tố mã chương trình → loại hình (id seed ở 2026-11-07_training_course_types_rotations).
const TYPE_BY_PREFIX = [
	['dtlt', 'TRNTP-DTLT'],
	['gphn', 'TRNTP-GPHN'],
	['ctcv', 'TRNTP-CTCV'],
	['thbv', 'TRNTP-THBV'],
];

const cleanCode = (s) => String(s || '').replace(/\s+/g, '');
const intOrNull = (s) => (/^\d+$/.test(String(s).trim()) ? Number(s) : null);
// "1.500.000" / "1,5" / "3" → số; rỗng/chữ → null
const numOrNull = (s, { thousands = false } = {}) => {
	let t = String(s || '').trim();
	if (!t) return null;
	t = thousands ? t.replace(/[.,\s]/g, '') : t.replace(',', '.');
	const n = Number(t);
	return Number.isFinite(n) ? n : null;
};

// Ô "Khoa phụ trách" của GPHN là câu mô tả ("Nhiều khoa phụ trách tùy từng vòng…")
// chứ không phải tên khoa — giữ làm ghi chú, không báo lỗi.
const isDescriptiveDept = (raw) => /nhieu khoa|tuy vao|tuy tung|cac khoa/.test(norm(raw));

const sheetRows = (header, read) => {
	const { ws, headerRow } = header;
	const out = [];
	for (let r = headerRow + 1; r <= (ws.rowCount || headerRow); r++) {
		const row = ws.getRow(r);
		const item = read(row);
		if (item) out.push({ r, sheet: ws.name, ...item });
	}
	return out;
};

const parseWorkbook = async (buffer) => {
	const workbook = await loadWorkbook(buffer);
	const progHeader = findHeader(workbook, PROGRAM_MATCHERS, (c) => !!(c.code && c.name));
	if (!progHeader)
		throw badRequest(
			'Không tìm thấy sheet danh mục chương trình (cần cột "Mã Chương trình đào tạo" và "Tên Chương trình đào tạo").',
		);
	const lessonHeader = findHeader(
		workbook,
		LESSON_MATCHERS,
		(c) => !!(c.code && c.title && c.duration),
	);

	const pc = progHeader.cols;
	const cell = (cols) => (row, f) => (cols[f] ? cellText(row.getCell(cols[f])) : '');
	const pget = cell(pc);
	const programs = sheetRows(progHeader, (row) => {
		const code = cleanCode(pget(row, 'code'));
		const name = pget(row, 'name');
		if (!code || !name) return null;
		return {
			code,
			name,
			theory_hours: intOrNull(pget(row, 'theory_hours')),
			practice_hours: intOrNull(pget(row, 'practice_hours')),
			credit_hours: numOrNull(pget(row, 'credit_hours')),
			tuition_fee: numOrNull(pget(row, 'tuition_fee'), { thousands: true }),
			duration_raw: pget(row, 'duration'),
			target_audience: pget(row, 'target_audience') || null,
			department_raw: pget(row, 'department') || null,
		};
	});

	const lines = [];
	if (lessonHeader) {
		const lget = cell(lessonHeader.cols);
		lines.push(
			...sheetRows(lessonHeader, (row) => {
				const code = cleanCode(lget(row, 'code'));
				const title = lget(row, 'title');
				if (!code && !title) return null;
				const col = lessonHeader.cols.objectives;
				return {
					code,
					title,
					duration_raw: lget(row, 'duration'),
					objectives: col ? cellLines(row.getCell(col)) : '',
				};
			}),
		);
	}
	return { programs, lines, hasLessonSheet: !!lessonHeader };
};

const loadLookups = async () => {
	const pool = await getPool();
	const [depts, types, traineeTypes, progs, lessons, links] = await Promise.all([
		pool.request().query('SELECT id, name FROM departments'),
		pool.request().query('SELECT id FROM training_types'),
		pool.request().query('SELECT id FROM trainee_types'),
		pool.request().query('SELECT id, code FROM training_programs WHERE code IS NOT NULL'),
		pool
			.request()
			.query(
				"SELECT id, code, title, lesson_kind FROM program_lessons WHERE code <> '' ORDER BY created_at",
			),
		pool.request().query('SELECT id, lesson_id, program_id, display_order FROM lesson_programs'),
	]);
	// Mã → bài (loại, tên, các chương trình đang dùng): mã vòng trong file có thể trùng mã một bài
	// LÝ THUYẾT dùng chung ở chương trình khác — không được âm thầm ghi đè bài đó thành vòng.
	const programCode = new Map(progs.recordset.map((p) => [p.id, p.code]));
	const programsOf = new Map();
	for (const l of links.recordset) {
		const list = programsOf.get(l.lesson_id) ?? [];
		list.push(programCode.get(l.program_id) ?? l.program_id);
		programsOf.set(l.lesson_id, list);
	}
	// Thứ tự lớn nhất đang có của từng chương trình: vòng mới gắn nối tiếp sau đó
	const maxOrderByProgram = new Map();
	for (const l of links.recordset) {
		const cur = maxOrderByProgram.get(l.program_id);
		if (cur === undefined || l.display_order > cur)
			maxOrderByProgram.set(l.program_id, l.display_order ?? 0);
	}
	const lessonByCode = new Map();
	for (const l of lessons.recordset)
		if (!lessonByCode.has(l.code))
			lessonByCode.set(l.code, {
				id: l.id,
				title: l.title,
				kind: l.lesson_kind,
				programs: programsOf.get(l.id) ?? [],
			});
	return {
		matchDept: createDepartmentMatcher(depts.recordset),
		typeIds: new Set(types.recordset.map((t) => t.id)),
		traineeTypeIds: new Set(traineeTypes.recordset.map((t) => t.id)),
		programByCode: new Map(progs.recordset.map((p) => [p.code, p.id])),
		lessonByCode,
		linkByPair: new Map(links.recordset.map((l) => [`${l.program_id}|${l.lesson_id}`, l.id])),
		maxOrderByProgram,
	};
};

const matchDeptOrWarn = (raw, lookups, warn) => {
	const hit = lookups.matchDept(raw);
	if (hit?.id) return hit;
	if (hit?.ambiguous) warn(`"${raw}" khớp nhiều khoa (${hit.ambiguous.join(', ')}) — chưa gán.`);
	else warn(`Không khớp khoa "${raw}" trong danh mục khoa/phòng.`);
	return null;
};

// Thêm 1 khoa (ô trong ngoặc ở tên vòng hoặc dòng khoa bên dưới) vào vòng; không nhận diện
// được thì ghi lại vào departments_unresolved — vòng đó sẽ không bị thay danh sách khoa.
const addLessonDept = (lesson, raw, lookups, warn) => {
	const hit = matchDeptOrWarn(raw, lookups, warn);
	if (!hit) lesson.departments_unresolved.push(raw);
	else if (!lesson.departments.some((d) => d.id === hit.id)) lesson.departments.push(hit);
};

const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// Khác nhau giữa 2 dòng cùng mã vòng (tên / thời lượng / mục tiêu / khoa / chia thời gian) — rỗng = giống hệt.
const lessonDiffs = (a, b) => {
	const depts = (l) => l.departments.map((d) => d.id).sort();
	const unresolved = (l) => l.departments_unresolved.map(norm).sort();
	const diffs = [];
	if (a.title !== b.title) diffs.push('tên');
	if (
		a.duration_value !== b.duration_value ||
		a.duration_unit !== b.duration_unit ||
		a.duration !== b.duration
	)
		diffs.push('thời lượng');
	if (a.description !== b.description) diffs.push('mục tiêu');
	if (!sameList(depts(a), depts(b)) || !sameList(unresolved(a), unresolved(b))) diffs.push('khoa');
	return diffs;
};

// Mã vòng lặp lại trong file (vd. 2 chương trình mới cùng dùng TH_BS_HSCC). Lúc xem trước mã
// chưa có trong hệ thống nên các dòng đều "mới" — không xử lý ở đây thì lúc ghi dòng đầu tạo
// vòng, dòng sau tìm thấy vòng vừa tạo và ghi đè lên.
//   - Khác dữ liệu ⇒ không biết dòng nào đúng: bỏ qua mọi dòng của mã đó.
//   - Giống hệt ⇒ 1 vòng dùng chung cho các chương trình (dòng sau đánh dấu `shared`: lúc ghi
//     chỉ gắn vào chương trình, không ghi lại vòng); lặp trong cùng chương trình thì bỏ dòng sau.
const resolveDuplicateCodes = (lessonItems, warnings) => {
	const byCode = new Map();
	for (const l of lessonItems) {
		const list = byCode.get(l.code) ?? [];
		list.push(l);
		byCode.set(l.code, list);
	}
	for (const [code, list] of byCode) {
		if (list.length < 2) continue;
		const [first, ...rest] = list;
		const rows = list.map((l) => l.row).join(', ');
		const diffs = [...new Set(rest.flatMap((l) => lessonDiffs(first, l)))];
		if (diffs.length) {
			for (const l of list) l.status = 'skipped';
			warnings.push(
				`Mã vòng "${code}" lặp lại ở các dòng ${rows} nhưng khác ${diffs.join(' / ')} — bỏ qua cả ${list.length} dòng; mỗi mã chỉ được ứng với 1 vòng, sửa mã hoặc nội dung trong file rồi nhập lại.`,
			);
			continue;
		}
		const programs = [first.program_code];
		for (const l of rest) {
			if (programs.includes(l.program_code)) {
				l.status = 'skipped';
				warnings.push(
					`Vòng "${code}" lặp lại trong chương trình ${l.program_code} (dòng ${l.row}) — bỏ qua dòng này.`,
				);
				continue;
			}
			programs.push(l.program_code);
			l.shared = true;
		}
		if (programs.length > 1)
			warnings.push(
				`Vòng "${code}" (dòng ${rows}) dùng chung cho các chương trình ${programs.join(', ')} — chỉ tạo / cập nhật 1 vòng; sửa tên / thời lượng / khoa sẽ áp dụng cho cả các chương trình đó.`,
			);
	}
};

const durationOf = (raw, warn) => {
	if (!raw) return { duration_value: null, duration_unit: null, duration: null };
	const d = parseDuration(raw);
	if (!d) {
		warn(`Thời lượng "${raw}" không đọc được — giữ dạng chữ.`);
		return { duration_value: null, duration_unit: null, duration: raw };
	}
	return {
		duration_value: d.value,
		duration_unit: d.unit,
		duration: formatDuration(d.value, d.unit),
	};
};

const buildPreview = ({ programs, lines }, lookups) => {
	const warnings = [];
	const at = (x) => (msg) => warnings.push(`${x.sheet} dòng ${x.r}: ${msg}`);

	const programItems = [];
	const seen = new Set();
	for (const p of programs) {
		const warn = at(p);
		if (seen.has(p.code)) {
			warn(`Mã "${p.code}" lặp lại — bỏ qua dòng này.`);
			continue;
		}
		seen.add(p.code);
		const prefix = TYPE_BY_PREFIX.find(([pre]) => norm(p.code).startsWith(pre));
		const typeId = prefix && lookups.typeIds.has(prefix[1]) ? prefix[1] : null;
		if (!typeId) warn(`Không xác định được loại hình từ mã "${p.code}".`);

		let department = null;
		let departmentNote = null;
		if (p.department_raw) {
			if (isDescriptiveDept(p.department_raw)) departmentNote = p.department_raw;
			else {
				department = matchDeptOrWarn(p.department_raw, lookups, warn);
				if (!department) departmentNote = p.department_raw;
			}
		}
		// "Bác sĩ, KTV" → danh mục đối tượng học viên (chữ gốc vẫn lưu ở target_audience).
		const audience = parseTraineeTypes(p.target_audience);
		const traineeTypeIds = audience.ids.filter((id) => lookups.traineeTypeIds.has(id));
		if (audience.unknown.length)
			warn(`Đối tượng "${audience.unknown.join(', ')}" chưa có trong danh mục — chỉ lưu dạng chữ.`);
		programItems.push({
			row: p.r,
			status: lookups.programByCode.has(p.code) ? 'update' : 'new',
			code: p.code,
			name: p.name,
			training_type_id: typeId,
			department_id: department?.id ?? null,
			department_name: department?.name ?? null,
			department_note: departmentNote,
			target_audience: p.target_audience,
			trainee_type_ids: traineeTypeIds.length ? traineeTypeIds : null,
			theory_hours: p.theory_hours,
			practice_hours: p.practice_hours,
			credit_hours: p.credit_hours,
			tuition_fee: p.tuition_fee,
			...durationOf(p.duration_raw, warn),
		});
	}

	const knownPrograms = new Set([...seen, ...lookups.programByCode.keys()]);
	const lessonItems = [];
	let program = null;
	let lesson = null;
	for (const line of lines) {
		const warn = at(line);
		if (line.code && knownPrograms.has(line.code)) {
			program = line.code;
			lesson = null;
			continue;
		}
		if (line.code) {
			if (!program) {
				warn(`Vòng "${line.code}" nằm trước mọi mã chương trình — bỏ qua.`);
				lesson = null;
				continue;
			}
			// "Thực hành vòng chuyên khoa lẻ (RHM, TMH, Mắt…)": khoa liệt kê trong ngoặc,
			// học viên chia thời gian vòng cho nhiều khoa.
			const inParens = line.title.match(/\(([^)]+)\)/)?.[1];
			const existing = lookups.lessonByCode.get(line.code);
			const usedBy = (existing?.programs ?? []).join(', ') || 'chưa gắn chương trình nào';
			if (existing && existing.kind !== 'rotation') {
				warn(
					`Mã vòng "${line.code}" trùng bài lý thuyết "${existing.title}" (đang dùng ở: ${usedBy}) — không ghi đè bài đó; đổi mã vòng trong file.`,
				);
				lesson = null;
				continue;
			}
			const others = (existing?.programs ?? []).filter((c) => c !== program);
			if (others.length)
				warn(
					`Vòng "${line.code}" dùng chung với chương trình ${others.join(', ')} — sửa tên / thời lượng / khoa sẽ áp dụng cho cả các chương trình đó.`,
				);
			lesson = {
				row: line.r,
				program_code: program,
				status: existing ? 'update' : 'new',
				code: line.code,
				title: line.title,
				description: line.objectives || null,
				allow_split: !!inParens,
				departments: [],
				// Khoa ghi trong file nhưng không nhận diện được (gõ sai / mơ hồ)
				departments_unresolved: [],
				...durationOf(line.duration_raw, warn),
			};
			if (lesson.description?.length > OBJECTIVES_MAX) {
				warn(`Mục tiêu vòng "${line.code}" dài quá ${OBJECTIVES_MAX} ký tự — không nhập mục tiêu.`);
				lesson.description = null;
			}
			for (const raw of inParens ? inParens.split(/[,;]/) : [])
				addLessonDept(lesson, raw.trim(), lookups, warn);
			lessonItems.push(lesson);
			continue;
		}
		if (!lesson) {
			warn(`"${line.title}" không thuộc vòng nào — bỏ qua.`);
			continue;
		}
		addLessonDept(lesson, line.title, lookups, warn);
	}

	resolveDuplicateCodes(lessonItems, warnings);
	// Gửi danh sách thiếu khoa gõ sai thì lúc lưu sẽ gỡ mất khoa đang gắn đúng (lưu khoa = thay
	// toàn bộ danh sách) — nên giữ nguyên khoa của vòng đó.
	for (const l of lessonItems) {
		if (l.status === 'skipped' || l.shared || !l.departments_unresolved.length) continue;
		const names = l.departments_unresolved.map((x) => `"${x}"`).join(', ');
		warnings.push(
			l.status === 'update'
				? `Vòng ${l.code}: không nhận diện được khoa ${names} — giữ nguyên danh sách khoa hiện có của vòng; sửa tên khoa trong file rồi nhập lại để cập nhật khoa.`
				: `Vòng ${l.code}: không nhận diện được khoa ${names} — vòng mới chưa được gán khoa nào; sửa tên khoa trong file rồi nhập lại để gán khoa.`,
		);
	}

	// Tổng thời lượng các vòng phải bằng thời lượng chương trình (BS_1: 3+1+2+2+2+2 = 12
	// tháng) — lệch thường do vòng bị xếp nhầm dưới chương trình khác trong sheet.
	for (const p of programItems) {
		const rotations = lessonItems.filter((l) => l.program_code === p.code);
		const programDays = toDays(p.duration_value, p.duration_unit);
		if (!rotations.length || !programDays) continue;
		const sumDays = rotations.reduce(
			(s, l) => s + (toDays(l.duration_value, l.duration_unit) ?? 0),
			0,
		);
		if (Math.abs(sumDays - programDays) > 1)
			warnings.push(
				`Chương trình ${p.code}: tổng thời lượng ${rotations.length} vòng ≈ ${Math.round((sumDays / 30) * 10) / 10} tháng, khác thời lượng chương trình (${p.duration}) — kiểm tra lại vòng nào thuộc chương trình nào.`,
			);
	}
	return { programItems, lessonItems, warnings };
};

// Chỉ ghi trường có giá trị trong file — ô trống không xóa dữ liệu đang có.
const pickFilled = (obj, fields) =>
	Object.fromEntries(fields.filter((f) => obj[f] != null && obj[f] !== '').map((f) => [f, obj[f]]));

const PROGRAM_WRITE_FIELDS = [
	'code',
	'name',
	'training_type_id',
	'department_id',
	'department_note',
	'target_audience',
	'trainee_type_ids',
	'theory_hours',
	'practice_hours',
	'credit_hours',
	'tuition_fee',
	'duration',
	'duration_value',
	'duration_unit',
];

// Không có quyền sửa (training_programs:update): chỉ được TẠO MỚI. Mã đã có (chương trình
// hoặc vòng) bị đánh dấu 'skipped' kèm cảnh báo; vòng gắn vào chương trình đã có cũng bỏ qua,
// vì thêm liên kết là sửa cấu trúc chương trình đó. Đánh dấu ở đây để bản xem trước (dry-run)
// và lúc ghi dùng chung một quyết định.
const markCreateOnlySkips = (preview, lookups) => {
	for (const p of preview.programItems) {
		if (p.status !== 'update') continue;
		p.status = 'skipped';
		preview.warnings.push(
			`Chương trình ${p.code} đã tồn tại — cần quyền sửa chương trình đào tạo để cập nhật, bỏ qua.`,
		);
	}
	for (const l of preview.lessonItems) {
		if (l.status === 'skipped') continue;
		if (l.status === 'update') {
			l.status = 'skipped';
			preview.warnings.push(
				`Vòng ${l.code} đã tồn tại — cần quyền sửa chương trình đào tạo để cập nhật, bỏ qua.`,
			);
		} else if (lookups.programByCode.has(l.program_code)) {
			l.status = 'skipped';
			preview.warnings.push(
				`Vòng ${l.code} thuộc chương trình ${l.program_code} đã tồn tại — cần quyền sửa chương trình đào tạo để thêm vòng, bỏ qua.`,
			);
		}
	}
};

// Ghi các vòng của 1 chương trình trên transaction `tx` của chương trình đó (tạo / sửa vòng +
// gắn vào chương trình) — một vòng lỗi thì cả chương trình quay lui, không để lại chương trình
// lưu dở mà người chỉ có quyền tạo không bổ sung tiếp được.
const writeLessons = async (tx, programId, items, ctx) => {
	const { lookups, actorId, counts, written } = ctx;
	for (const l of items) {
		let lessonId = lookups.lessonByCode.get(l.code)?.id;
		// Vòng dùng chung đã ghi ở chương trình trước trong lượt nhập này ⇒ chỉ gắn thêm
		if (!written.has(l.code)) {
			const data = {
				...pickFilled(l, ['code', 'title', 'description', 'duration_value', 'duration_unit']),
				lesson_kind: 'rotation',
				// Tên không có ngoặc chỉ là "không ghi khoa trong tên" — không tắt allow_split đã đặt tay
				...(l.allow_split || !lessonId ? { allow_split: l.allow_split } : {}),
				// Có khoa không nhận diện được ⇒ giữ nguyên danh sách khoa (xem buildPreview)
				...(l.departments.length && !l.departments_unresolved.length
					? { department_ids: l.departments.map((d) => d.id) }
					: {}),
			};
			if (lessonId) {
				await programService.updateLesson(lessonId, data, actorId, tx);
				counts.lessons_updated++;
			} else {
				lessonId = (await programService.createLesson(data, actorId, tx)).id;
				lookups.lessonByCode.set(l.code, {
					id: lessonId,
					kind: 'rotation',
					title: l.title,
					programs: [],
				});
				counts.lessons_created++;
			}
			written.add(l.code);
		}

		// Vòng đã gắn giữ nguyên thứ tự (có thể đã sắp tay); vòng mới nối tiếp sau vòng cuối —
		// file chỉ bổ sung vài vòng không làm đảo thứ tự đang hiển thị.
		const key = `${programId}|${lessonId}`;
		if (lookups.linkByPair.has(key)) continue;
		const order = (lookups.maxOrderByProgram.get(programId) ?? -1) + 1;
		const link = await programService.linkLesson(programId, lessonId, order, actorId, tx);
		lookups.maxOrderByProgram.set(programId, order);
		lookups.linkByPair.set(key, link.id);
		counts.links_created++;
	}
};

const commit = async ({ programItems, lessonItems }, lookups, actorId) => {
	const counts = {
		programs_created: 0,
		programs_updated: 0,
		lessons_created: 0,
		lessons_updated: 0,
		links_created: 0,
	};
	const ctx = { lookups, actorId, counts, written: new Set() };
	const programIdByCode = new Map(lookups.programByCode);
	const lessonsByProgram = new Map();
	for (const l of lessonItems) {
		if (l.status === 'skipped') continue;
		const list = lessonsByProgram.get(l.program_code) ?? [];
		list.push(l);
		lessonsByProgram.set(l.program_code, list);
	}

	// Chương trình + các vòng của nó chung 1 transaction (onWrite của create / update)
	for (const [order, p] of programItems.entries()) {
		if (p.status === 'skipped') continue;
		const data = pickFilled(p, PROGRAM_WRITE_FIELDS);
		const items = lessonsByProgram.get(p.code) ?? [];
		lessonsByProgram.delete(p.code);
		const existingId = programIdByCode.get(p.code);
		if (existingId) {
			const onWrite = items.length ? (tx, id) => writeLessons(tx, id, items, ctx) : undefined;
			await programService.update(existingId, data, actorId, { onWrite });
			counts.programs_updated++;
		} else {
			const created = await programService.create({ ...data, display_order: order + 1 }, actorId, {
				onWrite: (tx, id) => writeLessons(tx, id, items, ctx),
			});
			programIdByCode.set(p.code, created.id);
			counts.programs_created++;
		}
	}

	// Vòng của chương trình đã có nhưng không nằm trong sheet chương trình: mỗi chương trình 1 transaction
	for (const [code, items] of lessonsByProgram) {
		const programId = programIdByCode.get(code);
		if (programId)
			await withActorTransaction(actorId, (tx) => writeLessons(tx, programId, items, ctx));
	}
	if (counts.lessons_created || counts.lessons_updated || counts.links_created)
		broadcast('update', { entity: 'program_lesson' });
	return counts;
};

// canUpdate = actor có training_programs:update (controller truyền vào). Mặc định false:
// thiếu cờ thì coi như chỉ được tạo mới — an toàn hơn là ghi đè.
const importExcel = async ({ buffer, dry_run, canUpdate = false }, actorId) => {
	const parsed = await parseWorkbook(buffer);
	if (!parsed.programs.length) throw badRequest('File không có dòng chương trình nào.');
	const lookups = await loadLookups();
	const preview = buildPreview(parsed, lookups);
	if (!parsed.hasLessonSheet)
		preview.warnings.push(
			'Không thấy sheet vòng thực hành (cột "Mã", "Nội dung", "Thời gian") — chỉ nhập chương trình.',
		);
	if (!canUpdate) markCreateOnlySkips(preview, lookups);

	const summary = {
		programs_total: preview.programItems.length,
		programs_new: preview.programItems.filter((p) => p.status === 'new').length,
		programs_skipped: preview.programItems.filter((p) => p.status === 'skipped').length,
		lessons_total: preview.lessonItems.length,
		// Vòng dùng chung giữa các chương trình trong file chỉ tạo 1 lần
		lessons_new: new Set(preview.lessonItems.filter((l) => l.status === 'new').map((l) => l.code))
			.size,
		lessons_skipped: preview.lessonItems.filter((l) => l.status === 'skipped').length,
	};
	if (dry_run) {
		return {
			dry_run: true,
			summary,
			programs: preview.programItems,
			lessons: preview.lessonItems,
			warnings: preview.warnings,
		};
	}
	const counts = await commit(preview, lookups, actorId);
	return { dry_run: false, summary, ...counts, warnings: preview.warnings };
};

// ─── File mẫu: 2 sheet, tên cột khớp PROGRAM_MATCHERS / LESSON_MATCHERS ─────────
const PROGRAM_COLUMNS = [
	{ key: 'code', header: 'Mã Chương trình đào tạo', width: 18 },
	{ key: 'name', header: 'Tên Chương trình đào tạo', width: 44 },
	{ key: 'theory', header: 'Lý thuyết', width: 10 },
	{ key: 'practice', header: 'Thực hành', width: 10 },
	{ key: 'credits', header: 'Số tín chỉ', width: 10 },
	{ key: 'duration', header: 'Thời lượng', width: 12 },
	{ key: 'audience', header: 'Đối tượng', width: 20 },
	{ key: 'fee', header: 'Học phí', width: 14 },
	{ key: 'department', header: 'Khoa phụ trách', width: 26 },
];
const LESSON_COLUMNS = [
	{ key: 'code', header: 'Mã', width: 18 },
	{ key: 'title', header: 'Nội dung', width: 50 },
	{ key: 'duration', header: 'Thời gian', width: 12 },
	{ key: 'objectives', header: 'Mục tiêu bài học', width: 50 },
];

const templateWorkbook = async () => {
	const pool = await getPool();
	const { recordset: depts } = await pool
		.request()
		.query('SELECT name FROM departments ORDER BY name');
	const wb = new ExcelJS.Workbook();
	const progs = xl.buildSheet(wb, {
		sheetName: 'Mã CT',
		title: 'MẪU NHẬP DANH MỤC CHƯƠNG TRÌNH ĐÀO TẠO',
		subtitle:
			'Bắt buộc: Mã và Tên chương trình. Mã bắt đầu bằng ĐTLT_, GPHN_, CTCV_ hoặc THBV_ để biết loại hình. Lý thuyết / Thực hành: số tiết. Thời lượng ghi như "12 tháng", "2 tuần". Mã đã có thì cập nhật.',
		columns: PROGRAM_COLUMNS,
	});
	const lessons = xl.buildSheet(wb, {
		sheetName: 'Bài học',
		title: 'VÒNG THỰC HÀNH CỦA CHƯƠNG TRÌNH GPHN (không bắt buộc)',
		subtitle:
			'Ghi lần lượt: 1 dòng mã chương trình (VD GPHN_BS_1) → bên dưới mỗi vòng 1 dòng (Mã vòng, Nội dung, Thời gian, Mục tiêu nếu có) → dưới mỗi vòng, mỗi khoa 1 dòng (chỉ ghi tên khoa ở cột Nội dung).',
		columns: LESSON_COLUMNS,
	});
	const deptRange = xl.addLookupSheet(
		wb,
		'DM_Khoa',
		'Khoa/phòng',
		depts.map((d) => d.name),
	);
	if (deptRange) {
		xl.addDropdowns(progs, PROGRAM_COLUMNS, { department: { range: deptRange, freeText: true } });
		xl.addDropdowns(lessons, LESSON_COLUMNS, { title: { range: deptRange, freeText: true } });
	}
	return wb;
};

module.exports = { importExcel, templateWorkbook, parseWorkbook, buildPreview };
