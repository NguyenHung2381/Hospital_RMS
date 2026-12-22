const { createCrudService } = require('../../shared/crudService');
const { httpError } = require('../../utils/httpError');

// Hình thức hội thảo / hội nghị (seminars.event_type) — 2027-03-26_danh_muc_hinh_thuc_hoi_thao.sql.
// Đổi tên thoải mái; 2 mã này code dựa vào nên không xoá được:
//   training  tập huấn bệnh viện (seminars/hospitalTraining.js), cách tính tín chỉ CME
//   other     mặc định của cột, và khi nhập Excel gặp hình thức lạ
const SYSTEM_IDS = ['training', 'other'];

const base = createCrudService('seminar_event_types', 20, '', [
	{ table: 'seminars', column: 'event_type', label: 'hội thảo, hội nghị' },
]);

const remove = async (id, actorId) => {
	if (SYSTEM_IDS.includes(id))
		throw httpError(409, 'Hình thức này hệ thống đang dùng nên không xóa được, chỉ đổi tên được.');
	return base.remove(id, actorId);
};

/** { mã: tên } theo thứ tự hiển thị của danh mục */
const labels = async () => {
	const { data } = await base.getAll({ limit: 0 });
	return Object.fromEntries(data.map((t) => [t.id, t.name]));
};

module.exports = { ...base, remove, labels };
