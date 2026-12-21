const permCache = require('../../permissions/permissionCache');
const { hasPermission } = require('../../permissions/authz');
const { isScoped, scopeRank, RESOURCE_SCOPES } = require('../../permissions/scopes');
const { ALL_PERMISSIONS } = require('../../permissions/catalog');
const { effectiveScope, withinDepartment } = require('../../permissions/actionScope');
const { httpError } = require('../../utils/httpError');

// Chốt chặn leo thang quyền — dùng chung cho quản lý vai trò và tài khoản.
// Nguyên tắc: một người KHÔNG có system:manage chỉ được tác động lên những gì
// "nhỏ hơn hoặc bằng" quyền của chính mình — cả về quyền lẫn PHẠM VI dữ liệu
// (vd có topics:read trong khoa thì không cấp được topics:read toàn viện).
// Không có lớp này thì:
//   - roles:manage tự gán system:manage cho vai trò của mình,
//   - users:create tạo tài khoản mang vai trò quản trị,
//   - users:update reset mật khẩu của quản trị viên rồi đăng nhập thay,
// tức là mọi quyền quản trị "một phần" đều nâng được thành superuser.
//
// Một "grant" = { key: "resource:action", scope: string | null }.

const SUPERUSER = 'system:manage';

const forbiddenError = (message) => httpError(403, message);

const isSuperuser = (actor) => !!actor?.permissions?.has(SUPERUSER);

const describe = ({ key, scope }) => (scope ? `${key}@${scope}` : key);

// actor có quyền `key` với phạm vi không hẹp hơn `scope`.
// Trần phạm vi = phạm vi HIỆU LỰC của actor cho action đó (effectiveScope: hẹp
// hơn trong lượt cấp của action và phạm vi xem mà policy runtime dùng), không
// chỉ lượt cấp của riêng action — nếu không, actor topics:read@department +
// topics:update@all cấp được vai trò [topics:update@all] (không có read) mà
// runtime coi là toàn viện, rộng hơn chính actor.
//
// Phạm vi của lượt cấp ĐÍCH mà NULL hoặc không hợp lệ trên resource có phạm vi
// (dòng cũ / sửa tay — seed không có) ⇒ coi là RỘNG NHẤT: lúc chạy, permissionCache
// bỏ qua scope rỗng và authz.scopeOf rơi về phạm vi rộng nhất của các lượt cấp
// cùng resource, tức là có thể thành 'all'. Trước đây scopeRank = -1 nên ai có
// quyền đó (dù chỉ trong khoa) cũng "giữ" được ⇒ nhân bản (cloneRole) / gán vai
// trò mang dòng đó là mở rộng phạm vi vượt chính mình.
// Phạm vi của ACTOR thì ngược lại: không hợp lệ (-1) là hẹp nhất (fail-closed).
const targetScopeRank = (resource, scope) => {
	const rank = scopeRank(resource, scope);
	return rank >= 0 ? rank : RESOURCE_SCOPES[resource].length - 1;
};

const holds = (actor, { key, scope }) => {
	const [resource, action] = key.split(':');
	if (!hasPermission(actor, resource, action)) return false;
	if (!isScoped(resource) || isSuperuser(actor)) return true;
	const own = effectiveScope(actor, resource, action);
	return scopeRank(resource, own) >= targetScopeRank(resource, scope);
};

const grantsOf = (perms) =>
	[...perms.keys].map((key) => ({ key, scope: perms.scopes.get(key) ?? null }));

const missingFrom = (actor, grants) => grants.filter((g) => !holds(actor, g));

const listOf = (grants) =>
	`${grants.slice(0, 5).map(describe).join(', ')}${grants.length > 5 ? '…' : ''}`;

// Vai trò chỉ được gán (cho tài khoản mới hoặc hiện có) khi toàn bộ quyền của
// nó nằm trong quyền của người gán. Vai trò superuser chỉ superuser gán được.
const assertCanAssignRole = async (actor, roleId) => {
	if (isSuperuser(actor) || !roleId) return;
	const perms = await permCache.load(roleId);
	if (perms.keys.has(SUPERUSER)) {
		throw forbiddenError('Chỉ quản trị hệ thống mới được gán vai trò toàn quyền');
	}
	const missing = missingFrom(actor, grantsOf(perms));
	if (missing.length) {
		throw forbiddenError(
			`Không thể gán vai trò có quyền cao hơn quyền của bạn (${listOf(missing)})`,
		);
	}
};

// Quyền "quản trị" (catalog đánh dấu critical: quản lý tài khoản, phân quyền,
// cấu hình hệ thống...) — cùng tập permissions/twoFactorPolicy dùng để bắt buộc 2FA.
const CRITICAL_KEYS = new Set(ALL_PERMISSIONS.filter((p) => p.critical).map((p) => p.key));
const holdsCritical = (perms) =>
	[...perms.keys].some((key) => key === SUPERUSER || CRITICAL_KEYS.has(key));

// actor có quyền RỘNG HƠN HẲN tập quyền `perms`: (đã biết actor giữ mọi lượt cấp
// của perms) và có ít nhất 1 lượt cấp — hoặc phạm vi — mà perms không có.
const strictlyBroader = (actor, perms) => {
	const asActor = { permissions: perms.keys, permissionScopes: perms.scopes };
	const scopes = actor.permissionScopes;
	return [...(actor.permissions ?? [])].some(
		(key) => !holds(asActor, { key, scope: scopes?.get(key) ?? null }),
	);
};

// Sửa / xóa / reset mật khẩu một tài khoản: phải cùng khoa (nếu actor bị giới
// hạn theo khoa) và tài khoản đích không được mang quyền cao hơn actor.
// `action` = thao tác đang làm ('update' cho sửa / reset mật khẩu, 'delete'):
// giới hạn khoa lấy theo lượt cấp users:<action>, KHÔNG theo users:read — vai trò
// users:read@all + users:update@department chỉ sửa được tài khoản trong khoa.
//
// `resetPassword`: đặt lại mật khẩu = đăng nhập được bằng tài khoản đích, dùng
// được tài sản riêng của người đó (ký số cá nhân, ghế hội đồng...). Với tài khoản
// mang quyền quản trị (critical), "ngang quyền" là không đủ — quản trị viên được
// ủy quyền không được chiếm tài khoản của quản trị viên cùng cấp (kể cả cùng vai
// trò): phải rộng hơn hẳn, hoặc là superuser.
const assertCanManageUser = async (
	actor,
	target,
	action = 'update',
	{ resetPassword = false } = {},
) => {
	if (isSuperuser(actor)) return;
	// Giới hạn theo khoa mà actor chưa có khoa ⇒ từ chối (NULL === NULL không phải "cùng khoa")
	if (!withinDepartment(actor, 'users', action, target.department_id)) {
		throw forbiddenError('Bạn không có quyền thao tác trên tài khoản ngoài khoa của mình');
	}
	try {
		await assertCanAssignRole(actor, target.role_id);
	} catch (err) {
		if (err.statusCode !== 403) throw err;
		throw forbiddenError('Không thể thao tác trên tài khoản có quyền cao hơn quyền của bạn');
	}
	if (!resetPassword || !target.role_id) return;
	const perms = await permCache.load(target.role_id);
	if (holdsCritical(perms) && !strictlyBroader(actor, perms)) {
		throw forbiddenError(
			'Đặt lại mật khẩu hoặc đổi email tài khoản có quyền quản trị cần quyền rộng hơn hẳn tài khoản đó (hoặc quản trị hệ thống)',
		);
	}
};

// Sửa thông tin / xóa / đổi quyền một vai trò.
const assertCanEditRole = async (actor, roleId) => {
	if (isSuperuser(actor)) return;
	if (actor?.role_id === roleId) {
		throw forbiddenError('Không được tự chỉnh sửa vai trò của chính mình');
	}
	const perms = await permCache.load(roleId);
	if (perms.keys.has(SUPERUSER)) {
		throw forbiddenError('Chỉ quản trị hệ thống mới được chỉnh sửa vai trò toàn quyền');
	}
	if (missingFrom(actor, grantsOf(perms)).length) {
		throw forbiddenError('Không thể chỉnh sửa vai trò có quyền cao hơn quyền của bạn');
	}
};

// Thay tập quyền của vai trò: mọi lượt cấp được THÊM, BỊ GỠ hoặc ĐỔI PHẠM VI
// đều phải nằm trong quyền actor đang có — không cấp được quyền (hay phạm vi)
// mình không có, cũng không gỡ được quyền nằm ngoài tầm kiểm soát của mình.
const assertCanChangeGrants = (actor, oldGrants, newGrants) => {
	if (isSuperuser(actor)) return;
	const same = (a, b) => a.key === b.key && (a.scope ?? null) === (b.scope ?? null);
	const changed = [
		...newGrants.filter((g) => !oldGrants.some((o) => same(o, g))),
		...oldGrants.filter((o) => !newGrants.some((g) => same(o, g))),
	];
	if (changed.some((g) => g.key === SUPERUSER)) {
		throw forbiddenError('Chỉ quản trị hệ thống mới được cấp hoặc gỡ quyền toàn quyền');
	}
	const missing = missingFrom(actor, changed);
	if (missing.length) {
		throw forbiddenError(`Không thể cấp hoặc gỡ quyền mà bạn không có: ${listOf(missing)}`);
	}
};

module.exports = {
	isSuperuser,
	assertCanAssignRole,
	assertCanManageUser,
	assertCanEditRole,
	assertCanChangeGrants,
};
