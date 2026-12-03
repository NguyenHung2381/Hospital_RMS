#!/usr/bin/env node
// Kiểm tra tĩnh mã backend — không cần DB / Redis, chạy trong CI (check-backend.yml) và
// scripts/ci/verify.mjs. Mỗi lần gọi 1 lệnh con (routes / requires nạp app nên không gộp
// chung 1 tiến trình được):
//
//   npm run check:routes [-- --list]   node scripts/check.js routes [--list]
//   npm run check:requires             node scripts/check.js requires
//   npm run check:deps                 node scripts/check.js deps
//
// routes — độ phủ phân quyền của MỌI route Express:
//   - Route có authorizePermission(...) → OK (quyền phải có trong catalog).
//   - Route chỉ có authenticate (không đòi quyền cụ thể) → phải được liệt kê trong
//     src/permissions/routePolicy.js mục authOnly, kèm lý do.
//   - Route không có authenticate → phải nằm trong mục public, kèm lý do.
//   Route mới thêm mà quên guard sẽ làm lệnh FAIL. --list in cả bảng route.
//
// requires — nạp (require) lần lượt MỌI file .js trong src/ để bắt sớm lỗi đường dẫn
//   require sai (vd sau khi di chuyển file giữa các module). Lỗi kiểu này chỉ lộ ra khi
//   đúng đoạn code đó chạy (require lười trong thân hàm thì còn muộn hơn), nên ngoài việc
//   nạp file còn dò mọi chuỗi require('./...') / require('../...') và kiểm tra đích có
//   tồn tại. Bỏ qua server.js, cluster.js (khởi động HTTP server / fork worker).
//
// deps — hướng phụ thuộc giữa các phần của src/ (đọc mọi require tương đối):
//   1. Không có vòng require ở mức file (chỉ tính require đầu file; require trong thân
//      hàm là cách cố ý phá vòng nên được bỏ qua).
//   2. Module LÕI chỉ phụ thuộc module lõi khác.
//   3. Module TỔNG HỢP (đọc chéo nhiều module) chỉ được module tổng hợp khác dùng.
//   4. Hạ tầng (config, utils, middlewares, permissions, shared, database) chỉ dùng
//      module lõi — không phụ thuộc nghiệp vụ.
//   5. Không có 2 module phụ thuộc nhau 2 chiều ở tầng nghiệp vụ (bỏ qua file
//      *.routes.js / *.docs.js: route được gọi service của module khác).
//   Xem README backend, mục "Quy ước module".
//
// Thoát mã 1 khi có lỗi.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src');

const walk = (dir) =>
	fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
		const p = path.join(dir, d.name);
		if (d.isDirectory()) return walk(p);
		return d.name.endsWith('.js') ? [p] : [];
	});
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');

const report = (failures, title, okMessage) => {
	if (failures.length) {
		console.error(`\n❌ ${failures.length} ${title}:`);
		for (const f of failures) console.error(`   - ${f}`);
		process.exit(1);
	}
	console.log(`✅ ${okMessage}`);
	process.exit(0);
};

// routes / requires nạp app.js — app DỪNG tiến trình khi thiếu biến bắt buộc, nên trên
// máy không có .env (CI) điền giá trị giữ chỗ (lib/static-check-env.js).
const loadStaticEnv = () => {
	process.env.NODE_ENV = process.env.NODE_ENV || 'development';
	require('dotenv').config({ path: path.join(ROOT, '.env'), quiet: true });
	require('./lib/static-check-env');
};

// ── routes ──────────────────────────────────────────────────────────────
const checkRoutes = () => {
	loadStaticEnv();
	// routeWalker phải nạp trước app để ghi lại đường mount của router (Express 5)
	const { listRoutes } = require('../src/permissions/routeWalker');
	const app = require('../src/app');
	const { isKnownKey } = require('../src/permissions/catalog');
	const policy = require('../src/permissions/routePolicy');

	const showList = process.argv.includes('--list');
	const failures = [];
	const used = new Set();
	const rows = [];
	for (const r of listRoutes(app)) {
		const id = `${r.method} ${r.path}`;
		let status;
		if (r.perms.length) {
			const keys = r.perms.map(([res, act]) => `${res}:${act}`);
			const unknown = keys.filter((k) => !isKnownKey(k));
			status = keys.join(' | ');
			if (unknown.length)
				failures.push(`${id} — quyền không có trong catalog: ${unknown.join(', ')}`);
			if (!r.auth)
				failures.push(`${id} — có authorizePermission nhưng thiếu authenticate trước đó`);
		} else if (r.auth) {
			status = 'authOnly';
			if (policy.authOnly[id]) used.add(id);
			else failures.push(`${id} — chỉ yêu cầu đăng nhập, chưa khai báo trong routePolicy.authOnly`);
		} else {
			status = 'public';
			if (policy.public[id]) used.add(id);
			else failures.push(`${id} — KHÔNG yêu cầu đăng nhập, chưa khai báo trong routePolicy.public`);
		}
		rows.push([id, status]);
	}

	if (showList) {
		const width = Math.max(...rows.map(([id]) => id.length));
		for (const [id, status] of rows) console.log(`${id.padEnd(width)}  ${status}`);
		console.log('');
	}
	const count = (s) => rows.filter(([, st]) => st === s).length;
	const authOnly = count('authOnly');
	const pub = count('public');
	console.log(
		`Tổng ${rows.length} route: ${rows.length - authOnly - pub} có kiểm tra quyền, ${authOnly} chỉ cần đăng nhập, ${pub} công khai.`,
	);
	for (const id of [...Object.keys(policy.authOnly), ...Object.keys(policy.public)])
		if (!used.has(id)) console.warn(`⚠️  routePolicy khai báo route không còn tồn tại: ${id}`);
	report(failures, 'route chưa đạt', 'Mọi route đều đã khai báo phân quyền.');
};

// ── requires ────────────────────────────────────────────────────────────
const checkRequires = () => {
	process.env.JOBS_ENABLED = 'false';
	loadStaticEnv();
	const skip = new Set(['server.js', 'cluster.js'].map((f) => path.join(SRC, f)));
	const files = walk(SRC).filter((f) => !skip.has(f));
	const exists = (p) =>
		[p, `${p}.js`, path.join(p, 'index.js')].some(
			(c) => fs.existsSync(c) && fs.statSync(c).isFile(),
		);
	const failures = [];

	// 1) Đích của mọi require tương đối phải tồn tại (kể cả require lười trong hàm)
	const RE = /require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g;
	for (const f of files) {
		for (const m of fs.readFileSync(f, 'utf8').matchAll(RE)) {
			if (!exists(path.resolve(path.dirname(f), m[1])))
				failures.push(`${rel(f)} — không tìm thấy ${m[1]}`);
		}
	}
	// 2) Nạp thật từng file (bắt lỗi khi khởi tạo module)
	for (const f of files) {
		try {
			require(f);
		} catch (err) {
			failures.push(`${rel(f)} — ${err.message.split('\n')[0]}`);
		}
	}
	report(failures, 'lỗi nạp module', `Nạp được cả ${files.length} file trong src/.`);
};

// ── deps ────────────────────────────────────────────────────────────────
const CORE = new Set([
	'events',
	'settings',
	'notifications',
	'audit',
	'access',
	'persons',
	'signing',
]);
const AGGREGATE = new Set(['portal', 'public', 'dashboard']);
const INFRA = new Set(['config', 'utils', 'middlewares', 'permissions', 'shared', 'database']);

const checkDeps = () => {
	const espree = require('espree');
	const visit = (node, fn) => {
		if (!node || typeof node.type !== 'string') return;
		fn(node);
		for (const key of Object.keys(node)) {
			const v = node[key];
			if (Array.isArray(v)) v.forEach((c) => visit(c, fn));
			else if (v && typeof v.type === 'string') visit(v, fn);
		}
	};
	// 'modules/<tên>' → tên module; còn lại → thư mục cấp 1 (config, utils...) hoặc tên file gốc
	const partOf = (f) => {
		const parts = path.relative(SRC, f).split(path.sep);
		return parts[0] === 'modules'
			? { kind: 'module', name: parts[1] }
			: { kind: 'top', name: parts[0] };
	};
	const isRouteFile = (f) => /\.(routes|docs)\.js$/.test(f);

	const files = walk(SRC);
	const edges = new Map();
	for (const file of files) {
		const ast = espree.parse(fs.readFileSync(file, 'utf8'), { ecmaVersion: 2024, range: true });
		const fnRanges = [];
		visit(ast, (n) => {
			if (/Function/.test(n.type)) fnRanges.push(n.range);
		});
		const out = [];
		visit(ast, (n) => {
			const arg =
				n.type === 'CallExpression' && n.callee.name === 'require' ? n.arguments[0] : null;
			if (arg?.type !== 'Literal' || !String(arg.value).startsWith('.')) return;
			let to = path.resolve(path.dirname(file), arg.value);
			if (!to.endsWith('.js'))
				to = fs.existsSync(`${to}.js`) ? `${to}.js` : path.join(to, 'index.js');
			out.push({ to, lazy: fnRanges.some(([a, b]) => a < n.range[0] && n.range[1] < b) });
		});
		edges.set(file, out);
	}

	const failures = [];

	// 1. Vòng require (đầu file)
	const state = new Map();
	const stack = [];
	const dfs = (f) => {
		state.set(f, 'open');
		stack.push(f);
		for (const { to, lazy } of edges.get(f) ?? []) {
			if (lazy || !edges.has(to)) continue;
			if (state.get(to) === 'open') {
				failures.push(
					`vòng require: ${[...stack.slice(stack.indexOf(to)), to].map(rel).join(' → ')}`,
				);
			} else if (!state.has(to)) dfs(to);
		}
		stack.pop();
		state.set(f, 'done');
	};
	for (const f of files) if (!state.has(f)) dfs(f);

	// 2–4. Hướng phụ thuộc
	const moduleEdges = new Map(); // "a→b" → ví dụ 1 cặp file (tầng nghiệp vụ)
	for (const [from, list] of edges) {
		const a = partOf(from);
		for (const { to } of list) {
			const b = partOf(to);
			if (b.kind !== 'module' || (a.kind === 'module' && a.name === b.name)) continue;
			const where = `${rel(from)} → ${rel(to)}`;
			if (a.kind === 'module') {
				if (CORE.has(a.name) && !CORE.has(b.name))
					failures.push(`module lõi '${a.name}' phụ thuộc module nghiệp vụ '${b.name}': ${where}`);
				if (AGGREGATE.has(b.name) && !AGGREGATE.has(a.name))
					failures.push(
						`'${a.name}' dùng module tổng hợp '${b.name}' (chỉ tổng hợp → nghiệp vụ): ${where}`,
					);
				if (!isRouteFile(from)) {
					const key = `${a.name}→${b.name}`;
					if (!moduleEdges.has(key)) moduleEdges.set(key, where);
				}
			} else if (INFRA.has(a.name) && !CORE.has(b.name)) {
				failures.push(`hạ tầng '${a.name}' phụ thuộc module nghiệp vụ '${b.name}': ${where}`);
			}
		}
	}

	// 5. Hai chiều giữa 2 module (tầng nghiệp vụ)
	for (const [key, where] of moduleEdges) {
		const [a, b] = key.split('→');
		if (a < b && moduleEdges.has(`${b}→${a}`))
			failures.push(
				`'${a}' ⇄ '${b}' phụ thuộc 2 chiều: ${where} | ${moduleEdges.get(`${b}→${a}`)}`,
			);
	}

	const total = [...edges.values()].reduce((n, l) => n + l.length, 0);
	console.log(
		`${files.length} file, ${total} require tương đối, ${moduleEdges.size} cặp module (tầng nghiệp vụ).`,
	);
	report(failures, 'vi phạm', 'Hướng phụ thuộc đúng quy ước, không có vòng require.');
};

const COMMANDS = { routes: checkRoutes, requires: checkRequires, deps: checkDeps };
const run = COMMANDS[process.argv[2]];
if (!run) {
	console.error(`Cách dùng: node scripts/check.js <${Object.keys(COMMANDS).join(' | ')}>`);
	process.exit(2);
}
run();
