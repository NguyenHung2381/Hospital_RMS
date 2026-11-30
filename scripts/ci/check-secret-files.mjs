#!/usr/bin/env node
// Không commit bí mật / dữ liệu cá nhân. Dùng chung cho CI (check-secrets.yml) và
// máy dev (npm run verify, hook pre-push) — repo public: lọt lên GitHub là đã lộ.
// Không cần cài gì — đọc git.
//
//   node scripts/ci/check-secret-files.mjs
//
//   1. File không được có trong repo: .env, khoá (.key/.pem/.p12/.pfx, id_rsa...),
//      thư mục secrets/, bản backup DB (.bak/.dump/.mdf/.ldf), file xuất mật khẩu.
//   2. Chuỗi giống bí mật trong mã: hash bcrypt thật, khoá riêng PEM, chuỗi kết
//      nối SQL có mật khẩu.
// Gitleaks (check-secrets.yml) quét thêm theo bộ luật đầy đủ.

import { execFileSync } from 'node:child_process';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
const errors = [];

// ---------- 1 ----------
const BAD_FILE =
  /(^|\/)\.env(\.[a-z]+)?$|(^|\/)secrets\/|\.key$|\.pem$|\.p12$|\.pfx$|(^|\/)id_(rsa|ed25519|ecdsa)$|\.(bak|dump|mdf|ldf)$|_CHUA_MAT_KHAU\.csv$|staff_license_import_unmatched\.csv$/;
const files = git('ls-files', '-z').split('\0').filter(Boolean);
const badFiles = files.filter((f) => BAD_FILE.test(f) && !f.endsWith('.env.example'));
if (badFiles.length) errors.push(`File nhạy cảm bị commit (git rm --cached <file>, thêm vào .gitignore):\n  ${badFiles.join('\n  ')}`);

// ---------- 2 ----------
const SECRET_PATTERNS = [
  '\\$2[aby]\\$[0-9]{2}\\$[./A-Za-z0-9]{53}', // hash bcrypt
  '-----BEGIN [A-Z ]*PRIVATE KEY-----',
  '(Password|Pwd)=[^;{$ ]{4,};', // chuỗi kết nối SQL Server / ODBC
];
let hits = '';
try {
  hits = git('grep', '-nIE', SECRET_PATTERNS.join('|'), '--', '.', ':!**/package-lock.json').trim();
} catch (e) {
  if (e.status !== 1) throw e; // 1 = không có gì
}
if (hits) errors.push(`Có chuỗi giống bí mật:\n  ${hits.split('\n').join('\n  ')}`);

const gh = process.env.GITHUB_ACTIONS === 'true';
for (const e of errors) console.log(gh ? `::error::${e.replace(/\n/g, '%0A')}` : `LỖI  ${e}`);
if (errors.length) process.exit(1);
console.log(`Bí mật: đạt (${files.length} file)`);
