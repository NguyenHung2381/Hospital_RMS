const userService = require('./userService');
const securityEvents = require('../audit/securityEventService');
const formCustomValueService = require('../forms/formCustomValueService');
const { success, created, notFound, forbidden, sendWorkbook } = require('../../utils/response');
const { buildUserListWorkbook } = require('./exports/userListWorkbook');
const { hasPermission } = require('../../permissions/authz');
const { departmentLimit } = require('../../permissions/actionScope');
const { asyncHandler } = require('../../utils/asyncHandler');
const { httpError } = require('../../utils/httpError');
const { ROLE, roleIdOf } = require('../access/roleCodes');
const {
	isSuperuser,
	assertCanAssignRole,
	assertCanManageUser,
} = require('../access/privilegeGuard');

// Chỉ được xem/sửa tài khoản ngoài khoa khi quyền users CỦA ĐÚNG THAO TÁC có
// phạm vi 'all' (hoặc superuser): xem / xuất theo users:read, tạo theo
// users:create, sửa / reset mật khẩu theo users:update, xóa theo users:delete.
// userDeptLimit: null = mọi khoa; 'K…' = chỉ khoa đó; false = bị giới hạn theo
// khoa mà tài khoản chưa có khoa ⇒ không thấy / không làm được gì (fail-closed).
const userDeptLimit = (actor, action = 'read') => departmentLimit(actor, 'users', action);

const EMPTY_PAGE = { data: [], pagination: { page: 1, limit: 0, total: 0 } };

const getAll = asyncHandler(async (req, res) => {
	const limit = userDeptLimit(req.user);
	if (limit === false) return success(res, EMPTY_PAGE);
	const query = { ...req.query };
	if (limit) query.department_id = limit;
	// Giới hạn khoa truyền riêng: service áp nó cho cả danh sách lẫn mọi facet
	// (bộ lọc department_id người dùng chọn thì facet khoa được phép bỏ qua).
	const result = await userService.getAll(query, { limitDepartment: limit || null });
	return success(res, result);
});

// Cờ ghế hội đồng — chỉ superuser mới được đổi. Vai trò (role_id) thì người có
// users:update được đổi, nhưng chỉ sang vai trò nằm trong quyền của chính mình
// (assertCanAssignRole, như lúc tạo tài khoản) — xem updateOne.
const PRIVILEGED_FIELDS = ['can_sit_council', 'can_chair_council'];

// Xem 1 tài khoản: chính mình luôn được; người khác cần users:read và (nếu bị
// giới hạn theo khoa) phải cùng khoa.
const getById = asyncHandler(async (req, res) => {
	const actor = req.user;
	const isSelf = req.params.id === actor.id;
	if (!isSelf && !hasPermission(actor, 'users', 'read')) {
		return forbidden(res, 'Không đủ quyền thực hiện thao tác này');
	}
	const item = await userService.getById(req.params.id);
	if (!item) return notFound(res);
	const limit = userDeptLimit(actor);
	if (!isSelf && limit !== null && item.department_id !== limit) {
		return forbidden(res, 'Bạn không có quyền xem tài khoản ngoài khoa của mình');
	}
	return success(res, item);
});

// Tạo tài khoản: vai trò được gán không được cao hơn quyền người tạo, và
// người bị giới hạn theo khoa chỉ tạo được tài khoản trong khoa mình.
const createOne = asyncHandler(async (req, res) => {
	const actor = req.user;
	const data = { ...req.body };
	if (!isSuperuser(actor)) {
		delete data.can_sit_council;
		delete data.can_chair_council;
	}
	// Theo phạm vi của users:create (không phải users:read)
	const limit = userDeptLimit(actor, 'create');
	if (limit === false) return forbidden(res, 'Tài khoản của bạn chưa thuộc khoa/phòng nào');
	if (limit) data.department_id = limit;
	if (data.role_id) await assertCanAssignRole(actor, data.role_id);
	const item = await userService.create(data, actor.id);
	return created(res, item);
});

// Tài khoản học viên theo vòng đời hồ sơ học viên (xóa / ngừng học ⇒ khóa) — chỉ
// thao tác qua /trainees/:id/account, nơi có các kiểm tra đó. Ở đây bật lại /
// đặt lại mật khẩu là vượt qua chúng.
const TRAINEE_ACCOUNT_MSG =
	'Tài khoản học viên được quản lý tại hồ sơ học viên (Đào tạo → Học viên → Tài khoản).';

// Nạp tài khoản đích + kiểm tra actor được phép làm `action` ('update' | 'delete') trên nó.
const loadManageableTarget = async (actor, id, action, opts = {}) => {
	const target = await userService.getById(id);
	if (!target) return null;
	if (target.role_code === ROLE.TRAINEE) throw httpError(403, TRAINEE_ACCOUNT_MSG);
	await assertCanManageUser(actor, target, action, opts);
	return target;
};

const updateOne = asyncHandler(async (req, res) => {
	const actor = req.user;
	const target = await loadManageableTarget(actor, req.params.id, 'update');
	if (!target) return notFound(res);
	const data = { ...req.body };
	if (!isSuperuser(actor)) {
		for (const field of PRIVILEGED_FIELDS) delete data[field];
	}
	// Đổi vai trò: trước đây role_id bị bỏ ngầm với người không phải superuser mà
	// API vẫn báo "Cập nhật thành công" ⇒ người dùng tưởng đã đổi. Giờ kiểm tra
	// như lúc tạo và báo lỗi rõ khi không đủ quyền. Form sửa luôn gửi kèm role_id
	// hiện tại — chỉ kiểm khi thật sự đổi.
	if (data.role_id !== undefined && data.role_id !== target.role_id) {
		if (!isSuperuser(actor) && req.params.id === actor.id) {
			return forbidden(res, 'Không được tự đổi vai trò của chính mình');
		}
		await assertCanAssignRole(actor, data.role_id);
	}
	// Email nhận mã "Quên mật khẩu" ⇒ đổi email người khác tương đương đặt lại mật khẩu của họ
	const emailKey = (v) => (v ?? '').trim().toLowerCase();
	if (
		data.email !== undefined &&
		req.params.id !== actor.id &&
		emailKey(data.email) !== emailKey(target.email)
	)
		await assertCanManageUser(actor, target, 'update', { resetPassword: true });
	// Phạm vi khoa không được chuyển tài khoản sang khoa khác: tài khoản có
	// phạm vi dữ liệu theo khoa sẽ nhìn thấy dữ liệu của khoa mới — tức là
	// quản lý khoa A tự mở quyền xem khoa B cho người của mình.
	if (
		userDeptLimit(actor, 'update') !== null &&
		data.department_id !== undefined &&
		data.department_id !== actor.department_id
	) {
		return forbidden(res, 'Bạn không thể chuyển tài khoản sang khoa/phòng khác');
	}
	const item = await userService.update(req.params.id, data, actor.id);
	if (!item) return notFound(res);
	const changed = [
		data.role_id !== undefined &&
			data.role_id !== target.role_id &&
			`vai trò ${target.role_id} → ${data.role_id}`,
		data.email !== undefined && emailKey(data.email) !== emailKey(target.email) && 'email',
	].filter(Boolean);
	if (changed.length)
		await securityEvents.log({
			eventType: 'user_access_changed',
			actorId: actor.id,
			targetType: 'user',
			targetId: req.params.id,
			ip: req.ip,
			detail: changed.join(', '),
		});
	return success(res, item, 'Cập nhật thành công');
});

const removeOne = asyncHandler(async (req, res) => {
	const actor = req.user;
	if (req.params.id === actor.id) {
		return forbidden(res, 'Không thể tự xóa tài khoản của chính mình');
	}
	const target = await loadManageableTarget(actor, req.params.id, 'delete');
	if (!target) return notFound(res);
	await userService.remove(req.params.id, actor.id);
	return success(res, null, 'Xóa thành công');
});

const resetPassword = asyncHandler(async (req, res) => {
	const target = await loadManageableTarget(req.user, req.params.id, 'update', {
		resetPassword: true,
	});
	if (!target) return notFound(res);
	const data = await userService.resetPassword(
		req.params.id,
		req.body.new_password || null,
		req.user.id,
		req.ip,
	);
	return success(res, data, 'Đặt lại mật khẩu thành công');
});

const getMe = asyncHandler(async (req, res) => {
	const user = await userService.getById(req.user.id);
	if (!user) return notFound(res);
	// Kèm tập quyền để client tái tạo điều hướng sau khi tải lại trang.
	return success(res, {
		...user,
		custom: await formCustomValueService.get('user_profile', req.user.id),
		permissions: [...(req.user.permissions ?? [])],
		permission_scopes: Object.fromEntries(req.user.permissionScopes ?? []),
		// Trạng thái 2FA bắt buộc tính lại theo cấu hình hiện tại — bản lưu lúc
		// đăng nhập sẽ cũ nếu quản trị vừa bật/tắt "Bắt buộc 2FA cho quản trị".
		twofa_state: req.user.twoFactor?.state ?? null,
		twofa_deadline: req.user.twoFactor?.deadline ? req.user.twoFactor.deadline.toISOString() : null,
	});
});

// Chỉ lấy đúng các trường người dùng được tự sửa — không nhận role/khoa/trạng thái.
const updateMe = asyncHandler(async (req, res) => {
	let item = null;
	if (req.body.full_name !== undefined) {
		item = await userService.update(req.user.id, { full_name: req.body.full_name }, req.user.id);
		if (!item) return notFound(res);
	}
	const custom = await formCustomValueService.save(
		'user_profile',
		req.user.id,
		req.formCustom,
		req.user.id,
	);
	return success(res, { ...item, ...(custom ? { custom } : {}) }, 'Cập nhật thành công');
});

const searchMembers = asyncHandler(async (req, res) => {
	const { q = '', department_id, limit = 10 } = req.query;
	// Mở cho mọi tài khoản đăng nhập (chọn người khi thêm thành viên) — bắt buộc
	// có từ khóa + tối đa 20 kết quả, email chỉ trả bản đã che (userService
	// .searchForMember), không để gom danh bạ email nhân viên.
	// Tài khoản học viên (người ngoài viện) không có chức năng chọn thành viên —
	// chặn hẳn để không dò được danh bạ nhân viên (tên đăng nhập, email, mã NV).
	if (req.user.role_id && req.user.role_id === (await roleIdOf(ROLE.TRAINEE))) {
		return forbidden(res, 'Không đủ quyền thực hiện thao tác này');
	}
	if (!String(q).trim()) {
		return success(res, { data: [], pagination: { page: 1, limit: 0, total: 0 } });
	}
	const result = await userService.searchForMember({
		q: String(q),
		department_id,
		limit: Math.min(Math.max(Number(limit) || 10, 1), 20),
	});
	return success(res, result);
});

// Xuất Excel đúng tập đang lọc trên trang (mọi trang), cùng giới hạn khoa như getAll
// (kể cả bị giới hạn theo khoa mà chưa có khoa ⇒ file rỗng, không phải cả viện).
const exportExcel = asyncHandler(async (req, res) => {
	const limit = userDeptLimit(req.user);
	if (limit === false)
		return sendWorkbook(res, buildUserListWorkbook([]), 'danh-sach-nguoi-dung.xlsx');
	const { search, department_id, role_id } = req.body || {};
	const { data } = await userService.getAll(
		{
			search,
			department_id: limit ?? department_id,
			role_id,
			page: 1,
			limit: 0,
			meta: '0',
		},
		{ limitDepartment: limit || null },
	);

	const wb = buildUserListWorkbook(data);
	return sendWorkbook(res, wb, 'danh-sach-nguoi-dung.xlsx');
});

module.exports = {
	exportExcel,
	getAll,
	getById,
	createOne,
	updateOne,
	removeOne,
	resetPassword,
	getMe,
	updateMe,
	searchMembers,
};
