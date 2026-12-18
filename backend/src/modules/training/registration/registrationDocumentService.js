// Sinh giấy tờ đăng ký khóa đào tạo liên tục (.docx) từ mẫu ở backend/templates/training/:
//   - Đơn đăng ký học khóa đào tạo y tế liên tục (mỗi người đăng ký 1 đơn) — nội viện dùng mẫu
//     ĐTLT (gửi khoa/phòng), ngoại viện dùng mẫu "đăng ký đào tạo online" (gửi BGĐ + TT ĐT-CĐT,
//     có cam kết đóng học phí)
//   - Tờ trình cử cán bộ tham dự lớp + Bảng phân tích nhu cầu đào tạo (mỗi khoa 1 tờ / lớp)
// Hàm thuần: nhận dữ liệu đã gom sẵn, KHÔNG đọc CSDL.
//
// Mẫu dựng từ bản gốc của phòng Đào tạo bằng scripts/build-registration-templates.js
// (dòng chấm → thẻ {ten_the} ngay trong run cũ, nên bố cục giữ nguyên). Cách điền giống
// courses/practiceDocumentService.js: ô thiếu dữ liệu in lại dòng chấm để điền tay.

const fs = require('fs');
const path = require('path');
const { lazyRequire } = require('../../../utils/lazyRequire');
const { vnWall } = require('../../../utils/dbTime');
/** @type {typeof import('pizzip')} */
const PizZip = lazyRequire('pizzip');
const { parseDuration } = require('../../../utils/trainingDuration');
const { endOf } = require('../courses/rotationPlanner');
// require muộn: practiceDocumentService kéo theo module CSDL của hồ sơ thực hành
const practiceDocs = () => require('../courses/practiceDocumentService');
/** @type {typeof import('docxtemplater')} */
const Docxtemplater = lazyRequire('docxtemplater');

const TEMPLATE_DIR = path.join(__dirname, '../../../../templates/training');
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const TEMPLATES = {
	application: 'don-dang-ky-dtlt.docx',
	application_external: 'don-dang-ky-ngoai-vien.docx',
	proposal: 'to-trinh-dtlt.docx',
};

// Ô thiếu dữ liệu in thành dòng chấm để điền tay
const BLANK = '……………';
const BLANK_LONG = '………………………';

const pad2 = (n) => String(n).padStart(2, '0');

/** Tách ngày–tháng–năm theo giờ Việt Nam; chuỗi 'YYYY-MM-DD…' lấy nguyên chữ số. */
const dateParts = (v) => {
	if (v === null || v === undefined || v === '') return null;
	if (typeof v === 'string') {
		const m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
		if (m && !/(Z|[+-]\d{2}:?\d{2})$/.test(v)) return { y: +m[1], m: +m[2], d: +m[3] };
		const d = new Date(v);
		if (Number.isNaN(d.getTime())) return null;
		// Có múi giờ ⇒ quy về giờ Việt Nam (UTC+7)
		const vn = vnWall(d);
		return { y: vn.getUTCFullYear(), m: vn.getUTCMonth() + 1, d: vn.getUTCDate() };
	}
	const d = v instanceof Date ? v : new Date(v);
	if (Number.isNaN(d.getTime())) return null;
	// Date từ driver CSDL là giờ đồng hồ địa phương của cột không múi giờ ⇒ dùng getter địa phương
	return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() };
};
const dmy = (v) => {
	const p = dateParts(v);
	return p ? `${pad2(p.d)}/${pad2(p.m)}/${p.y}` : '';
};

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
// Giá trị rỗng ⇒ dòng chấm
const orBlank = (v, blank = BLANK) => str(v) || blank;
// Mẫu viết "khoa …" / "KHOA: …" ⇒ bỏ chữ "Khoa" đầu tên trong danh mục để khỏi lặp
const shortDept = (name) => str(name).replace(/^khoa\s+/i, '');
const UNIT_PREFIX = /^(khoa|phòng|trung tâm|tt|ban|đơn vị)\s/i;
const money = (n) => {
	if (n === null || n === undefined || n === '' || Number.isNaN(Number(n))) return '';
	return String(Math.round(Number(n))).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
};
const className = (courseName, programName) => {
	const c = str(courseName);
	const p = str(programName);
	return p && p !== c ? (c ? `${c} – ${p}` : p) : c;
};

const slug = (s) =>
	str(s)
		.normalize('NFD')
		.replace(/[̀-ͯ]/g, '')
		.replace(/đ/g, 'd')
		.replace(/Đ/g, 'D')
		.replace(/[^A-Za-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');
// Tên lớp rút gọn: tối đa ~40 ký tự, cắt ở ranh giới từ
const shortSlug = (s, max = 40) => {
	const full = slug(s);
	if (full.length <= max) return full;
	const cut = full.slice(0, max);
	return cut.slice(0, Math.max(cut.lastIndexOf('-'), 1)).replace(/-+$/, '');
};

const templateCache = new Map();
const loadTemplate = (key) => {
	if (!templateCache.has(key))
		templateCache.set(key, fs.readFileSync(path.join(TEMPLATE_DIR, TEMPLATES[key])));
	return templateCache.get(key);
};

const render = (key, data) => {
	const doc = new Docxtemplater(new PizZip(loadTemplate(key)), {
		paragraphLoop: true,
		linebreaks: true,
		nullGetter: () => BLANK,
	});
	doc.render(data);
	return doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' });
};

const parseSnapshot = (s) => {
	if (!s) return {};
	if (typeof s === 'string') {
		try {
			return JSON.parse(s) ?? {};
		} catch {
			return {};
		}
	}
	return s;
};

// Đợt thực hành GPHN: "Đơn đề nghị thực hành tại cơ sở KBCB" — cùng mẫu với hồ sơ thực hành
// (practiceDocumentService 'don-de-nghi'). Mã thực hành / thời gian theo hồ sơ ghi danh nếu đã có
// (đã duyệt, đã xếp lịch), chưa có thì theo bản khai; ngày kết thúc tự tính từ ngày bắt đầu + thời gian.
const practiceEnd = (start, duration) => {
	const d = parseDuration(duration);
	const key = dateParts(start);
	if (!d || !key) return null;
	return endOf(`${key.y}-${pad2(key.m)}-${pad2(key.d)}`, d.value, d.unit);
};
const renderPracticeApplication = (data, s) => {
	const fullName = str(s.full_name);
	const duration = str(data.total_duration) || str(s.practice_duration);
	const start = data.start_date || s.desired_start_date || null;
	const fields = {
		ma_thuc_hanh: str(data.practice_code),
		ho_va_ten: fullName,
		ngay_sinh: dmy(s.dob),
		cmtcccd: str(s.national_id),
		ngay_cap: dmy(s.national_id_issued_date),
		noi_cap: str(s.national_id_issued_place),
		ho_khau_thuong_tru: str(s.permanent_address || s.address),
		dien_thoai: str(s.phone),
		trinh_do_chuyen_mon: str(s.qualification),
		tong_thoi_gian_thuc_hanh: duration,
		ngay_bat_dau: dmy(start),
		ngay_ket_thuc: dmy(data.end_date || practiceEnd(start, duration)),
	};
	return {
		buffer: practiceDocs().render('don-de-nghi', fields),
		filename: `Don-de-nghi-thuc-hanh-${slug(fullName) || 'nguoi-dang-ky'}.docx`,
		mime: DOCX_MIME,
	};
};

/**
 * Đơn đăng ký học khóa đào tạo y tế liên tục, điền sẵn từ bản khai.
 * course_kind = 'gphn' ⇒ Đơn đề nghị thực hành (renderPracticeApplication).
 * @param {{
 *   source: 'internal' | 'external',
 *   created_at: Date | string | null,
 *   snapshot: Record<string, any>,
 *   course_name: string,
 *   program_name?: string | null,
 *   department_name?: string | null,
 *   trainee_type_name?: string | null,
 *   draft?: boolean,
 *   course_kind?: 'cme' | 'gphn',
 *   practice_code?: string | null,
 *   total_duration?: string | null,
 *   start_date?: Date | string | null,
 *   end_date?: Date | string | null,
 * }} data draft = true: đơn điền sẵn khi chưa gửi đăng ký — ngày lập đơn để trống. Đây là bản
 *   người học in ra, ký tay, nộp ngày khai giảng nên tên file không còn hậu tố -ban-nhap.
 *   Đơn không còn in mã đăng ký (bỏ 2026-12).
 * @returns {Promise<{ buffer: Buffer, filename: string, mime: string }>}
 */
const renderApplication = async (data) => {
	const s = parseSnapshot(data.snapshot);
	if (data.course_kind === 'gphn') return renderPracticeApplication(data, s);
	const internal = data.source === 'internal';
	const dept = str(data.department_name);
	const fullName = str(s.full_name);
	const created = dateParts(data.created_at);
	// Ngày lập đơn không có ⇒ chừa chỗ trống như mẫu gốc (mẫu gốc là khoảng trắng, không phải dòng chấm)
	const gap = '        ';

	const fields = {
		// Mẫu nội viện gửi khoa/phòng (mẫu ngoại viện in sẵn BGĐ + Trung tâm ĐT-CĐT, không có thẻ này).
		// Tên trong danh mục đã có sẵn "Khoa / Phòng / Trung tâm…" thì in nguyên tên, khỏi lặp chữ
		kinh_gui: UNIT_PREFIX.test(dept) ? dept : `Khoa/Phòng/TT ${orBlank(dept, BLANK_LONG)}`,
		ho_ten_hoa: fullName ? fullName.toUpperCase() : BLANK_LONG,
		// Mẫu ngoại viện: họ tên viết thường ở dòng đầu (chưa có ⇒ dòng chấm); dòng ký tên dùng ho_ten
		ho_ten_thuong: fullName || BLANK_LONG,
		ngay_sinh: orBlank(dmy(s.dob)),
		que_quan: orBlank(s.hometown),
		cccd: orBlank(s.national_id),
		ngay_cap: orBlank(dmy(s.national_id_issued_date)),
		noi_cap: orBlank(s.national_id_issued_place),
		dia_chi: orBlank(s.address || s.permanent_address),
		// Mẫu ngoại viện có riêng dòng thường trú và "Trình độ chuyên môn"
		dia_chi_thuong_tru: orBlank(s.permanent_address),
		trinh_do: orBlank(s.qualification || s.graduated_major, BLANK_LONG),
		dien_thoai: orBlank(s.phone),
		email: orBlank(s.email),
		truong_tot_nghiep: orBlank(s.graduated_school),
		nam_tn: orBlank(s.graduated_year),
		chuyen_nganh_tn: orBlank(s.graduated_major || s.qualification, BLANK_LONG),
		// Mẫu ngoại viện: "Cơ quan đang công tác"; mẫu nội viện (bản 1.3): "Khoa/Phòng/TT đang công tác"
		co_quan: orBlank(s.workplace),
		khoa_phong: orBlank(dept, BLANK_LONG),
		tham_nien: orBlank(s.work_seniority),
		khoa_hoc: orBlank(className(data.course_name, data.program_name)),
		ngay: created ? pad2(created.d) : gap,
		thang: created ? pad2(created.m) : gap,
		nam: created ? String(created.y) : gap,
		ho_ten: fullName,
	};

	const key = internal ? 'application' : 'application_external';
	return {
		buffer: render(key, fields),
		filename: `Don-dang-ky-${slug(fullName) || 'nguoi-dang-ky'}.docx`,
		mime: DOCX_MIME,
	};
};

/**
 * Tờ trình cử cán bộ tham dự lớp đào tạo liên tục + Bảng phân tích nhu cầu đào tạo.
 * @param {{
 *   department_name: string,
 *   course_name: string,
 *   program_name?: string | null,
 *   start_date?: Date | string | null,
 *   end_date?: Date | string | null,
 *   tuition_fee?: number | null,
 *   year?: number,
 *   people: Array<{ staff_number: number | null, full_name: string, birth_year: number | null, qualification: string | null }>,
 *   analysis?: {
 *     technique?: string | null,
 *     certified_count?: number | null,
 *     proposed_count?: number | null,
 *     in_other_training_count?: number | null,
 *     reason?: string | null,
 *   },
 *   blank_analysis?: boolean,
 * }} data blank_analysis = true: mọi ô của Bảng phân tích nhu cầu để trống (kể cả số người đề xuất)
 * @returns {Promise<{ buffer: Buffer, filename: string, mime: string }>}
 */
const renderProposal = async (data) => {
	const dept = shortDept(data.department_name);
	// Tờ trình nói về nội dung đào tạo ⇒ tên chương trình; tên khóa ("Đợt 3/2026") chỉ là
	// nhãn đợt, thời gian đã ghi ở dòng "Từ ngày … đến ngày …". Khóa không có chương trình thì dùng tên khóa.
	const lop = str(data.program_name) || str(data.course_name);
	const a = data.analysis ?? {};
	const people = Array.isArray(data.people) ? data.people : [];
	const year = data.year || dateParts(data.start_date)?.y || new Date().getFullYear();

	// Không có ai ⇒ vẫn giữ 1 dòng trống để khoa viết tay (vòng lặp rỗng sẽ xóa mất dòng)
	const rows = people.length
		? people.map((p, i) => ({
				stt: String(i + 1),
				staff_number: str(p.staff_number),
				full_name: str(p.full_name),
				birth_year: str(p.birth_year),
				qualification: str(p.qualification),
			}))
		: [{ stt: '', staff_number: '', full_name: '', birth_year: '', qualification: '' }];
	// Số người đề xuất mặc định = số người trong danh sách (tờ trình nháp thì để trống)
	const blank = data.blank_analysis === true;
	const proposed = blank ? null : (a.proposed_count ?? (people.length || null));

	const fields = {
		khoa_hoa: dept ? dept.toUpperCase() : BLANK,
		khoa: orBlank(dept),
		nam: String(year),
		ten_lop: orBlank(lop),
		tu_ngay: orBlank(dmy(data.start_date), BLANK_LONG),
		den_ngay: orBlank(dmy(data.end_date), BLANK_LONG),
		kinh_phi: orBlank(money(data.tuition_fee)),
		people: rows,
		// Bảng phân tích: ô không có dữ liệu để trống cho khoa ghi tay
		ky_thuat: blank ? '' : str(a.technique),
		co_chung_chi: blank ? '' : str(a.certified_count),
		de_xuat: str(proposed),
		khoa_khac: blank ? '' : str(a.in_other_training_count),
		ly_do: blank ? '' : str(a.reason),
	};

	const khoaSlug = slug(dept) || 'khoa';
	const lopSlug = shortSlug(lop) || 'lop';
	return {
		buffer: render('proposal', fields),
		filename: `To-trinh-${khoaSlug}-${lopSlug}.docx`,
		mime: DOCX_MIME,
	};
};

module.exports = { DOCX_MIME, BLANK, renderApplication, renderProposal };
