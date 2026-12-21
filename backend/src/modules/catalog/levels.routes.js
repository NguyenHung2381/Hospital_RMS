const router = require('express').Router();
const { createCrudController } = require('../../shared/crudController');
const { success } = require('../../utils/response');
const { asyncHandler } = require('../../utils/asyncHandler');
const { mountCrudRoutes } = require('./mountCrudRoutes');

// ─── Levels ───────────────────────────────────────────────────────────────────
const levelService = require('./levelService');
const lvlCtrl = createCrudController(levelService);

mountCrudRoutes(router, '/levels', lvlCtrl, {
	resource: 'catalog',
	// Lọc cấp độ theo đợt / loại đợt: dùng ở form đăng ký đề tài.
	// Loại đợt chưa cấu hình cấp độ nào ⇒ trả tất cả (fallback).
	list: asyncHandler(async (req, res, next) => {
		const { round_id, round_type_id } = req.query;
		if (!round_id && !round_type_id) return lvlCtrl.getAll(req, res, next);

		return success(res, await levelService.getForRound({ round_id, round_type_id }));
	}),
});

module.exports = router;
