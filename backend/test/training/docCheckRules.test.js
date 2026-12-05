// Luật nhận diện loại giấy tờ hồ sơ đăng ký khóa ĐTLT (docCheck/docCheckRules.js) — file thuần,
// chữ đầu vào giả lập kết quả OCR (đã có lỗi dấu / sai vài ký tự như OCR thật).
const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../../src/modules/training/registration/docCheck/docCheckRules');

const ID = { full_name: 'Nguyễn Văn An', national_id: '001099012345' };

const CCCD_FRONT = `CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM Độc lập - Tự do - Hạnh phúc
CĂN CƯỚC CÔNG DÂN Citizen Identity Card Số / No.: 001099012345
Họ và tên / Full name: NGUYỄN VĂN AN Ngày sinh / Date of birth: 01/01/1999
Giới tính / Sex: Nam Quốc tịch / Nationality: Việt Nam Quê quán / Place of origin: Hà Nội
Nơi thường trú / Place of residence: Số 1 phố Huế, Hà Nội Có giá trị đến: 01/01/2039`;
const CCCD_BACK = `Đặc điểm nhân dạng / Personal identification: Nốt ruồi cách 2cm trên mép phải
Ngày, tháng, năm: 15/08/2021 CỤC TRƯỞNG CỤC CẢNH SÁT QUẢN LÝ HÀNH CHÍNH VỀ TRẬT TỰ XÃ HỘI
Ngón trỏ trái Ngón trỏ phải IDVNM0990123451001099012345<<1 9901014M3901014VNM<<<<<<<<<<<6
NGUYEN<<VAN<AN<<<<<<<<<<<<<<<<`;
const DECISION = `ỦY BAN NHÂN DÂN TỈNH BẮC NINH CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM
QUYẾT ĐỊNH Về việc cử viên chức đi học GIÁM ĐỐC BỆNH VIỆN Căn cứ Luật Viên chức;
Theo đề nghị của Trưởng phòng Tổ chức cán bộ, QUYẾT ĐỊNH: Điều 1. Cử bà Nguyễn Văn An,
số căn cước công dân 001099012345 tham gia khóa học. Điều 2. Thủ trưởng các đơn vị chịu
trách nhiệm thi hành quyết định này. Nơi nhận: như Điều 2.`;

test('normalize: bỏ dấu, viết hoa, giữ < của MRZ', () => {
	assert.equal(rules.normalize('Căn cước công dân — Đặc điểm'), 'CAN CUOC CONG DAN DAC DIEM');
	assert.equal(rules.normalize('IDVNM«««'), 'IDVNM<<<');
});

test('fuzzyHas: chịu được OCR đọc sai vài ký tự', () => {
	const t = rules.normalize('CHUNG CHL HANH NGHÈ kham benh');
	assert.ok(rules.fuzzyHas(t, t.split(' '), rules.normalize('chứng chỉ hành nghề')));
	assert.ok(!rules.fuzzyHas(t, t.split(' '), rules.normalize('giấy phép lái xe')));
});

test('parseCccdQr: lấy số CCCD 12 số + họ tên; chuỗi khác ⇒ null', () => {
	assert.deepEqual(
		rules.parseCccdQr('001099012345|123456789|Nguyễn Văn An|01011999|Nam|Hà Nội|15082021'),
		{ id: '001099012345', name: 'Nguyễn Văn An' },
	);
	assert.equal(rules.parseCccdQr('https://example.com/verify?id=1'), null);
	assert.equal(rules.parseCccdQr('abc|def'), null);
});

test('CCCD đủ 2 mặt, đúng họ tên ⇒ ok, không cảnh báo', () => {
	const r = rules.evaluate({
		kind: 'national_id',
		pages: [{ text: CCCD_FRONT }, { text: CCCD_BACK }],
		identity: ID,
	});
	assert.equal(r.verdict, 'ok');
	assert.deepEqual(r.warnings, []);
	assert.equal(r.signals.mrz, true);
	assert.equal(r.signals.id_found, true);
});

test('CCCD chỉ có mặt trước ⇒ cảnh báo thiếu mặt sau', () => {
	const r = rules.evaluate({ kind: 'national_id', pages: [{ text: CCCD_FRONT }], identity: ID });
	assert.equal(r.verdict, 'ok');
	assert.deepEqual(r.warnings, ['cccd_missing_back']);
});

test('CCCD chỉ có mặt sau ⇒ cảnh báo thiếu mặt trước', () => {
	const r = rules.evaluate({ kind: 'national_id', pages: [{ text: CCCD_BACK }], identity: ID });
	assert.equal(r.verdict, 'ok');
	assert.ok(r.warnings.includes('cccd_missing_front'));
});

test('QR CCCD số khác số đã khai ⇒ id_mismatch', () => {
	const r = rules.evaluate({
		kind: 'national_id',
		pages: [{ text: '', qr: ['079199000111||Trần Thị B|02021990|Nữ|TP HCM|01012022'] }],
		identity: ID,
	});
	assert.equal(r.verdict, 'ok');
	assert.equal(r.signals.id_match, false);
	assert.ok(r.warnings.includes('id_mismatch'));
});

test('Nộp quyết định vào ô CCCD ⇒ mismatch, đoán là quyết định (dù có nhắc số CCCD)', () => {
	const r = rules.evaluate({ kind: 'national_id', pages: [{ text: DECISION }], identity: ID });
	assert.equal(r.verdict, 'mismatch');
	assert.equal(r.detected_kind, 'decision');
});

test('Quyết định đúng ô ⇒ ok', () => {
	const r = rules.evaluate({ kind: 'decision', pages: [{ text: DECISION }], identity: ID });
	assert.equal(r.verdict, 'ok');
	assert.equal(r.detected_kind, 'decision');
});

test('Đọc được chữ mà không có dấu hiệu loại nào ⇒ mismatch, không đoán được loại', () => {
	const text =
		'Thực đơn tuần này gồm cơm gà, phở bò, bún chả, canh chua và nhiều món tráng miệng khác cho mọi người cùng thưởng thức';
	const r = rules.evaluate({ kind: 'license', pages: [{ text }], identity: ID });
	assert.equal(r.verdict, 'mismatch');
	assert.equal(r.detected_kind, null);
});

test('OCR rác / ảnh mờ ⇒ unclear (không kết luận sai)', () => {
	const r = rules.evaluate({ kind: 'degree', pages: [{ text: '~~ ;; 1 l| ,. ' }], identity: ID });
	assert.equal(r.verdict, 'unclear');
	assert.deepEqual(r.warnings, []);
});

test('Bằng tốt nghiệp không có họ tên người đăng ký ⇒ name_not_found; số hiệu khớp ⇒ cộng điểm', () => {
	const text = `CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM HIỆU TRƯỞNG TRƯỜNG ĐẠI HỌC Y HÀ NỘI cấp
BẰNG TỐT NGHIỆP ĐẠI HỌC cho Ông Trần Văn Bình ngành Y khoa Xếp loại tốt nghiệp Khá
Hình thức đào tạo Chính quy Số hiệu: A123456 Số vào sổ cấp bằng: 2015/YK-0012`;
	const r = rules.evaluate({
		kind: 'degree',
		pages: [{ text }],
		identity: { ...ID, degree_number: 'A 123456' },
	});
	assert.equal(r.verdict, 'ok');
	assert.equal(r.signals.degree_number_found, true);
	assert.deepEqual(r.warnings, ['name_not_found']);
});

test('needsFullText: đúng loại từ phần đầu trang nhưng chưa thấy họ tên ⇒ phải đọc cả trang', () => {
	// Bằng khổ ngang: phần đầu trang chỉ có tiêu đề, họ tên ở giữa trang
	const header = rules.evaluate({
		kind: 'degree',
		pages: [
			{
				text: `CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM Độc lập Tự do Hạnh phúc
HIỆU TRƯỞNG TRƯỜNG ĐẠI HỌC Y KHOA VINH cấp BẰNG CỬ NHÂN ĐIỀU DƯỠNG`,
			},
		],
		identity: ID,
		method: 'ocr_header',
	});
	assert.equal(header.verdict, 'ok');
	assert.equal(header.signals.name_found, false);
	assert.equal(rules.needsFullText('degree', header.signals), true);
	assert.equal(rules.needsFullText('license', { name_found: false }), true);
	// Đã thấy họ tên / không có họ tên để so / loại không đối chiếu họ tên ⇒ dừng được
	assert.equal(rules.needsFullText('degree', { name_found: true }), false);
	assert.equal(rules.needsFullText('degree', { name_found: null }), false);
	assert.equal(rules.needsFullText('decision', { name_found: false }), false);
	assert.equal(rules.needsFullText('proposal_approved', { name_found: false }), false);
});

test('Trang trắng ⇒ cảnh báo blank', () => {
	const r = rules.evaluate({ kind: 'license', pages: [{ text: '', blank: true }], identity: ID });
	assert.equal(r.verdict, 'unclear');
	assert.deepEqual(r.warnings, ['blank']);
});

test('Không lưu chữ đọc được: signals chỉ có cờ / điểm', () => {
	const r = rules.evaluate({ kind: 'national_id', pages: [{ text: CCCD_FRONT }], identity: ID });
	const json = JSON.stringify(r);
	assert.ok(!json.includes('001099012345'), 'không chứa số CCCD');
	assert.ok(!/NGUYEN VAN AN/i.test(json), 'không chứa họ tên');
});

// ─── Lỗi tìm ra khi chạy trên hồ sơ thật (2026-12-05) ──────────────────────────
// Chữ OCR dưới đây phỏng theo kết quả Tesseract trên bản scan thật (đã thay dữ liệu cá nhân).

test('isReadable: đếm âm tiết tiếng Việt, chữ rác toàn chữ cái không tính', () => {
	const words = (s) => rules.normalize(s).split(' ');
	assert.equal(
		rules.isReadable(
			words(
				'Căn cứ Luật Khám bệnh, chữa bệnh ngày 09 tháng 01 năm 2023; Xét đề nghị của Trưởng phòng',
			),
		),
		true,
	);
	// ảnh giấy phép bị nén ngang (~80 dpi): Tesseract ra hàng trăm "từ" vô nghĩa
	const junk =
		'X78EITXZE2 NAETXEE TSXX<IKEIKIE VN <-C»r»<z ENC2^ NHCAI XIKI TXKZIEIEA XVAI SUU NXKAIEEXERAS AKE EZG2 NXM CKS NEXXRLR GVFSXSME TSXIK KIEX ZNXK EKXEKEXSL XIXXEXEN EHAN NZEEXNEI XLNH LCIHHI KINX TXK<IJEESE';
	assert.equal(rules.isReadable(words(junk)), false);
	const r = rules.evaluate({ kind: 'license', pages: [{ text: junk }], identity: ID });
	assert.equal(r.verdict, 'unclear', 'không đọc được thì không kết luận nộp nhầm');
});

test('Đơn đăng ký học nộp vào ô Bằng tốt nghiệp ⇒ mismatch, nhận ra là đơn', () => {
	const form = `CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM Độc lập - Tự do - Hạnh phúc
ĐƠN ĐĂNG KÝ HỌC KHÓA ĐÀO TẠO Y TẾ LIÊN TỤC Kính gửi: Khoa/Phòng/TT Hồi sức tích cực
Họ và tên (Chữ in hoa): NGUYEN VAN AN Dân tộc: Kinh Ngày sinh: 01/01/1999 Số CCCD: 001099012345
Điện thoại (NR, CQ, Di động): 0912000000 Email: an@example.com Trường tốt nghiệp: Đại học Vinh Năm TN: 2021
Chuyên ngành tốt nghiệp: (ghi bằng tốt nghiệp có trình độ cao nhất) VD: Cao đẳng điều dưỡng, Bác sỹ đa khoa
Cơ quan đang công tác: Bệnh viện Thâm niên công tác: 2 năm Khóa đào tạo đăng ký học: Chăm sóc bệnh nhân thở máy
Sau khi tìm hiểu kỹ nội dung, điều kiện của khóa học tôi tự nguyện xin đăng ký. Nếu được xét vào học tôi xin cam kết:
Người làm đơn (Ký tên, ghi rõ họ tên)`;
	const r = rules.evaluate({ kind: 'degree', pages: [{ text: form }], identity: ID });
	assert.equal(r.verdict, 'mismatch');
	assert.equal(r.detected_kind, 'application_signed');
	// không phải ô nộp nào ⇒ không xếp hàng kiểm theo loại này
	assert.ok(!rules.CHECKABLE_KINDS.includes('application_signed'));
});

test('CCCD bản sao công chứng (ảnh nhỏ, OCR đọc < thành X/S) ⇒ vẫn nhận ra MRZ, đúng loại', () => {
	const text = `=E E, SN CƯUỜC CÒỒNG DẤN == KGO4OZON1O41O4S37 FvCt7v CXAOC THI4MH1 225
NMZO1O1O4Z57ZO4OZO1DO3OS57<<4< 1OZZ2MPZC@O1OZ1VNMSXC<XXXXXXX<S<S<Z
SAO Y ĐÚNG VỚI BẢN CHÍNH NGÀY 15-07-2025 CÔNG CHỨNG VIÊN`;
	const r = rules.evaluate({ kind: 'national_id', pages: [{ text }], identity: ID });
	assert.equal(r.signals.mrz, true);
	assert.equal(r.verdict, 'ok');
	// chữ khác (VNM giữa câu) không bị coi là MRZ
	assert.equal(
		rules.evaluate({ kind: 'national_id', pages: [{ text: 'VNM XKSC XXXX quốc tịch' }] }).signals
			.mrz,
		false,
	);
});

test('Mặt sau CCCD: họ tên trong MRZ (NGUYEN<<VAN<AN) tính là thấy họ tên', () => {
	const r = rules.evaluate({ kind: 'national_id', pages: [{ text: CCCD_BACK }], identity: ID });
	assert.equal(r.signals.name_found, true);
	assert.ok(!r.warnings.includes('name_not_found'));
});

test('Giấy phép: OCR không đọc được dòng họ tên nhưng số CCCD khớp ⇒ không báo name_not_found', () => {
	const text = `UBND TỈNH HÀ TĨNH SỞ Y TẾ CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM Độc lập - Tự do - Hạnh phúc
GIẤY PHÉP HÀNH NGHỀ KHÁM BỆNH, CHỮA BỆNH GIÁM ĐỐC SỞ Y TẾ Căn cứ Luật Khám bệnh, chữa bệnh
ngày 09 tháng 01 năm 2023; CẤP GIẤY PHÉP HÀNH NGHỀ KHÁM BỆNH, CHỮA BỆNH Họ và tên: BỘ Y TẾ ...
Căn cước công dân: 001099012345 Chức danh chuyên môn: Bác sỹ Phạm vi hành nghề: Y khoa`;
	const r = rules.evaluate({ kind: 'license', pages: [{ text }], identity: ID });
	assert.equal(r.verdict, 'ok');
	assert.equal(r.signals.name_found, false);
	assert.equal(r.signals.id_found, true);
	assert.deepEqual(r.warnings, []);
	assert.equal(rules.needsFullText('license', r.signals), false);
});
