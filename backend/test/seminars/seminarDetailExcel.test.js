// Xuất Excel một hội nghị (seminarDetailExcelService): sheet "Người tham dự" lấy ngày sinh
// theo dòng; dòng không ghi ngày sinh (nội viện) thì lấy theo tài khoản cán bộ.
const test = require('node:test');
const assert = require('node:assert/strict');

const seminarService = require('../../src/modules/seminars/seminarService');
const SEMINAR = {
	id: 'HT1',
	title: 'Hội nghị thử',
	scope: 'external',
	grants_cme: false,
	participants: [
		{
			full_name: 'Có ngày sinh',
			dob: new Date('1990-05-06T00:00:00Z'),
			user_dob: new Date('1970-01-01T00:00:00Z'),
		},
		{
			full_name: 'Lấy theo tài khoản',
			dob: null,
			dob_text: null,
			user_dob: new Date('1980-03-04T00:00:00Z'),
		},
		{
			full_name: 'Chỉ ghi năm',
			dob: null,
			dob_text: '1985',
			user_dob: new Date('1985-07-08T00:00:00Z'),
		},
		{ full_name: 'Không có gì', dob: null, dob_text: null, user_dob: null },
	],
};
seminarService.getById = async () => SEMINAR;
require('../../src/modules/catalog/seminarEventTypeService').labels = async () => ({});
const { exportWorkbook } = require('../../src/modules/seminars/seminarDetailExcelService');

test('sheet Người tham dự: ngày sinh theo dòng, trống thì lấy theo tài khoản cán bộ', async () => {
	const { wb } = await exportWorkbook('HT1', ['participants']);
	const ws = wb.getWorksheet('Người tham dự');
	let nameCol = 0;
	let dobCol = 0;
	const got = {};
	ws.eachRow((row) => {
		const vals = row.values;
		// Bỏ các dòng tiêu đề / phụ đề phía trên, tới dòng tên cột
		if (!dobCol) {
			if (vals.indexOf('Ngày sinh') > 0) {
				nameCol = vals.indexOf('Họ và tên');
				dobCol = vals.indexOf('Ngày sinh');
			}
			return;
		}
		got[vals[nameCol]] = String(row.getCell(dobCol).value ?? '');
	});
	assert.deepEqual(got, {
		'Có ngày sinh': '06/05/1990',
		'Lấy theo tài khoản': '04/03/1980',
		'Chỉ ghi năm': '1985',
		'Không có gì': '',
	});
});
