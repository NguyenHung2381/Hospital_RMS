#!/usr/bin/env node
// Chuyển dữ liệu "Chuyển phần mềm Thực hành 2026" (Trung tâm ĐT&CĐT) vào hệ thống:
//   1. Phụ lục 1 "Danh sách người hướng dẫn" → đánh dấu NHD đủ điều kiện + số năm kinh nghiệm
//      (staffLicenseImportService, chế độ mark_mentor — không ghi đè CCHN).
//   2. Phụ lục 3 "Thời gian thực hành tại các chuyên khoa" → vòng mẫu của chương trình GPHN:
//      gán khoa cho vòng đang có (chú thích (1)(2)(3) của bảng), tạo vòng cho chương trình chưa
//      có vòng, sửa tổng thời gian GPHN_BS_3 = 12 tháng. Bảng PL3 chép vào PLAN bên dưới.
//   3. "Danh sách người thực hành …xlsx" (sổ thực hành) → khóa GPHN mở liên tục
//      "Thực hành GPHN 2026" (tạo nếu chưa có) qua practiceBookImportService.
//   4. Dọn hồ sơ gộp 2 đợt: Chu Văn Hậu 266.DTH (2025) + 626.DTH (2026) cùng chương trình ⇒
//      giữ đợt 2026, bỏ vòng / đơn vị cử đi của đợt 2025 (CLEANUP).
//
// MỌI BƯỚC CHẠY TRONG 1 TRANSACTION: mặc định chạy hết rồi ROLLBACK (xem trước đúng như thật);
// --apply mới COMMIT — hoặc vào đủ, hoặc không vào gì. Không gửi mail / thông báo.
// Transaction giữ khoá sinh mã ghi danh tới lúc xong (~1–3 phút) ⇒ chạy ngoài giờ làm việc.
//
// Máy chủ (Docker): chép 2 file Excel vào container backend, chạy bằng user node:
//   BE=$(docker ps -q --filter label=com.docker.compose.project=hospital_rms \
//        --filter label=com.docker.compose.service=backend)
//   docker exec "$BE" mkdir -p /tmp/gphn
//   docker cp nguoi-huong-dan.xlsx "$BE":/tmp/gphn/ && docker cp nguoi-thuc-hanh.xlsx "$BE":/tmp/gphn/
//   docker exec -u node -w /app "$BE" node scripts/import-gphn-2026.js \
//     --mentors /tmp/gphn/nguoi-huong-dan.xlsx --book /tmp/gphn/nguoi-thuc-hanh.xlsx [--apply]
//   docker exec -u 0 "$BE" rm -rf /tmp/gphn
// Bỏ bước nào thì không truyền file của bước đó (--mentors / --book); --skip-plan bỏ bước 2.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });

const fs = require('fs');
const db = require('../src/config/db');

const args = process.argv.slice(2);
const argOf = (name) => {
	const i = args.indexOf(name);
	return i >= 0 ? args[i + 1] : null;
};
const apply = args.includes('--apply');
const mentorsFile = argOf('--mentors');
const bookFile = argOf('--book');
const skipPlan = args.includes('--skip-plan');
const COURSE_NAME = argOf('--course-name') || 'Thực hành GPHN 2026';

// ─── Phụ lục 3 ────────────────────────────────────────────────────────────────
// Khoa theo chú thích của bảng (tên khớp danh mục departments bằng createDepartmentMatcher)
const DEPTS = {
	// (1)
	HSCC: ['Cấp cứu', 'Chống độc', 'Hồi sức tích cực', 'Hồi sức tích cực ngoại khoa'],
	// (2) — "Trung tâm Bệnh nhiệt đới" chưa có trong danh mục thì bỏ qua (OPTIONAL)
	NOI: [
		'Nội tiêu hóa', 'Nội dị ứng hô hấp', 'Dị ứng Miễn dịch lâm sàng', 'Nội tiết Đái tháo đường',
		'Nội thận Tiết niệu lọc máu', 'Nội A Lão khoa', 'Huyết học lâm sàng', 'Nội tim mạch 1',
		'Nội tim mạch 2', 'Nội cơ xương khớp', 'Thần kinh', 'Trung tâm đột quỵ', 'Trung tâm Bệnh nhiệt đới',
	],
	// (3)
	NGOAI: [
		'Ngoại tiêu hóa', 'Ngoại thận tiết niệu', 'Ngoại Tổng hợp', 'Ngoại Tổng hợp 2', 'Chấn thương chỉnh hình',
		'Bỏng', 'Phẫu thuật tạo hình thẩm mỹ', 'Phẫu thuật thần kinh cột sống', 'Phẫu thuật tim mạch lồng ngực',
	],
	NHI: ['Nhi - Sơ sinh'],
	SAN: ['Phụ Sản'],
	KHAC: ['Tai mũi họng', 'Răng hàm mặt', 'Mắt', 'Da liễu', 'Phục hồi chức năng', 'Y học cổ truyền'],
	DINH_DUONG: ['Dinh dưỡng'],
	YHCT: ['Y học cổ truyền'],
	RHM: ['Răng hàm mặt'],
	MAT: ['Mắt'],
	PHCN: ['Phục hồi chức năng'],
	NONE: [],
}; // prettier-ignore
const OPTIONAL = new Set(['Trung tâm Bệnh nhiệt đới']);

// Vòng đang có (tên vòng) → nhóm khoa
const groupOfTitle = (title) => {
	const t = title.toLowerCase();
	if (/hồi sức cấp cứu|cấp cứu/.test(t)) return 'HSCC';
	if (/^nội khoa/.test(t)) return 'NOI';
	if (/^ngoại khoa/.test(t)) return 'NGOAI';
	if (/^nhi/.test(t)) return 'NHI';
	if (/^phụ sản/.test(t)) return 'SAN';
	if (/chuyên khoa khác/.test(t)) return 'KHAC';
	if (/dinh dưỡng/.test(t)) return 'DINH_DUONG';
	return null;
};

const R = (title, months, group, allowSplit = false) => ({ title, months, group, allowSplit });
const HS3 = R('Hồi sức cấp cứu', 3, 'HSCC');
const HS1 = R('Hồi sức cấp cứu', 1, 'HSCC');
// Chương trình chưa có vòng → vòng theo PL3 (thứ tự cột của bảng). Chương trình đã có vòng thì giữ.
const PLAN = {
	GPHN_BS_1: [HS3, R('Nội khoa', 1, 'NOI'), R('Nhi - Sơ sinh', 2, 'NHI'), R('Ngoại khoa', 2, 'NGOAI'), R('Phụ Sản', 2, 'SAN'), R('Chuyên khoa khác', 2, 'KHAC', true)],
	GPHN_BS_2: [HS3],
	GPHN_BS_3: [HS3, R('Chuyên khoa tương ứng với PVHĐCM đề nghị cấp GPHN', 9, 'NONE')],
	GPHN_BS_4: [HS3, R('Y học cổ truyền', 9, 'YHCT')],
	GPHN_BS_5: [HS3, R('Răng hàm mặt', 9, 'RHM')],
	GPHN_YS_1: [HS3, R('Nội khoa', 2, 'NOI'), R('Nhi - Sơ sinh', 1, 'NHI'), R('Ngoại khoa', 1, 'NGOAI'), R('Phụ Sản', 1, 'SAN'), R('Chuyên khoa khác', 1, 'KHAC', true)],
	GPHN_YS_2: [HS3, R('Y học cổ truyền', 6, 'YHCT')],
	GPHN_DTH_1: [HS1, R('Nội khoa', 1.5, 'NOI'), R('Nhi - Sơ sinh', 1, 'NHI'), R('Ngoại khoa', 1.5, 'NGOAI'), R('Phụ Sản', 1, 'SAN')],
	GPHN_DTH_2: [HS1],
	GPHN_HS_1: [HS1, R('Phụ Sản', 5, 'SAN')],
	GPHN_HS_2: [HS1],
	GPHN_KTVNK_1: [HS1, R('Khúc xạ nhãn khoa', 5, 'MAT')],
	GPHN_KTVNK_2: [HS1],
	GPHN_KTVPHCN_1: [HS1, R('Phục hồi chức năng', 5, 'PHCN')],
	GPHN_KTVPHCN_2: [HS1],
	GPHN_DD_1: [R('Dinh dưỡng', 6, 'DINH_DUONG')],
}; // prettier-ignore
// Tổng thời gian theo PL3 (tháng)
const TOTAL = {
	GPHN_BS_1: 12, GPHN_BS_2: 3, GPHN_BS_3: 12, GPHN_BS_4: 12, GPHN_BS_5: 12, GPHN_YS_1: 9, GPHN_YS_2: 9,
	GPHN_DTH_1: 6, GPHN_DTH_2: 1, GPHN_HS_1: 6, GPHN_HS_2: 1, GPHN_KTVNK_1: 6, GPHN_KTVNK_2: 1,
	GPHN_KTVPHCN_1: 6, GPHN_KTVPHCN_2: 1, GPHN_KTVXN_1: 6, GPHN_KTVXN_2: 1, GPHN_KTVXQ_1: 6,
	GPHN_KTVXQ_2: 1, GPHN_DD_1: 6,
}; // prettier-ignore

// Hồ sơ 2 đợt cùng chương trình đã gộp: giữ đợt có mã `keep`, bỏ vòng kết thúc trước ngày bắt
// đầu đợt đó (chưa có kết quả) và đơn vị cử đi còn sót của đợt cũ
const CLEANUP = [{ keep: '626.DTH', dropSendingUnit: 'BV HNĐK NA' }];

const log = (...a) => console.log(...a);
const ROLLBACK = new Error('ROLLBACK');

(async () => {
	if (!mentorsFile && !bookFile && skipPlan) throw new Error('Không có bước nào để chạy.');
	for (const f of [mentorsFile, bookFile])
		if (f && !fs.existsSync(f)) throw new Error(`Không thấy file ${f}`);
	const { sql } = db;
	const pool = await db.getPool();
	const tx = new sql.Transaction(pool);
	await tx.begin();
	// Mọi service dùng chung transaction này; withTransaction lồng nhau = SAVEPOINT (1 dòng lỗi
	// không làm hỏng cả transaction — importBook bắt lỗi từng dòng rồi chạy tiếp)
	let sp = 0;
	db.getPool = async () => ({ request: () => new sql.Request(tx) });
	db.withTransaction = async (fn) => {
		const name = `sp_${++sp}`;
		await new sql.Request(tx).query(`SAVEPOINT ${name}`);
		try {
			const r = await fn(tx);
			await new sql.Request(tx).query(`RELEASE SAVEPOINT ${name}`);
			return r;
		} catch (err) {
			await new sql.Request(tx).query(`ROLLBACK TO SAVEPOINT ${name}`);
			throw err;
		}
	};
	// Không mail / thông báo / realtime; đọc danh mục thẳng từ DB (không cache)
	const noop = async () => {};
	require('../src/modules/events/eventService').broadcast = () => {};
	for (const [p, names] of [
		['../src/modules/notifications/mailQueue', ['enqueue']],
		['../src/modules/notifications/mailService', ['send', 'sendMail']],
		[
			'../src/modules/notifications/notificationService',
			['push', 'create', 'notify', 'pushMany', 'createMany'],
		],
	]) {
		const m = require(p);
		for (const n of names) if (typeof m[n] === 'function') m[n] = noop;
	}
	require('../src/utils/cache').remember = async (_k, _ttl, fn) => fn();

	const { findAdminActor } = require('./lib/findAdminActor');
	const q = async (text, inputs = {}) => {
		const req = new sql.Request(tx);
		for (const [k, [t, v]] of Object.entries(inputs)) req.input(k, t, v);
		return (await req.query(text)).recordset;
	};

	try {
		const actor = await findAdminActor({ request: () => new sql.Request(tx) }, sql);
		await db.withActor(tx, actor);
		log(
			apply ? '=== NHẬP THẬT (--apply) ===' : '=== CHẠY THỬ — cuối cùng ROLLBACK, không ghi gì ===',
		);

		// 1. Người hướng dẫn
		if (mentorsFile) {
			const lic = require('../src/modules/staffLicenses/staffLicenseImportService');
			const buffer = fs.readFileSync(mentorsFile);
			const pre = await lic.importExcel({ buffer, dry_run: true, mark_mentor: true }, actor);
			const expected = pre.rows.flatMap((r) => (r.changes || []).map((c) => c.token));
			const r = await lic.importExcel(
				{ buffer, dry_run: false, mark_mentor: true, expected },
				actor,
			);
			log(`\n[1] Người hướng dẫn: ${JSON.stringify(pre.summary)} → ghi ${r.written ?? 0}`);
			if (pre.skipped?.length)
				log(`    bỏ qua ${pre.skipped.length} dòng:`, pre.skipped.slice(0, 20));
			log(
				`    ${pre.warnings?.length ?? 0} cảnh báo (khoa trong file khác khoa trên hệ thống — không đổi khoa)`,
			);
		}

		// 2. Vòng mẫu theo PL3
		if (!skipPlan) {
			log('\n[2] Vòng mẫu theo Phụ lục 3');
			const lessons = require('../src/modules/training/programs/programLessonService');
			const { createDepartmentMatcher } = require('../src/utils/departmentMatch');
			const match = createDepartmentMatcher(await q('SELECT id, name FROM departments'));
			const deptIds = {};
			for (const [g, names] of Object.entries(DEPTS))
				deptIds[g] = names.flatMap((n) => {
					const d = match(n);
					if (d?.id) return [d.id];
					if (OPTIONAL.has(n)) return [];
					throw new Error(
						`PL3: không khớp khoa "${n}"${d?.ambiguous ? ` (khớp nhiều: ${d.ambiguous.join(', ')})` : ''}`,
					);
				});
			const progs = await q(
				"SELECT id, code, duration, duration_value FROM training_programs WHERE LEFT(code, 5) = 'GPHN_'",
			);
			const byCode = new Map(progs.map((p) => [p.code, p]));
			const rot = await q(`
        SELECT lp.program_id, pl.id, pl.title, pl.code,
               (SELECT string_agg(department_id, ',' ORDER BY display_order)
                  FROM lesson_departments ld WHERE ld.lesson_id = pl.id) AS depts
        FROM lesson_programs lp JOIN program_lessons pl ON pl.id = lp.lesson_id
        WHERE pl.lesson_kind = 'rotation'`);
			let setCount = 0;
			for (const l of rot) {
				const g = groupOfTitle(l.title);
				if (!g || (l.depts ?? '') === deptIds[g].join(',')) continue;
				await lessons.setLessonDepartments(l.id, deptIds[g], tx);
				setCount++;
			}
			log(`    gán khoa cho ${setCount} vòng đang có`);
			for (const [code, rounds] of Object.entries(PLAN)) {
				const p = byCode.get(code);
				if (!p) {
					log(`    !! chưa có chương trình ${code} — bỏ qua`);
					continue;
				}
				if (rot.some((l) => l.program_id === p.id)) continue; // đã có vòng: giữ nguyên
				for (const [i, r] of rounds.entries()) {
					const { id } = await lessons.createLesson(
						{
							code: `${code}_V${i + 1}`,
							title: r.title,
							lesson_kind: 'rotation',
							duration_value: r.months,
							duration_unit: 'month',
							allow_split: r.allowSplit,
							department_ids: deptIds[r.group],
						},
						actor,
						tx,
					);
					await lessons.linkLesson(p.id, id, i, actor, tx);
				}
				log(
					`    tạo ${rounds.length} vòng ${code}: ${rounds.map((r) => `${r.title} ${r.months}th`).join(' · ')}`,
				);
			}
			for (const [code, months] of Object.entries(TOTAL)) {
				const p = byCode.get(code);
				if (!p || Number(p.duration_value) === months) continue;
				await q(
					`UPDATE training_programs SET duration_value = @v, duration = @d, updated_by = @a, updated_at = NOW() WHERE id = @id`,
					{
						v: [sql.Decimal(6, 2), months],
						d: [sql.NVarChar(50), `${months} tháng`],
						a: [sql.VarChar(20), actor],
						id: [sql.VarChar(20), p.id],
					},
				);
				log(`    tổng thời gian ${code}: ${p.duration_value ?? '(trống)'} → ${months} tháng`);
			}
		}

		// 3. Sổ thực hành
		if (bookFile) {
			const courseService = require('../src/modules/training/courses/courseService');
			let course = (
				await q('SELECT id FROM courses WHERE name = @n AND is_rolling = true', {
					n: [sql.NVarChar(255), COURSE_NAME],
				})
			)[0];
			if (!course) {
				course = await courseService.create(
					{
						name: COURSE_NAME,
						training_type_id: 'TRNTP-GPHN',
						training_form_id: 'TRNFORM-LS',
						is_rolling: true,
						is_public_registration: false,
						description: `Nhập từ "${path.basename(bookFile)}" (Trung tâm ĐT&CĐT).`,
					},
					actor,
				);
				log(`\n[3] Tạo khóa "${COURSE_NAME}" ${course.id}`);
			} else log(`\n[3] Khóa "${COURSE_NAME}" đã có: ${course.id}`);
			const book = require('../src/modules/training/courses/practiceBookImportService');
			const r = await book.importBook(
				course.id,
				{ buffer: fs.readFileSync(bookFile), dry_run: false, approve: true },
				actor,
			);
			log('    ', JSON.stringify(r.summary));
			log(
				`     ghi ${r.written} hồ sơ · ${r.trainees_inserted} học viên mới · ${r.trainees_updated} cập nhật · chờ duyệt ${r.pending}`,
			);
			for (const w of r.warnings) log('     -', w.slice(0, 300));
			const st = await q(
				`SELECT COALESCE(progress_status, 'in_progress') AS ps, COUNT(*) AS n FROM course_enrollments
         WHERE course_id = @c GROUP BY 1 ORDER BY 1`,
				{ c: [sql.VarChar(20), course.id] },
			);
			log('     tiến độ:', st.map((x) => `${x.ps} ${x.n}`).join(' · '));

			// 4. Dọn hồ sơ gộp 2 đợt
			for (const c of CLEANUP) {
				const e = (
					await q(
						'SELECT id, start_date, sending_unit FROM course_enrollments WHERE course_id = @c AND practice_code = @p',
						{
							c: [sql.VarChar(20), course.id],
							p: [sql.NVarChar(30), c.keep],
						},
					)
				)[0];
				if (!e?.start_date) continue;
				const id = { id: [sql.VarChar(20), e.id], s: [sql.Date, e.start_date] };
				const del = await q(
					`DELETE FROM enrollment_rotations WHERE enrollment_id = @id AND end_date < @s
           AND COALESCE(result, 'pending') = 'pending' RETURNING id`,
					id,
				);
				if (e.sending_unit === c.dropSendingUnit)
					await q(
						'UPDATE course_enrollments SET sending_unit = NULL, updated_at = NOW() WHERE id = @id',
						id,
					);
				log(
					`\n[4] ${c.keep}: bỏ ${del.length} vòng đợt cũ${e.sending_unit === c.dropSendingUnit ? ', bỏ đơn vị cử đi đợt cũ' : ''}`,
				);
			}
		}

		if (!apply) throw ROLLBACK;
		await tx.commit();
		log('\n✔ ĐÃ GHI (COMMIT).');
	} catch (err) {
		await tx.rollback().catch(() => {});
		if (err !== ROLLBACK) throw err;
		log('\n↺ Đã ROLLBACK — chưa ghi gì. Kiểm tra kết quả trên rồi chạy lại với --apply.');
	}
	process.exit(0);
})().catch((e) => {
	console.error('✖ Lỗi — đã ROLLBACK, không ghi gì:', e.message);
	process.exit(1);
});
