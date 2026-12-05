#!/usr/bin/env node
// Mã hóa các file giấy tờ cá nhân đã lưu TRƯỚC khi có utils/fileCrypto.js: training_files thuộc
// hồ sơ đăng ký khóa học ('course_registration') và hồ sơ học viên ('trainee_document'). File mới
// đã được mã hóa lúc lưu; ứng dụng đọc được cả file cũ lẫn mới nên chạy lúc nào cũng được.
// Chạy lại nhiều lần không sao (bỏ qua file đã mã hóa). File thiếu trên đĩa được báo và bỏ qua.
//
// TRƯỚC KHI CHẠY: sao lưu khóa (FILES_ENC_KEY hoặc secrets/files.key — tự sinh ở lần đầu backend
// lưu giấy tờ hoặc lần đầu chạy script này). Mất khóa = mất mọi file đã mã hóa.
//
// Mặc định CHỈ XEM (đếm), --apply để ghi. Phải chạy ở nơi có thư mục uploads và cùng khóa với
// backend — tức trong container backend:
//   docker compose exec backend node scripts/encrypt-uploads.js            # xem trước
//   docker compose exec backend node scripts/encrypt-uploads.js --apply    # thực hiện
//   (production: docker compose -f docker-compose.prod.yml exec backend node scripts/encrypt-uploads.js --apply)
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });

const { getPool, sql } = require('../src/config/db');
const { UPLOADS_ROOT } = require('../src/utils/uploadPaths');
const fileCrypto = require('../src/utils/fileCrypto');

const apply = process.argv.includes('--apply');

const diskPathOf = (fileUrl) => {
	if (!fileUrl || !String(fileUrl).startsWith('/uploads/')) return null;
	const abs = path.resolve(UPLOADS_ROOT, String(fileUrl).slice('/uploads/'.length));
	return abs.startsWith(UPLOADS_ROOT + path.sep) ? abs : null;
};

const main = async () => {
	const pool = await getPool();
	const entities = [...fileCrypto.ENCRYPTED_ENTITIES];
	const req = pool.request();
	entities.forEach((e, i) => req.input(`e${i}`, sql.VarChar(30), e));
	const rows = (
		await req.query(
			`SELECT id, file_url FROM training_files
			 WHERE is_deleted = 'false' AND entity_type IN (${entities.map((_, i) => `@e${i}`).join(', ')})
			 ORDER BY id`,
		)
	).recordset;

	const count = { total: rows.length, encrypted: 0, plain: 0, done: 0, missing: 0, failed: 0 };
	for (const row of rows) {
		const abs = diskPathOf(row.file_url);
		let head;
		try {
			if (!abs) throw Object.assign(new Error('đường dẫn lạ'), { code: 'ENOENT' });
			const fd = await fs.promises.open(abs, 'r');
			head = Buffer.alloc(64);
			const { bytesRead } = await fd.read(head, 0, 64, 0);
			await fd.close();
			head = head.subarray(0, bytesRead);
		} catch (err) {
			count.missing++;
			if (err.code !== 'ENOENT') console.warn(`  ! ${row.id} ${row.file_url}: ${err.message}`);
			continue;
		}
		// 64 byte đầu đủ chứa phần đầu bản mã (MAGIC + iv + tag)
		if (fileCrypto.isEncrypted(head)) {
			count.encrypted++;
			continue;
		}
		count.plain++;
		if (!apply) continue;
		try {
			if (await fileCrypto.encryptFile(abs, { force: true })) count.done++;
		} catch (err) {
			count.failed++;
			console.warn(`  ! ${row.id} ${row.file_url}: ${err.message}`);
		}
	}
	console.log(
		`${count.total} file giấy tờ · đã mã hóa từ trước ${count.encrypted} · chưa mã hóa ${count.plain}` +
			` · thiếu trên đĩa ${count.missing}` +
			(apply
				? ` · vừa mã hóa ${count.done} · lỗi ${count.failed}`
				: ' — chạy lại với --apply để mã hóa'),
	);
	await pool.close();
	process.exit(count.failed ? 1 : 0);
};

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
