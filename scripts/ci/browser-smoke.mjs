#!/usr/bin/env node
// Mở các trang bằng Chrome headless thật, bắt lỗi chỉ lộ ra trong trình duyệt:
// trang trắng (React không render), lỗi JS lúc chạy, CSP chặn script/style/ảnh,
// thiếu chunk JS/CSS (lazy import), console.error. Không cần gói npm: nói chuyện
// thẳng với Chrome qua DevTools Protocol (WebSocket có sẵn từ Node 22).
//
//   node browser-smoke.mjs <cdp http://127.0.0.1:9222> <base http://127.0.0.1:18081> /đường-dẫn ...
//
// Luồng sau đăng nhập (tùy chọn, đặt đủ 4 biến môi trường — mật khẩu không đi qua
// tham số dòng lệnh): mở /login?from=<SMOKE_LOGIN_PATH>, gõ tài khoản vào form thật,
// bấm Đăng nhập, chờ app tự chuyển tới SMOKE_LOGIN_PATH (chuyển trong SPA — access
// token chỉ nằm trong bộ nhớ, tải lại trang là mất) và trang hiện chuỗi
// SMOKE_LOGIN_EXPECT (bản ghi chèn sẵn). Trang trắng / lỗi render / API hỏng đều làm
// chuỗi đó không xuất hiện.
//   SMOKE_LOGIN_USER  SMOKE_LOGIN_PASSWORD  SMOKE_LOGIN_PATH  SMOKE_LOGIN_EXPECT
//
// Bỏ qua: API trả 401/403 (trang công khai thử phiên đăng nhập là bình thường).
// Thoát 1 nếu có lỗi.

const [cdp, base, ...paths] = process.argv.slice(2);
if (!cdp || !base || !paths.length) {
  console.error('Cách dùng: node browser-smoke.mjs <cdp-url> <base-url> /path ...');
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function cdpTarget() {
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(`${cdp}/json/new?about:blank`, { method: 'PUT' });
      if (res.ok) return (await res.json()).webSocketDebuggerUrl;
    } catch {
      /* Chrome chưa sẵn sàng */
    }
    await sleep(1000);
  }
  throw new Error(`Không kết nối được Chrome DevTools ở ${cdp}`);
}

const ws = new WebSocket(await cdpTarget());
await new Promise((resolve, reject) => {
  ws.onopen = resolve;
  ws.onerror = () => reject(new Error('WebSocket DevTools lỗi'));
});

let nextId = 1;
const pending = new Map();
const listeners = [];
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message));
    else resolve(msg.result);
  } else if (msg.method) for (const fn of listeners) fn(msg.method, msg.params);
};
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

let problems = [];
let loaded = false;
const urls = new Map();
const expectedApi = (url = '', text = '') => /\/api\//.test(url) && /\b40[13]\b/.test(text);
listeners.push((method, p) => {
  if (method === 'Page.loadEventFired') loaded = true;
  if (method === 'Runtime.exceptionThrown') {
    const d = p.exceptionDetails;
    problems.push(`lỗi JS: ${d.exception?.description?.split('\n')[0] ?? d.text}`);
  }
  if (method === 'Runtime.consoleAPICalled' && p.type === 'error')
    problems.push(`console.error: ${p.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300)}`);
  if (method === 'Log.entryAdded' && p.entry.level === 'error') {
    const { source, text, url } = p.entry;
    if (source === 'network' && expectedApi(url, text)) return;
    // frontend/nginx.conf cố ý gửi Permissions-Policy sai cú pháp để vô hiệu header
    // camera=() của reverse proxy production — Chrome báo lỗi parse, là dự kiến
    if (source === 'security' && text.startsWith('Error with Permissions-Policy header: Parse of permissions policy failed'))
      return;
    problems.push(`${source}: ${text}${url ? ` (${url})` : ''}`.slice(0, 400));
  }
  if (method === 'Network.requestWillBeSent') urls.set(p.requestId, p.request.url);
  if (method === 'Network.loadingFailed' && p.blockedReason)
    problems.push(`bị chặn (${p.blockedReason}): ${urls.get(p.requestId) ?? p.requestId}`);
  if (method === 'Network.responseReceived') {
    const { url, status } = p.response;
    if (status >= 400 && !(status === 401 || status === 403) && ['Script', 'Stylesheet', 'Document', 'Font'].includes(p.type))
      problems.push(`${p.type} ${url} trả ${status}`);
  }
});

await send('Page.enable');
await send('Runtime.enable');
await send('Log.enable');
await send('Network.enable');

const evaluate = async (expression) => {
  const { result, exceptionDetails } = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
};
const rootLength = () =>
  evaluate("(() => { const r = document.getElementById('root'); return r ? r.innerText.trim().length : -1 })()");
// Chờ tới khi biểu thức (chạy trong trang) trả truthy; hết giờ trả giá trị cuối
const waitFor = async (expression, ms) => {
  let value;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) {
    value = await evaluate(expression).catch(() => undefined);
    if (value) return value;
  }
  return value;
};
const openPage = async (url) => {
  loaded = false;
  await send('Page.navigate', { url });
  for (let i = 0; i < 150 && !loaded; i++) await sleep(100);
  if (!loaded) problems.push('trang không tải xong sau 15 giây');
};
const checkRoot = (len) => {
  if (len === -1) problems.push('không có #root');
  else if (len === 0) problems.push('trang trắng — #root không có nội dung (React không render)');
};

let failed = 0;
const report = (label, okDetail) => {
  if (problems.length) {
    failed++;
    console.log(`✗ ${label}`);
    for (const pr of [...new Set(problems)]) console.log(`    ${pr}`);
  } else console.log(`✓ ${label} (${okDetail})`);
};

for (const path of paths) {
  problems = [];
  await openPage(base + path);
  await sleep(2500); // chờ lazy chunk + gọi API đầu trang
  const len = await rootLength();
  checkRoot(len);
  report(path, `${len} ký tự`);
}

const login = {
  user: process.env.SMOKE_LOGIN_USER,
  password: process.env.SMOKE_LOGIN_PASSWORD,
  path: process.env.SMOKE_LOGIN_PATH,
  expect: process.env.SMOKE_LOGIN_EXPECT,
};
if (Object.values(login).some(Boolean)) {
  problems = [];
  const label = `đăng nhập → ${login.path}`;
  try {
    if (!Object.values(login).every(Boolean))
      throw new Error('thiếu biến SMOKE_LOGIN_USER / _PASSWORD / _PATH / _EXPECT');
    // Phiên sạch: không mang cookie (refresh token) từ lần chạy khác
    await send('Network.clearBrowserCookies');
    await openPage(`${base}/login?from=${encodeURIComponent(login.path)}`);
    if (!(await waitFor("!!document.querySelector('#login-form #username')", 10000)))
      throw new Error('không thấy form đăng nhập (#login-form #username)');
    // Gõ như người dùng (sự kiện input thật → onChange của React), không gán value
    for (const [id, text] of [
      ['username', login.user],
      ['password', login.password],
    ]) {
      await evaluate(`document.getElementById(${JSON.stringify(id)}).focus()`);
      await send('Input.insertText', { text });
    }
    await evaluate("document.querySelector('#login-form button[type=submit]').click()");
    const want = JSON.stringify(login.path);
    const expect = JSON.stringify(login.expect);
    // Có thể phải giải thử thách chống dò (Web Worker) trước khi gửi → chờ rộng tay
    const arrived = await waitFor(`location.pathname === ${want}`, 30000);
    // Tìm trong vùng nội dung chính (<main id="main"> — mọi layout đều có), không phải cả
    // #root: khung menu / thanh trên vẫn render khi chính màn hình bị trắng
    const shown = arrived && (await waitFor(`document.getElementById('main')?.innerText.includes(${expect})`, 20000));
    if (!shown) {
      const state = await evaluate(`(() => {
        const r = document.getElementById('root');
        const m = document.getElementById('main');
        const alerts = [...document.querySelectorAll('[role=alert]')].map((e) => e.innerText.trim()).filter(Boolean);
        return { path: location.pathname + location.search, len: r ? r.innerText.trim().length : -1,
          main: m ? m.innerText.trim().replace(/\\s+/g, ' ').slice(0, 200) : null, alerts };
      })()`);
      problems.push(
        arrived
          ? `không thấy bản ghi chèn sẵn "${login.expect}" trong <main> của ${login.path} sau 20 giây`
          : `đăng nhập không chuyển tới ${login.path} sau 30 giây (đang ở ${state.path})`,
      );
      checkRoot(state.len);
      if (state.main === null) problems.push('không có <main id="main"> — layout không render');
      else if (!state.main) problems.push('vùng nội dung chính trắng — <main> không có chữ (màn hình không render)');
      else problems.push(`<main> đang hiện: ${state.main}`);
      if (state.alerts.length) problems.push(`thông báo trên trang: ${state.alerts.join(' | ').slice(0, 300)}`);
    }
    await sleep(1500); // bắt lỗi JS / console.error của các lệnh gọi API sau khi hiện
  } catch (err) {
    problems.push(err.message);
  }
  report(label, `thấy "${login.expect}"`);
}

ws.close();
process.exit(failed ? 1 : 0);
