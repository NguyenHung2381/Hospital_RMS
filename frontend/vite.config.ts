import { createLogger, defineConfig, type Plugin, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import legacy from '@vitejs/plugin-legacy';
import svgr from 'vite-plugin-svgr';
import fs from 'fs';
import path from 'path';
import JavaScriptObfuscator from 'javascript-obfuscator';

// Đọc PORT từ .env của server, cho phép override qua biến môi trường VITE_API_PORT
function getApiPort(): string {
	if (process.env.VITE_API_PORT) return process.env.VITE_API_PORT;

	// 1. Try reading VITE_API_PORT from client's .env first
	const clientEnvPath = path.resolve(process.cwd(), '.env');
	if (fs.existsSync(clientEnvPath)) {
		const content = fs.readFileSync(clientEnvPath, 'utf8');
		const match = content.match(/^VITE_API_PORT=(\d+)/m);
		if (match) return match[1];
	}

	// 2. Fallback to server's .env
	const serverEnvPath = path.resolve(process.cwd(), '../backend/.env');
	if (fs.existsSync(serverEnvPath)) {
		const content = fs.readFileSync(serverEnvPath, 'utf8');
		const match = content.match(/^PORT=(\d+)/m);
		if (match) return match[1];
	}
	return '3001';
}

// Làm rối bundle JS trước khi ghi ra dist/ — chỉ áp dụng cho `vite build`
// (production), không chạy ở dev server (transform mỗi request sẽ rất chậm
// và vô nghĩa vì dev không deploy). Mức "trung bình": đổi tên biến + mã hoá
// chuỗi (base64) — đủ để cản người tò mò mở DevTools đọc thẳng logic, KHÔNG
// bật control-flow-flattening / dead-code injection vì làm bundle phình to
// và chậm đi rõ rệt trên 1 app nghiệp vụ nhiều màn hình như thế này.
// `ignoreImports: true` BẮT BUỘC: không đụng chuỗi đường dẫn trong import()
// động (React Router lazy-load từng trang) — thiếu cờ này sẽ vỡ code-splitting.
const obfuscatorPlugin = (): Plugin => ({
	name: 'obfuscator',
	apply: 'build',
	renderChunk(code, chunk) {
		if (!chunk.fileName.endsWith('.js')) return null;
		// Chunk chỉ gồm thư viện (react-dom, antd, pdfjs...): mã nguồn mở,
		// làm rối không giấu được gì mà chunk phình to, nén gzip kém hơn, chạy chậm hơn
		// (giải mã chuỗi base64 lúc chạy).
		if (chunk.moduleIds.length && chunk.moduleIds.every((id) => /[\\/]node_modules[\\/]/.test(id))) return null;
		const result = JavaScriptObfuscator.obfuscate(code, {
			compact: true,
			ignoreImports: true,
			identifierNamesGenerator: 'hexadecimal',
			renameGlobals: false,
			stringArray: true,
			stringArrayEncoding: ['base64'],
			stringArrayThreshold: 0.75,
			splitStrings: false,
			controlFlowFlattening: false,
			deadCodeInjection: false,
			disableConsoleOutput: false,
			numbersToExpressions: false,
			simplify: true,
			selfDefending: false,
		});
		return { code: result.getObfuscatedCode(), map: null };
	},
});

// `composes: x from './Other.module.css'` → postcss-modules chèn CSS của file kia vào
// dạng chuỗi (mất `from`), Vite cảnh báo url() trong đó có thể bị viết sai. Các file
// được composes (Button/Modal/Table/Badge...) không có url() nên cảnh báo vô hại — lọc
// đúng câu này, giữ nguyên mọi cảnh báo khác. Thêm url() vào file được composes thì
// gỡ bộ lọc này đi.
const logger = createLogger();
const loggerWarnOnce = logger.warnOnce;
logger.warnOnce = (msg, opts) => {
	if (msg.includes('did not pass the `from` option to `postcss.parse`')) return;
	loggerWarnOnce(msg, opts);
};

// Trình duyệt tối thiểu của bản production. Mặc định của Vite 8 chỉ nhắm Chrome/Edge 107+,
// Safari 16+ — máy bệnh viện còn nhiều Chrome/Cốc Cốc cũ (Windows 7 dừng ở Chrome 109, nhiều
// máy tắt cập nhật). Mốc 88 = mức antd 6 cần (CSS :where()); thấp hơn nữa antd vỡ giao diện.
//   - Cú pháp JS mới được hạ xuống (build.target do plugin-legacy đặt theo modernTargets).
//   - Hàm JS mới (structuredClone, Array.prototype.at...) được polyfill tự động theo đúng chỗ
//     mã dùng (modernPolyfills) — chỉ nạp phần trình duyệt thiếu, không thêm bản build legacy.
//   - CSS (lồng &, màu...) được hạ xuống theo cssTarget.
const MODERN_BROWSERS = 'chrome>=88, edge>=88, firefox>=78, safari>=14, chromeAndroid>=88, iOS>=14';
const CSS_TARGET = ['chrome88', 'edge88', 'firefox78', 'safari14'];

// Tên file build chỉ gồm hash nội dung (xem build/worker bên dưới).
const hashOnlyFileNames = {
	entryFileNames: 'assets/[hash].js',
	chunkFileNames: 'assets/[hash].js',
	assetFileNames: 'assets/[hash][extname]',
};

// Backend chết giữa chừng (nodemon khởi động lại, container restart) thì proxy của Vite
// KHÔNG đóng response phía trình duyệt: nó chỉ `proxyRes.pipe(res)`, mà pipe không kết
// thúc đích khi nguồn bị cắt ngang (aborted/error). Request ngắn thì vô hại, nhưng luồng
// SSE /api/v1/events treo vĩnh viễn — trình duyệt không thấy onerror nên không nối lại,
// mỗi lần restart lại chiếm thêm 1 trong 6 kết nối HTTP/1.1 tới localhost:5173, tới khi
// mọi API sau đó xếp hàng mãi (bảng đứng ở skeleton). Hủy luôn socket phía trình duyệt
// để nó nhận lỗi mạng: EventSource báo onerror và useRealtime xin vé mới nối lại.
// Chỉ ở dev server — production đi qua nginx, không dùng cấu hình này.
const dropClientWhenUpstreamDies: NonNullable<ProxyOptions['configure']> = (proxy) => {
	proxy.on('proxyRes', (proxyRes, _req, res) => {
		const drop = () => {
			if (!res.writableEnded) res.destroy();
		};
		proxyRes.on('error', drop);
		// `complete` = đã nhận đủ body; đóng khi chưa đủ nghĩa là upstream bị cắt ngang.
		proxyRes.on('close', () => {
			if (!proxyRes.complete) drop();
		});
	});
	// Lỗi xảy ra sau khi đã gửi header: handler mặc định của Vite chỉ trả 502 khi
	// header CHƯA gửi, còn lại bỏ mặc response treo. (Với WebSocket `res` là Socket.)
	proxy.on('error', (_err, _req, res) => {
		if ('headersSent' in res && res.headersSent && !res.writableEnded) res.destroy();
	});
};

const apiPort = getApiPort();
// Host của backend — mặc định 'localhost' (chạy native cùng máy).
// Trong Docker Compose, client và server là 2 container khác nhau nên cần
// override bằng tên service (vd: VITE_API_HOST=backend).
const apiHost = process.env.VITE_API_HOST || 'localhost';

export default defineConfig({
	customLogger: logger,
	plugins: [
		react(),
		// `icon: true` buộc mọi icon `*.svg?react` có kích thước nội tại 1em
		// (thay vì mặc định 300×150 của trình duyệt khi SVG chỉ có viewBox).
		// Các rule CSS `.parent svg { width/height }` sẵn có vẫn override bình thường.
		svgr({ svgrOptions: { icon: true } }),
		legacy({
			modernTargets: MODERN_BROWSERS,
			modernPolyfills: true,
			renderLegacyChunks: false,
		}),
		obfuscatorPlugin(),
		// DEV_HTTPS=true → dev server chạy HTTPS chứng chỉ tự ký. Cần khi mở từ điện
		// thoại qua IP LAN: trình duyệt (nhất là Safari iOS) chặn camera trên HTTP
		// không phải localhost → không quét QR trực tiếp được. Mặc định vẫn HTTP.
		process.env.DEV_HTTPS === 'true' && basicSsl(),
	],
	resolve: {
		alias: {
			'@': path.resolve(import.meta.dirname, './src'),
		},
	},
	// Chống dò cấu trúc mã qua DevTools (tab Sources / Network) ở bản production:
	//   sourcemap: false — KHÔNG sinh *.map, DevTools không dựng lại được cây src/
	//     gốc (ghi rõ dù đã là mặc định, để không ai lỡ bật lên khi debug).
	//   Tên file chỉ còn hash — mặc định Vite đặt tên chunk theo tên module
	//     (ActivityLogs-xxx.js, AdminLayout-xxx.js...) → nhìn danh sách file là
	//     đoán được toàn bộ trang/màn hình. Hash vẫn đổi theo nội dung nên cache
	//     1 năm ở nginx (location /assets/) vẫn đúng.
	// Trình duyệt bắt buộc tải JS/CSS về mới chạy được, nên KHÔNG thể giấu hẳn
	// file khỏi DevTools — chỉ làm nó vô nghĩa (kết hợp obfuscatorPlugin ở trên).
	build: {
		cssTarget: CSS_TARGET,
		sourcemap: false,
		rolldownOptions: {
			output: hashOnlyFileNames,
		},
	},
	// Web Worker (pow.worker, pdf.worker của pdfjs) được bundle riêng — cần đặt tên
	// lại ở đây, không thì vẫn lộ tên pdf.worker.min-xxx.js / pow.worker-xxx.js.
	worker: {
		rolldownOptions: { output: hashOnlyFileNames },
	},
	server: {
		host: true,
		allowedHosts: true,
		port: process.env.PORT ? Number(process.env.PORT) : 5173,
		// Biên dịch sẵn các trang nặng khi dev server khởi động, tránh transform
		// waterfall làm Suspense (thanh 92%) treo ở lần điều hướng đầu.
		warmup: {
			clientFiles: [
				'./src/features/topics/pages/Topic.tsx',
				'./src/features/council/pages/Council.tsx',
				'./src/features/dashboard/pages/OverviewDashboard.tsx',
				'./src/features/portal/pages/UserHome.tsx',
			],
		},
		// Bind mount qua Docker Desktop (WSL2) không phát native fs-events —
		// cần polling để HMR nhận ra thay đổi file. Chỉ bật khi chạy trong Docker.
		// Chu kỳ mặc định của chokidar là 100ms: ~700 lệnh stat() qua bind mount
		// mỗi 100ms chiếm hết threadpool libuv, khiến MỌI request tới dev server
		// (đọc file, DNS lookup của proxy /api) phải xếp hàng 200–900ms. Nới ra
		// 1s và bỏ qua thư mục build — HMR trễ tối đa ~1s, không đáng kể.
		watch:
			process.env.CHOKIDAR_USEPOLLING === 'true'
				? {
						usePolling: true,
						interval: 1000,
						binaryInterval: 3000,
						ignored: ['**/dist/**', '**/.git/**'],
					}
				: undefined,
		proxy: {
			// All API and static-upload requests are proxied to the Express backend.
			'/api': {
				target: `http://${apiHost}:${apiPort}`,
				changeOrigin: true,
				secure: false,
				// Gửi X-Forwarded-For để backend (TRUST_PROXY) lấy đúng IP máy khách.
				xfwd: true,
				configure: dropClientWhenUpstreamDies,
			},
			'/uploads': {
				target: `http://${apiHost}:${apiPort}`,
				changeOrigin: true,
				secure: false,
				xfwd: true,
				configure: dropClientWhenUpstreamDies,
			},
		},
	},
});
