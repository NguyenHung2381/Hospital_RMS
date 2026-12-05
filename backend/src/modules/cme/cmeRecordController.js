const cmeRecordService = require('./cmeRecordService');
const cmeRecordImportService = require('./cmeRecordImportService');
const cmeReportService = require('./cmeReportService');
const cmeReportWorkbook = require('./exports/cmeReportWorkbook');
const cmeUserService = require('./cmeUserService');
const cmeRecordCertificateService = require('./cmeRecordCertificateService');
const { signerFor, sendPdf } = require('./phuLuc2Export');
const { success, created, notFound, sendWorkbook } = require('../../utils/response');
const { hasPermission } = require('../../permissions/authz');
const { departmentLimit } = require('../../permissions/actionScope');
const { asyncHandler } = require('../../utils/asyncHandler');
const { formFlag } = require('../../utils/formFlag');

const getAll = asyncHandler(async (req, res) => {
	return success(res, await cmeRecordService.getAll(req.query));
});

const getById = asyncHandler(async (req, res) => {
	const item = await cmeRecordService.getById(req.params.id);
	if (!item) return notFound(res);
	return success(res, item);
});

const createOne = asyncHandler(async (req, res) => {
	return created(res, await cmeRecordService.create(req.body, req.user.id));
});

const updateOne = asyncHandler(async (req, res) => {
	const item = await cmeRecordService.update(req.params.id, req.body, req.user.id);
	if (!item) return notFound(res);
	return success(res, item, 'Cập nhật thành công');
});

const removeOne = asyncHandler(async (req, res) => {
	await cmeRecordService.remove(req.params.id, req.user.id);
	return success(res, null, 'Đã xóa ghi nhận CME');
});

const removeMany = asyncHandler(async (req, res) => {
	const out = await cmeRecordService.removeMany(req.body.ids, req.user.id);
	return success(res, out, `Đã xóa ${out.deleted} ghi nhận CME`);
});

const updateMany = asyncHandler(async (req, res) => {
	const { ids, ...data } = req.body;
	const out = await cmeRecordService.updateMany(ids, data, req.user.id);
	return success(res, out, `Đã cập nhật ${out.updated} ghi nhận CME`);
});

const addEvidence = asyncHandler(async (req, res) => {
	if (!req.file) {
		return res.status(400).json({ success: false, message: 'Vui lòng chọn file minh chứng' });
	}
	return success(res, await cmeRecordService.addEvidence(req.params.id, req.file, req.user.id));
});

const NO_DEPT_MSG = 'Tài khoản của bạn chưa thuộc khoa/phòng nào nên không tạo được nhân viên mới.';

// POST /cme-records/staff — nút "Thêm NV" trong hộp thoại nhập: tạo tài khoản
// người dùng ⇒ ngoài cme_records:manage (route) cần thêm users:create, và theo
// đúng phạm vi của users:create như POST /users: phạm vi trong khoa thì nhân
// viên mới luôn vào khoa của người tạo (bỏ department_id gửi lên).
const createStaff = asyncHandler(async (req, res) => {
	if (!hasPermission(req.user, 'users', 'create')) {
		return res
			.status(403)
			.json({ success: false, message: 'Cần quyền "Thêm người dùng" để thêm nhân viên mới.' });
	}
	const body = { ...(req.body || {}) };
	const limit = departmentLimit(req.user, 'users', 'create');
	if (limit === false) return res.status(403).json({ success: false, message: NO_DEPT_MSG });
	if (limit) body.department_id = limit;
	return created(
		res,
		await cmeRecordImportService.createMissingStaff(body, req.user.id),
		'Đã thêm nhân viên',
	);
});

// staff_departments / staff_names (multipart → chuỗi JSON) { "Mã NV": department_id | họ tên }:
// khoa / họ tên nhập riêng cho từng nhân viên mới ở bước xem trước. Sai định dạng thì bỏ qua.
const parseStaffMap = (raw) => {
	try {
		const obj = JSON.parse(raw || '{}');
		const out = {};
		for (const [k, v] of Object.entries(obj && typeof obj === 'object' ? obj : {})) {
			const val = typeof v === 'string' ? v.trim() : '';
			if (/^\d+$/.test(k) && val) out[Number(k)] = val;
		}
		return out;
	} catch {
		return {};
	}
};

const importExcel = asyncHandler(async (req, res) => {
	if (!req.file) {
		return res.status(400).json({ success: false, message: 'Chưa chọn file Excel.' });
	}
	// Tạo nhân viên mới từ file = tạo tài khoản người dùng → cần thêm quyền users:create
	const canCreateStaff = hasPermission(req.user, 'users', 'create');
	const createMissing = formFlag(req.body.create_missing);
	if (createMissing && !canCreateStaff) {
		return res.status(403).json({
			success: false,
			message: 'Cần quyền "Thêm người dùng" để tạo nhân viên mới khi nhập.',
		});
	}
	// Phạm vi users:create trong khoa ⇒ nhân viên mới tạo khi nhập luôn vào khoa
	// người nhập — ghi đè mọi nguồn khoa khác (staff_departments, cột Khoa/Phòng
	// trong file, dữ liệu đã biết, new_department_id).
	const staffDeptLimit = canCreateStaff ? departmentLimit(req.user, 'users', 'create') : null;
	if (createMissing && staffDeptLimit === false) {
		return res.status(403).json({ success: false, message: NO_DEPT_MSG });
	}
	const out = await cmeRecordImportService.importExcel(
		{
			buffer: req.file.buffer,
			dry_run: formFlag(req.body.dry_run),
			defaults: {
				year: parseInt(req.body.year, 10) || null,
				group_id: req.body.group_id || null,
				category_id: req.body.category_id || null,
				title: String(req.body.title || '').trim() || null,
				quantity: Number(req.body.quantity) > 0 ? Number(req.body.quantity) : null,
				// Giờ tín chỉ mặc định cho loại "Khác" / không chọn loại — dòng để trống cột Giờ tín chỉ
				credits:
					String(req.body.credits ?? '').trim() !== '' && Number.isFinite(Number(req.body.credits))
						? Number(req.body.credits)
						: null,
				create_missing: createMissing,
				new_department_id: req.body.new_department_id || null,
				staff_departments: parseStaffMap(req.body.staff_departments),
				staff_names: parseStaffMap(req.body.staff_names),
				can_create_staff: canCreateStaff,
				force_department_id: staffDeptLimit || null,
				// Người nhập đã xác nhận nhập cả dòng trùng ghi nhận đã có / dòng khác trong file
				include_duplicates: formFlag(req.body.include_duplicates),
			},
		},
		req.user.id,
	);
	return success(res, out);
});

const reviewWith = (approve) =>
	asyncHandler(async (req, res) => {
		const item = await cmeRecordService.review(
			req.params.id,
			approve,
			req.body?.reason,
			req.user.id,
			req.body?.credits,
		);
		if (!item) return notFound(res);
		return success(res, item, approve ? 'Đã duyệt' : 'Đã từ chối');
	});
const approve = reviewWith(true);
const reject = reviewWith(false);

const importTemplate = asyncHandler(async (req, res) => {
	return sendWorkbook(
		res,
		await cmeRecordImportService.templateWorkbook(),
		'mau-nhap-ghi-nhan-cme.xlsx',
	);
});

const exportExcel = asyncHandler(async (req, res) => {
	// Khoảng năm: { from_year, to_year } (trống = không giới hạn đầu đó); vẫn nhận { year } cũ = 1 năm
	const { year, from_year, to_year, search, department } = req.body || {};
	const data = await cmeReportService.getData({
		year,
		fromYear: from_year,
		toYear: to_year,
		search,
		department,
	});
	const d = new Date();
	const wb = cmeReportWorkbook.buildWorkbook(data, {
		title: `BÁO CÁO TÍN CHỈ CME ${data.rangeLabel}`,
		subtitle: [
			department,
			`${data.people.length} nhân sự`,
			`Xuất ngày ${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`,
		]
			.filter(Boolean)
			.join(' · '),
	});
	const { fromYear, toYear } = data;
	const suffix =
		fromYear === null && toYear === null
			? ''
			: fromYear === toYear
				? `-${fromYear}`
				: `-${fromYear ?? 'dau'}-${toYear ?? 'nay'}`;
	return sendWorkbook(res, wb, `bao-cao-cme${suffix}.xlsx`);
});

// GET /trainees/:id/cme — CME tích lũy của học viên (hồ sơ học viên)
const getTraineeCme = asyncHandler(async (req, res) => {
	return success(res, await cmeUserService.getTraineeCme(req.params.id));
});

// Giấy chứng nhận Phụ lục II cho ghi nhận độc lập đã duyệt: lần đầu cấp số, sau đó in lại
const printCertificate = asyncHandler(async (req, res) => {
	// Kiểm quyền ký trước khi cấp số — thiếu quyền thì không tiêu số
	const signer = await signerFor(req.user, req.body?.sign, {
		docType: 'cme_record_certificate',
		docRef: req.params.id,
	});
	const { cert } = await cmeRecordCertificateService.issueCertificate(req.params.id, req.user.id);
	await sendPdf(res, cert, { signer });
});

const revokeCertificate = asyncHandler(async (req, res) => {
	await cmeRecordCertificateService.revokeCertificate(req.params.id, req.body?.reason, req.user.id);
	return success(res, null, 'Đã thu hồi giấy chứng nhận');
});

module.exports = {
	getAll,
	getById,
	createOne,
	updateOne,
	removeOne,
	removeMany,
	updateMany,
	addEvidence,
	approve,
	reject,
	importExcel,
	importTemplate,
	exportExcel,
	createStaff,
	getTraineeCme,
	printCertificate,
	revokeCertificate,
};
