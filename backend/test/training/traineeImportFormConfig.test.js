// Hồi quy H090: nhập học viên từ Excel ghi qua traineeService.update / create phải kiểm theo
// Cấu hình form 'trainee' như PUT /trainees/:id (formConfigGuard, mode update) — dòng có ô vi
// phạm ràng buộc admin đặt bị từ chối (vào `failed`), không ghi; xem trước báo trước.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

install(async () => []);
const formConfigService = require('../../src/modules/forms/formConfigService');
const traineeService = require('../../src/modules/training/trainees/traineeService');

// Cấu hình form đã giải: admin đặt CCCD đúng 12 chữ số, ghi chú tối đa 10 ký tự.
const resolved = {
	fields: {
		full_name: {
			key: 'full_name',
			label: 'Họ và tên',
			type: 'text',
			visible: true,
			required: true,
		},
		national_id: {
			key: 'national_id',
			label: 'Số CCCD/CMND',
			type: 'text',
			visible: true,
			rules: { pattern: '\\d{12}', patternMessage: 'CCCD phải đủ 12 chữ số' },
		},
		notes: {
			key: 'notes',
			label: 'Ghi chú',
			type: 'textarea',
			visible: true,
			rules: { maxLength: 10 },
		},
	},
	custom: [],
};
let configFails = false;
formConfigService.getResolved = async (key, variant) => {
	assert.equal(key, 'trainee');
	assert.equal(variant, 'admin');
	if (configFails) throw new Error('chưa migrate');
	return resolved;
};
const writes = [];
traineeService.update = async (id, fields) => {
	writes.push({ op: 'update', id, fields });
};
traineeService.create = async (fields) => {
	writes.push({ op: 'create', fields });
	return { id: `HV_NEW_${writes.length}` };
};
const { writeTrainees } = require('../../src/modules/training/trainees/traineeImportService');

const row = (n, extra) => ({ row: n, full_name: `HV ${n}`, warnings: [], ...extra });

test.beforeEach(() => {
	writes.length = 0;
	configFails = false;
});

test('H090: dòng cập nhật vi phạm cấu hình form bị từ chối, không gọi traineeService.update', async () => {
	const out = await writeTrainees(
		[
			row(2, { trainee_id: 'HV1', notes: 'ghi chú quá dài so với cấu hình' }),
			row(3, { trainee_id: 'HV2', national_id: '12345' }),
			row(4, { trainee_id: 'HV3', notes: 'ok' }),
		],
		'U1',
	);
	assert.deepEqual(
		writes.map((w) => w.id),
		['HV3'],
	);
	assert.equal(out.updated, 1);
	assert.deepEqual(
		out.failed.map((f) => f.row),
		[2, 3],
	);
	assert.match(out.failed[0].reason, /Ghi chú tối đa 10 ký tự/);
	assert.match(out.failed[1].reason, /CCCD phải đủ 12 chữ số/);
});

test('H090: dòng thêm mới cũng kiểm; ô trống không bị bắt buộc (như sửa từng phần)', async () => {
	const out = await writeTrainees(
		[row(2, { national_id: 'abc' }), row(3, { national_id: '012345678901' }), row(4, {})],
		'U1',
	);
	assert.equal(out.inserted, 2);
	assert.deepEqual(
		out.failed.map((f) => f.row),
		[2],
	);
});

test('H090 đối chứng: lỗi đọc cấu hình form không chặn nhập (như formConfigGuard)', async () => {
	configFails = true;
	const out = await writeTrainees([row(2, { trainee_id: 'HV1', notes: 'rất rất rất dài' })], 'U1');
	assert.equal(out.updated, 1);
	assert.deepEqual(out.failed, []);
});

test('H090: xem trước (người có quyền xem CCCD) báo trước dòng không đạt cấu hình form', async () => {
	const ExcelJS = require('exceljs');
	const { importExcel } = require('../../src/modules/training/trainees/traineeImportService');
	const wb = new ExcelJS.Workbook();
	const ws = wb.addWorksheet('S');
	ws.addRow(['Họ và tên', 'CCCD']);
	ws.addRow(['Học Viên A', '12345']);
	ws.addRow(['Học Viên B', '012345678901']);
	const buffer = Buffer.from(await wb.xlsx.writeBuffer());
	const out = await importExcel({ buffer, dry_run: true, sensitive: true }, 'U1');
	assert.match(out.rows[0].warnings.join(' '), /Không đạt cấu hình form học viên.*12 chữ số/);
	assert.deepEqual(out.rows[1].warnings, []);
	assert.equal(writes.length, 0);
});
