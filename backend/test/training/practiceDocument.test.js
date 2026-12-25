const test = require('node:test');
const assert = require('node:assert/strict');
const PizZip = require('pizzip');
const { DOMParser } = require('@xmldom/xmldom');
const {
	TEMPLATES,
	loopTags,
	buildFields,
	render,
	templateTags,
	missingOf,
	BLANK,
} = require('../../src/modules/training/courses/practiceDocumentService');
const { convertXml, slug } = require('../../scripts/convert-mergefield-template');
const { coverageGaps } = require('../../src/modules/training/courses/rotationPlanner');
const { mergeDocx } = require('../../src/utils/docxMerge');

// Hồ sơ giả — đủ mọi trường
const REC = {
	enrollment: {
		practice_code: '999.BS',
		program_code: 'GPHN_BS_1',
		program_name: 'Thực hành giấy phép hành nghề Bác sĩ y khoa',
		vehicle_plate: '37K2-683.50',
		professional_field: 'Bác sĩ y khoa',
		practice_form: 'Khám bệnh, chữa bệnh y khoa',
		total_duration: '12 tháng',
		start_date: new Date('2025-06-16T00:00:00Z'),
		end_date: new Date('2026-06-15T00:00:00Z'),
		practice_location: null,
		sending_unit: 'BV X',
	},
	trainee: {
		full_name: 'Học Viên Thử',
		gender: 'female',
		dob: new Date('1999-08-15T00:00:00Z'),
		birth_province: 'Nghệ An',
		national_id: '040199000001',
		national_id_issued_date: new Date('2024-11-12T00:00:00Z'),
		national_id_issued_place: 'Bộ Công an',
		permanent_address: 'Xóm 1, xã A',
		phone: '0900000000',
		qualification: 'Bác sĩ đa khoa',
		graduated_year: 2023,
	},
	rotations: [
		{
			id: 'R1',
			seq: 10,
			round_title: 'Vòng HSCC',
			department_name: 'Khoa Cấp Cứu',
			start_date: new Date('2025-06-16T00:00:00Z'),
			end_date: new Date('2025-09-15T00:00:00Z'),
			duration_text: '03 tháng',
			mentor_name: 'Người Hướng Dẫn A',
			mentor_salutation: 'ông',
			mentor_dob: new Date('1987-06-10T00:00:00Z'),
			mentor_qualification: 'Bác sĩ chuyên khoa II',
			mentor_license_no: '000001/NA-CCHN',
			mentor_license_date: new Date('2015-04-27T00:00:00Z'),
			mentor_scope: 'Khám chữa bệnh Hồi sức cấp cứu',
			result: 'pass',
		},
		{
			id: 'R2',
			seq: 20,
			round_title: 'Vòng Nội',
			department_name: 'Khoa Nội Tim Mạch 2',
			start_date: new Date('2025-09-16T00:00:00Z'),
			end_date: new Date('2025-10-15T00:00:00Z'),
			duration_text: null,
			mentor_name: 'Người Hướng Dẫn B',
			result: 'pending',
		},
	],
};

const docText = (buf) =>
	new PizZip(buf)
		.file('word/document.xml')
		.asText()
		.replace(/<[^>]+>/g, '');

for (const type of Object.keys(TEMPLATES)) {
	test(`mẫu ${type}: mọi biến trong mẫu đều có dữ liệu`, () => {
		const fields = buildFields(REC, TEMPLATES[type].perRotation ? REC.rotations[0] : null);
		const unknown = templateTags(type).filter((t) => fields[t] === undefined);
		assert.deepEqual(unknown, [], `biến chưa có nguồn dữ liệu: ${unknown.join(', ')}`);
	});

	test(`mẫu ${type}: sinh .docx không còn {biến} sót, có giá trị của hồ sơ`, () => {
		const fields = buildFields(REC, TEMPLATES[type].perRotation ? REC.rotations[0] : null);
		const text = docText(render(type, fields));
		assert.doesNotMatch(text, /\{[a-z0-9_]+\}/);
		assert.match(text, /Học Viên Thử/);
		// Mẫu có mã thực hành in "999.BS"; Quyết định / Giấy giới thiệu in số "999";
		// giấy xác nhận / giấy gửi xe không in mã
		const tags = templateTags(type);
		if (tags.includes('ma_thuc_hanh')) assert.match(text, /999\.BS/);
		else if (tags.includes('so_ma_thuc_hanh') || tags.some((t) => /_1$/.test(t)))
			assert.match(text, /999/);
		if (tags.includes('cmtcccd')) assert.match(text, /040199000001/);
	});

	test(`mẫu ${type}: document.xml sinh ra là XML hợp lệ (Word mở được)`, () => {
		const fields = buildFields(REC, TEMPLATES[type].perRotation ? REC.rotations[0] : null);
		const xml = new PizZip(render(type, fields)).file('word/document.xml').asText();
		new DOMParser({ onError: (level, msg) => assert.fail(msg) }).parseFromString(xml, 'text/xml');
	});
}

test('chuyển mẫu trộn thư: trường trong textbox không cắt mất run bọc textbox', () => {
	const field = (name) =>
		'<w:r><w:fldChar w:fldCharType="begin"/></w:r>' +
		`<w:r><w:instrText> MERGEFIELD ${name} </w:instrText></w:r>` +
		'<w:r><w:fldChar w:fldCharType="separate"/></w:r>' +
		`<w:r><w:t>«${name}»</w:t></w:r>` +
		'<w:r><w:fldChar w:fldCharType="end"/></w:r>';
	const xml = `<w:p><w:r><w:rPr><w:noProof/></w:rPr><w:drawing><w:txbxContent><w:p>${field('Mã')}</w:p></w:txbxContent></w:drawing></w:r></w:p>`;
	assert.equal(
		convertXml(xml).xml,
		'<w:p><w:r><w:rPr><w:noProof/></w:rPr><w:drawing><w:txbxContent><w:p>' +
			'<w:r><w:t xml:space="preserve">{ma}</w:t></w:r>' +
			'</w:p></w:txbxContent></w:drawing></w:r></w:p>',
	);
});

test('phiếu nhận xét: vòng được chọn là *_1; tên khoa bỏ chữ "Khoa"; ông/bà theo giới tính', () => {
	const f = buildFields(REC, REC.rotations[1]);
	assert.equal(f.khoa_thuc_hanh_1, 'Nội Tim Mạch 2');
	assert.equal(f.nguoi_huong_dan_1, 'Người Hướng Dẫn B');
	assert.equal(f.tong_thoi_gian_khoa_1, '01 tháng'); // chưa ghi thời lượng ⇒ tính từ ngày
	assert.equal(f.gioi_tinh, 'bà');
	assert.equal(f.ngay_sinh, '15/08/1999');
	assert.equal(f.dia_diem_thuc_hanh, 'Tại các khoa: Cấp Cứu, Nội Tim Mạch 2');
	const text = docText(render('phieu-nhan-xet', f));
	assert.match(text, /khoa Nội Tim Mạch 2/);
	assert.ok(text.includes(BLANK), 'ô thiếu dữ liệu (CCHN của NHD B) in thành dòng chấm');
});

test('phiếu nhận xét: số trước mã thực hành theo vòng; lượt học lại giữ số của vòng trượt', () => {
	const [r1, r2] = REC.rotations;
	const rec = {
		...REC,
		rotations: [r1, { ...r2, id: 'F', result: 'fail' }, r2, { ...r2, id: 'R3' }],
	};
	const text = (r) => docText(render('phieu-nhan-xet', buildFields(rec, r)));
	assert.deepEqual(
		rec.rotations.map((r) => /(\d)\.999\.BS/.exec(text(r))?.[1]),
		['1', '2', '2', '3'],
	);
});

test('chuyển mẫu trộn thư: fldSimple và trường phức thành 1 run {biến}', () => {
	assert.equal(slug('Nơi_sinh__Tỉnh'), 'noi_sinh_tinh');
	assert.equal(slug('PVHĐCM_của_NHD_TH_1'), 'pvhdcm_cua_nhd_th_1');
	const xml =
		'<w:p><w:r><w:t>Họ tên: </w:t></w:r>' +
		'<w:r><w:rPr><w:b/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r>' +
		'<w:r><w:instrText xml:space="preserve"> MERGEFIELD "Họ_và_tên" </w:instrText></w:r>' +
		'<w:r><w:fldChar w:fldCharType="separate"/></w:r>' +
		'<w:r><w:rPr><w:i/></w:rPr><w:t>«Họ_và_tên»</w:t></w:r>' +
		'<w:r><w:fldChar w:fldCharType="end"/></w:r>' +
		'<w:fldSimple w:instr=" MERGEFIELD &quot;Mã_thực_hành&quot; "><w:r><w:t>«Mã_thực_hành»</w:t></w:r></w:fldSimple></w:p>';
	const { xml: out, tags } = convertXml(xml);
	assert.deepEqual([...tags].sort(), ['ho_va_ten', 'ma_thuc_hanh']);
	assert.equal(
		out,
		'<w:p><w:r><w:t>Họ tên: </w:t></w:r>' +
			'<w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve">{ho_va_ten}</w:t></w:r>' +
			'<w:r><w:t xml:space="preserve">{ma_thuc_hanh}</w:t></w:r></w:p>',
	);
});

test('quyết định phân công NHD: bảng lặp 1 dòng / vòng (bỏ vòng không đạt), số + nhóm theo mã thực hành', () => {
	const rec = {
		...REC,
		rotations: [
			...REC.rotations,
			{ id: 'R3', seq: 30, department_name: 'Khoa Nhi', result: 'fail' },
		],
	};
	const f = buildFields(rec);
	assert.equal(f.so_ma_thuc_hanh, '999');
	assert.equal(f.nhom_ma_ngoac, ' (BS)');
	assert.deepEqual([f.qd_ngay, f.qd_thang, f.qd_nam], ['16', '06', '2025']);
	assert.equal(f.nhd.length, 2);
	assert.deepEqual(f.nhd[0], {
		stt: '1',
		nhd_ho_ten: 'Người Hướng Dẫn A',
		nhd_tdcm: 'Bác sĩ chuyên khoa II',
		nhd_so_cchn: '000001/NA-CCHN',
		nhd_pvhn: 'Khám chữa bệnh Hồi sức cấp cứu',
		nhd_khoa: 'Cấp Cứu',
		nhd_tu_ngay: '16/06/2025',
		nhd_den_ngay: '15/09/2025',
	});
	assert.deepEqual(Object.keys(loopTags('quyet-dinh')), ['nhd']);
	const text = docText(render('quyet-dinh', f));
	assert.match(text, /Số: 999\/QĐ-BV/);
	assert.match(text, /THỰC HÀNH \(BS\)/);
	assert.match(text, /1Người Hướng Dẫn A.*16\/06\/2025-15\/09\/2025/);
	assert.match(text, /2Người Hướng Dẫn B/);
	assert.doesNotMatch(text, /Khoa Nhi|Nhi16/);
	// NHD B chưa có CCHN ⇒ ô in dòng chấm
	assert.ok(text.includes(BLANK));
});

test('giấy giới thiệu chuyển khoa: kính gửi khoa của vòng, thời gian của vòng', () => {
	const f = buildFields(REC, REC.rotations[1]);
	assert.equal(f.noi_den_1, 'Khoa Nội Tim Mạch 2');
	assert.equal(
		buildFields(REC, { ...REC.rotations[1], department_name: 'Cấp cứu' }).noi_den_1,
		'Khoa Cấp cứu',
	);
	assert.equal(
		buildFields(REC, { ...REC.rotations[1], department_name: 'Trung tâm Đột quỵ' }).noi_den_1,
		'Trung tâm Đột quỵ',
	);
	const text = docText(render('giay-gioi-thieu', f));
	assert.match(text, /Kính gửi: Khoa Nội Tim Mạch 2 - Bệnh viện HNĐK Nghệ An/);
	assert.match(text, /01 tháng kể từ ngày 16\/09\/2025 đến hết ngày 15\/10\/2025/);
	// Ngày ký lùi 2 ngày, rơi Chủ nhật ⇒ thứ Sáu: thứ Ba 16/09 ⇒ thứ Sáu 12/09
	assert.match(text, /Nghệ An, ngày 12 tháng 09 năm 2025/);
});

test('giấy giới thiệu chuyển khoa: ngày ký lùi 2 ngày, rơi thứ Bảy / Chủ nhật thì về thứ Sáu', () => {
	const sign = (start) => {
		const f = buildFields(REC, { ...REC.rotations[1], start_date: start });
		return [f.gtk_ngay, f.gtk_thang, f.gtk_nam].join('/');
	};
	assert.equal(sign(new Date('2025-06-16T00:00:00Z')), '13/06/2025'); // thứ Hai ⇒ thứ Sáu
	assert.equal(sign(new Date('2025-06-19T00:00:00Z')), '17/06/2025'); // thứ Năm ⇒ thứ Ba
	assert.equal(sign(new Date('2025-06-21T00:00:00Z')), '19/06/2025'); // thứ Bảy ⇒ thứ Năm
	assert.equal(sign(new Date('2027-01-31T00:00:00Z')), '29/01/2027'); // Chủ nhật ⇒ thứ Sáu
	assert.equal(sign(new Date('2026-01-05T00:00:00Z')), '02/01/2026'); // qua năm
	assert.equal(sign(null), '//'); // chưa xếp ngày ⇒ ô trống (in dòng chấm)
});

test('giấy giới thiệu: ghép các khoa đã chọn thành 1 file Word, mỗi khoa 1 trang', () => {
	const docs = REC.rotations.map((r) => render('giay-gioi-thieu', buildFields(REC, r)));
	const xml = new PizZip(mergeDocx([...docs, docs[0]])).file('word/document.xml').asText();
	new DOMParser({ onError: (level, msg) => assert.fail(msg) }).parseFromString(xml, 'text/xml');
	const text = xml.replace(/<[^>]+>/g, '');
	assert.equal(text.match(/GIẤY GIỚI THIỆU/g)?.length, 3);
	assert.ok(text.indexOf('Khoa Cấp Cứu') < text.indexOf('Khoa Nội Tim Mạch 2'));
	// Mỗi bản kết thúc bằng ngắt section (sang trang); chỉ 1 sectPr của thân ở cuối
	assert.equal(xml.match(/<\/w:sectPr><\/w:pPr><\/w:p>/g)?.length, 3);
	assert.match(xml, /<\/w:sectPr><\/w:body>/);
	const ids = [...xml.matchAll(/<wp:docPr\b[^>]*?\bid="(\d+)"/g)].map((m) => m[1]);
	assert.equal(new Set(ids).size, ids.length, 'id hình vẽ không được trùng');
});

test('giấy xác nhận (Bác sĩ): mỗi vòng 1 đoạn khoa + lĩnh vực + NHD, bỏ vòng không đạt', () => {
	const rec = {
		...REC,
		rotations: [
			...REC.rotations,
			{ id: 'R3', seq: 30, department_name: 'Khoa Nhi', result: 'fail' },
		],
	};
	const f = buildFields(rec);
	assert.equal(f.vong.length, 2);
	assert.equal(f.vong[0].vong_khoa, 'Khoa Cấp Cứu');
	assert.equal(f.vong[0].vong_linh_vuc, 'về Hồi sức cấp cứu');
	assert.equal(f.vong[1].vong_linh_vuc, 'lĩnh vực Nội khoa');
	assert.equal(f.vong[1].vong_thoi_gian, '01 tháng'); // chưa ghi thời lượng ⇒ tính từ ngày
	const text = docText(render('xac-nhan-bs', f));
	assert.match(
		text,
		/- Khoa Cấp Cứu: Thực hành chuyên môn khám bệnh, chữa bệnh về Hồi sức cấp cứu do ông Người Hướng Dẫn A, văn bằng chuyên môn Bác sĩ chuyên khoa II, CCHN số 000001\/NA-CCHN, cấp ngày 27\/04\/2015/,
	);
	assert.match(text, /- Khoa Nội Tim Mạch 2: .*lĩnh vực Nội khoa do .*Người Hướng Dẫn B/);
	assert.match(
		text,
		/1\. Thời gian thực hành: 12 tháng, từ ngày 16\/06\/2025 đến hết ngày 15\/06\/2026/,
	);
	assert.match(text, /nội dung Khám bệnh, chữa bệnh y khoa\./);
	assert.match(text, /Trong quá trình thực hành, bà Học Viên Thử có đạo đức tốt/);
	assert.doesNotMatch(text, /Khoa Nhi/);
});

test('giấy xác nhận (ĐD, HS, KTV): HSCC riêng, vòng khác gộp theo nghề; NHD nhiều ngày nhất', () => {
	const rot = (id, dept, start, end, mentor) => ({
		id,
		department_name: dept,
		start_date: new Date(`${start}T00:00:00Z`),
		end_date: new Date(`${end}T00:00:00Z`),
		mentor_name: mentor,
		mentor_salutation: 'bà',
		mentor_license_no: `${id}/NA-CCHN`,
		result: 'pass',
	});
	const rec = {
		...REC,
		enrollment: {
			...REC.enrollment,
			program_code: 'GPHN_KTVXN_1',
			program_name: 'Thực hành giấy phép hành nghề kỹ thuật y (xét nghiệm y học)',
			total_duration: '06 tháng',
			start_date: new Date('2026-05-20T00:00:00Z'),
			end_date: new Date('2026-11-19T00:00:00Z'),
		},
		rotations: [
			rot('R1', 'Khoa Huyết học', '2026-05-20', '2026-07-19', 'NHD Huyết học'),
			rot('R2', 'Khoa Hóa sinh', '2026-07-20', '2026-10-19', 'NHD Hóa sinh'),
			rot('R3', 'Khoa Cấp cứu', '2026-10-20', '2026-11-19', 'NHD Cấp cứu'),
		],
	};
	const f = buildFields(rec);
	assert.equal(f.ds_khoa, 'Khoa Huyết học, Khoa Hóa sinh, Khoa Cấp cứu');
	assert.equal(f.nhd_chinh, 'bà NHD Hóa sinh'); // 3 tháng > 2 tháng; không tính vòng HSCC
	assert.equal(f.chuc_danh, 'Kỹ thuật y');
	assert.equal(f.pham_vi_hanh_nghe, 'Kỹ thuật y (xét nghiệm y học)');
	assert.deepEqual(f.nhom, [
		{
			nhom_noi_dung: 'Xét nghiệm y học',
			nhom_thoi_gian: '05 tháng',
			nhom_tu_ngay: '20/05/2026',
			nhom_den_ngay: '19/10/2026',
		},
		{
			nhom_noi_dung: 'Hồi sức cấp cứu',
			nhom_thoi_gian: '01 tháng',
			nhom_tu_ngay: '20/10/2026',
			nhom_den_ngay: '19/11/2026',
		},
	]);
	// NHD chính của hồ sơ được ưu tiên
	const withMain = buildFields({
		...rec,
		enrollment: { ...rec.enrollment, main_mentor_name: 'NHD Chính', main_mentor_gender: 'male' },
	});
	assert.equal(withMain.nhd_chinh, 'ông NHD Chính');
	const text = docText(render('xac-nhan', f));
	assert.match(
		text,
		/Đã thực hành tại: Khoa Huyết học, Khoa Hóa sinh, Khoa Cấp cứu do bà NHD Hóa sinh/,
	);
	assert.match(
		text,
		/về Xét nghiệm y học: 05 tháng, từ ngày 20\/05\/2026 đến hết ngày 19\/10\/2026\./,
	);
	assert.match(text, /về Hồi sức cấp cứu: 01 tháng, từ ngày 20\/10\/2026/);
	assert.match(
		text,
		/chức danh chuyên môn Kỹ thuật y, phạm vi hành nghề Kỹ thuật y \(xét nghiệm y học\)\./,
	);
});

test('giấy giới thiệu gửi xe: bảng 1 dòng học viên + biển số, thời gian thực hành', () => {
	const f = buildFields(REC);
	const text = docText(render('gui-xe', f));
	assert.match(
		text,
		/1Học Viên ThửBác sĩ đa khoaThực hành giấy phép hành nghề Bác sĩ y khoaXe máy BS: 37K2-683\.500900000000/,
	);
	assert.match(text, /Thời gian: 12 tháng, từ ngày 16\/06\/2025 đến ngày 15\/06\/2026\./);
	assert.match(text, /Nghệ An, ngày \d{2} tháng \d{2} {1,2}năm \d{4}/); // Báo đúng ô thiếu: chưa có biển số xe
	const noPlate = { ...REC, enrollment: { ...REC.enrollment, vehicle_plate: null } };
	assert.deepEqual(missingOf('gui-xe', buildFields(noPlate)), ['hv_bien_so']);
});

test('giấy xác nhận: NHD chưa có giới tính ⇒ chỉ in tên; thời gian nhóm làm tròn nửa tháng', () => {
	const rec = {
		...REC,
		enrollment: {
			...REC.enrollment,
			program_code: 'GPHN_DTH_1',
			program_name: 'Thực hành giấy phép hành nghề Điều dưỡng',
		},
		rotations: [
			{
				...REC.rotations[0],
				start_date: new Date('2026-09-07T00:00:00Z'),
				end_date: new Date('2026-10-06T00:00:00Z'),
			},
			{
				id: 'R2',
				department_name: 'Khoa Bỏng',
				start_date: new Date('2026-10-07T00:00:00Z'),
				end_date: new Date('2027-03-05T00:00:00Z'),
				mentor_name: 'NHD Không Rõ',
				result: 'pass',
			},
		],
	};
	const f = buildFields(rec);
	assert.equal(f.nhd_chinh, 'NHD Không Rõ');
	assert.deepEqual(
		f.nhom.map((g) => `${g.nhom_noi_dung}: ${g.nhom_thoi_gian}`),
		['Hồi sức cấp cứu: 01 tháng', 'Điều dưỡng: 05 tháng'],
	);
	assert.match(docText(render('xac-nhan', f)), /Khoa Bỏng do NHD Không Rõ, văn bằng/);
	assert.match(docText(render('xac-nhan-bs', f)), /Khoa Bỏng: .* do NHD Không Rõ, văn bằng/);
});

test('ô còn thiếu của giấy xác nhận: gom khoa theo ô; vòng chưa có NHD chỉ báo NHD', () => {
	const dates = { start_date: REC.rotations[0].start_date, end_date: REC.rotations[0].end_date };
	const rec = {
		...REC,
		rotations: [
			{ id: 'A', department_name: 'Khoa Mắt', result: 'pending', ...dates },
			{ id: 'B', department_name: 'Khoa Da Liễu', result: 'pending', ...dates },
			{ id: 'C', department_name: 'Khoa Bỏng', mentor_name: 'NHD C', result: 'pending', ...dates },
		],
	};
	const miss = missingOf('xac-nhan-bs', buildFields(rec)).filter((m) => m.includes(': '));
	assert.deepEqual(miss, [
		'người hướng dẫn: Mắt, Da Liễu',
		'văn bằng của NHD: Bỏng',
		'số CCHN của NHD: Bỏng',
		'ngày cấp CCHN của NHD: Bỏng',
		'phạm vi hoạt động của NHD: Bỏng',
	]);
});

test('giấy xác nhận: "1.5 tuần" của sổ in "1,5 tuần"; báo khoảng thời gian chưa có vòng', () => {
	const r = (seq, s, e, duration_text) => ({
		id: `R${seq}`,
		seq,
		department_name: 'Khoa Da Liễu',
		start_date: new Date(`${s}T00:00:00Z`),
		end_date: new Date(`${e}T00:00:00Z`),
		duration_text,
		result: 'pending',
	});
	// Hồ sơ 344.BS trên dev: 12 tháng nhưng các vòng mới tới 29/03/2026, hở Tết 16/12–07/02
	const rotations = [
		r(10, '2025-09-15', '2025-12-15', '03 tháng'),
		r(20, '2026-02-08', '2026-03-08', '01 tháng'),
		r(30, '2026-03-09', '2026-03-18', '1.5 tuần'),
		r(40, '2026-03-19', '2026-03-29', '1.5 tuần'),
	];
	const e = {
		start_date: new Date('2025-09-15T00:00:00Z'),
		end_date: new Date('2026-09-15T00:00:00Z'),
	};
	assert.deepEqual(coverageGaps(e, rotations), [
		['2025-12-16', '2026-02-07'],
		['2026-03-30', '2026-09-15'],
	]);
	assert.deepEqual(coverageGaps(e, [r(1, '2025-09-15', '2026-09-15', '12 tháng')]), []);
	const f = buildFields({ ...REC, enrollment: { ...REC.enrollment, ...e }, rotations });
	assert.deepEqual(
		f.vong.map((v) => v.vong_thoi_gian),
		['03 tháng', '01 tháng', '1,5 tuần', '1,5 tuần'],
	);
});

test('giấy xác nhận ĐD: HSCC chen giữa ⇒ tách đợt Điều dưỡng trước / sau theo thứ tự thời gian', () => {
	const r = (seq, dept, round_title, s, e) => ({
		id: `R${seq}`,
		seq,
		department_name: dept,
		round_title,
		start_date: new Date(`${s}T00:00:00Z`),
		end_date: new Date(`${e}T00:00:00Z`),
		result: 'pending',
	});
	// Hồ sơ 558.DTH trên dev
	const rotations = [
		r(10, 'Khoa Nhi - Sơ sinh', 'Nhi - Sơ sinh', '2026-05-25', '2026-06-24'),
		r(20, 'Khoa Cấp Cứu', 'Hồi sức cấp cứu', '2026-06-25', '2026-07-25'),
		r(30, 'Khoa Phụ Sản', 'Phụ Sản', '2026-07-26', '2026-08-25'),
		r(40, 'Khoa Nội Tiêu Hóa', 'Nội khoa', '2026-08-26', '2026-10-09'),
		r(50, 'Khoa Ngoại Tổng Hợp 2', 'Ngoại khoa', '2026-10-10', '2026-11-25'),
	];
	const f = buildFields({
		...REC,
		enrollment: {
			...REC.enrollment,
			program_code: 'GPHN_DTH_1',
			program_name: 'Thực hành giấy phép hành nghề Điều dưỡng',
		},
		rotations,
	});
	assert.deepEqual(
		f.nhom.map((g) => [g.nhom_noi_dung, g.nhom_thoi_gian, g.nhom_tu_ngay, g.nhom_den_ngay]),
		[
			['Điều dưỡng', '01 tháng', '25/05/2026', '24/06/2026'],
			['Hồi sức cấp cứu', '01 tháng', '25/06/2026', '25/07/2026'],
			['Điều dưỡng', '04 tháng', '26/07/2026', '25/11/2026'],
		],
	);
});

test('giấy giới thiệu: ngày ký lùi 2 ngày, rơi T7 / CN hoặc ngày nghỉ lễ thì lùi tiếp', () => {
	const { holidayCalendar } = require('../../src/utils/classDates');
	const rec = (start, holidays) => ({
		...REC,
		holidays,
		rotations: [{ ...REC.rotations[0], start_date: start, result: 'pending' }],
	});
	const signed = (r) => {
		const f = buildFields(r, r.rotations[0]);
		return `${f.gtk_ngay}/${f.gtk_thang}/${f.gtk_nam}`;
	};
	// Vào khoa thứ Năm 03/09/2026 ⇒ lùi 2 ngày = thứ Ba 01/09 (chưa có lịch lễ ⇒ như cũ)
	assert.equal(signed(rec('2026-09-03', null)), '01/09/2026');
	// 01/09 nghỉ lễ ⇒ lùi tiếp về thứ Hai 31/08
	const cal = holidayCalendar({ text: '01/09/2026, 02/09/2026', auto: false });
	assert.equal(signed(rec('2026-09-03', cal)), '31/08/2026');
	// Vào khoa thứ Sáu 04/09 ⇒ lùi 2 ngày = 02/09 (lễ) ⇒ 01/09 (lễ) ⇒ thứ Hai 31/08
	assert.equal(signed(rec('2026-09-04', cal)), '31/08/2026');
	// Vào khoa thứ Ba 01/09 ⇒ lùi 2 ngày = CN 30/08 ⇒ T7 ⇒ thứ Sáu 28/08
	assert.equal(signed(rec('2026-09-01', cal)), '28/08/2026');
	// Vào khoa thứ Hai 07/09 ⇒ lùi 2 ngày = CN 05/09 ⇒ thứ Sáu 04/09 (không lễ) — giữ ý PR #187
	assert.equal(signed(rec('2026-09-07', cal)), '04/09/2026');
});
