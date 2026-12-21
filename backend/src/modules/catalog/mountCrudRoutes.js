const { authenticate, authorizePermission } = require('../../middlewares/auth');
const { validate } = require('../../middlewares/errorHandler');

// 5 route CRUD chuẩn của 1 danh mục (crudController): GET danh sách / GET :id chỉ cần đăng
// nhập; POST / PUT / DELETE đòi quyền <resource>:create|update|delete.
//   list: handler riêng cho GET danh sách (mặc định ctrl.getAll).
//   createRules / updateRules: luật express-validator; có truyền (kể cả []) ⇒ thêm
//     `validate` sau luật, không truyền ⇒ không kiểm tra body.
/**
 * @param {import('express').Router} router
 * @param {string} path
 * @param {any} ctrl
 * @param {{ resource: string, list?: any, createRules?: any, updateRules?: any }} opts
 */
const mountCrudRoutes = (
	router,
	path,
	ctrl,
	{ resource, list = ctrl.getAll, createRules, updateRules },
) => {
	const can = (action) => authorizePermission([resource, action]);
	const checked = (rules) => (rules ? [rules, validate] : []);
	router.get(path, authenticate, list);
	router.get(`${path}/:id`, authenticate, ctrl.getById);
	router.post(path, authenticate, can('create'), ...checked(createRules), ctrl.createOne);
	router.put(`${path}/:id`, authenticate, can('update'), ...checked(updateRules), ctrl.updateOne);
	router.delete(`${path}/:id`, authenticate, can('delete'), ctrl.removeOne);
};

module.exports = { mountCrudRoutes };
