/**
 * courseDossierService.js — gói hồ sơ lưu trữ của 1 khóa đào tạo liên tục (Thông tư 32/2023/TT-BYT
 * Điều 9 khoản 4: cơ sở lưu hồ sơ tổ chức, danh sách học viên, kết quả và sổ cấp giấy chứng nhận).
 * ZIP gồm:
 *   00-ho-so-khoa-hoc.xlsx — Mục lục, Thông tin khóa (chương trình, quyết định ban hành, thông
 *                            báo Phụ lục IV, hình thức, kế hoạch), Học viên, Lịch học, Điểm danh,
 *                            Giấy chứng nhận;
 *   giay-chung-nhan/*.pdf  — giấy Phụ lục II của học viên: bản đã ký số đã lưu nếu có, không thì
 *                            dựng lại từ dữ liệu (không ký);
 *   ho-so-chuong-trinh/<mã>/*  — file đã tải lên của hồ sơ chương trình (Phụ lục III);
 *   thong-bao-co-so/<số>/*     — bản đã ký và minh chứng gửi thông báo Phụ lục IV.
 */
const fs = require('fs');
const path = require('path');
const { getPool, sql } = require('../../../config/db');
const { UPLOADS_ROOT } = require('../../../utils/uploadPaths');
const { httpError } = require('../../../utils/httpError');
const { lazyRequire } = require('../../../utils/lazyRequire');
const { ZipStoreWriter } = require('../../../utils/zipStoreWriter');
const { dateKey } = require('../../../utils/vnDate');
const { renderPhuLuc2 } = require('../../cme/phuLuc2Pdf');
const { fileNameOf } = require('../../cme/phuLuc2Export');
const { courseCertificatesData } = require('./certificatePrintService');
const { isFeatureEnabled } = require('../../settings/featureFlags');

/** @type {typeof import('exceljs')} */
const ExcelJS = lazyRequire('exceljs');

const dmy = (v) => {
	const k = dateKey(v);
	return k ? `${k.slice(8, 10)}/${k.slice(5, 7)}/${k.slice(0, 4)}` : '';
};
const ATT = { present: 'C', late: 'M', absent: 'V' };
const MODE = { in_person: 'Trực tiếp', blended: 'Trực tiếp kết hợp trực tuyến' };
const DOSSIER = {
	draft: 'Đang xây dựng',
	appraising: 'Đang thẩm định',
	issued: 'Đã ban hành',
	suspended: 'Tạm ngừng',
};

const loadData = async (courseId) => {
	const pool = await getPool();
	const q = (text) => pool.request().input('id', sql.VarChar(20), courseId).query(text);
	const course = (
		await q(`
    SELECT c.id, c.name, c.start_date, c.end_date, c.delivery_mode, c.plan_published_at, c.status,
           tt.name AS training_type_name
    FROM courses c LEFT JOIN training_types tt ON tt.id = c.training_type_id
    WHERE c.id = @id`)
	).recordset[0];
	if (!course) throw httpError(404, 'Không tìm thấy khóa học.');
	const [programs, enrollments, sessions, attendance, attachments, programDossier] =
		await Promise.all([
			q(`
    SELECT DISTINCT ON (tp.id) tp.id, tp.code, tp.name, tp.version, tp.dossier_status, tp.issue_decision_no,
           tp.issue_decision_date, tp.theory_hours, tp.practice_hours, tp.credit_hours,
           (SELECT MAX(n.sent_at) FROM cme_notice_programs np JOIN cme_facility_notices n ON n.id = np.notice_id
             WHERE np.program_id = tp.id AND n.sent_at IS NOT NULL) AS notice_sent_at,
           (SELECT n.notice_no FROM cme_notice_programs np JOIN cme_facility_notices n ON n.id = np.notice_id
             WHERE np.program_id = tp.id AND n.sent_at IS NOT NULL ORDER BY n.sent_at DESC LIMIT 1) AS notice_no
    FROM course_programs cp JOIN training_programs tp ON tp.id = cp.program_id
    WHERE cp.course_id = @id ORDER BY tp.id`),
			q(`
    SELECT e.id, e.status, t.full_name, t.dob, t.gender, t.phone, t.email,
           COALESCE(NULLIF(TRIM(t.workplace), ''), d.name) AS organization, tp.name AS program_name
    FROM course_enrollments e
    JOIN trainees t ON t.id = e.trainee_id
    LEFT JOIN departments d ON d.id = t.department_id
    LEFT JOIN training_programs tp ON tp.id = e.program_id
    WHERE e.course_id = @id AND e.status IN ('approved', 'completed')
    ORDER BY t.full_name`),
			q(`
    SELECT sess.id, sess.session_date, sess.start_time, sess.end_time, sess.room,
           s.title AS subject_name, l.full_name AS lecturer_name, l.academic_degree,
           -- GV chính thêm (session_lecturers role 'main'), kèm học vị
           (SELECT STRING_AGG(CONCAT_WS(' ', cl.academic_degree, cl.full_name), ', ' ORDER BY cl.full_name)
            FROM session_lecturers csl JOIN lecturers cl ON cl.id = csl.lecturer_id
            WHERE csl.session_id = sess.id AND csl.role = 'main') AS co_lecturer_names
    FROM class_sessions sess
    LEFT JOIN program_lessons s ON s.id = sess.subject_id
    LEFT JOIN lecturers l ON l.id = sess.lecturer_id
    WHERE sess.course_id = @id
    ORDER BY sess.session_date, sess.start_time`),
			q(`
    SELECT a.session_id, a.enrollment_id, a.status, a.method
    FROM attendance a JOIN class_sessions sess ON sess.id = a.session_id
    WHERE sess.course_id = @id`),
			q(ATTACHMENTS_SQL),
			isFeatureEnabled('PROGRAM_DOSSIER'),
		]);
	return {
		course,
		programs: programs.recordset,
		enrollments: enrollments.recordset,
		sessions: sessions.recordset,
		attendance: attendance.recordset,
		attachments: attachments.recordset,
		programDossier,
	};
};

// File đã tải lên của hồ sơ chương trình (văn bản đồng ý, biên bản thẩm định, quyết định ban
// hành, phiếu phản biện) và của thông báo cơ sở có chương trình của khóa (bản đã ký, minh chứng gửi)
const ATTACHMENTS_SQL = `
  WITH progs AS (SELECT DISTINCT program_id FROM course_programs WHERE course_id = @id),
  docs AS (
    SELECT 'ho-so-chuong-trinh/' || tp.id AS folder, x.kind, x.file_id
    FROM training_programs tp JOIN progs p ON p.program_id = tp.id
    CROSS JOIN LATERAL (VALUES ('van-ban-dong-y', tp.consent_file_id),
                               ('bien-ban-tham-dinh', tp.appraisal_minutes_file_id),
                               ('quyet-dinh-ban-hanh', tp.issue_decision_file_id)) AS x(kind, file_id)
    UNION ALL
    SELECT 'ho-so-chuong-trinh/' || m.program_id, 'phieu-phan-bien', m.review_file_id
    FROM program_committee_members m JOIN progs p ON p.program_id = m.program_id
    UNION ALL
    SELECT DISTINCT 'thong-bao-co-so/' || n.id::text, x.kind, x.file_id
    FROM cme_facility_notices n
    JOIN cme_notice_programs np ON np.notice_id = n.id JOIN progs p ON p.program_id = np.program_id
    CROSS JOIN LATERAL (VALUES ('ban-da-ky', n.signed_file_id),
                               ('minh-chung-gui', n.evidence_file_id)) AS x(kind, file_id)
  )
  SELECT d.folder, d.kind, f.id AS file_id, f.file_name, f.file_url
  FROM docs d JOIN training_files f ON f.id = d.file_id AND f.is_deleted = 'false'
  ORDER BY d.folder, d.kind, f.id`;

/** Tên file trong ZIP: không dấu, chỉ chữ số / gạch, giữ đuôi. */
const zipSafe = (name) => {
	const s = String(name || '')
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/đ/g, 'd')
		.replace(/Đ/g, 'D');
	const ext = (/\.[A-Za-z0-9]{1,10}$/.exec(s) || [''])[0].toLowerCase();
	const base = s
		.slice(0, s.length - ext.length)
		.replace(/[^A-Za-z0-9]+/g, '-')
		.replace(/^-|-$/g, '')
		.slice(0, 60);
	return `${base || 'file'}${ext}`;
};

/** Đọc file /uploads/... trên đĩa; null nếu không có hoặc nằm ngoài thư mục upload. */
const readUpload = async (fileUrl) => {
	if (!fileUrl || !String(fileUrl).startsWith('/uploads/')) return null;
	const disk = path.resolve(UPLOADS_ROOT, String(fileUrl).slice('/uploads/'.length));
	if (!disk.startsWith(UPLOADS_ROOT + path.sep)) return null;
	return fs.promises.readFile(disk).catch(() => null);
};

const titleRow = (ws, text, width) => {
	ws.mergeCells(1, 1, 1, Math.max(width, 2));
	const c = ws.getCell(1, 1);
	c.value = text;
	c.font = { bold: true, size: 13 };
};
const header = (ws, rowNo, labels) => {
	const row = ws.getRow(rowNo);
	labels.forEach((l, i) => {
		const c = row.getCell(i + 1);
		c.value = l;
		c.font = { bold: true };
		c.alignment = { vertical: 'middle', wrapText: true };
		c.border = { bottom: { style: 'thin' } };
	});
};

/**
 * Workbook hồ sơ khóa (hàm thuần trên dữ liệu đã nạp — test được).
 * d.programDossier === false: công tắc Hồ sơ chương trình TT 32 tắt ⇒ không ghi trạng thái ban
 * hành của chương trình (không ai theo dõi được); quyết định đã có từ trước vẫn ghi.
 */
const buildWorkbook = (d, certRows) => {
	const dossierOn = d.programDossier !== false;
	const wb = new ExcelJS.Workbook();
	wb.creator = 'RMS Hospital';
	wb.created = new Date();
	const { course } = d;

	const toc = wb.addWorksheet('Mục lục');
	toc.columns = [{ width: 6 }, { width: 34 }, { width: 70 }];
	titleRow(toc, `HỒ SƠ KHÓA ĐÀO TẠO: ${course.name}`, 3);
	header(toc, 3, ['TT', 'Thành phần', 'Nội dung']);
	[
		[
			'Thông tin khóa',
			dossierOn
				? 'Chương trình, quyết định ban hành, thông báo cơ sở (Phụ lục IV), hình thức tổ chức, công khai kế hoạch'
				: 'Chương trình, thông báo cơ sở (Phụ lục IV), hình thức tổ chức, công khai kế hoạch',
		],
		['Học viên', `${d.enrollments.length} học viên được duyệt`],
		['Lịch học', `${d.sessions.length} buổi học, giảng viên từng buổi`],
		['Điểm danh', 'C = có mặt, M = muộn, V = vắng; (TT) = điểm danh từ nhật ký trực tuyến'],
		[
			'Giấy chứng nhận',
			`${certRows.length} giấy (bản PDF mẫu Phụ lục II trong thư mục giay-chung-nhan)`,
		],
		[
			'Hồ sơ chương trình, thông báo',
			(d.attachments ?? []).length
				? `${d.attachments.length} file trong thư mục ho-so-chuong-trinh và thong-bao-co-so`
				: 'Chưa có file nào được tải lên ở hồ sơ chương trình / thông báo cơ sở',
		],
	].forEach(([a, b], i) => toc.addRow([i + 1, a, b]));

	const info = wb.addWorksheet('Thông tin khóa');
	info.columns = [{ width: 30 }, { width: 80 }];
	titleRow(info, 'THÔNG TIN KHÓA ĐÀO TẠO', 2);
	[
		['Tên khóa', course.name],
		['Loại hình', course.training_type_name ?? ''],
		['Thời gian', [dmy(course.start_date), dmy(course.end_date)].filter(Boolean).join(' – ')],
		['Hình thức tổ chức', MODE[course.delivery_mode] ?? 'Chưa chọn'],
		[
			'Công khai kế hoạch',
			course.plan_published_at ? dmy(course.plan_published_at) : 'Chưa công khai',
		],
	].forEach((r) => info.addRow(r));
	info.addRow([]);
	const ph = info.rowCount + 1;
	info.getRow(ph).values = [
		'Chương trình',
		dossierOn ? 'Hồ sơ / quyết định / thông báo' : 'Thông báo / thời lượng',
	];
	info.getRow(ph).font = { bold: true };
	for (const p of d.programs) {
		info.addRow([
			p.code ? `${p.code} — ${p.name}` : p.name,
			[
				dossierOn ? (DOSSIER[p.dossier_status] ?? p.dossier_status) : null,
				p.issue_decision_no
					? `QĐ ${p.issue_decision_no}${p.issue_decision_date ? ` ngày ${dmy(p.issue_decision_date)}` : ''}`
					: dossierOn
						? 'chưa có quyết định ban hành'
						: null,
				p.notice_sent_at
					? `thông báo ${p.notice_no ?? ''} gửi ngày ${dmy(p.notice_sent_at)}`.replace('  ', ' ')
					: 'chưa có thông báo cơ sở đã gửi',
				`${Number(p.theory_hours || 0)} tiết LT, ${Number(p.practice_hours || 0)} tiết TH`,
			]
				.filter(Boolean)
				.join('; '),
		]).alignment = { wrapText: true, vertical: 'top' };
	}

	const st = wb.addWorksheet('Học viên', { views: [{ state: 'frozen', ySplit: 3 }] });
	st.columns = [
		{ width: 6 },
		{ width: 28 },
		{ width: 12 },
		{ width: 8 },
		{ width: 30 },
		{ width: 30 },
		{ width: 14 },
		{ width: 28 },
	];
	titleRow(st, 'DANH SÁCH HỌC VIÊN', 8);
	header(st, 3, [
		'TT',
		'Họ và tên',
		'Ngày sinh',
		'Giới',
		'Đơn vị công tác',
		'Chương trình',
		'Điện thoại',
		'Email',
	]);
	d.enrollments.forEach((e, i) =>
		st.addRow([
			i + 1,
			e.full_name,
			dmy(e.dob),
			e.gender === 'male' ? 'Nam' : e.gender === 'female' ? 'Nữ' : '',
			e.organization ?? '',
			e.program_name ?? '',
			e.phone ?? '',
			e.email ?? '',
		]),
	);

	const ss = wb.addWorksheet('Lịch học', { views: [{ state: 'frozen', ySplit: 3 }] });
	ss.columns = [
		{ width: 6 },
		{ width: 12 },
		{ width: 14 },
		{ width: 44 },
		{ width: 30 },
		{ width: 22 },
	];
	titleRow(ss, 'LỊCH HỌC', 6);
	header(ss, 3, ['TT', 'Ngày', 'Giờ', 'Bài học', 'Giảng viên', 'Phòng']);
	d.sessions.forEach((s, i) =>
		ss.addRow([
			i + 1,
			dmy(s.session_date),
			[s.start_time, s.end_time].filter(Boolean).join('–'),
			s.subject_name ?? '',
			[
				s.lecturer_name && `${s.academic_degree ? `${s.academic_degree} ` : ''}${s.lecturer_name}`,
				s.co_lecturer_names,
			]
				.filter(Boolean)
				.join(', '),
			s.room ?? '',
		]),
	);

	const att = wb.addWorksheet('Điểm danh', { views: [{ state: 'frozen', xSplit: 2, ySplit: 3 }] });
	titleRow(att, 'BẢNG ĐIỂM DANH', 2 + d.sessions.length);
	header(att, 3, ['TT', 'Họ và tên', ...d.sessions.map((s) => dmy(s.session_date).slice(0, 5))]);
	att.getColumn(1).width = 6;
	att.getColumn(2).width = 28;
	d.sessions.forEach((_, i) => {
		att.getColumn(i + 3).width = 7;
	});
	const byKey = new Map(d.attendance.map((a) => [`${a.enrollment_id}|${a.session_id}`, a]));
	d.enrollments.forEach((e, i) =>
		att.addRow([
			i + 1,
			e.full_name,
			...d.sessions.map((s) => {
				const a = byKey.get(`${e.id}|${s.id}`);
				if (!a) return '';
				return `${ATT[a.status] ?? a.status}${a.method === 'online' ? ' (TT)' : ''}`;
			}),
		]),
	);

	const cs = wb.addWorksheet('Giấy chứng nhận', { views: [{ state: 'frozen', ySplit: 3 }] });
	cs.columns = [
		{ width: 6 },
		{ width: 16 },
		{ width: 12 },
		{ width: 28 },
		{ width: 12 },
		{ width: 40 },
		{ width: 10 },
		{ width: 10 },
	];
	titleRow(cs, 'SỔ CẤP GIẤY CHỨNG NHẬN CỦA KHÓA', 8);
	header(cs, 3, [
		'TT',
		'Số giấy',
		'Ngày cấp',
		'Họ và tên',
		'Ngày sinh',
		'Nội dung',
		'Số tiết',
		'Giờ tín chỉ',
	]);
	certRows.forEach((c, i) =>
		cs.addRow([
			i + 1,
			c.cert_no,
			dmy(c.issue_date),
			c.full_name,
			dmy(c.dob),
			c.content,
			c.lessons,
			c.credits,
		]),
	);
	return wb;
};

/** Ghi ZIP hồ sơ ra response (giấy chứng nhận dựng lần lượt, không giữ cả gói trong RAM). */
const streamDossier = async (res, courseId) => {
	const data = await loadData(courseId);
	const { certs } = await courseCertificatesData(courseId, []).catch((err) => {
		// Khóa chưa cấp giấy nào ⇒ vẫn xuất hồ sơ, chỉ không có thư mục giấy
		if (err.statusCode === 409) return { certs: [] };
		throw err;
	});
	const xlsx = Buffer.from(await buildWorkbook(data, certs).xlsx.writeBuffer());
	res.setHeader('Content-Type', 'application/zip');
	res.setHeader(
		'Content-Disposition',
		`attachment; filename*=UTF-8''${encodeURIComponent(`ho-so-khoa-hoc-${courseId}.zip`)}`,
	);
	const zip = new ZipStoreWriter(res);
	try {
		await zip.add('00-ho-so-khoa-hoc.xlsx', xlsx);
		for (const c of certs) {
			const stored = c.signed_file_url ? await readUpload(c.signed_file_url) : null;
			await zip.add(`giay-chung-nhan/${fileNameOf(c)}`, stored ?? (await renderPhuLuc2(c)));
		}
		const used = new Set();
		for (const a of data.attachments) {
			const buf = await readUpload(a.file_url);
			if (!buf) continue;
			let name = `${a.folder}/${a.kind}-${zipSafe(a.file_name)}`;
			if (used.has(name)) name = name.replace(/(\.[a-z0-9]+)?$/, `-${a.file_id}$1`);
			used.add(name);
			await zip.add(name, buf);
		}
		await zip.finish();
	} catch (err) {
		res.destroy(err);
	}
};

module.exports = { streamDossier, _test: { buildWorkbook, zipSafe, ATTACHMENTS_SQL } };
