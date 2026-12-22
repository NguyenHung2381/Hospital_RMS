// Danh mục hình thức hội thảo (seminar_event_types): chặn xoá mã hệ thống / mã đang dùng, và nhập
// Excel danh sách nhận hình thức theo danh mục hiện có (tên mới thêm, tên đã đổi, mã đã xoá).
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const TYPES = [
	{ id: 'A1B2C3', name: 'Tọa đàm, giao ban' },
	{ id: 'training', name: 'Đào tạo nội bộ' },
	{ id: 'other', name: 'Khác' },
];
let used = 0;
const log = install(async (text) => {
	if (/COUNT\(\*\) FROM seminars WHERE event_type/.test(text)) return [{ c0: used }];
	if (/FROM seminar_event_types/.test(text)) return TYPES;
	return [];
});
require('../../src/config/db').queryAll = async () => [TYPES, [{ total: TYPES.length }]];
require('../../src/modules/events/eventService').broadcast = () => {};
const eventTypes = require('../../src/modules/catalog/seminarEventTypeService');
const listExcel = require('../../src/modules/seminars/seminarListExcelService');

const deletes = () => log.filter((l) => /DELETE FROM seminar_event_types/.test(l.text)).length;

test('không xoá được mã hệ thống và hình thức đang có hội thảo', async () => {
	await assert.rejects(eventTypes.remove('training', 'U1'), { statusCode: 409 });
	await assert.rejects(eventTypes.remove('other', 'U1'), { statusCode: 409 });
	used = 3;
	await assert.rejects(eventTypes.remove('A1B2C3', 'U1'), /3 hội thảo, hội nghị/);
	assert.equal(deletes(), 0);
	used = 0;
	await eventTypes.remove('A1B2C3', 'U1');
	assert.equal(deletes(), 1);
});

test('nhập Excel: hình thức lấy theo danh mục, không trả mã đã xoá', async () => {
	const wb = await listExcel.templateWorkbook();
	const ws = wb.worksheets[0];
	const cases = [
		['Tọa đàm, giao ban', 'A1B2C3'],
		['Đào tạo nội bộ', 'training'],
		['Lớp tập huấn', 'training'], // đoán theo từ khoá
		['Hội thảo quốc tế', 'other'], // intl_seminar không còn trong danh mục
	];
	cases.forEach(([type], i) => {
		ws.getRow(7 + i).getCell('title').value = `Sự kiện ${i}`;
		ws.getRow(7 + i).getCell('event_type').value = type;
	});
	const buffer = Buffer.from(await wb.xlsx.writeBuffer());
	const { rows } = await listExcel.importExcel({ buffer, dry_run: true }, 'U1');
	assert.deepEqual(
		rows.map((r) => r.event_type),
		cases.map(([, id]) => id),
	);
});
