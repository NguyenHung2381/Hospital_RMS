#!/usr/bin/env node
// Công cụ cho danh mục quyền src/permissions/catalog.js:
//
//   npm run gen:perm-types                   node scripts/permissions.js types
//     Sinh frontend/src/shared/types/permissions.generated.ts — frontend dùng PermissionKey
//     thay cho string để gõ sai tên quyền (vd "topic.approve") là lỗi biên dịch ngay.
//     Chạy lại mỗi khi sửa catalog.js; file sinh ra được commit cùng. Không cần DB.
//
//   npm run sync:permissions [-- --dry-run]  node scripts/permissions.js sync [--dry-run]
//     Đồng bộ catalog.js vào bảng permissions. Server tự làm việc này lúc khởi động;
//     dùng lệnh này để XEM TRƯỚC thay đổi (--dry-run: chỉ in kế hoạch, không ghi DB).
const fs = require('fs');
const path = require('path');

const genTypes = () => {
	const { ALL_PERMISSIONS } = require('../src/permissions/catalog');
	const out = path.join(__dirname, '../../frontend/src/shared/types/permissions.generated.ts');
	const keys = ALL_PERMISSIONS.map((p) => p.key);
	const content = `// FILE SINH TỰ ĐỘNG — KHÔNG SỬA TAY.
// Nguồn: backend/src/permissions/catalog.js — chạy \`npm run gen:perm-types\` trong backend.

export const PERMISSION_KEYS = [
${keys.map((k) => `\t'${k}',`).join('\n')}
] as const;

export type PermissionKey = (typeof PERMISSION_KEYS)[number];
`;
	fs.mkdirSync(path.dirname(out), { recursive: true });
	// Đọc thẳng, chưa có file thì coi như rỗng — không kiểm tra tồn tại trước (tránh race)
	let before = null;
	try {
		before = fs.readFileSync(out, 'utf8');
	} catch (err) {
		if (err.code !== 'ENOENT') throw err;
	}
	if (before === content) {
		console.log(`permissions.generated.ts đã cập nhật (${keys.length} quyền).`);
	} else {
		fs.writeFileSync(out, content);
		console.log(`✅ Đã ghi ${path.relative(process.cwd(), out)} (${keys.length} quyền).`);
	}
};

const sync = async () => {
	require('../src/config/loadEnv');
	const { findSchemaProblems } = require('../src/permissions');
	const { syncPermissions } = require('../src/permissions/sync');
	const dryRun = process.argv.includes('--dry-run');

	const problems = await findSchemaProblems();
	if (problems.length)
		throw new Error(
			`CSDL chưa nâng cấp — chạy npm run migrate trước:\n  - ${problems.join('\n  - ')}`,
		);
	const result = await syncPermissions({ dryRun });
	console.log(dryRun ? '── KẾ HOẠCH (dry-run, chưa ghi gì) ──' : '── ĐÃ THỰC HIỆN ──');
	if (result.inserted.length) console.log(`• Quyền mới từ catalog: ${result.inserted.join(', ')}`);
	if (result.updated.length) console.log(`• Cập nhật tên/nhóm: ${result.updated.length} quyền`);
	if (!result.inserted.length && !result.updated.length)
		console.log('• Danh mục quyền đã khớp catalog.');
	for (const w of result.warnings) console.warn(`⚠️  ${w}`);
};

const COMMANDS = { types: genTypes, sync };
const run = COMMANDS[process.argv[2]];
if (!run) {
	console.error(`Cách dùng: node scripts/permissions.js <${Object.keys(COMMANDS).join(' | ')}>`);
	process.exit(2);
}
Promise.resolve()
	.then(run)
	.then(() => process.exit(0))
	.catch((err) => {
		console.error(`❌ ${err.message}`);
		process.exit(1);
	});
