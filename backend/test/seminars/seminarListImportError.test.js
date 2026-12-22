// H120: nhập danh sách hội thảo/hội nghị từ Excel — dòng lưu lỗi do CSDL thì danh sách `failures`
// trả câu thân thiện, không lộ tên ràng buộc / cột / bảng PostgreSQL; lỗi nghiệp vụ giữ nguyên.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

install(async (text) => (/SELECT title, event_year FROM seminars/.test(text) ? [] : []));
require('../../src/modules/catalog/seminarEventTypeService').labels = async () => ({
	other: 'Khác',
});
const seminarService = require('../../src/modules/seminars/seminarService');
const { httpError } = require('../../src/utils/httpError');
const svc = require('../../src/modules/seminars/seminarListExcelService');

// File mẫu có sẵn 1 dòng ví dụ hợp lệ — đổi tên (bỏ hậu tố "(ví dụ)" bị bỏ qua) rồi dùng làm file nhập
const buffer = async () => {
	const wb = await svc.templateWorkbook();
	wb.worksheets[0].getRow(7).getCell('title').value = 'Hội nghị khoa học thường niên';
	return Buffer.from(await wb.xlsx.writeBuffer());
};

test('lỗi CSDL khi lưu ⇒ failures thân thiện, không lộ ràng buộc / cột', async () => {
	seminarService.insertSeminar = async () => {
		throw Object.assign(
			new Error('duplicate key value violates unique constraint "uq_seminars_code"'),
			{ code: '23505', severity: 'ERROR', constraint: 'uq_seminars_code' },
		);
	};
	const out = await svc.importExcel({ buffer: await buffer(), dry_run: false }, 'U1');
	assert.equal(out.inserted, 0);
	assert.equal(out.failures.length, 1);
	assert.doesNotMatch(out.failures[0], /uq_seminars_code|duplicate key|violates/);
	assert.match(out.failures[0], /^Dòng \d+ \(.+\): Dữ liệu bị trùng với bản ghi đã có$/);
});

test('lỗi nghiệp vụ (httpError 4xx) ⇒ giữ nguyên thông báo; lỗi lạ ⇒ câu chung', async () => {
	seminarService.insertSeminar = async () => {
		throw httpError(400, 'Ngày kết thúc phải sau ngày bắt đầu');
	};
	let out = await svc.importExcel({ buffer: await buffer(), dry_run: false }, 'U1');
	assert.match(out.failures[0], /Ngày kết thúc phải sau ngày bắt đầu$/);

	seminarService.insertSeminar = async () => {
		throw new TypeError("Cannot read properties of undefined (reading 'id')");
	};
	out = await svc.importExcel({ buffer: await buffer(), dry_run: false }, 'U1');
	assert.doesNotMatch(out.failures[0], /Cannot read|undefined/);
	assert.match(out.failures[0], /Lỗi hệ thống/);
});
