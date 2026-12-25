/**
 * programLessonLecturerImportService.js — Nhập giảng viên giảng dạy từng bài học
 * của 1 chương trình đào tạo từ Excel (tab "Bài học" của chương trình).
 *
 * File: mỗi dòng 1 bài học — Mã bài học | Tên bài học | Mục tiêu bài học | Số tiết (chỉ để xem) | Giảng viên
 * (file cũ: "Giảng viên chính") | Giảng viên phụ (nhiều người cách nhau bằng dấu ; , hoặc
 * xuống dòng) | Mã giảng viên (không bắt buộc). "Tải file mẫu" điền sẵn các bài của chương
 * trình, giảng viên đang gán kèm mã giảng viên và khối "Tổng số tiết theo giảng viên" dưới
 * bảng (nhập lại thì dừng đọc ở khối này).
 *
 * Quy tắc:
 *  - Bài khớp theo MÃ, không có mã thì theo tên (chỉ trong các bài của chương trình;
 *    vòng thực hành GPHN không gán giảng viên ở đây). Có cả mã lẫn tên mà tên khác tên
 *    bài của mã thì bỏ qua dòng (không đoán bên nào đúng).
 *  - Mỗi dòng đặt LẠI giảng viên của bài đúng như trong file (ô trống = gỡ). Bài
 *    không có trong file thì giữ nguyên. File không có cột "Giảng viên" (hoặc không có
 *    cột "Giảng viên phụ") thì phần đó của mọi bài giữ nguyên.
 *  - Mục tiêu bài học khác nội dung đang có thì cập nhật bài (dùng chung mọi chương trình); ô trống
 *    hoặc file không có cột này thì giữ nguyên — không xóa mục tiêu đã nhập.
 *  - Tên giảng viên bỏ học hàm / học vị ở đầu ("ThS.BS Nguyễn Văn A") rồi khớp danh
 *    mục Giảng viên theo họ tên. Trùng tên nhiều người thì lấy theo thứ tự: mã giảng
 *    viên ghi trong dòng → người đang gán cho chính bài đó → người thuộc khoa của chương
 *    trình. Chưa có thì tạo mới: khớp nhân sự theo họ tên (ưu
 *    tiên khoa của chương trình) để gắn tài khoản; không khớp / trùng tên thì tạo
 *    giảng viên chưa gắn tài khoản. Cần quyền lecturers:create — thiếu thì bỏ qua dòng.
 *  - Dòng có tên không xác định được (trùng tên nhiều giảng viên, giảng viên đã ngừng
 *    hoạt động) bị bỏ qua cả dòng, không đụng tới giảng viên đang gán của bài.
 *  - Giảng viên mới của 1 bài được tạo cùng transaction với giảng viên của bài: bài lỗi
 *    thì không để lại hồ sơ giảng viên mới.
 * dry_run trả bản xem trước, không ghi DB.
 */
const { lazyRequire } = require('../../../utils/lazyRequire');
/** @type {typeof import('exceljs')} */
const ExcelJS = lazyRequire('exceljs');
const { getPool, sql } = require('../../../config/db');
const { norm } = require('../../../utils/vietnameseText');
const { tidy, cleanCode, groupBy } = require('../importText');
const { readSheet, cellLines, textLines } = require('../../../utils/excelImport');
const {
	addLecturerTotals,
	fmtHours,
	isLecturerTotalsRow,
} = require('../../../utils/excelLecturerTotals');
const { badRequest, httpError } = require('../../../utils/httpError');
const { ROLE, roleIdOf } = require('../../access/roleCodes');
const lessonService = require('./programLessonService');
const { lecturerCreditFactor } = require('../courses/courseCmeService');
const { commit, personKey, personLabel } = require('./programLessonLecturerImportCommit');

const MATCHERS = [
	['code', (h) => h === 'ma bai hoc' || h === 'ma bai' || h === 'ma'],
	['title', (h) => h === 'ten bai hoc' || h === 'ten bai' || h === 'bai hoc' || h === 'noi dung'],
	['main', (h) => h.startsWith('giang vien chinh') || h === 'gv chinh' || h === 'giang vien'],
	[
		'assistants',
		(h) => h.startsWith('giang vien phu') || h.startsWith('gv phu') || h.startsWith('tro giang'),
	],
	['objectives', (h) => h.startsWith('muc tieu')],
	['lecturer_ids', (h) => h.startsWith('ma giang vien') || h.startsWith('ma gv')],
];

const HEADERS = {
	code: 'Mã bài học',
	title: 'Tên bài học',
	objectives: 'Mục tiêu bài học',
	hours: 'Số tiết',
	// Cột người dạy chính ghi "Giảng viên"; file cũ ghi "Giảng viên chính" vẫn đọc được (MATCHERS)
	main: 'Giảng viên',
	assistants: 'Giảng viên phụ (nhiều người cách nhau bằng dấu ;)',
	lecturerIds: 'Mã giảng viên (phân biệt người trùng tên)',
};

// Học hàm / học vị / chức danh hay ghi trước tên ("PGS.TS", "BSCKII", "ThS.BS", "ĐD").
const TITLE_TOKENS = new Set(
	'gs pgs ts tskh ths bs bsnt bsck bscki bsckii bsck1 bsck2 ck cki ckii ck1 ck2 ds dsck dscki dsckii dd ddt cn cnd ktv ks dr'.split(
		' ',
	),
);
// "CK I", "BSCK 2": cấp chuyên khoa viết rời sau ck / bsck / dsck
const LEVEL_TOKENS = new Set(['i', 'ii', '1', '2']);
const TAKES_LEVEL = new Set(['ck', 'bsck', 'dsck']);

/** "ThS.BS Nguyễn Văn A" → { degree: 'ThS.BS', name: 'Nguyễn Văn A' }. Không có học vị → degree null. */
const splitTitle = (raw) => {
	const text = tidy(raw);
	let rest = text;
	let prev = '';
	for (;;) {
		const m = rest.match(/^([\p{L}\d]+)[.\s]+/u);
		if (!m) break;
		const token = norm(m[1]);
		const isTitle = TITLE_TOKENS.has(token) || (LEVEL_TOKENS.has(token) && TAKES_LEVEL.has(prev));
		if (!isTitle) break;
		prev = token;
		rest = rest.slice(m[0].length);
	}
	// Tên người ít nhất 2 từ — tránh cắt nhầm khi cả ô chỉ là chữ viết tắt
	if (rest === text || norm(rest).split(' ').length < 2) return { degree: null, name: text };
	const degree = tidy(text.slice(0, text.length - rest.length)).replace(/[.\s]+$/, '');
	return { degree: degree.slice(0, 50) || null, name: rest };
};

// Ô giảng viên → danh sách tên (tách ; , xuống dòng), bỏ trùng theo họ tên.
const splitNames = (raw) => {
	const seen = new Set();
	const out = [];
	for (const part of String(raw || '').split(/[;,\n]+/)) {
		const person = splitTitle(part);
		const key = norm(person.name);
		if (!key || seen.has(key)) continue;
		seen.add(key);
		out.push(person);
	}
	return out;
};

// Giữ xuống dòng trong ô (cellText gộp mọi khoảng trắng) để tách nhiều giảng viên.
const rawCellText = (cell) => {
	try {
		return String(cell?.text ?? '');
	} catch {
		return '';
	}
};

const parseWorkbook = async (buffer) => {
	const { cols, rows } = await readSheet(buffer, {
		matchers: MATCHERS,
		isValid: (c) => !!((c.code || c.title) && (c.main || c.assistants || c.objectives)),
		headerError:
			'Không tìm thấy dòng tiêu đề — cần cột "Mã bài học" hoặc "Tên bài học" và cột "Giảng viên" / "Giảng viên phụ".',
		isEmpty: (get, row) => !['code', 'title', 'main', 'assistants'].some((f) => get(row, f)),
		isStop: isLecturerTotalsRow,
	});
	// Cột không có trong file ⇒ null: giữ nguyên phần đó của bài (khác ô có mà để trống = gỡ)
	const names = (row, f) => (cols[f] ? splitNames(rawCellText(row.getCell(cols[f]))) : null);
	return rows.map(({ r, row, get }) => ({
		r,
		code: cleanCode(get(row, 'code')),
		title: get(row, 'title'),
		main: names(row, 'main'),
		assistants: names(row, 'assistants'),
		// get() trước để tính vào ngân sách ký tự của readSheet
		objectives: get(row, 'objectives') && cellLines(row.getCell(cols.objectives)),
		lecturer_ids: get(row, 'lecturer_ids')
			.split(/[;,\s]+/)
			.map(cleanCode)
			.filter(Boolean),
	}));
};

const loadProgram = async (programId) => {
	const pool = await getPool();
	const program = (
		await pool
			.request()
			.input('id', sql.VarChar(20), programId)
			.query('SELECT id, code, name, department_id FROM training_programs WHERE id = @id')
	).recordset[0];
	if (!program) throw httpError(404, 'Không tìm thấy chương trình đào tạo.');
	return program;
};

const loadLookups = async (programId) => {
	const pool = await getPool();
	const program = await loadProgram(programId);
	const traineeRoleId = await roleIdOf(ROLE.TRAINEE);
	const [lessons, lecturers, users] = await Promise.all([
		lessonService.listLessons(programId),
		pool.request().query(`
      SELECT l.id, l.user_id, l.full_name, l.is_active, u.department_id
      FROM lecturers l LEFT JOIN users u ON u.id = l.user_id`),
		pool.request().query(`
      SELECT id, full_name, department_id, role_id, is_active, email, phone_number, date_of_birth, gender
      FROM users`),
	]);
	return {
		program,
		lessons,
		lecturers: lecturers.recordset,
		// Tài khoản học viên không làm giảng viên được (lecturerService.assertNotTraineeAccount)
		users: users.recordset.filter((u) => !traineeRoleId || u.role_id !== traineeRoleId),
	};
};

const createPersonResolver = ({ program, lecturers, users }, canCreateLecturer) => {
	// Họ tên trong danh mục / tài khoản có thể ghi kèm học vị ("GS.TS. Nguyễn Văn A") — so theo phần tên
	const nameKey = (fullName) => norm(splitTitle(fullName).name);
	const lecturersByName = groupBy(lecturers, (l) => nameKey(l.full_name));
	const lecturerByUser = new Map(lecturers.filter((l) => l.user_id).map((l) => [l.user_id, l]));
	const lecturerById = new Map(lecturers.map((l) => [cleanCode(l.id), l]));
	const usersByName = groupBy(users, (u) => nameKey(u.full_name));
	const inProgramDept = (x) => !!program.department_id && x.department_id === program.department_id;
	const cache = new Map();

	const existing = (l, person) => ({
		...person,
		status: 'existing',
		lecturer_id: l.id,
		full_name: l.full_name,
	});
	const only = (list) => (list.length === 1 ? list[0] : null);

	// Chỉ theo họ tên — kết quả dùng chung mọi dòng (cache)
	const resolve = (person) => {
		const key = norm(person.name);
		const sameName = lecturersByName.get(key) || [];
		const active = sameName.filter((l) => l.is_active);
		if (active.length === 1) return existing(active[0], person);
		if (active.length > 1) {
			const inDept = active.filter(inProgramDept);
			if (inDept.length === 1) return existing(inDept[0], person);
			return {
				...person,
				status: 'error',
				note: `trùng tên ${active.length} giảng viên trong danh mục`,
			};
		}
		if (sameName.length)
			return { ...person, status: 'error', note: 'giảng viên đã ngừng hoạt động' };

		// Chưa có trong danh mục Giảng viên → tìm nhân sự cùng họ tên để gắn tài khoản.
		// LƯU Ý BẢO MẬT (H098): khớp theo HỌ TÊN không phải xác minh danh tính — trùng tên là
		// gắn nhầm tài khoản. Hiện vô hại vì program_lesson_lecturers chỉ là giảng viên DỰ KIẾN
		// của bài, không trao quyền dạy / chấm (quyền đến từ lecturer_assignments và
		// exam_paper_graders JOIN lecturers.user_id). Nếu sau này chép program_lesson_lecturers
		// sang lecturer_assignments (hoặc dùng user_id ở đây để cấp quyền), việc khớp tên này thành
		// quyết định phân quyền: khi đó phải bỏ tự gắn tài khoản, hoặc bắt cán bộ xác nhận từng
		// người như lecturerService.update (assertRelinkAllowed).
		const candidates = usersByName.get(key) || [];
		const pickActive = (list) => (list.length > 1 ? list.filter((u) => u.is_active) : list);
		const inDept = pickActive(candidates.filter(inProgramDept));
		const anywhere = pickActive(candidates);
		let user = null;
		let note = 'không có trong nhân sự — tạo giảng viên chưa gắn tài khoản';
		if (inDept.length === 1) [user] = inDept;
		else if (inDept.length > 1)
			note = `trùng tên ${inDept.length} nhân sự cùng khoa — tạo giảng viên chưa gắn tài khoản`;
		else if (anywhere.length === 1) [user] = anywhere;
		else if (candidates.length > 1)
			note = `trùng tên ${candidates.length} nhân sự — tạo giảng viên chưa gắn tài khoản`;

		// Nhân sự đó đã là giảng viên (hồ sơ giảng viên ghi tên khác) → dùng luôn
		const linked = user && lecturerByUser.get(user.id);
		if (linked) {
			if (!linked.is_active)
				return { ...person, status: 'error', note: 'giảng viên đã ngừng hoạt động' };
			return existing(linked, person);
		}
		if (!canCreateLecturer)
			return {
				...person,
				status: 'error',
				note: 'chưa có trong danh mục Giảng viên — cần quyền thêm giảng viên',
			};
		return { ...person, status: 'new', user, note: user ? null : note };
	};

	// Trước khi xét khoa / tạo mới (theo họ tên, dùng chung mọi dòng): chọn đúng người theo
	// ngữ cảnh của dòng — mã giảng viên ghi trong dòng (chỉ nhận mã có cùng họ tên), rồi người
	// đang gán cho chính bài đó (cùng vai trò trước). Nhờ vậy xuất mẫu rồi nhập lại nguyên file
	// không đổi sang người trùng tên khác khoa.
	/**
	 * @param {{ name: string, degree?: string | null }} person
	 * @param {{ role?: string, assigned?: { lecturer_id: string, role: string }[], ids?: string[] }} [ctx]
	 */
	return (person, { role, assigned = [], ids = [] } = {}) => {
		const key = norm(person.name);
		const byId = [...new Set(ids)]
			.map((id) => lecturerById.get(id))
			.filter((l) => l && nameKey(l.full_name) === key);
		const sameName = lecturersByName.get(key) || [];
		const onLesson = (list) => sameName.filter((l) => list.some((a) => a.lecturer_id === l.id));
		const chosen =
			only(byId) ||
			only(onLesson(assigned.filter((a) => a.role === role))) ||
			only(onLesson(assigned));
		if (chosen) {
			// Người đang gán cho bài mà đã ngừng hoạt động: giữ nguyên được, gán mới thì không
			if (chosen.is_active || assigned.some((a) => a.lecturer_id === chosen.id))
				return existing(chosen, person);
			return { ...person, status: 'error', note: 'giảng viên đã ngừng hoạt động' };
		}
		if (!cache.has(key)) cache.set(key, resolve(person));
		return cache.get(key);
	};
};

// Giảng viên đang gán, giữ nguyên vì file không có cột tương ứng
const keptPerson = (c) => ({
	name: c.full_name,
	degree: c.academic_degree || null,
	status: 'existing',
	lecturer_id: c.lecturer_id,
	full_name: c.full_name,
});

const buildPreview = (rows, lookups, { canCreateLecturer = false } = {}) => {
	const warnings = [];
	const resolvePerson = createPersonResolver(lookups, canCreateLecturer);
	const lessons = lookups.lessons.filter((l) => l.lesson_kind !== 'rotation');
	const rotationCodes = new Set(
		lookups.lessons
			.filter((l) => l.lesson_kind === 'rotation' && l.code)
			.map((l) => cleanCode(l.code)),
	);
	// Nhiều bài trong chương trình có thể cùng mã — giữ cả nhóm, không để bài tìm thấy sau đè bài trước
	const byCode = groupBy(
		lessons.filter((l) => l.code),
		(l) => cleanCode(l.code),
	);
	const byTitle = groupBy(lessons, (l) => norm(l.title));

	// Mọi dòng cùng 1 dòng tiêu đề nên xét dòng đầu là đủ
	if (rows[0] && !rows[0].main)
		warnings.push(
			'File không có cột "Giảng viên" — giữ nguyên giảng viên (chính) đang gán của các bài.',
		);
	if (rows[0] && !rows[0].assistants)
		warnings.push(
			'File không có cột "Giảng viên phụ" — giữ nguyên giảng viên phụ đang gán của các bài.',
		);

	const items = [];
	const seenLessons = new Set();
	for (const row of rows) {
		const warn = (msg) => warnings.push(`Dòng ${row.r}: ${msg}`);
		const label = [row.code, row.title].filter(Boolean).join(' · ');

		let lesson;
		const sameCode = row.code ? byCode.get(row.code) || [] : [];
		if (sameCode.length > 1) {
			// Mã khớp nhiều bài: chỉ nhận khi tên bài trong file chỉ đúng 1 bài trong nhóm đó; không
			// thì dừng dòng — tránh gán / gỡ giảng viên nhầm sang bài khác cùng mã
			const byName = row.title ? sameCode.filter((l) => norm(l.title) === norm(row.title)) : [];
			if (byName.length !== 1) {
				warn(
					`mã "${row.code}" trùng ${sameCode.length} bài của chương trình (${sameCode.map((l) => l.title).join('; ')}) — ${row.title ? 'tên bài không xác định được đúng 1 bài' : 'ghi thêm tên bài'}, bỏ qua dòng này.`,
				);
				continue;
			}
			[lesson] = byName;
		} else {
			[lesson] = sameCode;
			// Mã của bài này đi cùng tên của bài khác: không biết người dùng định sửa bài nào
			if (lesson && row.title && norm(row.title) !== norm(lesson.title)) {
				warn(
					`mã "${row.code}" là bài "${lesson.title}" nhưng tên bài ghi "${row.title}" — mã và tên bài mâu thuẫn, bỏ qua dòng này.`,
				);
				continue;
			}
		}
		if (!lesson && row.title) {
			const sameTitle = byTitle.get(norm(row.title)) || [];
			if (sameTitle.length > 1) {
				warn(
					`tên bài "${row.title}" trùng ${sameTitle.length} bài của chương trình — ghi thêm mã bài học.`,
				);
				continue;
			}
			[lesson] = sameTitle;
		}
		if (!lesson) {
			warn(
				row.code && rotationCodes.has(row.code)
					? `"${label}" là vòng thực hành — không gán giảng viên ở đây, bỏ qua.`
					: `bài "${label}" không thuộc chương trình — bỏ qua.`,
			);
			continue;
		}
		if (seenLessons.has(lesson.lesson_id)) {
			warn(`bài "${label}" lặp lại trong file — bỏ qua dòng này.`);
			continue;
		}
		seenLessons.add(lesson.lesson_id);

		const current = lesson.lecturers || [];
		const ctx = (role) => ({ role, assigned: current, ids: row.lecturer_ids || [] });
		const keptMain = current.find((c) => c.role === 'main');
		// Ô "Giảng viên chính" ghi nhiều người: người đầu là chính, còn lại sang phụ
		const [mainRaw, ...extra] = row.main || [];
		if (extra.length)
			warn(
				`ô giảng viên chính có ${row.main.length} người — lấy "${mainRaw.name}" làm chính, còn lại là giảng viên phụ.`,
			);
		let main = null;
		// File không có cột giảng viên chính ⇒ giữ người đang gán (không gỡ)
		if (!row.main) main = keptMain ? keptPerson(keptMain) : null;
		else if (mainRaw) main = resolvePerson(mainRaw, ctx('main'));
		const assistantPeople = row.assistants
			? row.assistants.map((raw) => resolvePerson(raw, ctx('assistant')))
			: current.filter((c) => c.role !== 'main').map(keptPerson);
		const assistants = [];
		for (const person of [
			...extra.map((raw) => resolvePerson(raw, ctx('assistant'))),
			...assistantPeople,
		]) {
			const same = (other) => other && personKey(other) === personKey(person);
			if (person.status !== 'error' && (same(main) || assistants.some(same))) continue;
			assistants.push(person);
		}

		const item = {
			row: row.r,
			lesson_id: lesson.lesson_id,
			code: lesson.code || null,
			title: lesson.title,
			main,
			assistants,
			current_count: current.length,
		};
		const people = [main, ...assistants].filter(Boolean);
		const failed = people.filter((p) => p.status === 'error');
		if (failed.length) {
			item.status = 'skipped';
			warn(`bài "${label}" bỏ qua — ${failed.map((p) => `${p.name}: ${p.note}`).join('; ')}.`);
		} else if (!people.length) {
			item.status = current.length ? 'clear' : 'unchanged';
			if (current.length)
				warn(`bài "${label}" để trống giảng viên — sẽ gỡ ${current.length} giảng viên đang gán.`);
		} else {
			const wanted = people.map((p) => `${p === main ? 'main' : 'assistant'}:${personKey(p)}`);
			const now = current.map((c) => `${c.role}:${c.lecturer_id}`);
			const same = wanted.length === now.length && wanted.every((k) => now.includes(k));
			item.status = same ? 'unchanged' : 'set';
		}
		if (
			item.status !== 'skipped' &&
			row.objectives &&
			row.objectives !== textLines(lesson.description)
		) {
			if (row.objectives.length > lessonService.OBJECTIVES_MAX)
				warn(
					`mục tiêu bài "${label}" dài quá ${lessonService.OBJECTIVES_MAX} ký tự — giữ nguyên mục tiêu đang có.`,
				);
			else item.objectives = row.objectives;
		}
		items.push(item);
	}

	// Giảng viên sắp tạo (mỗi người 1 lần) — chỉ tính ở dòng sẽ ghi
	const newPeople = new Map();
	for (const item of items) {
		if (item.status !== 'set') continue;
		for (const p of [item.main, ...item.assistants])
			if (p?.status === 'new') newPeople.set(personKey(p), p);
	}
	for (const p of newPeople.values())
		if (p.note) warnings.push(`Giảng viên mới "${personLabel(p)}": ${p.note}.`);

	return { items, newPeople: [...newPeople.values()], warnings };
};

const summarize = ({ items, newPeople }) => ({
	lessons_total: items.length,
	lessons_set: items.filter((i) => i.status === 'set').length,
	lessons_cleared: items.filter((i) => i.status === 'clear').length,
	lessons_objectives: items.filter((i) => i.objectives).length,
	lessons_unchanged: items.filter((i) => i.status === 'unchanged' && !i.objectives).length,
	lessons_skipped: items.filter((i) => i.status === 'skipped').length,
	lecturers_new: newPeople.length,
	lecturers_linked: newPeople.filter((p) => p.user).length,
});

// Bản gửi về giao diện: không kèm dữ liệu nhân sự (email, điện thoại…) dùng để tạo giảng viên.
const publicPerson = (p) =>
	p && {
		name: personLabel(p),
		degree: p.degree,
		status: p.status,
		has_account: p.status === 'new' ? !!p.user : undefined,
		note: p.note || null,
	};
const publicItem = (i) => ({
	...i,
	main: publicPerson(i.main),
	assistants: i.assistants.map(publicPerson),
});

// canCreateLecturer = actor có lecturers:create (controller truyền vào). Mặc định false:
// thiếu cờ thì chỉ gán giảng viên đã có trong danh mục.
const importExcel = async ({ programId, buffer, dry_run, canCreateLecturer = false }, actorId) => {
	const rows = await parseWorkbook(buffer);
	if (!rows.length) throw badRequest('File không có dòng bài học nào.');
	const lookups = await loadLookups(programId);
	const preview = buildPreview(rows, lookups, { canCreateLecturer });
	const out = {
		summary: summarize(preview),
		lessons: preview.items.map(publicItem),
		warnings: preview.warnings,
	};
	if (dry_run) return { dry_run: true, ...out };
	const done = await commit(programId, preview, actorId);
	// Số liệu sau khi ghi: bài lỗi không tính là đã đặt / đã gỡ
	for (const f of done.failed) {
		if (f.status === 'clear') out.summary.lessons_cleared -= 1;
		if (f.status === 'set') out.summary.lessons_set -= 1;
		if (f.objectives) out.summary.lessons_objectives -= 1;
	}
	return { dry_run: false, ...out, ...done };
};

// File mẫu: các bài (không tính vòng thực hành) của chương trình + giảng viên đang gán,
// dưới bảng là khối công thức tổng số tiết từng giảng viên (tự tính khi sửa bảng — nhập lại thì
// bỏ qua khối này, xem excelLecturerTotals).
const buildTemplate = async (programId) => {
	const program = await loadProgram(programId);
	const lessons = (await lessonService.listLessons(programId)).filter(
		(l) => l.lesson_kind !== 'rotation',
	);
	const wb = new ExcelJS.Workbook();
	const ws = wb.addWorksheet('Giảng viên');
	ws.columns = [
		{ width: 6 },
		{ width: 18 },
		{ width: 40 },
		{ width: 52 },
		{ width: 9 },
		{ width: 30 },
		{ width: 46 },
		{ width: 26 },
	];
	ws.addRow([
		`Giảng viên giảng dạy — ${[program.code, program.name].filter(Boolean).join(' · ')}`,
	]).font = { bold: true, size: 13 };
	ws.addRow([
		'Mỗi dòng 1 bài học. Ghi họ tên giảng viên (có thể kèm học vị: "ThS.BS Nguyễn Văn A"); nhiều giảng viên phụ cách nhau bằng dấu ; . Ô giảng viên trống = bài không có giảng viên. Mục tiêu bài học: mỗi mục tiêu 1 dòng (Alt + Enter), sửa thì áp dụng cho mọi chương trình dùng bài đó, để trống thì giữ nguyên. Không đổi mã bài học. Cột Mã giảng viên chỉ để phân biệt người trùng tên — đổi giảng viên thì sửa tên, không cần sửa mã.',
	]).font = { italic: true, color: { argb: 'FF526574' } };
	ws.mergeCells('A1:H1');
	ws.mergeCells('A2:H2');
	ws.getRow(2).alignment = { wrapText: true, vertical: 'top' };
	ws.getRow(2).height = 48;
	ws.addRow([]);
	const header = ws.addRow([
		'STT',
		HEADERS.code,
		HEADERS.title,
		HEADERS.objectives,
		HEADERS.hours,
		HEADERS.main,
		HEADERS.assistants,
		HEADERS.lecturerIds,
	]);
	header.font = { bold: true };
	header.alignment = { vertical: 'middle', wrapText: true };
	header.eachCell((cell) => {
		cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8F3EC' } };
		cell.border = { bottom: { style: 'thin', color: { argb: 'FF9DB5A6' } } };
	});
	// Chỉ ghi họ tên (không kèm học vị): nhập lại file phải khớp đúng giảng viên đang gán. Mã
	// giảng viên ghi riêng 1 cột (chính trước, phụ sau): nhập lại thì người trùng tên vẫn khớp
	// đúng người đang gán; tên đã sửa thì mã cũ không khớp tên nữa và bị bỏ qua.
	const nameOf = (l) => l.full_name;
	lessons.forEach((l, i) => {
		const people = l.lecturers || [];
		const row = ws.addRow([
			i + 1,
			l.code || '',
			l.title,
			l.description || '',
			Number(l.total_hours) || 0,
			people
				.filter((p) => p.role === 'main')
				.map(nameOf)
				.join('; '),
			people
				.filter((p) => p.role !== 'main')
				.map(nameOf)
				.join('; '),
			people.map((p) => p.lecturer_id).join('; '),
		]);
		row.alignment = { vertical: 'top', wrapText: true };
		row.getCell(8).font = { color: { argb: 'FF7A8A96' } };
	});
	const factor = await lecturerCreditFactor();
	addLecturerTotals(wb, ws, {
		firstRow: 5,
		cols: { hours: 'E', main: 'F' },
		lastCol: 'G',
		block: { name: ['B', 'D'], hours: ['E'], credits: 'F' },
		// Chương trình chưa có buổi dạy ⇒ quy tắc CME của bài chưa có buổi: GV chính đủ số tiết, GV phụ 0
		cme: { factor },
		// Mỗi bài 1 giảng viên chính: ô ghi nhiều người thì nhập lại người đầu là chính, còn lại là phụ
		coMain: 'first',
		creditLabel: 'Giờ tín chỉ CME dự kiến',
		note: `chỉ tính giảng viên chính (giảng viên phụ / trợ giảng không tính tiết; ô Giảng viên ghi nhiều người thì chỉ người đầu là giảng viên chính) — tự tính theo bảng trên: gõ / sửa tên ở cột Giảng viên hoặc số tiết thì tổng cập nhật ngay. Giờ tín chỉ CME dự kiến khi bài chưa có buổi dạy: giảng viên chính được đủ số tiết bài, giảng viên phụ 0, × ${fmtHours(factor)} (Thông tư 32/2023/TT-BYT); số ghi thật tính theo các buổi đã dạy của từng khóa.`,
	});
	ws.views = [{ state: 'frozen', ySplit: 4 }];
	// Tên file theo tên chương trình (giao diện đặt lại tên có dấu khi lưu)
	const slug = norm(program.name || program.code).replace(/\s+/g, '-') || 'chuong-trinh';
	return { workbook: wb, fileName: `giang-vien-bai-hoc_${slug}.xlsx` };
};

module.exports = {
	importExcel,
	buildTemplate,
	parseWorkbook,
	buildPreview,
	splitTitle,
	splitNames,
};
