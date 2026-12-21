const router = require('express').Router();
const { body } = require('express-validator');
const { createCrudController } = require('../../shared/crudController');
const { mountCrudRoutes } = require('./mountCrudRoutes');
const catService = require('./categoryService');

// Ký hiệu đứng đầu mã đề tài (<ký hiệu>_<năm>_<số>), mã phiếu duyệt 'PD' + mã đề tài chỉ 16 ký tự ⇒ tối đa 5
const abbr = (chain) =>
	chain
		.matches(/^[A-Z0-9]{1,5}$/)
		.withMessage('Ký hiệu viết tắt gồm 1–5 chữ in hoa không dấu hoặc số');

mountCrudRoutes(router, '/categories', createCrudController(catService), {
	resource: 'catalog',
	createRules: [abbr(body('abbr'))],
	updateRules: [abbr(body('abbr').optional())],
});

module.exports = router;
