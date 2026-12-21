/**
 * seminarController.js — Hội thảo / Hội nghị & CME.
 * Base CRUD lấy từ createCrudController(seminarService); phần người tham dự,
 * cấp CME và thống kê xử lý riêng.
 */
const seminarService = require('./seminarService');
const seminarCmeService = require('./seminarCmeService');
const seminarParticipantService = require('./seminarParticipantService');
const seminarPublicService = require('./seminarPublicService');
const importService = require('./seminarImportService');
const deviceImportService = require('./seminarDeviceImportService');
const listExcelService = require('./seminarListExcelService');
const detailExcelService = require('./seminarDetailExcelService');
const cmeExcel = require('./seminarCmeExcel');
const { createCrudController } = require('../../shared/crudController');
const { success, created, notFound, sendWorkbook } = require('../../utils/response');
const { asyncHandler } = require('../../utils/asyncHandler');
const { hasPermission } = require('../../permissions/authz');
const { formFlag } = require('../../utils/formFlag');

const base = createCrudController(seminarService);

// Người chỉ có seminars:read không nhận mã vé, đáp án bài kiểm tra và mã QR của đề chưa mở QR
// (đã mở thì QR được chiếu cho mọi người): cầm là làm bài thay người khác được. Lọc ở đây, không ở service: file Excel chi tiết cần bản đầy đủ.
const forReader = (seminar) => ({
	...seminar,
	participants: seminar.participants.map((p) => ({
		...p,
		has_ticket: !!p.ticket_code,
		ticket_code: null,
	})),
	tests: seminar.tests.map((t) => ({
		...t,
		qr_token: t.qr_enabled ? t.qr_token : null,
		test_questions:
			t.test_questions &&
			JSON.stringify(JSON.parse(t.test_questions).map(({ answer: _answer, ...q }) => q)),
	})),
});

const getById = asyncHandler(async (req, res) => {
	const item = await seminarService.getById(req.params.id);
	if (!item) return notFound(res);
	return success(res, hasPermission(req.user, 'seminars', 'update') ? item : forReader(item));
});

// ─── Thống kê ────────────────────────────────────────────────────────────────
const statsHosted = asyncHandler(async (req, res) => {
	return success(res, await seminarService.statsHosted(req.query));
});

const cmeStats = asyncHandler(async (req, res) => {
	return success(res, await seminarService.statsCme(req.query));
});

const cmeRegister = asyncHandler(async (req, res) => {
	return success(res, await seminarService.cmeRegister(req.query));
});

// Sổ cấp CME 1 năm ra Excel: 2 sheet nội viện (theo khoa/phòng) / ngoại viện (theo đơn vị)
const exportCmeRegister = asyncHandler(async (req, res) => {
	const out = await cmeExcel.registerWorkbook({
		year: req.body?.year,
		search: req.body?.search ? String(req.body.search).trim().slice(0, 200) : undefined,
	});
	return sendWorkbook(res, out.wb, `so-cap-cme-${out.year}.xlsx`);
});

// Xoá hẳn số đã thu hồi chưa trao giấy (chưa ký nhận); số đã trao giữ lại trong sổ
const deleteCmeRevocations = asyncHandler(async (req, res) => {
	const out = await seminarCmeService.deleteRevocations(req.body?.ids, req.user.id);
	return success(
		res,
		out,
		out.kept
			? `Đã xoá ${out.deleted} số; giữ ${out.kept} số đã trao giấy chứng nhận`
			: `Đã xoá ${out.deleted} số đã thu hồi`,
	);
});

const updateCmeRegister = asyncHandler(async (req, res) => {
	const out = await seminarService.updateRegisterSeq(
		req.params.year,
		req.body.last_seq,
		req.user.id,
	);
	return success(res, out, 'Đã cập nhật sổ cấp CME');
});

// ─── Người tham dự ───────────────────────────────────────────────────────────
const listParticipants = asyncHandler(async (req, res) => {
	return success(
		res,
		await seminarParticipantService.listBySeminar(req.params.id, {
			withTicketCode: hasPermission(req.user, 'seminars', 'update'),
		}),
	);
});

const addParticipant = asyncHandler(async (req, res) => {
	return created(
		res,
		await seminarParticipantService.add(req.params.id, req.body, req.user.id, {
			canCme: hasPermission(req.user, 'seminars', 'cme_manage'),
		}),
		'Đã thêm người tham dự',
	);
});

const updateParticipant = asyncHandler(async (req, res) => {
	const p = await seminarParticipantService.update(
		req.params.id,
		req.params.pid,
		req.body,
		req.user.id,
		{ canCme: hasPermission(req.user, 'seminars', 'cme_manage') },
	);
	if (!p) return notFound(res);
	return success(res, p, 'Đã cập nhật');
});

const removeParticipant = asyncHandler(async (req, res) => {
	await seminarParticipantService.remove(req.params.id, req.params.pid, req.user.id, {
		canCme: hasPermission(req.user, 'seminars', 'cme_manage'),
	});
	return success(res, null, 'Đã xóa');
});

// ─── CME ─────────────────────────────────────────────────────────────────────
const issueCme = asyncHandler(async (req, res) => {
	const ids = req.body.participant_ids || (req.params.pid ? [req.params.pid] : []);
	const out = await seminarCmeService.issueCme(req.params.id, ids, req.user.id, {
		year: req.body.year,
	});
	return success(
		res,
		out,
		out.issued
			? `Đã cấp ${out.issued} số CME (${String(out.from).padStart(4, '0')}–${String(out.to).padStart(4, '0')} / ${out.year})`
			: out.skipped
				? `${out.skipped} người chưa đủ điều kiện (chưa điểm danh / chưa làm hoặc chưa đạt bài kiểm tra)`
				: 'Không có người nào cần cấp số CME',
	);
});

const revokeCme = asyncHandler(async (req, res) => {
	await seminarCmeService.revokeCme(req.params.id, req.params.pid, req.user.id, req.body?.reason);
	return success(res, null, 'Đã thu hồi số CME');
});

// Duyệt / bỏ duyệt khách (tự thêm khi làm bài qua QR chung) — chưa duyệt thì chưa được cấp CME
const approveGuest = asyncHandler(async (req, res) => {
	const row = await seminarParticipantService.approveGuest(
		req.params.id,
		req.params.pid,
		req.user.id,
	);
	return success(
		res,
		row,
		row.already ? `${row.full_name} đã được duyệt trước đó` : `Đã duyệt ${row.full_name}`,
	);
});

const unapproveGuest = asyncHandler(async (req, res) => {
	const row = await seminarParticipantService.unapproveGuest(
		req.params.id,
		req.params.pid,
		req.user.id,
	);
	return success(res, row, `Đã bỏ duyệt ${row.full_name}`);
});

const bulkCmeStatus = asyncHandler(async (req, res) => {
	const out = await seminarCmeService.setCmeStatus(
		req.params.id,
		req.body.participant_ids || [],
		req.body.status,
		req.user.id,
	);
	return success(res, out, `Đã cập nhật ${out.updated} bản ghi`);
});

// ─── Điểm danh QR ─────────────────────────────────────────────────────────────
const getCheckInQrToken = asyncHandler(async (req, res) => {
	return success(res, {
		token: await seminarParticipantService.generateCheckInQrToken(req.params.id),
	});
});

const checkInSelf = asyncHandler(async (req, res) => {
	const result = await seminarParticipantService.checkInSelf(
		req.body.token,
		req.body.device_id,
		req.user,
	);
	return success(res, result, 'Điểm danh thành công');
});

const importFromDevice = asyncHandler(async (req, res) => {
	const out = await deviceImportService.importFromDevice(
		{
			seminar_id: req.params.id,
			dry_run: !!req.body.dry_run,
			from: req.body.from,
			to: req.body.to,
			device_ids: req.body.device_ids,
			pins: req.body.pins,
		},
		req.user.id,
	);
	return success(
		res,
		out,
		out.dry_run
			? 'Đã đọc lượt chấm — kiểm tra trước khi nhập'
			: `Đã thêm ${out.inserted} người, ghi điểm danh ${out.checked_in} người`,
	);
});

const checkInTicket = asyncHandler(async (req, res) => {
	const row = await seminarPublicService.checkInTicket(req.params.id, req.body.code, req.user.id);
	return success(
		res,
		row,
		row.already ? 'Người này đã điểm danh trước đó' : 'Điểm danh thành công',
	);
});

const checkInCounts = asyncHandler(async (req, res) =>
	success(res, await seminarPublicService.checkInCounts(req.params.id)),
);

// ─── Nhập Excel danh sách người tham dự ──────────────────────────────────────
const importParticipants = asyncHandler(async (req, res) => {
	if (!req.file) {
		return res.status(400).json({ success: false, message: 'Chưa chọn file Excel.' });
	}
	const out = await importService.importExcel(
		{
			buffer: req.file.buffer,
			seminar_id: req.params.id,
			dry_run: formFlag(req.body.dry_run),
			issue_cme: formFlag(req.body.issue_cme),
			// Cấp số CME chỉ dành cho người có seminars:cme_manage (cùng quy tắc M-04)
			canCme: hasPermission(req.user, 'seminars', 'cme_manage'),
			credits_by_role: req.body.credits_by_role,
		},
		req.user.id,
	);
	return success(
		res,
		out,
		out.dry_run
			? 'Đã đọc file — kiểm tra trước khi nhập'
			: `Đã nhập ${out.inserted} người${out.cme_issued ? `, cấp ${out.cme_issued} số CME` : ''}`,
	);
});

// ─── Nhập / xuất Excel danh sách hội thảo ────────────────────────────────────
const exportListExcel = asyncHandler(async (req, res) => {
	const { search, scope, event_type, year, grants_cme, hospital_training } = req.body || {};
	const wb = await listExcelService.exportWorkbook({
		search,
		scope,
		event_type,
		year,
		grants_cme,
		hospital_training,
	});
	return sendWorkbook(res, wb, `hoi-thao-hoi-nghi${year ? `-${year}` : ''}.xlsx`);
});

// Xuất Excel 1 hội nghị: thông tin + người tham dự + bài học (parts để chọn bớt)
const exportDetailExcel = asyncHandler(async (req, res) => {
	const parts = Array.isArray(req.body?.parts) ? req.body.parts : undefined;
	const out = await detailExcelService.exportWorkbook(req.params.id, parts);
	if (!out) return notFound(res);
	const year = out.seminar.event_year ? `-${out.seminar.event_year}` : '';
	return sendWorkbook(res, out.wb, `hoi-nghi-${out.seminar.id}${year}.xlsx`);
});

const importListTemplate = asyncHandler(async (req, res) => {
	return sendWorkbook(res, await listExcelService.templateWorkbook(), 'mau-nhap-hoi-thao.xlsx');
});

const participantImportTemplate = asyncHandler(async (req, res) => {
	return sendWorkbook(res, importService.templateWorkbook(), 'mau-nhap-nguoi-tham-du.xlsx');
});

const importListExcel = asyncHandler(async (req, res) => {
	if (!req.file) {
		return res.status(400).json({ success: false, message: 'Chưa chọn file Excel.' });
	}
	const out = await listExcelService.importExcel(
		{
			buffer: req.file.buffer,
			dry_run: formFlag(req.body.dry_run),
		},
		req.user.id,
	);
	return success(
		res,
		out,
		out.dry_run ? 'Đã đọc file — kiểm tra trước khi nhập' : `Đã nhập ${out.inserted} sự kiện`,
	);
});

module.exports = {
	...base,
	getById,
	exportListExcel,
	exportDetailExcel,
	importListTemplate,
	importListExcel,
	participantImportTemplate,
	statsHosted,
	cmeStats,
	cmeRegister,
	exportCmeRegister,
	deleteCmeRevocations,
	updateCmeRegister,
	listParticipants,
	addParticipant,
	updateParticipant,
	removeParticipant,
	issueCme,
	revokeCme,
	approveGuest,
	unapproveGuest,
	bulkCmeStatus,
	importParticipants,
	getCheckInQrToken,
	checkInSelf,
	checkInTicket,
	checkInCounts,
	importFromDevice,
};
