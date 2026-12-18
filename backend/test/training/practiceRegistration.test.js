// Đăng ký thực hành GPHN (form 'practice_registration'): bản khai theo loại khóa, nội quy thực
// hành trong bản ghi xác nhận, form chọn theo loại khóa, Đơn đề nghị thực hành. Hàm thuần — không
// cần CSDL.
const test = require('node:test');
const assert = require('node:assert/strict');
const PizZip = require('pizzip');
const { buildSnapshot } = require('../../src/modules/public/publicRegistrationSnapshot');
const { buildRecord } = require('../../src/modules/training/registration/registrationConsent');
const {
	RULES_VERSION,
	SNAPSHOT_FIELDS,
} = require('../../src/modules/training/registration/registrationConstants');
const {
	PRACTICE_RULES_VERSION,
	PRACTICE_ONLY_FIELDS,
	CME_ONLY_FIELDS,
	fieldsForKind,
} = require('../../src/modules/training/registration/practiceRegistrationConstants');
const { getForm } = require('../../src/modules/forms/formRegistry');
const { resolve } = require('../../src/modules/forms/fieldRules');
const { formKeyOf } = require('../../src/modules/public/registrationFormKind');
const {
	renderApplication,
} = require('../../src/modules/training/registration/registrationDocumentService');

const DATA = {
	full_name: ' Trần Thị Bình ',
	dob: '1998-04-02',
	gender: 'female',
	birth_province: 'Nghệ An',
	national_id: '040198001234',
	national_id_issued_date: '2021-07-09',
	national_id_issued_place: 'Bộ Công an',
	permanent_address: 'Xóm 2, Nghi Lộc',
	phone: '0912345678',
	email: 'binh@example.com',
	qualification: 'Cử nhân điều dưỡng',
	graduated_school: 'Đại học Y khoa Vinh',
	graduated_date: '2025-06-30',
	degree_issued_date: '2025-07-15',
	practice_duration: '06 tháng',
	desired_start_date: '2027-01-05',
	vehicle_plate: '37a1 - 123.45',
	sending_unit: 'Trung tâm Y tế Nghi Lộc',
	// Trường của form ĐTLT — đợt GPHN không lưu
	degree_number: 'A123',
	degree_registry_number: 'S45',
	graduated_major: 'Điều dưỡng',
	workplace: 'TTYT',
};

test('mỗi trường bản khai thuộc 1 trong 2 loại hoặc dùng chung — không lệch danh sách', () => {
	for (const k of [...PRACTICE_ONLY_FIELDS, ...CME_ONLY_FIELDS])
		assert.ok(SNAPSHOT_FIELDS.includes(k), `${k} phải có trong SNAPSHOT_FIELDS`);
	assert.deepEqual(
		PRACTICE_ONLY_FIELDS.filter((k) => CME_ONLY_FIELDS.includes(k)),
		[],
	);
	assert.ok(!fieldsForKind(SNAPSHOT_FIELDS, 'gphn').includes('degree_number'));
	assert.ok(!fieldsForKind(SNAPSHOT_FIELDS, 'cme').includes('vehicle_plate'));
});

test('bản khai GPHN: giữ trường thực hành, bỏ trường ĐTLT, tự lấy năm tốt nghiệp, chuẩn hóa biển số', () => {
	const s = buildSnapshot(DATA, { internal: false, courseKind: 'gphn' });
	assert.equal(s.full_name, 'Trần Thị Bình');
	assert.equal(s.birth_province, 'Nghệ An');
	assert.equal(s.graduated_date, '2025-06-30');
	assert.equal(s.degree_issued_date, '2025-07-15');
	assert.equal(s.graduated_year, 2025);
	assert.equal(s.practice_duration, '06 tháng');
	assert.equal(s.desired_start_date, '2027-01-05');
	assert.equal(s.vehicle_plate, '37A1 - 123.45');
	assert.equal(s.sending_unit, 'Trung tâm Y tế Nghi Lộc');
	for (const k of ['degree_number', 'degree_registry_number', 'graduated_major', 'workplace'])
		assert.equal(s[k], undefined, `${k} không thuộc form GPHN`);
});

test('bản khai GPHN: thời gian ngoài danh sách bị bỏ; năm tốt nghiệp đã khai thì giữ', () => {
	const s = buildSnapshot(
		{ ...DATA, practice_duration: '7 tháng', graduated_year: 2024 },
		{ internal: false, courseKind: 'gphn' },
	);
	assert.equal(s.practice_duration, undefined);
	assert.equal(s.graduated_year, 2024);
});

test('bản khai ĐTLT không lưu trường thực hành (mặc định cme như trước)', () => {
	const s = buildSnapshot(DATA, { internal: false });
	for (const k of PRACTICE_ONLY_FIELDS) assert.equal(s[k], undefined, k);
	assert.equal(s.degree_number, 'A123');
	assert.equal(s.workplace, 'TTYT');
});

test('bản ghi xác nhận: đợt GPHN ghi nội quy thực hành; ĐTLT giữ nguyên hình dạng cũ', () => {
	const base = {
		registrationCode: 'ABCD2345',
		enrollmentId: 'DK202612180001',
		source: 'external',
		fullName: 'Trần Thị Bình',
		signatureName: 'Trần Thị Bình',
		signedAt: new Date('2026-12-18T03:00:00Z'),
	};
	const g = buildRecord({ ...base, courseKind: 'gphn' }).record;
	assert.equal(g.course_kind, 'gphn');
	assert.equal(g.rules_version, PRACTICE_RULES_VERSION);
	assert.match(String(g.commitments[0]), /Nội quy thực hành/);
	const c = buildRecord(base).record;
	assert.equal(c.course_kind, undefined);
	assert.equal(c.rules_version, RULES_VERSION);
	assert.match(String(c.commitments[0]), /Nội quy lớp học/);
});

test('form theo loại khóa: GPHN dùng practice_registration, không đòi số hiệu văn bằng', () => {
	assert.equal(formKeyOf('gphn'), 'practice_registration');
	assert.equal(formKeyOf('cme'), 'course_registration');
	assert.equal(formKeyOf(undefined), 'course_registration');
	const form = getForm('practice_registration');
	assert.ok(form, 'đã khai báo form practice_registration');
	const r = resolve(form, null, 'public');
	assert.equal(r.fields.degree_number, undefined);
	for (const k of ['birth_province', 'graduated_date', 'degree_issued_date', 'practice_duration'])
		assert.equal(r.fields[k]?.required, true, `${k} bắt buộc`);
	assert.equal(r.fields.vehicle_plate?.required, false);
	assert.equal(r.fields.full_name?.required, true);
});

const text = (buffer) =>
	new PizZip(buffer)
		.file('word/document.xml')
		.asText()
		.replace(/<[^>]+>/g, '');

test('Đơn đề nghị thực hành: điền từ bản khai, tự tính ngày kết thúc, mã thực hành chưa có in dòng chấm', async () => {
	const snapshot = buildSnapshot(DATA, { internal: false, courseKind: 'gphn' });
	const doc = await renderApplication({
		source: 'external',
		course_kind: 'gphn',
		created_at: null,
		snapshot,
		course_name: 'Đợt thực hành tháng 1/2027',
	});
	assert.equal(doc.filename, 'Don-de-nghi-thuc-hanh-Tran-Thi-Binh.docx');
	const t = text(doc.buffer);
	assert.match(t, /Trần Thị Bình/);
	assert.match(t, /040198001234/);
	assert.match(t, /Cử nhân điều dưỡng/);
	assert.match(t, /06 tháng kể từ ngày 05\/01\/2027 đến hết ngày 04\/07\/2027/);
	assert.doesNotMatch(t, /[{}]/);
});

test('Đơn đề nghị thực hành: mã / thời gian theo hồ sơ ghi danh khi đã có', async () => {
	const doc = await renderApplication({
		source: 'external',
		course_kind: 'gphn',
		created_at: null,
		snapshot: buildSnapshot(DATA, { internal: false, courseKind: 'gphn' }),
		course_name: 'Đợt thực hành',
		practice_code: '736.ĐD',
		total_duration: '01 tháng',
		start_date: '2027-02-01',
		end_date: '2027-02-28',
	});
	const t = text(doc.buffer);
	assert.match(t, /736\.ĐD/);
	assert.match(t, /01 tháng kể từ ngày 01\/02\/2027 đến hết ngày 28\/02\/2027/);
});
