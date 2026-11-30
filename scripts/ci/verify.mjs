#!/usr/bin/env node
// Chạy TẠI MÁY các kiểm tra của CI cho phần đã đổi — bắt lỗi trước khi push.
// Push thẳng vào main thì CI chỉ báo SAU khi code đã lên (main đỏ, phải thêm commit
// "fix(ci)"); bí mật lỡ commit thì đã công khai trên repo public trước khi CI kịp chặn.
//
//   npm run verify                     phần đổi so với origin/main (cả chưa commit): kiểm tra nhanh + test backend
//   npm run verify -- --quick          bỏ test backend
//   npm run verify -- --full           thêm build production frontend
//   npm run verify -- --all            coi như mọi phần đều đổi
//   npm run verify -- --fix            tự sửa Prettier / ESLint trên file đã đổi rồi mới kiểm tra
//   npm run verify -- --base <ref>     so với ref khác origin/main
//   npm run verify -- --install-hooks  bật hook pre-push (npm install ở thư mục gốc tự làm)
//
// Hook .githooks/pre-push gọi với --pre-push: đọc ref sắp push từ stdin, kiểm tra
// đúng các commit sắp lên. Bỏ qua 1 lần khi thật gấp: git push --no-verify.
//
// Cùng lệnh với CI (check-*.yml) nên đạt ở đây ≈ đạt trên CI. Không làm ở đây (CI vẫn
// chạy): test PostgreSQL thật, nâng cấp DB, chạy thử image production, Semgrep, CodeQL,
// npm audit. Công cụ chạy bằng Docker (gitleaks, actionlint, zizmor, shellcheck,
// hadolint) chỉ chạy khi Docker đang bật; không có thì bỏ qua kèm cảnh báo.

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
process.chdir(ROOT);

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const PRE_PUSH = flag('--pre-push');
const QUICK = flag('--quick');
const FULL = flag('--full');
const ALL = flag('--all');
const FIX = flag('--fix');

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code) => (s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
const red = c('31');
const green = c('32');
const yellow = c('33');
const dim = c('2');
const bold = c('1');

// stdin bỏ qua (hook pre-push đọc stdin riêng); stderr nuốt (cảnh báo CRLF của Windows) — lỗi vẫn ném ra
const git = (...a) =>
  execFileSync('git', ['-c', 'core.safecrlf=false', ...a], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
const gitOk = (...a) => {
  try {
    return git(...a);
  } catch {
    return null;
  }
};
const ZERO = /^0+$/;
const isCommit = (ref) => gitOk('cat-file', '-e', `${ref}^{commit}`) !== null;

// ---------- bật hook ----------

if (flag('--install-hooks')) {
  if (gitOk('rev-parse', '--git-dir') === null) process.exit(0); // không phải repo git (vd. build Docker)
  const current = gitOk('config', '--get', 'core.hooksPath');
  if (current && current !== '.githooks') {
    console.log(yellow(`core.hooksPath đang là "${current}" — không ghi đè. Muốn dùng hook của repo: git config core.hooksPath .githooks`));
  } else if (current !== '.githooks') {
    git('config', 'core.hooksPath', '.githooks');
    console.log('Đã bật hook pre-push (.githooks/pre-push): npm run verify chạy trước mỗi lần git push.');
  }
  process.exit(0);
}

// ---------- phần đã đổi ----------

let base; // commit gốc để so (hygiene / migration / gitleaks)
let changed = []; // file đổi, đường dẫn từ gốc repo
const notes = [];

if (PRE_PUSH) {
  const lines = readFileSync(0, 'utf8').split('\n').filter(Boolean);
  const head = git('rev-parse', 'HEAD');
  const files = new Set();
  for (const line of lines) {
    const [, localSha, remoteRef, remoteSha] = line.split(' ');
    if (ZERO.test(localSha)) continue; // xoá nhánh trên remote
    if (localSha !== head) {
      // Push 1 ref khác thư mục đang checkout → không kiểm được đúng nội dung đó
      notes.push(`bỏ qua ${remoteRef}: commit ${localSha.slice(0, 7)} không phải HEAD — chỉ kiểm được bản đang checkout`);
      continue;
    }
    let from = !ZERO.test(remoteSha) && isCommit(remoteSha) ? remoteSha : null;
    if (!from) from = gitOk('merge-base', localSha, 'origin/main'); // nhánh mới
    if (!from) {
      notes.push(`${remoteRef}: không tìm được commit gốc — kiểm tra toàn bộ`);
      changed = null;
      break;
    }
    base = from;
    for (const f of git('diff', '--name-only', `${from}..${localSha}`).split('\n')) if (f) files.add(f);
  }
  if (changed !== null) changed = [...files];
  if (!lines.length || (changed && !changed.length && !base)) {
    console.log(dim('verify: không có commit nào để kiểm tra.'));
    process.exit(0);
  }
  const dirty = git('status', '--porcelain', '--untracked-files=no');
  if (dirty)
    notes.push('thư mục còn thay đổi CHƯA commit — kết quả tính cả chúng; CI chỉ thấy phần đã commit');
} else {
  const ref = opt('--base') ?? 'origin/main';
  base = gitOk('merge-base', 'HEAD', ref);
  if (!base) {
    notes.push(`không tìm được ${ref} — kiểm tra toàn bộ`);
    changed = null;
  } else {
    const files = new Set([
      ...git('diff', '--name-only', base).split('\n'),
      ...git('ls-files', '--others', '--exclude-standard').split('\n'),
    ]);
    files.delete('');
    changed = [...files];
  }
}
if (ALL) changed = null;

const touched = (re) => changed === null || changed.some((f) => re.test(f));
const parts = {
  ci: touched(/^(\.github\/workflows\/|scripts\/ci\/)/),
  backend: touched(/^(backend\/|infra\/postgresql\/)/),
  frontend: touched(/^frontend\//),
  workflows: touched(/^\.github\/(workflows|ci-tools)\//),
  shell: touched(/\.sh$|^\.githooks\//),
  dockerfile: touched(/(^|\/)Dockerfile$|^\.hadolint\.yaml$/),
};
// Sửa script / workflow CI → chạy mọi phần như CI (ci.yml, job changes)
if (parts.ci) parts.backend = parts.frontend = true;

if (changed !== null && !changed.length) {
  console.log(green('verify: không có thay đổi so với origin/main.'));
  process.exit(0);
}

// ---------- tự sửa ----------

const existing = (prefix, re) =>
  (changed ?? []).filter((f) => f.startsWith(prefix) && re.test(f) && existsSync(f)).map((f) => f.slice(prefix.length));

function runSync(cmd, cwd) {
  console.log(dim(`$ ${cmd}${cwd ? `   (${cwd})` : ''}`));
  try {
    execFileSync(cmd, { cwd, stdio: 'inherit', shell: true });
  } catch {
    /* lỗi còn lại sẽ hiện ở bước kiểm tra */
  }
}
// cmd.exe giới hạn ~8k ký tự 1 dòng lệnh → chia nhóm file
function runOnFiles(cmd, files, cwd) {
  for (let i = 0; i < files.length; i += 40)
    runSync(`${cmd} ${files.slice(i, i + 40).map((f) => JSON.stringify(f)).join(' ')}`, cwd);
}

if (FIX) {
  console.log(bold('Tự sửa định dạng / lint trên file đã đổi'));
  if (parts.backend && existsSync('backend/node_modules')) {
    if (changed === null) {
      runSync('npm run -s format', 'backend');
      runSync('npm run -s lint:fix', 'backend');
    } else {
      const js = existing('backend/', /\.js$/);
      if (js.length) {
        runOnFiles('npx prettier --write --log-level warn', js, 'backend');
        runOnFiles('npx eslint --fix', js, 'backend');
      }
    }
  }
  if (parts.frontend && existsSync('frontend/node_modules')) {
    const src = changed === null ? ['.'] : existing('frontend/', /\.(ts|tsx|js|jsx|mjs)$/);
    if (src.length) runOnFiles('npx eslint --fix', src, 'frontend');
  }
  console.log(yellow('Đã sửa xong — xem lại (git diff) rồi commit phần thay đổi.\n'));
}

// ---------- danh sách kiểm tra ----------

const tasks = [];
const skipped = [];
const add = (group, name, cmd, opts = {}) => tasks.push({ group, name, cmd, ...opts });
const node = (script, ...a) => [process.execPath, [script, ...a]];

// Toàn repo (rẻ, luôn chạy — giống job Phụ thuộc / Bí mật / Tuân thủ của CI)
add('Repo', 'Bí mật (file + chuỗi)', node('scripts/ci/check-secret-files.mjs'));
add('Repo', 'Chỉ bản chính thức', node('scripts/ci/check-stable-versions.mjs'));
add('Repo', 'Vệ sinh repo', node('scripts/ci/check-hygiene.mjs', ...(base ? [base] : [])));
if (base) add('Repo', 'Quy tắc migration', node('scripts/ci/check-migrations.mjs', base, 'HEAD'));
if (touched(/package(-lock)?\.json$|^\.github\/license-policy\.json$/))
  add('Repo', 'Giấy phép thư viện', node('scripts/ci/check-licenses.mjs'));

function needModules(dir) {
  if (existsSync(join(dir, 'node_modules'))) return true;
  skipped.push(`${dir}: chưa cài thư viện (cd ${dir} && npm ci) — bỏ qua kiểm tra ${dir}`);
  return false;
}

if (parts.backend && needModules('backend')) {
  const b = { cwd: 'backend' };
  add('Backend', 'ESLint', 'npm run -s lint', b);
  add('Backend', 'Prettier', 'npm run -s format:check', { ...b, hint: 'sửa: npm run verify -- --fix' });
  add('Backend', 'Kiểu (tsc)', 'npm run -s typecheck', b);
  add('Backend', 'Phân quyền route', 'npm run -s check:routes', b);
  add('Backend', 'Đường dẫn require', 'npm run -s check:requires', b);
  add('Backend', 'Hướng phụ thuộc module', 'npm run -s check:deps', b);
  if (!QUICK) add('Backend', 'Test', 'npm test', { ...b, heavy: true, env: { REDIS_HOST: '127.0.0.1', REDIS_PORT: '1' } });
}

if (parts.frontend && needModules('frontend')) {
  const f = { cwd: 'frontend', heavy: true };
  add('Frontend', 'Kiểu (tsc)', 'npx tsc -b', f);
  add('Frontend', 'ESLint', 'npm run -s lint', f);
  if (FULL) add('Frontend', 'Build production', 'npm run -s build', f);
}

// Công cụ chạy bằng Docker — image lấy từ .github/ci-tools/Dockerfile (cùng bản với CI)
const dockerOk = (() => {
  try {
    execFileSync('docker', ['info', '--format', '{{.ServerVersion}}'], { stdio: 'ignore', timeout: 15000 });
    return true;
  } catch {
    return false;
  }
})();
const toolImage = (name) =>
  readFileSync('.github/ci-tools/Dockerfile', 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim().split(/\s+/))
    .find((w) => w[0] === 'FROM' && w[3] === name)?.[1];
const mount = `${ROOT}:/repo:ro`;
const dockerTool = (group, name, tool, toolArgs, { network = 'none', ...o } = {}) => {
  if (!dockerOk) return skipped.push(`${name}: Docker chưa chạy — bỏ qua (CI vẫn kiểm)`);
  const image = toolImage(tool);
  if (!image) return skipped.push(`${name}: không thấy image "${tool}" trong .github/ci-tools/Dockerfile`);
  add(group, name, ['docker', ['run', '--rm', '--network', network, '-v', mount, '-w', '/repo', image, ...toolArgs]], o);
};

// Gitleaks trên đúng các commit sắp push. Worktree (.git là file) không mount được lịch sử → bỏ.
const gitDir = join(ROOT, '.git');
if (existsSync(gitDir) && statSync(gitDir).isDirectory()) {
  const range = base ? [`--log-opts=${base}..HEAD`] : [];
  dockerTool('Repo', 'Gitleaks', 'gitleaks', ['git', '/repo', '--redact', '--verbose', '--no-banner', ...range]);
} else skipped.push('Gitleaks: đang ở git worktree — bỏ qua (CI vẫn quét)');

if (parts.workflows) {
  dockerTool('Hạ tầng', 'actionlint', 'actionlint', ['-color']);
  dockerTool('Hạ tầng', 'zizmor', 'zizmor', ['--offline', '--min-severity', 'medium', '.github/workflows']);
}
if (parts.shell) {
  // Cùng danh sách với check-infra.yml (file mới chưa add thì CI cũng chưa thấy)
  const sh = git('ls-files', '*.sh', '.githooks/*').split('\n').filter(Boolean);
  if (sh.length) dockerTool('Hạ tầng', 'shellcheck', 'shellcheck', ['--severity=warning', ...sh]);
}
if (parts.dockerfile)
  dockerTool('Hạ tầng', 'hadolint', 'hadolint', ['hadolint', '--config', '.hadolint.yaml', 'backend/Dockerfile', 'frontend/Dockerfile']);

// ---------- chạy song song ----------

function run(task) {
  return new Promise((done) => {
    const start = Date.now();
    const [file, a, shell] = Array.isArray(task.cmd) ? [...task.cmd, false] : [task.cmd, [], true];
    const child = spawn(file, a, {
      cwd: task.cwd ? join(ROOT, task.cwd) : ROOT,
      shell,
      env: { ...process.env, ...task.env, FORCE_COLOR: color ? '1' : '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    const finish = (code) => done({ ...task, code, out, ms: Date.now() - start });
    child.on('error', (e) => finish((out += String(e), 1)));
    child.on('close', finish);
  });
}

const total = tasks.length;
const scope =
  changed === null ? 'toàn bộ repo' : `${changed.length} file đổi${base ? ` so với ${base.slice(0, 7)}` : ''}`;
console.log(bold(`verify: ${total} kiểm tra — ${scope}${QUICK ? ' (nhanh, bỏ test)' : ''}`));
for (const n of notes) console.log(yellow(`  ! ${n}`));

// Việc nặng (test, tsc/eslint frontend) giới hạn 2 cái cùng lúc để máy không treo
const LIMIT = Math.max(2, Math.min(6, Math.floor(cpus().length / 2)));
const results = [];
let running = 0;
let heavyRunning = 0;
await new Promise((all) => {
  const queue = [...tasks];
  const next = () => {
    if (!queue.length && !running) return all();
    while (running < LIMIT && queue.length) {
      const i = queue.findIndex((t) => !t.heavy || heavyRunning < 2);
      if (i === -1) break;
      const [t] = queue.splice(i, 1);
      running++;
      if (t.heavy) heavyRunning++;
      run(t).then((r) => {
        running--;
        if (t.heavy) heavyRunning--;
        results.push(r);
        const s = `${(r.ms / 1000).toFixed(1)}s`;
        console.log(`  ${r.code === 0 ? green('✔') : red('✘')} ${r.group} · ${r.name} ${dim(s)}`);
        next();
      });
    }
  };
  next();
});

for (const s of skipped) console.log(yellow(`  – ${s}`));

const failed = results.filter((r) => r.code !== 0);
if (!failed.length) {
  console.log(green(bold(`\nverify: đạt ${results.length}/${total}.`)));
  process.exit(0);
}

for (const r of failed) {
  const lines = r.out.trimEnd().split('\n');
  const shown = lines.length > 80 ? [dim(`… (bỏ ${lines.length - 80} dòng đầu)`), ...lines.slice(-80)] : lines;
  console.log(`\n${red(bold(`✘ ${r.group} · ${r.name}`))}${r.hint ? dim(`  — ${r.hint}`) : ''}`);
  console.log(shown.join('\n'));
}
console.log(red(bold(`\nverify: hỏng ${failed.length}/${total}: ${failed.map((r) => `${r.group} · ${r.name}`).join(', ')}`)));
if (PRE_PUSH)
  console.log(
    yellow('Push đã bị chặn — sửa rồi commit lại (định dạng/lint: npm run verify -- --fix).') +
      dim('\nThật gấp (CI vẫn chạy sau push): git push --no-verify'),
  );
process.exit(1);
