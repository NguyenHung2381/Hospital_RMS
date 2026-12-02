/**
 * practiceOverviewService.js — thực hành GPHN nhìn THEO CHƯƠNG TRÌNH (màn "Thực hành GPHN"):
 *   - programs: mọi chương trình GPHN kèm mẫu vòng (khoa · thời lượng theo Phụ lục 3) và số hồ
 *     sơ theo giai đoạn / mốc thời gian — cột chương trình + ô "việc cần làm" của màn chính.
 *   - report: báo cáo NĂM BÁO CÁO (01/10 năm trước → 30/09 năm chọn, như 2 cột cuối sổ thực
 *     hành Excel "Thực hành 01/10/2025-30/09/2026", "Hoàn thành …") theo chương trình + danh sách.
 *   - reportWorkbook: xuất báo cáo năm ra Excel (2 sheet: Tổng hợp, Danh sách).
 * Học viên đăng ký rải rác cả năm, chương trình không có sĩ số tối thiểu / tối đa ⇒ khóa
 * GPHN ("đợt") chỉ còn là sổ theo năm; đơn vị quản lý là chương trình.
 * Phần tính (summarize / reportPeriod / buildReport) là hàm thuần để test.
 */
const { getPool, sql, stringAgg } = require('../../../config/db');
const { lazyRequire } = require('../../../utils/lazyRequire');
const xl = require('../../../utils/excelTemplate');
const practiceRecordService = require('./practiceRecordService');
const { dayStr } = require('./rotationPlanner');

/** @type {typeof import('exceljs')} */
const ExcelJS = lazyRequire('exceljs');

const { GPHN_TYPE, NO_PROGRAM } = practiceRecordService;
const NO_PROGRAM_NAME = 'Chưa chọn chương trình';

// Giai đoạn còn phải theo dõi (chưa kết thúc)
const OPEN_STAGES = new Set(['pending', 'unscheduled', 'practicing']);

const emptyCounts = () => ({
	total: 0,
	open: 0,
	pending: 0,
	unscheduled: 0,
	practicing: 0,
	completed: 0,
	dropped: 0,
	other: 0,
	switch_soon: 0,
	awaiting: 0,
	ending: 0,
	overdue: 0,
	not_started: 0,
});

/** Chương trình GPHN + mẫu vòng của từng chương trình. */
const loadPrograms = async (pool) => {
	const r = await pool.request().input('gphn', sql.VarChar(20), GPHN_TYPE).query(`
    SELECT tp.id, tp.code, tp.name, tp.duration_value, tp.duration_unit, tp.display_order,
           pl.id AS round_id, pl.title AS round_title, pl.duration_value AS round_value,
           pl.duration_unit AS round_unit, lp.display_order AS round_order,
           (SELECT ${stringAgg('d.name', ', ', 'ld.display_order')}
              FROM lesson_departments ld JOIN departments d ON d.id = ld.department_id
              WHERE ld.lesson_id = pl.id) AS round_departments
    FROM training_programs tp
    LEFT JOIN lesson_programs lp ON lp.program_id = tp.id
    LEFT JOIN program_lessons pl ON pl.id = lp.lesson_id AND pl.lesson_kind = 'rotation'
    WHERE tp.training_type_id = @gphn
    ORDER BY tp.display_order, tp.code, lp.display_order, pl.title`);
	const map = new Map();
	for (const x of r.recordset) {
		if (!map.has(x.id))
			map.set(x.id, {
				id: x.id,
				code: x.code,
				name: x.name,
				duration_value: x.duration_value == null ? null : Number(x.duration_value),
				duration_unit: x.duration_unit,
				display_order: x.display_order,
				rounds: [],
			});
		if (x.round_id)
			map.get(x.id).rounds.push({
				id: x.round_id,
				title: x.round_title,
				duration_value: x.round_value == null ? null : Number(x.round_value),
				duration_unit: x.round_unit,
				departments: x.round_departments || '',
			});
	}
	return [...map.values()];
};

/**
 * Đếm hồ sơ theo chương trình. Chương trình có hồ sơ mà không thuộc danh mục GPHN (hồ sơ cũ)
 * vẫn hiện; hồ sơ chưa chọn chương trình gom vào NO_PROGRAM.
 * @param {any[]} rows   practiceRecordService.list
 * @param {any[]} programs loadPrograms
 */
const summarize = (rows, programs) => {
	const out = new Map(programs.map((p) => [p.id, { ...p, counts: emptyCounts() }]));
	for (const r of rows) {
		const id = r.program_id || NO_PROGRAM;
		if (!out.has(id))
			out.set(id, {
				id,
				code: r.program_code || null,
				name: r.program_name || NO_PROGRAM_NAME,
				duration_value: null,
				duration_unit: null,
				display_order: Number.MAX_SAFE_INTEGER,
				rounds: [],
				counts: emptyCounts(),
			});
		const c = out.get(id).counts;
		c.total++;
		c[r.stage] = (c[r.stage] ?? 0) + 1;
		if (OPEN_STAGES.has(r.stage)) c.open++;
		if (r.switch_soon) c.switch_soon++;
		if (r.rotation_awaiting > 0 && r.stage === 'practicing') c.awaiting++;
		if (
			r.stage === 'practicing' &&
			(r.phase === 'ending' || r.phase === 'overdue' || r.phase === 'not_started')
		)
			c[r.phase]++;
	}
	return [...out.values()];
};

const programs = async (actor) => {
	const pool = await getPool();
	const [rows, list] = await Promise.all([practiceRecordService.list(actor), loadPrograms(pool)]);
	return summarize(rows, list);
};

// ─── Báo cáo năm ──────────────────────────────────────────────────────────
/** Năm báo cáo `year`: 01/10/(year-1) → 30/09/year. */
const reportPeriod = (year) => ({ from: `${year - 1}-10-01`, to: `${year}-09-30` });

/** Năm báo cáo chứa ngày `today` ('YYYY-MM-DD'): từ tháng 10 tính sang năm sau. */
const currentReportYear = (today) => {
	const [y, m] = today.split('-').map(Number);
	return m >= 10 ? y + 1 : y;
};

const within = (d, from, to) => !!d && d >= from && d <= to;

/**
 * Báo cáo năm theo chương trình:
 *   practicing — có thực hành trong kỳ (khoảng bắt đầu–kết thúc giao với kỳ);
 *   started    — bắt đầu trong kỳ;
 *   completed  — hoàn thành trong kỳ (ngày ghi nhận tiến độ, thiếu thì ngày kết thúc);
 *   dropped    — nghỉ học trong kỳ.
 * Chỉ hồ sơ đã duyệt (bỏ chờ duyệt / từ chối / danh sách chờ).
 */
const buildReport = (rows, programList, { from, to }) => {
	const byProgram = new Map(
		programList.map((p) => [
			p.id,
			{ id: p.id, code: p.code, name: p.name, practicing: 0, started: 0, completed: 0, dropped: 0 },
		]),
	);
	const list = [];
	for (const r of rows) {
		if (r.status !== 'approved') continue;
		const start = dayStr(r.start_date);
		const end = dayStr(r.end_date) || start;
		const closed = dayStr(r.progress_date) || end;
		const practicing = !!start && start <= to && end >= from;
		const started = within(start, from, to);
		const completed = r.progress_status === 'completed' && within(closed, from, to);
		const dropped = r.progress_status === 'dropped' && within(closed, from, to);
		if (!practicing && !started && !completed && !dropped) continue;
		const id = r.program_id || NO_PROGRAM;
		if (!byProgram.has(id))
			byProgram.set(id, {
				id,
				code: r.program_code || null,
				name: r.program_name || NO_PROGRAM_NAME,
				practicing: 0,
				started: 0,
				completed: 0,
				dropped: 0,
			});
		const p = byProgram.get(id);
		if (practicing) p.practicing++;
		if (started) p.started++;
		if (completed) p.completed++;
		if (dropped) p.dropped++;
		list.push({
			id: r.id,
			practice_code: r.practice_code,
			trainee_name: r.trainee_name,
			trainee_dob: dayStr(r.trainee_dob),
			trainee_qualification: r.trainee_qualification,
			program_id: r.program_id,
			program_code: r.program_code,
			program_name: r.program_name,
			start_date: start,
			end_date: dayStr(r.end_date),
			sending_unit: r.sending_unit,
			stage: r.stage,
			practicing,
			started,
			completed,
			dropped,
		});
	}
	const programsOut = [...byProgram.values()];
	const total = programsOut.reduce(
		(t, p) => ({
			practicing: t.practicing + p.practicing,
			started: t.started + p.started,
			completed: t.completed + p.completed,
			dropped: t.dropped + p.dropped,
		}),
		{ practicing: 0, started: 0, completed: 0, dropped: 0 },
	);
	list.sort(
		(a, b) =>
			(a.start_date || '').localeCompare(b.start_date || '') ||
			String(a.trainee_name).localeCompare(String(b.trainee_name), 'vi'),
	);
	return { from, to, programs: programsOut, total, rows: list };
};

const report = async (actor, year) => {
	const pool = await getPool();
	const [rows, list] = await Promise.all([practiceRecordService.list(actor), loadPrograms(pool)]);
	return { year, ...buildReport(rows, list, reportPeriod(year)) };
};

const fmt = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
const STAGE_LABEL = {
	pending: 'Chờ duyệt',
	unscheduled: 'Chưa xếp lịch',
	practicing: 'Đang thực hành',
	completed: 'Hoàn thành',
	dropped: 'Nghỉ học',
	other: 'Từ chối / chờ',
};

/** Workbook báo cáo năm (hàm thuần trên kết quả `report`). */
const reportWorkbook = (rep) => {
	const wb = new ExcelJS.Workbook();
	const period = `Năm báo cáo ${rep.year}: từ ${fmt(rep.from)} đến ${fmt(rep.to)}`;
	const sum = xl.buildSheet(wb, {
		sheetName: 'Tổng hợp',
		title: 'BÁO CÁO THỰC HÀNH CẤP GIẤY PHÉP HÀNH NGHỀ',
		subtitle: period,
		letterhead: true,
		columns: [
			{ key: 'stt', header: 'STT', width: 6 },
			{ key: 'code', header: 'Mã chương trình', width: 18 },
			{ key: 'name', header: 'Chương trình', width: 60 },
			{ key: 'practicing', header: 'Thực hành trong kỳ', width: 14 },
			{ key: 'started', header: 'Bắt đầu trong kỳ', width: 14 },
			{ key: 'completed', header: 'Hoàn thành trong kỳ', width: 14 },
			{ key: 'dropped', header: 'Nghỉ học trong kỳ', width: 14 },
		],
	});
	rep.programs
		.filter((p) => p.practicing || p.started || p.completed || p.dropped)
		.forEach((p, i) =>
			sum.addRow({
				stt: i + 1,
				code: p.code || '',
				name: p.name,
				practicing: p.practicing,
				started: p.started,
				completed: p.completed,
				dropped: p.dropped,
			}),
		);
	const totalRow = sum.addRow({ name: 'Tổng cộng', ...rep.total });
	xl.styleBody(sum);
	totalRow.font = { name: 'Times New Roman', size: 11, bold: true };

	const ws = xl.buildSheet(wb, {
		sheetName: 'Danh sách',
		title: 'DANH SÁCH NGƯỜI THỰC HÀNH',
		subtitle: period,
		columns: [
			{ key: 'stt', header: 'STT', width: 6 },
			{ key: 'code', header: 'Mã thực hành', width: 12 },
			{ key: 'name', header: 'Họ và tên', width: 26 },
			{ key: 'dob', header: 'Ngày sinh', width: 12 },
			{ key: 'qual', header: 'Trình độ chuyên môn', width: 26 },
			{ key: 'program', header: 'Chương trình', width: 18 },
			{ key: 'start', header: 'Ngày bắt đầu', width: 12 },
			{ key: 'end', header: 'Ngày kết thúc', width: 12 },
			{ key: 'stage', header: 'Trạng thái', width: 16 },
			{ key: 'completed', header: 'Hoàn thành trong kỳ', width: 12 },
			{ key: 'unit', header: 'Đơn vị cử đi', width: 24 },
		],
	});
	rep.rows.forEach((r, i) =>
		ws.addRow({
			stt: i + 1,
			code: r.practice_code || '',
			name: r.trainee_name,
			dob: fmt(r.trainee_dob),
			qual: r.trainee_qualification || '',
			program: r.program_code || r.program_name || '',
			start: fmt(r.start_date),
			end: fmt(r.end_date),
			stage: STAGE_LABEL[r.stage] || '',
			completed: r.completed ? 'x' : '',
			unit: r.sending_unit || '',
		}),
	);
	xl.styleBody(ws);
	return wb;
};

module.exports = {
	programs,
	report,
	reportWorkbook,
	summarize,
	reportPeriod,
	currentReportYear,
	buildReport,
	loadPrograms,
	NO_PROGRAM,
};
