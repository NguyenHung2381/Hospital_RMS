/**
 * customFormCrud.js — 5 handler CRUD cho thực thể đào tạo có trường tùy chỉnh (Cấu hình
 * form, formCustomValueService): đọc thì gắn `custom`, ghi thì lưu req.formCustom (đã qua
 * formConfigGuard ở route). Giống shared/crudController nhưng thêm bước trường tùy chỉnh.
 * Kiểm tra quyền / validate vẫn nằm ở route và service như trước.
 *
 * service.create(data, actorId, opts) / update(id, data, actorId, opts) nhận opts.onWrite
 *   (tx, id) và gọi nó trong transaction ghi bản ghi chính.
 * opts.scoped: truyền req.user cho service.getAll / getById (lọc theo phạm vi, che trường
 *   nhạy cảm), và `actor: req.user` trong opts của service.create / update để bản ghi trả
 *   về che / hiện trường nhạy cảm giống getById (service không dùng thì bỏ qua).
 *   opts.removeCustom: xóa giá trị trường tùy chỉnh khi xóa bản ghi.
 */
const { success, created, notFound } = require('../../utils/response');
const formCustomValueService = require('../forms/formCustomValueService');
const { asyncHandler } = require('../../utils/asyncHandler');

const createCustomFormCrud = (entity, service, { scoped = false, removeCustom = false } = {}) => {
	const getAll = asyncHandler(async (req, res) => {
		const result = scoped
			? await service.getAll(req.query, req.user)
			: await service.getAll(req.query);
		return success(res, await formCustomValueService.attachResult(entity, result));
	});

	const getById = asyncHandler(async (req, res) => {
		const item = scoped
			? await service.getById(req.params.id, req.user)
			: await service.getById(req.params.id);
		if (!item) return notFound(res);
		item.custom = await formCustomValueService.get(entity, item.id);
		return success(res, item);
	});

	// Lưu trường tùy chỉnh trong CÙNG transaction với câu ghi bản ghi chính (service gọi
	// opts.onWrite(tx, id) sau câu INSERT / UPDATE): bước này lỗi thì rollback cả bản ghi,
	// không còn cảnh "báo tạo thất bại mà hồ sơ đã có" hay trường chính mới + trường tùy
	// chỉnh cũ. Service chỉ gọi onWrite khi bản ghi tồn tại (UPDATE trúng dòng).
	const writeOpts = (req, box) => ({
		...(scoped ? { actor: req.user } : {}),
		onWrite: async (tx, id) => {
			box.custom = await formCustomValueService.save(entity, id, req.formCustom, req.user.id, tx);
		},
	});

	const createOne = asyncHandler(async (req, res) => {
		const box = { custom: null };
		const item = await service.create(req.body, req.user.id, writeOpts(req, box));
		return created(res, box.custom ? { ...item, custom: box.custom } : item);
	});

	const updateOne = asyncHandler(async (req, res) => {
		const box = { custom: null };
		const item = await service.update(req.params.id, req.body, req.user.id, writeOpts(req, box));
		if (!item) return notFound(res);
		return success(res, box.custom ? { ...item, custom: box.custom } : item, 'Cập nhật thành công');
	});

	const removeOne = asyncHandler(async (req, res) => {
		await service.remove(req.params.id, req.user.id);
		if (removeCustom) await formCustomValueService.remove(entity, req.params.id);
		return success(res, null, 'Xóa thành công');
	});

	return { getAll, getById, createOne, updateOne, removeOne };
};

module.exports = { createCustomFormCrud };
