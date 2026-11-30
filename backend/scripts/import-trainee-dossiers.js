#!/usr/bin/env node
// Gắn hàng loạt file PDF hồ sơ vào tab "Hồ sơ" của học viên ĐÃ CÓ trong hệ thống
// (trainee_documents, loại 'profile', trạng thái đã duyệt — như cán bộ tải lên ở web).
// Dùng cho hồ sơ học viên nộp qua Google Form: tải file về 1 thư mục, kèm 1 file Excel
// danh sách cho biết file nào của ai.
//
// File Excel danh sách (dòng tiêu đề nhận theo tên, không phân biệt dấu/hoa thường):
//   Tệp          — tên file PDF trong thư mục (bắt buộc)
//   Họ và tên    — bắt buộc
//   Ngày sinh    — dd/mm/yyyy hoặc ô ngày
//   Số CCCD      — CCCD 11 số (Excel mất số 0 đầu) được thêm lại số 0
//   Mã học viên  — tùy chọn: điền khi muốn chỉ định thẳng học viên (vd HV20260067)
//
// Ghép học viên, theo thứ tự:
//   1. Có "Mã học viên" → đúng học viên đó (id hoặc mã cũ legacy_code).
//   2. CCCD trùng với đúng 1 học viên đang hiện → học viên đó; họ tên phải khớp
//      (bỏ dấu), khác họ tên thì bỏ qua để kiểm tra tay.
//   3. Không có CCCD trong hệ thống → họ tên (bỏ dấu) + ngày sinh khớp đúng 1 học viên.
//   4. Vẫn chưa ra → CHỈ họ tên: đúng 1 học viên cùng tên, không mâu thuẫn ngày sinh/CCCD
//      (bên nào trống thì bỏ qua). Luôn in riêng các dòng này (⚠) để kiểm tra.
//   Không khớp / khớp nhiều người → bỏ qua, in ra. Điền "Mã học viên" rồi chạy lại.
//
// Bỏ qua file:
//   - không tồn tại, không phải PDF thật (kiểm tra nội dung), ClamAV báo virus;
//   - học viên đã có đúng file này (cùng tên + dung lượng) → chạy lại nhiều lần vẫn an toàn;
//   - học viên đã có hồ sơ khác → bỏ qua, trừ khi thêm --allow-existing.
//
// Mặc định CHỈ XEM TRƯỚC; thêm --apply để ghi. Chạy từ thư mục backend (cwd = gốc backend,
// file lưu vào uploads/training/trainee_document/<mã HV>/).
//   npm run import:dossiers -- <thư mục PDF> <danh-sach.xlsx>               # xem trước
//   npm run import:dossiers -- <thư mục PDF> <danh-sach.xlsx> --apply       # thực hiện
//   Tùy chọn: --verbose (in cả dòng hợp lệ), --allow-existing
//
// Máy chủ (Docker): chép thư mục vào container backend đang chạy, chuyển quyền cho node, chạy
// bằng user node (file lưu ra phải thuộc node như file app tự ghi):
//   BE=$(docker ps -q --filter label=com.docker.compose.project=hospital_rms \
//        --filter label=com.docker.compose.service=backend)
//   docker cp ~/ho-so "$BE":/tmp/ho-so && docker exec -u 0 "$BE" chown -R node:node /tmp/ho-so
//   docker exec -u node -w /app "$BE" node scripts/import-trainee-dossiers.js \
//     /tmp/ho-so /tmp/ho-so/danh-sach.xlsx [--apply]
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });

const fs = require('fs');
const { getPool, sql, withActorTransaction } = require('../src/config/db');
const { readSheet, parseDob, cellText } = require('../src/utils/excelImport');
const { norm } = require('../src/utils/vietnameseText');
const { readHead, matchesExtension } = require('../src/utils/fileSignature');
const { UPLOADS_ROOT, uniqueFilename } = require('../src/utils/uploadPaths');
const { randomId } = require('../src/utils/idGenerator');
const clamav = require('../src/utils/clamav');
const { PROFILE_DOC_TYPE } = require('../src/modules/training/trainees/traineeProfilePdf');
const { findAdminActor } = require('./lib/findAdminActor');

const ENTITY_TYPE = 'trainee_document';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const verbose = args.includes('--verbose');
const allowExisting = args.includes('--allow-existing');
const [dir, listFile] = args.filter((a) => !a.startsWith('--'));

const MATCHERS = [
	['file', (h) => h === 'tep' || h === 'file' || h === 'ten file' || h === 'ten tep'],
	['full_name', (h) => h === 'ho va ten' || h === 'ho ten' || h === 'ten hoc vien'],
	['dob', (h) => h.includes('ngay sinh')],
	['national_id', (h) => h === 'cccd' || h === 'so cccd' || h.includes('can cuoc')],
	['trainee_code', (h) => h === 'ma hoc vien' || h === 'ma hv'],
];

const cleanNationalId = (s) => {
	const t = String(s || '').replace(/\D/g, '');
	if (!t) return null;
	return /^\d{11}$/.test(t) ? `0${t}` : t;
};

const readList = async () => {
	const { cols, rows } = await readSheet(fs.readFileSync(listFile), {
		matchers: MATCHERS,
		isValid: (c) => !!c.file && !!c.full_name,
		headerError: 'File danh sách cần dòng tiêu đề có cột "Tệp" và "Họ và tên"',
		isEmpty: (get, row) => !get(row, 'file') && !get(row, 'full_name'),
	});
	return rows.map(({ r, row, get }) => {
		// Đọc ô ngày gốc (Excel có thể lưu dạng Date) thay vì chữ đã định dạng
		const dobCell = cols.dob ? row.getCell(cols.dob) : null;
		return {
			line: r,
			file: get(row, 'file').trim(),
			full_name: get(row, 'full_name').replace(/\s+/g, ' ').trim(),
			dob: dobCell ? parseDob(dobCell).dob : null,
			dob_text: dobCell ? cellText(dobCell) : '',
			national_id: cleanNationalId(get(row, 'national_id')),
			trainee_code: get(row, 'trainee_code').trim() || null,
		};
	});
};

const loadTrainees = async (pool) => {
	const r = await pool.request().query(`
		SELECT t.id, t.legacy_code, t.full_name, t.dob::text AS dob, t.national_id,
		       t.hidden_at IS NOT NULL AS hidden
		FROM trainees t`);
	const docs = await pool.request().input('et', sql.VarChar(30), ENTITY_TYPE).query(`
		SELECT d.trainee_id, f.file_name, f.file_size
		FROM trainee_documents d
		JOIN training_files f ON f.id = d.file_id AND f.is_deleted = 'false'
		WHERE d.status <> 'rejected'`);
	const docsByTrainee = new Map();
	for (const d of docs.recordset) {
		if (!docsByTrainee.has(d.trainee_id)) docsByTrainee.set(d.trainee_id, []);
		docsByTrainee.get(d.trainee_id).push(d);
	}
	return { trainees: r.recordset, docsByTrainee };
};

// → { trainee } | { error }
const matchTrainee = (item, trainees) => {
	const visible = trainees.filter((t) => !t.hidden);
	if (item.trainee_code) {
		const code = item.trainee_code.toUpperCase();
		const t = trainees.find(
			(x) => x.id.toUpperCase() === code || (x.legacy_code || '').toUpperCase() === code,
		);
		if (!t) return { error: `không có học viên mã ${item.trainee_code}` };
		if (t.hidden) return { error: `học viên ${t.id} đã bị ẩn (gộp/ẩn hồ sơ)` };
		return { trainee: t, by: 'mã HV' };
	}
	const name = norm(item.full_name);
	if (item.national_id) {
		const byId = trainees.filter((t) => t.national_id === item.national_id);
		const shown = byId.filter((t) => !t.hidden);
		if (shown.length === 1) {
			if (norm(shown[0].full_name) !== name)
				return { error: `CCCD trùng ${shown[0].id} nhưng khác họ tên ("${shown[0].full_name}")` };
			return { trainee: shown[0], by: 'CCCD' };
		}
		if (byId.length)
			return { error: `CCCD chỉ trùng học viên đã ẩn (${byId.map((t) => t.id).join(', ')})` };
	}
	const sameName = visible.filter((t) => norm(t.full_name) === name);
	const ids = (list) => list.map((t) => t.id).join(', ');
	if (item.dob) {
		const exact = sameName.filter((t) => t.dob === item.dob);
		if (exact.length === 1) return { trainee: exact[0], by: 'họ tên + ngày sinh' };
		if (exact.length > 1)
			return { error: `trùng họ tên + ngày sinh với ${exact.length} học viên (${ids(exact)})` };
	}
	// Chỉ theo họ tên: chấp nhận khi đúng 1 học viên cùng tên và không mâu thuẫn ngày sinh /
	// CCCD (bên nào để trống thì không tính là mâu thuẫn). CCCD khác nhau = chắc chắn khác người.
	const compatible = sameName.filter(
		(t) =>
			(!item.dob || !t.dob || t.dob === item.dob) &&
			(!item.national_id || !t.national_id || t.national_id === item.national_id),
	);
	if (compatible.length === 1) {
		const t = compatible[0];
		const why = !t.dob ? 'HV chưa có ngày sinh' : 'file thiếu/sai ngày sinh';
		return { trainee: t, by: `CHỈ họ tên — ${why}`, weak: true };
	}
	if (compatible.length > 1)
		return { error: `trùng họ tên với ${compatible.length} học viên (${ids(compatible)})` };
	if (sameName.length)
		return {
			error: `cùng họ tên với ${ids(sameName)} nhưng khác ${sameName
				.map((t) =>
					item.national_id && t.national_id && t.national_id !== item.national_id
						? `CCCD (${t.national_id})`
						: `ngày sinh (${t.dob})`,
				)
				.join(', ')} — điền "Mã học viên" nếu đúng người`,
		};
	return { error: 'không có trong hệ thống' };
};

// → null nếu file dùng được, ngược lại là lý do bỏ qua
const checkFile = async (filePath, item) => {
	if (!fs.existsSync(filePath)) return 'không thấy file trong thư mục';
	if (path.extname(item.file).toLowerCase() !== '.pdf') return 'không phải file .pdf';
	if (!matchesExtension('.pdf', await readHead({ path: filePath })))
		return 'nội dung không phải PDF';
	const scan = await clamav.scanFile({
		path: filePath,
		size: fs.statSync(filePath).size,
		originalname: item.file,
	});
	if (scan.clean === false) return `ClamAV phát hiện virus: ${scan.virus}`;
	item.scan = scan.skipped ? `chưa quét (${scan.skipped})` : 'sạch';
	return null;
};

const insertDocument = async (actorId, trainee, item, filePath) => {
	const size = fs.statSync(filePath).size;
	const storedName = uniqueFilename(item.file);
	const destDir = path.join(UPLOADS_ROOT, 'training', ENTITY_TYPE, trainee.id);
	const dest = path.join(destDir, storedName);
	await fs.promises.mkdir(destDir, { recursive: true });
	await fs.promises.copyFile(filePath, dest);
	try {
		const fileId = randomId('TF', 18);
		const docId = randomId('HS', 18);
		await withActorTransaction(actorId, async (tx) => {
			await tx
				.request()
				.input('id', sql.VarChar(20), fileId)
				.input('entity_type', sql.VarChar(30), ENTITY_TYPE)
				.input('entity_id', sql.VarChar(20), trainee.id)
				.input('file_name', sql.NVarChar(255), item.file)
				.input(
					'file_url',
					sql.NVarChar(500),
					`/uploads/training/${ENTITY_TYPE}/${trainee.id}/${storedName}`,
				)
				.input('mime_type', sql.VarChar(150), 'application/pdf')
				.input('file_size', sql.BigInt, size)
				.input('actor_id', sql.VarChar(20), actorId).query(`
					INSERT INTO training_files (id, entity_type, entity_id, file_name, file_url, mime_type, file_size, created_by)
					VALUES (@id, @entity_type, @entity_id, @file_name, @file_url, @mime_type, @file_size, @actor_id)`);
			await tx
				.request()
				.input('id', sql.VarChar(20), docId)
				.input('trainee_id', sql.VarChar(20), trainee.id)
				.input('doc_type', sql.VarChar(30), PROFILE_DOC_TYPE)
				.input('file_id', sql.VarChar(20), fileId)
				.input('actor_id', sql.VarChar(20), actorId).query(`
					INSERT INTO trainee_documents (id, trainee_id, doc_type, file_id, status, created_by)
					VALUES (@id, @trainee_id, @doc_type, @file_id, 'approved', @actor_id)`);
		});
		return docId;
	} catch (err) {
		await fs.promises.unlink(dest).catch(() => {});
		throw err;
	}
};

const main = async () => {
	if (!dir || !listFile) {
		console.error(
			'Cách dùng: node scripts/import-trainee-dossiers.js <thư mục PDF> <danh-sach.xlsx> [--apply] [--verbose] [--allow-existing]',
		);
		process.exit(1);
	}
	const items = await readList();
	const pool = await getPool();
	const { trainees, docsByTrainee } = await loadTrainees(pool);
	const actorId = apply ? await findAdminActor(pool, sql) : null;

	const ok = [];
	const skipped = [];
	const usedTrainee = new Map();
	for (const item of items) {
		const label = `dòng ${item.line} · ${item.full_name}`;
		const skip = (reason) => skipped.push({ label, file: item.file, reason });
		const m = matchTrainee(item, trainees);
		if (m.error) {
			skip(m.error);
			continue;
		}
		const t = m.trainee;
		if (usedTrainee.has(t.id)) {
			skip(`trùng học viên ${t.id} với ${usedTrainee.get(t.id)}`);
			continue;
		}
		usedTrainee.set(t.id, label);
		const filePath = path.join(dir, item.file);
		const fileError = await checkFile(filePath, item);
		if (fileError) {
			skip(fileError);
			continue;
		}
		const size = fs.statSync(filePath).size;
		const existing = docsByTrainee.get(t.id) || [];
		if (existing.some((d) => d.file_name === item.file && Number(d.file_size) === size)) {
			skip(`${t.id} đã có đúng file này`);
			continue;
		}
		if (existing.length && !allowExisting) {
			skip(`${t.id} đã có ${existing.length} file hồ sơ khác (thêm --allow-existing để vẫn gắn)`);
			continue;
		}
		ok.push({ label, item, trainee: t, by: m.by, weak: !!m.weak, filePath });
	}

	console.log(
		`\nDanh sách: ${items.length} dòng · ${apply ? 'THỰC HIỆN' : 'XEM TRƯỚC (thêm --apply để ghi)'}\n`,
	);
	const weak = ok.filter((o) => o.weak);
	if (verbose || apply) {
		for (const o of ok.filter((x) => !x.weak))
			console.log(
				`  ✓ ${o.label} → ${o.trainee.id} (${o.by}, ClamAV: ${o.item.scan}) · ${o.item.file}`,
			);
	}
	// Ghép chỉ theo họ tên luôn in ra để kiểm tra, kể cả không --verbose
	if (weak.length) {
		console.log(`\nGhép chỉ theo họ tên ${weak.length} — kiểm tra đúng người trước khi --apply:`);
		for (const o of weak) {
			const t = o.trainee;
			console.log(
				`  ⚠ ${o.label} (sinh ${o.item.dob_text || '—'}, CCCD ${o.item.national_id || '—'})` +
					`\n      → ${t.id} ${t.full_name} (sinh ${t.dob || '—'}, CCCD ${t.national_id || '—'}) · ${o.by}`,
			);
		}
	}
	if (skipped.length) {
		console.log(`\nBỏ qua ${skipped.length}:`);
		for (const s of skipped) console.log(`  ✗ ${s.label} — ${s.reason}\n      ${s.file}`);
	}

	let done = 0;
	if (apply) {
		for (const o of ok) {
			try {
				await insertDocument(actorId, o.trainee, o.item, o.filePath);
				done++;
			} catch (err) {
				console.error(`  ! Lỗi khi gắn ${o.label} → ${o.trainee.id}: ${err.message}`);
			}
		}
	}
	console.log(
		`\nKết quả: ${apply ? `đã gắn ${done}/${ok.length}` : `sẽ gắn ${ok.length}`} file · bỏ qua ${skipped.length}\n`,
	);
	process.exit(apply && done < ok.length ? 1 : 0);
};

main().catch((err) => {
	console.error(err.message);
	process.exit(1);
});
