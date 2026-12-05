// Giấy chứng nhận theo mẫu Phụ lục II Thông tư 32/2023/TT-BYT — khóa học và ghi nhận độc lập.
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderPhuLuc2, titleOf, _test: pdf } = require('../../src/modules/cme/phuLuc2Pdf');
const { fileNameOf } = require('../../src/modules/cme/phuLuc2Export');
const coursePrint = require('../../src/modules/training/courses/certificatePrintService')._test;
const recordCert = require('../../src/modules/cme/cmeRecordCertificateService')._test;

const FACILITY = {
	name: 'Bệnh viện A',
	place: 'Nghệ An',
	signerTitle: 'THỦ TRƯỞNG ĐƠN VỊ',
	signerName: 'Nguyễn Văn B',
};

test('Ông / Bà theo giới tính, không rõ ⇒ Ông/Bà', () => {
	assert.equal(titleOf('male'), 'Ông');
	assert.equal(titleOf('female'), 'Bà');
	assert.equal(titleOf('Nữ'), 'Bà');
	assert.equal(titleOf(null), 'Ông/Bà');
});

test('ngày ghi dạng "ngày dd tháng mm năm yyyy" theo giờ VN', () => {
	assert.equal(pdf.longDate('2026-11-10'), 'ngày 10 tháng 11 năm 2026');
	// Cột DATE driver trả 00:00 UTC ⇒ vẫn đúng ngày
	assert.equal(pdf.longDate(new Date(Date.UTC(2026, 0, 2))), 'ngày 02 tháng 01 năm 2026');
	assert.equal(pdf.longDate(null), 'ngày .... tháng .... năm ......');
});

test('dựng được PDF 1 trang A4 dọc, có tiếng Việt', async () => {
	const buf = await renderPhuLuc2({
		facility: 'Bệnh viện Hữu nghị Đa khoa Nghệ An',
		cert_no: 'CC20260001',
		gender: 'female',
		full_name: 'Nguyễn Thị Mẫu',
		dob: '1990-03-05',
		organization: 'Khoa Hồi sức',
		form: 'Khóa đào tạo, bồi dưỡng ngắn hạn "Cấp cứu"',
		content: 'Hồi sinh tim phổi',
		responsible: 'Bệnh viện Hữu nghị Đa khoa Nghệ An',
		from_date: '2026-11-02',
		to_date: '2026-11-06',
		lessons: 40,
		credits: 40,
		place: 'Nghệ An',
		issue_date: '2026-11-10',
		signer_title: 'Thủ trưởng đơn vị',
		signer_name: '',
	});
	assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
	const { PDFDocument } = require('pdf-lib');
	const doc = await PDFDocument.load(buf);
	assert.equal(doc.getPageCount(), 1);
	const { width, height } = doc.getPage(0).getSize();
	assert.ok(height > width, 'A4 dọc');
});

test('tên file trong ZIP: số giấy + họ tên không dấu', () => {
	assert.equal(
		fileNameOf({ cert_no: 'CC20260001', full_name: 'Đặng Thị Ánh' }),
		'CC20260001-Dang-Thi-Anh.pdf',
	);
});

test('khóa học: chỉ in giấy còn hiệu lực của khóa ĐTLT / CTCV có giờ tín chỉ', () => {
	const ok = { status: 'active', training_type_id: 'TRNTP-DTLT', credits: 8 };
	assert.equal(coursePrint.blockReason(ok), null);
	assert.match(coursePrint.blockReason({ ...ok, status: 'revoked' }), /thu hồi/);
	assert.match(coursePrint.blockReason({ ...ok, training_type_id: 'TRNTP-GPHN' }), /không phải/);
	assert.match(coursePrint.blockReason({ ...ok, credits: null }), /tiết hoặc giờ tín chỉ/);
});

test('khóa học: dữ liệu giấy lấy số tiết / giờ tín chỉ của chương trình', () => {
	const c = coursePrint.toPhuLuc2(
		{
			cert_no: 'CC20260007',
			full_name: 'A',
			course_name: 'Khóa X',
			program_name: 'Chương trình Y',
			program_department: 'Khoa Z',
			lessons: '8',
			credits: '8.00',
			from_date: '2026-01-01',
			to_date: '2026-01-02',
			issue_date: '2026-01-05',
		},
		FACILITY,
	);
	assert.equal(c.form, 'Khóa đào tạo, bồi dưỡng ngắn hạn "Khóa X"');
	assert.equal(c.content, 'Chương trình Y');
	assert.equal(c.responsible, 'Bệnh viện A — Khoa Z');
	assert.equal(c.lessons, 8);
	assert.equal(c.credits, 8);
	assert.equal(c.signer_name, 'Nguyễn Văn B');
});

test('ghi nhận độc lập: chỉ dòng nhập tay, đã duyệt, có tín chỉ; giấy cũ thu hồi thì cấp được giấy mới', () => {
	const ok = { approval_status: 'approved', source_type: null, credits: 12 };
	assert.doesNotThrow(() => recordCert.assertPrintable(ok));
	assert.throws(() => recordCert.assertPrintable(null), { statusCode: 404 });
	assert.throws(() => recordCert.assertPrintable({ ...ok, source_type: 'course_trainee' }), {
		statusCode: 409,
	});
	assert.throws(() => recordCert.assertPrintable({ ...ok, approval_status: 'pending' }), {
		statusCode: 409,
	});
	assert.throws(() => recordCert.assertPrintable({ ...ok, credits: 0 }), { statusCode: 409 });
	assert.doesNotThrow(() =>
		recordCert.assertPrintable({ ...ok, cert_no: 'GCN20260001', cert_revoked_at: new Date() }),
	);
});

test('ghi nhận độc lập: số tiết chỉ in khi danh mục tính theo tiết', () => {
	assert.equal(recordCert.lessonsOf({ unit_label: 'tiết', quantity: 24 }), 24);
	assert.equal(recordCert.lessonsOf({ unit_label: 'buổi', quantity: 2 }), null);
	const c = recordCert.toPhuLuc2(
		{
			cert_no: 'GCN20260001',
			full_name: 'B',
			department_name: 'Khoa Nội',
			category_name: 'Đào tạo ở nước ngoài',
			title: 'Advanced cardiac life support',
			organizer: 'American Heart Association',
			activity_date: '2026-05-01',
			end_date: null,
			credits: '16',
			unit_label: 'giờ',
		},
		FACILITY,
	);
	assert.equal(c.organization, 'Khoa Nội - Bệnh viện A');
	assert.equal(c.responsible, 'American Heart Association');
	assert.equal(c.to_date, '2026-05-01');
	assert.equal(c.lessons, null);
});
