/**
 * seminarDetailExcelService.js — Xuất Excel MỘT hội thảo / hội nghị:
 *   - sheet "Thông tin"      : thời gian (kèm giờ), địa điểm, các đề kiểm tra...
 *   - sheet "Người tham dự"  : cột đầu trùng file mẫu nhập (seminarImportService)
 *                              → sửa rồi nhập lại được; thêm cột điểm danh,
 *                              bài test, CME.
 *   - sheet "Bài học"        : chương trình hội nghị (seminars.agenda).
 *   - sheet "CME nội viện" / "CME ngoại viện" (hội nghị có cấp CME): người đã có số CME,
 *                              nội viện xếp theo khoa/phòng, ngoại viện theo đơn vị (seminarCmeExcel).
 * parts = ['participants', 'agenda', 'cme'] để chỉ xuất một phần (sheet "Thông tin" luôn có).
 */
const { lazyRequire } = require('../../utils/lazyRequire');
/** @type {typeof import('exceljs')} */
const ExcelJS = lazyRequire('exceljs');
const seminarService = require('./seminarService');
const xl = require('../../utils/excelTemplate');
const { addLetterhead, applyPrintSetup, FONT } = require('../../utils/excelLetterhead');
const { parseAgenda, testWindow } = require('../../utils/seminarSchedule');
const { isPassed, maxScore, participantScore, scaleMax } = require('../../utils/seminarTest');
const { fmtDateUTC: fmtDate, fmtDateVN } = require('../../utils/vnDate');
const { vnWall } = require('../../utils/dbTime');
const {
	addCmeSplitSheets,
	PARTICIPATION_LABELS,
	GENDER_LABELS,
	CME_STATUS_LABELS,
} = require('./seminarCmeExcel');

const EVENT_TYPE_LABELS = {
	conference: 'Hội nghị',
	sci_seminar: 'Hội thảo khoa học',
	intl_seminar: 'Hội thảo quốc tế',
	sci_conference: 'Hội nghị khoa học',
	sci_activity: 'Sinh hoạt khoa học',
	training: 'Tập huấn',
	other: 'Khác',
};
const SCOPE_LABELS = { external: 'Đơn vị ngoài tổ chức', hosted: 'Bệnh viện tổ chức' };
const SOURCE_LABELS = { internal: 'Nội viện', external: 'Ngoại viện' };

const pad2 = (n) => String(n).padStart(2, '0');
// Giờ VN dạng Date (vnWall) → 'HH:mm dd/mm/yyyy'
const fmtDateTime = (d) => {
	if (!d) return '';
	const x = d instanceof Date ? d : new Date(d);
	if (Number.isNaN(x.getTime())) return '';
	return `${pad2(x.getUTCHours())}:${pad2(x.getUTCMinutes())} ${fmtDate(x)}`;
};
// Cột thời gian (timestamptz: thời điểm thật) → giờ VN
const fmtStamp = (d) => (d ? fmtDateTime(vnWall(new Date(d))) : '');
const withTime = (date, time) => [time, fmtDate(date)].filter(Boolean).join(' ');
const timeRange = (a, b) => (a && b ? `${a} – ${b}` : a ? `từ ${a}` : b ? `đến ${b}` : '');

const seminarWhen = (s) => {
	const from = withTime(s.start_date, s.start_time);
	const to = withTime(s.end_date || (s.end_time ? s.start_date : null), s.end_time);
	const range = [from, to && to !== from ? to : null].filter(Boolean).join(' – ');
	return range || s.date_text || '';
};

// ─── Đề kiểm tra (nhiều đề / hội nghị: s.tests, p.test_results — seminarService.getById) ──
const testsWithQuestions = (s) => (s.tests || []).filter((t) => t.test_questions);
const resultOf = (p, t) => (p.test_results || []).find((r) => r.test_id === t.id);

const testSummary = (s, t) => {
	const questions = parseAgenda(t.test_questions); // cũng là mảng JSON
	const w = testWindow({ ...t, start_date: s.start_date, end_date: s.end_date });
	return [
		`${questions.length} câu · ${maxScore(questions)} điểm`,
		t.test_score_scale != null ? `quy về thang ${Number(t.test_score_scale)} điểm` : null,
		w?.start ? `mở ${withTime(w.date, t.test_start_time)}` : null,
		w?.end ? `dừng nhận bài ${withTime(w.end_date, t.test_end_time)}` : null,
		t.test_duration_minutes ? `làm bài ${t.test_duration_minutes} phút` : null,
		t.test_pass_score != null ? `điểm đạt ${t.test_pass_score}` : null,
		t.counts_for_cme ? 'tính điều kiện CME' : 'không tính điều kiện CME',
		t.test_open ? 'đang bật' : 'chưa bật',
	]
		.filter(Boolean)
		.join(' · ');
};

// Điểm đã quy về thang của đề (nếu đặt); bài nộp trước khi có điểm theo trọng số: mỗi câu đúng 1 điểm
const testCells = (t, r) => {
	const done = !!r?.test_submitted_at;
	const score = done ? participantScore(t, r) : null;
	return {
		[`test_${t.id}_score`]: done ? `${score}/${scaleMax(t, r.test_max_score ?? r.test_total)}` : '',
		[`test_${t.id}_correct`]: done ? `${r.test_correct}/${r.test_total}` : '',
		[`test_${t.id}_passed`]: done ? (isPassed(t, score) ? 'Đạt' : 'Chưa đạt') : '',
		[`test_${t.id}_submitted_at`]: done ? fmtStamp(r.test_submitted_at) : '',
	};
};

// ─── Sheet thông tin ─────────────────────────────────────────────────────────
const addInfoSheet = (wb, s, agendaCount) => {
	const ws = wb.addWorksheet('Thông tin');
	ws.columns = [{ width: 28 }, { width: 70 }];
	addLetterhead(ws, {
		colCount: 2,
		title: 'THÔNG TIN HỘI THẢO, HỘI NGHỊ',
		subtitle: s.title,
	});
	applyPrintSetup(ws, { colCount: 2, orientation: 'portrait' });

	const participants = s.participants || [];
	const tests = testsWithQuestions(s);
	const rows = [
		['Hình thức', EVENT_TYPE_LABELS[s.event_type] ?? s.event_type_raw ?? ''],
		['Phạm vi', SCOPE_LABELS[s.scope] ?? ''],
		['Thời gian', seminarWhen(s)],
		['Thời gian bắt đầu', withTime(s.start_date, s.start_time)],
		['Thời gian kết thúc', withTime(s.end_date || (s.end_time ? s.start_date : null), s.end_time)],
		['Địa điểm', s.location ?? ''],
		['Chủ tọa', s.host_chair ?? ''],
		['Báo cáo viên', s.speakers ?? ''],
		['Người điều phối', s.coordinator ?? ''],
		[
			'Cấp CME',
			s.grants_cme
				? `Có${s.cme_default_credits ? ` · ${s.cme_default_credits} tín chỉ` : ''}`
				: 'Không',
		],
		...(tests.length
			? tests.map((t) => [`Đề kiểm tra: ${t.title}`, testSummary(s, t)])
			: [['Đề kiểm tra', 'Không có']]),
		['Số người tham dự (danh sách)', participants.length],
		['Đã điểm danh', participants.filter((p) => p.checked_in_at).length],
		...tests.map((t) => [
			`Đã nộp: ${t.title}`,
			participants.filter((p) => resultOf(p, t)?.test_submitted_at).length,
		]),
		['Đã cấp CME', participants.filter((p) => p.cme_seq != null).length],
		['Số bài học', agendaCount],
		['Ghi chú', s.notes ?? ''],
		['Ngày xuất', fmtDateVN(new Date())],
	];
	rows.forEach(([k, v]) => {
		const row = ws.addRow([k, v]);
		row.getCell(1).font = { name: FONT, size: 11, bold: true };
		row.getCell(2).font = { name: FONT, size: 11 };
		row.eachCell((c) => {
			c.border = xl.border;
			c.alignment = { vertical: 'top', wrapText: true, horizontal: 'left' };
		});
	});
};

// ─── Sheet người tham dự ─────────────────────────────────────────────────────
const participantColumns = (s) => {
	const hosted = s.scope === 'hosted';
	return [
		// Trùng TEMPLATE_COLUMNS của seminarImportService → nhập lại được
		{ key: 'stt', header: 'STT', width: 5 },
		{ key: 'title_prefix', header: 'Ông/Bà', width: 8 },
		{ key: 'full_name', header: 'Họ và tên', width: 26 },
		{ key: 'dob', header: 'Ngày sinh', width: 12 },
		{ key: 'gender', header: 'Giới tính', width: 9 },
		{ key: 'organization', header: 'Đơn vị công tác', width: 26 },
		{ key: 'department_raw', header: 'Khoa/phòng', width: 18 },
		{ key: 'staff_number', header: 'MNV', width: 8 },
		{ key: 'qualification_raw', header: 'TĐCM', width: 10 },
		{ key: 'participation_type', header: 'Vai trò', width: 14 },
		{ key: 'source', header: 'Nguồn', width: 11 },
		{ key: 'is_foreign', header: 'Quốc tịch', width: 11 },
		{ key: 'cme_credits', header: 'Số tín chỉ', width: 9 },
		{ key: 'notes', header: 'Ghi chú', width: 22 },
		// Cột bổ sung (chỉ để xem — file nhập bỏ qua)
		{ key: 'phone', header: 'Điện thoại', width: 13 },
		{ key: 'email', header: 'Email', width: 24 },
		{ key: 'cme_mailing_address', header: 'Địa chỉ nhận CME', width: 32 },
		...(hosted
			? [
					{ key: 'checked_in_at', header: 'Điểm danh lúc', width: 17 },
					// Ban tổ chức tích "Đã làm bài kiểm tra" (vd làm trên giấy)
					{ key: 'test_done_at', header: 'Tích làm bài KT lúc', width: 17 },
					// Mỗi đề kiểm tra một nhóm cột (khoá test_<mã đề>_*)
					...testsWithQuestions(s).flatMap((t) => [
						{ key: `test_${t.id}_score`, header: `Điểm: ${t.title}`, width: 12 },
						{ key: `test_${t.id}_correct`, header: `Số câu đúng: ${t.title}`, width: 10 },
						...(t.test_pass_score != null
							? [{ key: `test_${t.id}_passed`, header: `Kết quả: ${t.title}`, width: 10 }]
							: []),
						{ key: `test_${t.id}_submitted_at`, header: `Nộp bài lúc: ${t.title}`, width: 17 },
					]),
				]
			: []),
		...(s.grants_cme
			? [
					{ key: 'cme_certificate_no', header: 'SQĐ CME', width: 9 },
					{ key: 'cme_year', header: 'Năm CME', width: 8 },
					{ key: 'cme_status', header: 'Trạng thái CME', width: 13 },
				]
			: []),
	];
};

const addParticipantSheet = (wb, s) => {
	const columns = participantColumns(s);
	const list = s.participants || [];
	const ws = xl.buildSheet(wb, {
		sheetName: 'Người tham dự',
		title: 'DANH SÁCH NGƯỜI THAM DỰ',
		subtitle: [s.title, seminarWhen(s), `${list.length} người`].filter(Boolean).join(' · '),
		columns,
	});
	const tests = s.scope === 'hosted' ? testsWithQuestions(s) : [];
	list.forEach((p, i) => {
		ws.addRow({
			stt: i + 1,
			title_prefix: p.title_prefix ?? '',
			full_name: p.full_name,
			// Nội viện thường không tự khai ngày sinh ⇒ lấy từ tài khoản (như sheet CME, sổ cấp CME)
			dob: p.dob ? fmtDate(p.dob) : p.dob_text || (p.user_dob ? fmtDate(p.user_dob) : ''),
			gender: GENDER_LABELS[p.gender] ?? p.gender ?? '',
			organization: p.organization ?? '',
			department_raw: p.department_raw || p.user_department_name || '',
			staff_number: p.staff_number ?? p.user_staff_number ?? '',
			qualification_raw: p.qualification_raw ?? '',
			participation_type: PARTICIPATION_LABELS[p.participation_type] ?? '',
			source: SOURCE_LABELS[p.source] ?? '',
			is_foreign: p.is_foreign ? 'Nước ngoài' : '',
			cme_credits: p.cme_credits ?? '',
			notes: p.notes ?? '',
			phone: p.phone ?? '',
			email: p.email ?? '',
			cme_mailing_address: p.cme_mailing_address ?? '',
			checked_in_at: fmtStamp(p.checked_in_at),
			test_done_at: fmtStamp(p.test_done_at),
			...Object.assign({}, ...tests.map((t) => testCells(t, resultOf(p, t)))),
			cme_certificate_no: p.cme_certificate_no ?? '',
			cme_year: p.cme_year ?? '',
			cme_status: CME_STATUS_LABELS[p.cme_status] ?? '',
		});
	});
	xl.styleBody(ws);
};

// ─── Sheet bài học ───────────────────────────────────────────────────────────
const AGENDA_COLUMNS = [
	{ key: 'stt', header: 'STT', width: 5 },
	{ key: 'date', header: 'Ngày', width: 12 },
	{ key: 'time', header: 'Thời gian', width: 14 },
	{ key: 'title', header: 'Tên bài học / bài báo cáo', width: 50 },
	{ key: 'speaker', header: 'Báo cáo viên', width: 28 },
	{ key: 'note', header: 'Ghi chú', width: 28 },
];

const addAgendaSheet = (wb, s, agenda) => {
	const ws = xl.buildSheet(wb, {
		sheetName: 'Bài học',
		title: 'CHƯƠNG TRÌNH — DANH SÁCH BÀI HỌC',
		subtitle: [s.title, seminarWhen(s), `${agenda.length} bài`].filter(Boolean).join(' · '),
		columns: AGENDA_COLUMNS,
	});
	agenda.forEach((a, i) => {
		ws.addRow({
			stt: i + 1,
			date: fmtDate(a.date),
			time: timeRange(a.start_time, a.end_time),
			title: a.title,
			speaker: a.speaker ?? '',
			note: a.note ?? '',
		});
	});
	xl.styleBody(ws);
};

const PARTS = ['participants', 'agenda', 'cme'];

/** Trả về null nếu không tìm thấy hội nghị. */
const exportWorkbook = async (seminarId, parts = PARTS) => {
	const s = await seminarService.getById(seminarId);
	if (!s) return null;
	const want = new Set((parts || []).filter((p) => PARTS.includes(p)));
	if (!want.size) PARTS.forEach((p) => want.add(p));
	const agenda = parseAgenda(s.agenda);

	const wb = new ExcelJS.Workbook();
	addInfoSheet(wb, s, agenda.length);
	if (want.has('participants')) addParticipantSheet(wb, s);
	if (want.has('agenda')) addAgendaSheet(wb, s, agenda);
	if (want.has('cme') && s.grants_cme) {
		addCmeSplitSheets(wb, s.participants, {
			subtitle: [s.title, seminarWhen(s)].filter(Boolean).join(' · '),
		});
	}
	return { wb, seminar: s };
};

module.exports = { exportWorkbook, PARTS };
