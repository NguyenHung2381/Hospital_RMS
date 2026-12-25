/**
 * practiceDocumentService.js — sinh giấy tờ thực hành GPHN (.docx) từ hồ sơ ghi
 * danh: Đơn đề nghị thực hành, Hợp đồng thực hành, Quyết định phân công người hướng dẫn
 * (bảng lặp {#nhd}…{/nhd} mọi vòng), Phiếu nhận xét quá trình thực hành và Giấy giới thiệu
 * chuyển khoa (1 tờ / vòng). Mẫu ở backend/templates/training/, chuyển từ mẫu trộn thư
 * của phòng Đào tạo bằng scripts/convert-mergefield-template.js — tên biến là tên
 * cột sổ thực hành bỏ dấu ({ho_va_ten}, {khoa_thuc_hanh_1}…).
 * Thêm mẫu mới: chép file đã chuyển vào templates/training + khai báo 1 dòng TEMPLATES.
 */
const fs = require('fs');
const path = require('path');
const { lazyRequire } = require('../../../utils/lazyRequire');
/** @type {typeof import('pizzip')} */
const PizZip = lazyRequire('pizzip');
/** @type {typeof import('docxtemplater')} */
const Docxtemplater = lazyRequire('docxtemplater');
const { getPool, sql, queryAll } = require('../../../config/db');
const { httpError } = require('../../../utils/httpError');
const { fmtDateUTC: dmy, dateKey, todayVN } = require('../../../utils/vnDate');
const { formatDuration, parseDuration } = require('../../../utils/trainingDuration');
const { mergeDocx } = require('../../../utils/docxMerge');
const holidaySync = require('../../settings/holidaySync');
const {
	describeSpan,
	shortDept,
	practiceFieldLabel,
	daysBetween,
	coverageGaps,
} = require('./rotationPlanner');

const dayStr = (v) => dateKey(v) ?? '';

const TEMPLATE_DIR = path.join(__dirname, '../../../../templates/training');
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const TEMPLATES = {
	'don-de-nghi': {
		file: 'don-de-nghi-thuc-hanh.docx',
		label: 'Đơn đề nghị thực hành',
		perRotation: false,
	},
	'hop-dong': { file: 'hop-dong-thuc-hanh.docx', label: 'Hợp đồng thực hành', perRotation: false },
	'quyet-dinh': {
		file: 'quyet-dinh-phan-cong-nhd.docx',
		label: 'Quyết định phân công người hướng dẫn',
		perRotation: false,
	},
	'phieu-nhan-xet': {
		file: 'phieu-nhan-xet-thuc-hanh.docx',
		label: 'Phiếu nhận xét quá trình thực hành',
		perRotation: true,
	},
	'giay-gioi-thieu': {
		file: 'giay-gioi-thieu-chuyen-khoa.docx',
		label: 'Giấy giới thiệu chuyển khoa',
		perRotation: true,
	},
	// Giấy xác nhận hoàn thành: Bác sĩ / Y sĩ liệt kê từng khoa + NHD của khoa; Điều dưỡng,
	// Hộ sinh, Kỹ thuật y… ghi 1 NHD chính và thời gian theo nội dung (HSCC / chuyên môn).
	// Hồ sơ chỉ hiện mẫu hợp với chương trình (applies).
	'xac-nhan-bs': {
		file: 'giay-xac-nhan-thuc-hanh-bac-si.docx',
		label: 'Giấy xác nhận hoàn thành (Bác sĩ, Y sĩ)',
		perRotation: false,
		applies: (rec) => isDoctorProgram(rec.enrollment),
	},
	'xac-nhan': {
		file: 'giay-xac-nhan-thuc-hanh-dieu-duong.docx',
		label: 'Giấy xác nhận hoàn thành (ĐD, HS, KTV)',
		perRotation: false,
		applies: (rec) => isDoctorProgram(rec.enrollment) === false,
	},
	'gui-xe': {
		file: 'giay-gioi-thieu-nha-xe.docx',
		label: 'Giấy giới thiệu gửi xe',
		perRotation: false,
	},
};
const TYPES = Object.keys(TEMPLATES);

// Chương trình Bác sĩ / Y sĩ (GPHN_BS_*, GPHN_YS_*) ⇒ true; chương trình khác ⇒ false;
// hồ sơ chưa gắn chương trình ⇒ null (hiện cả 2 mẫu giấy xác nhận).
const isDoctorProgram = (e) => {
	const code = String(e?.program_code ?? '');
	const name = String(e?.program_name ?? '');
	if (!code && !name) return null;
	return /^GPHN_(BS|YS)_/i.test(code) || (!code && /bác sĩ|y sĩ/i.test(name));
};

const capFirst = (s) => (s ? s.charAt(0).toLocaleUpperCase('vi') + s.slice(1) : '');
// "Thực hành giấy phép hành nghề kỹ thuật y (xét nghiệm y học) về Hồi sức cấp cứu"
// ⇒ "kỹ thuật y (xét nghiệm y học)"
const programProfession = (name) =>
	String(name ?? '')
		.replace(/^\s*thực hành\s+(cấp\s+)?giấy phép hành nghề\s+/i, '')
		.replace(/\s+về\s+hồi sức cấp cứu\s*$/i, '')
		.trim();
// Nội dung thực hành chuyên môn: "Điều dưỡng", "Hộ sinh", "Xét nghiệm y học"…
const professionContent = (name) => {
	const p = programProfession(name);
	return capFirst(/\(([^)]+)\)/.exec(p)?.[1]?.trim() || p);
};
// Chức danh chuyên môn: "Điều dưỡng", "Hộ sinh", "Kỹ thuật y"…
const professionTitle = (name) => capFirst(programProfession(name).replace(/\s*\(.*$/, ''));

const isEmergency = (r) => practiceFieldLabel(r.department_name) === 'về Hồi sức cấp cứu';
const spanDays = (r) =>
	r.start_date && r.end_date ? daysBetween(r.start_date, r.end_date) + 1 : 0;

// NHD ghi trên giấy xác nhận ĐD/HS/KTV: NHD chính của hồ sơ; chưa chọn thì người hướng dẫn
// nhiều ngày nhất (ưu tiên vòng chuyên môn, không tính vòng Hồi sức cấp cứu).
const mainMentorOf = (e, active) => {
	if (e.main_mentor_name)
		return {
			name: e.main_mentor_name,
			salutation: salutation(e.main_mentor_gender),
			qualification: e.main_mentor_qualification,
			license_no: e.main_mentor_license_no,
			license_date: e.main_mentor_license_date,
			scope: e.main_mentor_scope,
		};
	const withMentor = active.filter((r) => r.mentor_name);
	const pool = withMentor.some((r) => !isEmergency(r))
		? withMentor.filter((r) => !isEmergency(r))
		: withMentor;
	const days = new Map();
	for (const r of pool) days.set(r.mentor_name, (days.get(r.mentor_name) ?? 0) + spanDays(r));
	const best = [...days.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
	const r = pool.find((x) => x.mentor_name === best);
	return r
		? {
				name: r.mentor_name,
				salutation: r.mentor_salutation,
				qualification: r.mentor_qualification,
				license_no: r.mentor_license_no,
				license_date: r.mentor_license_date,
				scope: r.mentor_scope,
			}
		: {};
};

// Thời gian của nhóm nhiều vòng: từ 4 tuần trở lên làm tròn nửa tháng như sổ vẫn ghi
// (07/10 → 05/03 = "05 tháng", không phải "21,5 tuần"); ngắn hơn thì như describeSpan.
const roughSpan = (start, end) => {
	if (!start || !end) return '';
	const days = daysBetween(start, end) + 1;
	if (days < 28) return describeSpan(start, end) ?? '';
	return formatDuration(Math.max(1, Math.round((days / 30.44) * 2) / 2), 'month');
};
// Thời lượng 1 vòng in lên giấy: "1.5 tuần" của sổ ⇒ "1,5 tuần" (cùng cách viết với describeSpan);
// chưa ghi thời lượng thì tính từ ngày.
const durationOf = (r) => {
	const d = parseDuration(r.duration_text);
	if (d) return formatDuration(d.value, d.unit);
	return r.duration_text || describeSpan(r.start_date, r.end_date) || '';
};

const COVERAGE_TYPES = new Set(['xac-nhan-bs', 'xac-nhan']);

// "ông Nguyễn Văn A" — chưa biết giới tính thì chỉ in tên (không để dòng chấm giữa câu)
const withSalutation = (sal, name) => (name ? [sal, name].filter(Boolean).join(' ') : '');

// Thời gian theo nội dung (giấy xác nhận ĐD/HS/KTV): vòng Hồi sức cấp cứu riêng, các vòng
// còn lại gộp thành nội dung chuyên môn của chương trình — theo thứ tự bắt đầu.
const contentGroups = (e, active) => {
	const content = professionContent(e.program_name) || e.professional_field || '';
	// Chỉ gộp vòng LIỀN NHAU cùng nội dung: HSCC chen giữa ⇒ 3 dòng ĐD – HSCC – ĐD
	const groups = [];
	for (const r of [...active].sort((a, b) =>
		dayStr(a.start_date).localeCompare(dayStr(b.start_date)),
	)) {
		const key = isEmergency(r) ? 'Hồi sức cấp cứu' : content;
		let g = groups.at(-1);
		if (g?.key !== key) groups.push((g = { key, start: null, end: null }));
		if (r.start_date && (!g.start || dayStr(r.start_date) < dayStr(g.start)))
			g.start = r.start_date;
		if (r.end_date && (!g.end || dayStr(r.end_date) > dayStr(g.end))) g.end = r.end_date;
	}
	return groups.map((g) => ({
		nhom_noi_dung: g.key,
		nhom_thoi_gian: roughSpan(g.start, g.end),
		nhom_tu_ngay: dmy(g.start),
		nhom_den_ngay: dmy(g.end),
	}));
};

// Ô thiếu dữ liệu in thành dòng chấm để điền tay
const BLANK = '……………';

const pad2 = (n) => String(n).padStart(2, '0');
const salutation = (gender) => (gender === 'male' ? 'ông' : gender === 'female' ? 'bà' : '');
// Giấy giới thiệu "Kính gửi: Khoa Phụ Sản" — tên danh mục đã có Khoa / Trung tâm… thì giữ nguyên
const placeName = (name) => {
	const n = String(name ?? '').trim();
	if (!n) return '';
	return /^(khoa|trung tâm|phòng|đơn vị)(\s|$)/i.test(n) ? n : `Khoa ${n}`;
};
// "424.BS" ⇒ số "424" (số quyết định / giấy giới thiệu) và nhóm "BS" (tiêu đề danh sách NHD)
const codeNumber = (code) => /^\s*(\d+)/.exec(code ?? '')?.[1] ?? '';
const codeGroup = (code) => /^\s*\d+\.([A-Za-zĐđ]+)/.exec(code ?? '')?.[1] ?? '';
const dateParts = (v) => {
	const s = dmy(v);
	return s ? s.split('/') : ['', '', ''];
};

// Ngày ký giấy giới thiệu: lùi 2 ngày lịch từ ngày bắt đầu vòng, rơi vào thứ Bảy / Chủ nhật
// thì lùi tiếp về thứ Sáu (thứ Hai ⇒ thứ Sáu, Chủ nhật ⇒ thứ Sáu); rơi vào ngày nghỉ lễ (`cal` —
// holidaySync.currentCalendar) cũng lùi tiếp tới ngày làm việc; chưa có ngày ⇒ ''
const INTRO_DAYS_BEFORE = 2;
const introDateOf = (start, days = INTRO_DAYS_BEFORE, cal = null) => {
	const key = dayStr(start);
	if (!key) return '';
	const d = new Date(`${key}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() - days);
	const off = () =>
		d.getUTCDay() === 0 || d.getUTCDay() === 6 || !!cal?.isHoliday(d.toISOString().slice(0, 10));
	while (off()) d.setUTCDate(d.getUTCDate() - 1);
	return d.toISOString().slice(0, 10);
};

// Số vòng in trên phiếu / tên file: thứ tự trong hồ sơ, không đếm vòng không đạt phía trước
// (lượt học lại giữ số của vòng đã trượt) — khớp STT ở Quyết định phân công NHD.
const rotationNo = (rotations, r) =>
	rotations
		.slice(
			0,
			rotations.findIndex((x) => x.id === r.id),
		)
		.filter((x) => x.result !== 'fail').length + 1;

const rotationFields = (r, n) =>
	r
		? {
				[`khoa_thuc_hanh_${n}`]: shortDept(r.department_name),
				[`thoi_gian_bat_dau_khoa_${n}`]: dmy(r.start_date),
				[`thoi_gian_ket_thuc_khoa_${n}`]: dmy(r.end_date),
				[`tong_thoi_gian_khoa_${n}`]:
					r.duration_text || describeSpan(r.start_date, r.end_date) || '',
				[`nguoi_huong_dan_${n}`]: r.mentor_name ?? '',
				[`ong_ba_${n}`]: r.mentor_salutation ?? '',
				[`mnv_${n}`]: r.mentor_staff_no ?? '',
				[`ngay_sinh_ng_huong_dan_${n}`]: dmy(r.mentor_dob),
				[`tdcm_ng_huong_dan_${n}`]: r.mentor_qualification ?? '',
				[`so_cchn_${n}`]: r.mentor_license_no ?? '',
				[`ngay_cap_cchn_${n}`]: dmy(r.mentor_license_date),
				[`noi_den_${n}`]: placeName(r.department_name),
				[`dien_thoai_${n}`]: r.mentor_phone ?? '',
				[`pvhdcm_cua_nhd_th_${n}`]: r.mentor_scope ?? '',
			}
		: {};

/**
 * Dữ liệu trộn của 1 hồ sơ — cùng tên với cột sổ thực hành. Vòng thứ n (theo thứ
 * tự, bỏ vòng "không đạt") là *_n; `rotation` (phiếu nhận xét) được đặt làm *_1.
 */
const buildFields = (
	{ enrollment: e, trainee: t, rotations, holidays = null },
	rotation = null,
) => {
	const active = rotations.filter((r) => r.result !== 'fail');
	const location =
		e.practice_location ||
		(active.length
			? `Tại các khoa: ${[...new Set(active.map((r) => shortDept(r.department_name)).filter(Boolean))].join(', ')}`
			: '');
	const fields = {
		ma_thuc_hanh: e.practice_code ?? '',
		ho_va_ten: t.full_name ?? '',
		gioi_tinh: salutation(t.gender),
		ngay_sinh: dmy(t.dob),
		noi_sinh_tinh: t.birth_province ?? '',
		cmtcccd: t.national_id ?? '',
		ngay_cap: dmy(t.national_id_issued_date),
		noi_cap: t.national_id_issued_place ?? '',
		ho_khau_thuong_tru: t.permanent_address || t.address || '',
		dien_thoai: t.phone ?? '',
		trinh_do_chuyen_mon: t.qualification ?? '',
		nam_tot_nghiep:
			t.graduated_year ?? (t.graduated_date ? new Date(t.graduated_date).getUTCFullYear() : ''),
		linh_vuc_chuyen_mon: e.professional_field ?? '',
		hinh_thuc_hanh_nghe: e.practice_form ?? '',
		tong_thoi_gian_thuc_hanh: e.total_duration || describeSpan(e.start_date, e.end_date) || '',
		ngay_bat_dau: dmy(e.start_date),
		ngay_ket_thuc: dmy(e.end_date),
		dia_diem_thuc_hanh: location,
		don_vi_cu_di: e.sending_unit ?? '',
		// Quyết định phân công NHD: số theo mã thực hành, ngày ký = ngày bắt đầu thực hành
		so_ma_thuc_hanh: codeNumber(e.practice_code),
		nhom_ma_ngoac: codeGroup(e.practice_code) ? ` (${codeGroup(e.practice_code)})` : ' ',
		qd_ngay: dateParts(e.start_date)[0],
		qd_thang: dateParts(e.start_date)[1],
		qd_nam: dateParts(e.start_date)[2],
		// Bảng danh sách NHD của Quyết định — mỗi vòng (trừ vòng không đạt) 1 dòng
		nhd: active.map((r, i) => ({
			stt: String(i + 1),
			nhd_ho_ten: r.mentor_name ?? '',
			nhd_tdcm: r.mentor_qualification ?? '',
			nhd_so_cchn: r.mentor_license_no ?? '',
			nhd_pvhn: r.mentor_scope ?? '',
			nhd_khoa: shortDept(r.department_name),
			nhd_tu_ngay: dmy(r.start_date),
			nhd_den_ngay: dmy(r.end_date),
		})),
	};
	const today = todayVN();
	const mm = mainMentorOf(e, active);
	Object.assign(fields, {
		nam_ky: String(today.getUTCFullYear()),
		// Giấy xác nhận (Bác sĩ): mỗi vòng 1 đoạn "- Khoa …: Thực hành … do ông … hướng dẫn …"
		vong: active.map((r) => {
			const field = practiceFieldLabel(r.department_name);
			return {
				vong_khoa: placeName(r.department_name),
				vong_linh_vuc:
					field && field !== 'Khác' ? field : `về ${shortDept(r.department_name || r.round_title)}`,
				vong_nhd: withSalutation(r.mentor_salutation, r.mentor_name),
				vong_tdcm: r.mentor_qualification ?? '',
				vong_cchn: r.mentor_license_no ?? '',
				vong_ngay_cap_cchn: dmy(r.mentor_license_date),
				vong_pvhd: r.mentor_scope ?? '',
				vong_thoi_gian: durationOf(r),
				vong_tu_ngay: dmy(r.start_date),
				vong_den_ngay: dmy(r.end_date),
			};
		}),
		// Giấy xác nhận (ĐD, HS, KTV): các khoa + 1 NHD chính, thời gian theo nội dung
		ds_khoa: [...new Set(active.map((r) => placeName(r.department_name)).filter(Boolean))].join(
			', ',
		),
		nhd_chinh: withSalutation(mm.salutation, mm.name),
		nhd_chinh_tdcm: mm.qualification ?? '',
		nhd_chinh_cchn: mm.license_no ?? '',
		nhd_chinh_ngay_cap_cchn: dmy(mm.license_date),
		nhd_chinh_pvhd: mm.scope ?? '',
		nhom: contentGroups(e, active),
		chuc_danh: professionTitle(e.program_name),
		pham_vi_hanh_nghe: capFirst(programProfession(e.program_name)),
		// Giấy giới thiệu gửi xe: ngày ký = hôm nay; bảng học viên (1 dòng / hồ sơ)
		gt_ngay: pad2(today.getUTCDate()),
		gt_thang: pad2(today.getUTCMonth() + 1),
		gt_nam: String(today.getUTCFullYear()),
		hv: [
			{
				stt: '1',
				hv_ho_ten: t.full_name ?? '',
				hv_trinh_do: t.qualification ?? '',
				hv_lop: e.program_name ?? '',
				hv_bien_so: e.vehicle_plate ?? '',
				hv_dien_thoai: t.phone ?? '',
			},
		],
	});
	active.forEach((r, i) => Object.assign(fields, rotationFields(r, i + 1)));
	if (rotation) {
		Object.assign(fields, rotationFields(rotation, 1), {
			so_vong: String(rotationNo(rotations, rotation)),
		});
		// Giấy giới thiệu chuyển khoa: ngày ký = 2–3 ngày trước ngày vào khoa, không rơi T7 / CN / lễ
		const [d, m, y] = dateParts(introDateOf(rotation.start_date, INTRO_DAYS_BEFORE, holidays));
		Object.assign(fields, { gtk_ngay: d, gtk_thang: m, gtk_nam: y });
	}
	return fields;
};

const loadTemplate = (type) => {
	const tpl = TEMPLATES[type];
	if (!tpl) throw httpError(400, 'Loại giấy tờ không hợp lệ.');
	return { ...tpl, buffer: fs.readFileSync(path.join(TEMPLATE_DIR, tpl.file)) };
};

// Biến có trong mẫu (để báo trước ô nào còn thiếu dữ liệu). Biến trong khối lặp {#x}…{/x}
// là trường của từng dòng — không tính ở đây (loopTags).
const tagsCache = new Map();
const LOOP_RE = /\{#([a-z0-9_]+)\}[\s\S]*?\{\/\1\}/g;
const templateXml = (type) =>
	new PizZip(loadTemplate(type).buffer).file('word/document.xml').asText();
const templateTags = (type) => {
	if (!tagsCache.has(type)) {
		const xml = templateXml(type).replace(LOOP_RE, '');
		tagsCache.set(type, [...new Set([...xml.matchAll(/\{([a-z0-9_]+)\}/g)].map((m) => m[1]))]);
	}
	return tagsCache.get(type);
};
/** Khối lặp của mẫu: { tên khối: [biến của từng dòng] }. */
const loopCache = new Map();
const loopTags = (type) => {
	if (!loopCache.has(type)) {
		/** @type {Record<string, string[]>} */
		const out = {};
		for (const m of templateXml(type).matchAll(LOOP_RE))
			out[m[1]] = [...new Set([...m[0].matchAll(/\{([a-z0-9_]+)\}/g)].map((x) => x[1]))];
		loopCache.set(type, out);
	}
	return loopCache.get(type);
};

const render = (type, fields) => {
	const doc = new Docxtemplater(new PizZip(loadTemplate(type).buffer), {
		paragraphLoop: true,
		linebreaks: true,
		nullGetter: () => BLANK,
	});
	const cell = (v) => (v === '' || v == null ? BLANK : String(v));
	// Mảng (bảng lặp) giữ dạng mảng, từng ô trống in dòng chấm như ô thường
	const data = Object.fromEntries(
		Object.entries(fields).map(([k, v]) => [
			k,
			Array.isArray(v)
				? v.map((row) => Object.fromEntries(Object.entries(row).map(([c, x]) => [c, cell(x)])))
				: cell(v),
		]),
	);
	doc.render(data);
	return doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' });
};

const loadRecord = async (enrollmentId) => {
	const pool = await getPool();
	const sets = await queryAll(pool.request().input('id', sql.VarChar(20), enrollmentId), [
		`
    SELECT e.*, tp.code AS program_code, tp.name AS program_name,
           mm.full_name AS main_mentor_name, mm.gender AS main_mentor_gender,
           COALESCE(sl.qualification, q.name) AS main_mentor_qualification,
           sl.license_no AS main_mentor_license_no, sl.issued_date AS main_mentor_license_date,
           COALESCE(sl.practice_scope, sl.adjusted_scope) AS main_mentor_scope
    FROM course_enrollments e
    LEFT JOIN training_programs tp ON tp.id = e.program_id
    LEFT JOIN users mm ON mm.id = e.main_mentor_user_id
    LEFT JOIN staff_practice_licenses sl ON sl.user_id = mm.id
    LEFT JOIN qualifications q ON q.id = mm.qualification_id
    WHERE e.id = @id
		`,
		`
    SELECT t.* FROM trainees t JOIN course_enrollments e ON e.trainee_id = t.id WHERE e.id = @id
		`,
		`
    SELECT * FROM enrollment_rotations WHERE enrollment_id = @id ORDER BY seq, created_at
		`,
	]);
	const [[enrollment], [trainee], rotations] = sets;
	if (!enrollment || !trainee) throw httpError(404, 'Không tìm thấy hồ sơ ghi danh.');
	// Lịch ngày lễ cho ngày ký giấy giới thiệu (introDateOf)
	return { enrollment, trainee, rotations, holidays: await holidaySync.currentCalendar() };
};

const missingOf = (type, fields) => {
	const empty = (v) => v === undefined || v === '' || v === null;
	const out = templateTags(type).filter((tag) => empty(fields[tag]));
	// Bảng lặp: chưa có dòng nào, hoặc có dòng thiếu ô (VD vòng chưa phân công NHD)
	for (const [loop, cols] of Object.entries(loopTags(type))) {
		const rows = Array.isArray(fields[loop]) ? fields[loop] : [];
		if (!rows.length) out.push(loop);
		// Ô có nhãn riêng báo đúng ô, gom các khoa thiếu cùng ô thành 1 mục
		// ("người hướng dẫn: Phụ Sản, Mắt"); còn lại báo cả bảng
		const byLabel = new Map();
		for (const c of cols)
			for (const r of rows.filter((x) => empty(x[c]))) {
				if (!LABELS[c] || !r.vong_khoa) {
					out.push(!LABELS[c] ? loop : c);
					continue;
				}
				// Vòng chưa có NHD thì văn bằng / CCHN / phạm vi của NHD cũng trống — chỉ báo NHD
				if (NHD_DETAIL.has(c) && empty(r.vong_nhd)) continue;
				if (!byLabel.has(LABELS[c])) byLabel.set(LABELS[c], []);
				byLabel.get(LABELS[c]).push(String(r.vong_khoa).replace(/^khoa\s+/i, ''));
			}
		for (const [lbl, khoa] of byLabel) out.push(`${lbl}: ${[...new Set(khoa)].join(', ')}`);
	}
	return [...new Set(out)];
};
const NHD_DETAIL = new Set(['vong_tdcm', 'vong_cchn', 'vong_ngay_cap_cchn', 'vong_pvhd']);

const LABELS = {
	ma_thuc_hanh: 'mã thực hành',
	cmtcccd: 'CCCD',
	ngay_cap: 'ngày cấp CCCD',
	noi_cap: 'nơi cấp CCCD',
	ngay_sinh: 'ngày sinh',
	ho_khau_thuong_tru: 'hộ khẩu thường trú',
	trinh_do_chuyen_mon: 'trình độ chuyên môn',
	noi_sinh_tinh: 'nơi sinh',
	gioi_tinh: 'giới tính',
	nam_tot_nghiep: 'năm tốt nghiệp',
	hinh_thuc_hanh_nghe: 'hình thức hành nghề',
	tong_thoi_gian_thuc_hanh: 'tổng thời gian',
	ngay_bat_dau: 'ngày bắt đầu',
	ngay_ket_thuc: 'ngày kết thúc',
	dia_diem_thuc_hanh: 'địa điểm',
	dien_thoai: 'điện thoại',
	khoa_thuc_hanh_1: 'khoa',
	nguoi_huong_dan_1: 'người hướng dẫn',
	so_cchn_1: 'số CCHN của NHD',
	ngay_cap_cchn_1: 'ngày cấp CCHN',
	ngay_sinh_ng_huong_dan_1: 'ngày sinh NHD',
	tdcm_ng_huong_dan_1: 'trình độ NHD',
	pvhdcm_cua_nhd_th_1: 'phạm vi HĐCM của NHD',
	thoi_gian_bat_dau_khoa_1: 'ngày bắt đầu vòng',
	thoi_gian_ket_thuc_khoa_1: 'ngày kết thúc vòng',
	tong_thoi_gian_khoa_1: 'thời gian vòng',
	noi_den_1: 'khoa đến',
	so_ma_thuc_hanh: 'số (theo mã thực hành)',
	qd_ngay: 'ngày bắt đầu',
	qd_thang: 'ngày bắt đầu',
	qd_nam: 'ngày bắt đầu',
	gtk_ngay: 'ngày bắt đầu vòng',
	gtk_thang: 'ngày bắt đầu vòng',
	gtk_nam: 'ngày bắt đầu vòng',
	nhd: 'người hướng dẫn của các vòng',
	vong: 'khoa / người hướng dẫn của các vòng',
	vong_khoa: 'khoa của vòng',
	vong_nhd: 'người hướng dẫn',
	vong_tdcm: 'văn bằng của NHD',
	vong_cchn: 'số CCHN của NHD',
	vong_ngay_cap_cchn: 'ngày cấp CCHN của NHD',
	vong_pvhd: 'phạm vi hoạt động của NHD',
	vong_tu_ngay: 'ngày bắt đầu vòng',
	vong_den_ngay: 'ngày kết thúc vòng',
	nhom: 'ngày của các vòng',
	ds_khoa: 'khoa thực hành',
	nhd_chinh: 'người hướng dẫn chính',
	nhd_chinh_tdcm: 'trình độ NHD chính',
	nhd_chinh_cchn: 'số CCHN của NHD chính',
	nhd_chinh_ngay_cap_cchn: 'ngày cấp CCHN của NHD chính',
	nhd_chinh_pvhd: 'phạm vi HĐCM của NHD chính',
	chuc_danh: 'chương trình',
	pham_vi_hanh_nghe: 'chương trình',
	hv: 'học viên',
	hv_ho_ten: 'họ tên',
	hv_trinh_do: 'trình độ chuyên môn',
	hv_lop: 'chương trình',
	hv_bien_so: 'biển số xe',
	hv_dien_thoai: 'điện thoại',
};
const label = (tag) => LABELS[tag] ?? tag;

/** Các giấy tờ in được của 1 hồ sơ + ô còn thiếu dữ liệu (in ra thành dòng chấm). */
const describe = async (enrollmentId) => {
	const rec = await loadRecord(enrollmentId);
	const base = buildFields(rec);
	const gaps = coverageGaps(
		rec.enrollment,
		rec.rotations.filter((r) => r.result !== 'fail'),
	).map(([a, b]) => `${dmy(a)}–${dmy(b)}`);
	return {
		documents: Object.entries(TEMPLATES)
			.filter(([, tpl]) => !tpl.applies || tpl.applies(rec) !== false)
			.map(([type, tpl]) => ({
				type,
				label: tpl.label,
				per_rotation: tpl.perRotation,
				missing: tpl.perRotation
					? []
					: [
							...missingOf(type, base).map(label),
							...(COVERAGE_TYPES.has(type) && gaps.length
								? [`lịch vòng còn trống: ${gaps.join(', ')}`]
								: []),
						],
			})),
		rotations: rec.rotations.map((r) => ({
			id: r.id,
			label: `${r.round_title ?? 'Vòng'}${r.department_name ? ` — ${r.department_name}` : ''}`,
			round_title: r.round_title ?? null,
			department_name: r.department_name ?? null,
			result: r.result,
			start_date: dayStr(r.start_date) || null,
			missing: missingOf('phieu-nhan-xet', buildFields(rec, r)).map(label),
			// Ô thiếu theo từng mẫu "mỗi vòng 1 tờ" (phiếu nhận xét, giấy giới thiệu)
			missing_by_type: Object.fromEntries(
				TYPES.filter((t) => TEMPLATES[t].perRotation).map((t) => [
					t,
					missingOf(t, buildFields(rec, r)).map(label),
				]),
			),
		})),
	};
};

const fileSlug = (s) =>
	String(s ?? '')
		.normalize('NFD')
		.replace(/[̀-ͯ]/g, '')
		.replace(/đ/gi, 'd')
		.replace(/[^A-Za-z0-9.]+/g, '-')
		.replace(/^-+|-+$/g, '');

/**
 * Sinh 1 giấy tờ. Mẫu "mỗi vòng 1 tờ": rotationId = 1 vòng; rotationIds = các vòng đã
 * chọn, ghép 1 file .docx (mỗi vòng 1 trang); bỏ trống cả hai = file .zip gồm tờ của mọi
 * vòng (trừ vòng không đạt).
 */
const generate = async (enrollmentId, type, rotationId = null, rotationIds = null) => {
	const tpl = loadTemplate(type);
	const rec = await loadRecord(enrollmentId);
	const who = fileSlug(rec.enrollment.practice_code || rec.trainee.full_name);
	const base = `${fileSlug(type)}_${who}`;

	if (!tpl.perRotation)
		return { buffer: render(type, buildFields(rec)), fileName: `${base}.docx`, mime: DOCX_MIME };

	const nameOf = (r) =>
		`${pad2(rotationNo(rec.rotations, r))}_${fileSlug(shortDept(r.department_name) || 'vong')}`;

	if (rotationIds?.length) {
		const wanted = new Set(rotationIds);
		const picked = rec.rotations.filter((r) => wanted.has(r.id)); // giữ thứ tự vòng
		if (picked.length !== wanted.size)
			throw httpError(404, 'Có vòng đã chọn không thuộc hồ sơ này — tải lại trang rồi chọn lại.');
		const docs = picked.map((r) => render(type, buildFields(rec, r)));
		const one = picked.length === 1 ? picked[0] : null;
		return {
			buffer: docs.length === 1 ? docs[0] : mergeDocx(docs),
			fileName: `${base}_${one ? nameOf(one) : `${picked.length}-khoa`}.docx`,
			mime: DOCX_MIME,
		};
	}

	if (rotationId) {
		const rotation = rec.rotations.find((r) => r.id === rotationId);
		if (!rotation) throw httpError(404, 'Không tìm thấy vòng thực hành của hồ sơ này.');
		return {
			buffer: render(type, buildFields(rec, rotation)),
			fileName: `${base}_${nameOf(rotation)}.docx`,
			mime: DOCX_MIME,
		};
	}
	const rotations = rec.rotations.filter((r) => r.result !== 'fail');
	if (!rotations.length) throw httpError(400, 'Hồ sơ chưa có vòng thực hành nào.');
	const zip = new PizZip();
	for (const r of rotations) zip.file(`${nameOf(r)}.docx`, render(type, buildFields(rec, r)));
	return {
		buffer: zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' }),
		fileName: `${base}.zip`,
		mime: 'application/zip',
	};
};

module.exports = {
	TEMPLATES,
	TYPES,
	loopTags,
	DOCX_MIME,
	buildFields,
	describe,
	generate,
	render,
	templateTags,
	missingOf,
	BLANK,
};
