// URL có chữ ký cho file trong /uploads (kiểu S3 presigned URL).
//
// File được mở bằng <a href>/<img src> nên không gắn được header Bearer —
// thay vào đó mọi đường dẫn /uploads/... trong response API được ký HMAC kèm
// hạn dùng. Kiểm tra quyền nằm ở API trả về đường dẫn (ai xem được danh sách
// file mới nhận được link); /uploads chỉ phục vụ khi chữ ký hợp lệ và còn hạn.
// Link lộ ra ngoài chỉ dùng được tới khi hết hạn, không còn vĩnh viễn như trước.
//
// Hạn dùng được làm tròn theo khung TTL để cùng một file cho ra cùng một URL
// trong suốt khung đó (trình duyệt cache được ảnh, React không re-render vô
// ích). Link luôn còn sống ít nhất TTL và tối đa 2×TTL.
const crypto = require('crypto');
const { keyFor } = require('./keys');

const TTL_SEC = Number(process.env.UPLOAD_URL_TTL_SEC) || 4 * 60 * 60;
// Link ký là bearer token, không gắn người xem — sau khi bị thu quyền vẫn mở được tới 2×TTL.
// Thư mục chứa giấy tờ cá nhân (hồ sơ đăng ký khóa học, hồ sơ học viên, chứng từ học phí) dùng
// TTL ngắn hơn (rà bảo mật H010): mặc định 1 giờ ⇒ link sống 1–2 giờ, vẫn đủ cho một phiên xem
// hồ sơ; tải lại danh sách là nhận link mới. Không rút xuống vài phút vì trang danh sách mở lâu
// rồi mới bấm file sẽ gặp 403. Không vượt TTL thường.
const SENSITIVE_TTL_SEC = Math.min(
	Number(process.env.UPLOAD_URL_SENSITIVE_TTL_SEC) || 60 * 60,
	TTL_SEC,
);
const SENSITIVE_PREFIX =
	/^\/uploads\/training\/(course_registration|trainee_document|tuition_payment)\//;
// Văn bản trình ký KHÔNG bao giờ phục vụ qua /uploads (signRequestStorage.js chỉ cho tải qua API
// có kiểm quyền hồ sơ) — không ký, và từ chối nếu ai đó dựng được link.
const NEVER_SERVED = /^\/uploads\/sign-requests(\/|$)/;
const ttlFor = (pathname) => (SENSITIVE_PREFIX.test(pathname) ? SENSITIVE_TTL_SEC : TTL_SEC);

// Không đặt UPLOAD_URL_SECRET thì dùng khóa dẫn xuất riêng (utils/keys.js), không
// dùng thẳng JWT_SECRET — chữ ký link file không được trùng khóa với token khác.
const secret = () => process.env.UPLOAD_URL_SECRET || keyFor('upload-url');

const hmac = (pathname, exp) =>
	crypto.createHmac('sha256', secret()).update(`${pathname}\n${exp}`).digest('base64url');

// pathname dạng "/uploads/topics/<id>/<file>" (đã bỏ query cũ nếu có).
const signPath = (pathname) => {
	if (NEVER_SERVED.test(pathname)) return pathname;
	const ttl = ttlFor(pathname);
	const now = Math.floor(Date.now() / 1000);
	const exp = (Math.floor(now / ttl) + 2) * ttl;
	return `${pathname}?exp=${exp}&sig=${hmac(pathname, exp)}`;
};

// "/uploads/..." ở đầu chuỗi (file_url) hoặc trong src="/uploads/..." của HTML
// nhận xét. Query cũ (chữ ký hết hạn lỡ bị lưu lại) bị thay bằng chữ ký mới.
const WHOLE = /^(\/uploads\/[^?#\s"'<>]+)(\?[^#\s"'<>]*)?$/;
const IN_HTML = /(["'])(\/uploads\/[^?#\s"'<>]+)(\?[^#\s"'<>]*)?\1/g;

// CHỈ ký ở các trường file do server tự ghi đường dẫn. Ký mọi chuỗi thì bất kỳ ô
// nhập tự do nào (họ tên, ghi chú...) cũng thành "máy ký link": gõ đường dẫn file
// của người khác vào, đọc lại là nhận link hợp lệ. Thêm trường file mới ⇒ thêm tên vào đây.
//   file_url / evidence_file_url — files, training_files (tên lưu do server sinh)
//   image_url — question_bank (toStoredUploadPath giới hạn thư mục)
//   signed_file_url / review_file_url / decision_file_url — training_files nối vào thông báo cơ
//     sở, phiếu phản biện, quyết định ban hành chương trình (Thông tư 32)
// KHÔNG có `url` / `image` (rà bảo mật 2026-11-26, S-10): tên quá chung — cột hay trường
// JSON tự do mang tên đó sau này sẽ lặp lại L-07. Chỗ server tự sinh đường dẫn ảnh (kết quả
// tải ảnh lên, ảnh câu hỏi bài test công khai) tự ký bằng signUploadPath.
const FILE_KEYS = new Set([
	'file_url',
	'evidence_file_url',
	'image_url',
	'signed_file_url',
	'review_file_url',
	'decision_file_url',
]);
// Trường HTML/JSON nhúng ảnh: nhận xét hội đồng, câu hỏi test hội nghị (chuỗi JSON).
// Chỉ ký ảnh nằm trong thư mục ảnh nhúng, không bao giờ ký tài liệu đề tài/khóa học.
// Tên `comment` quá chung (ý kiến duyệt đề tài, ghi chú... ở module khác cũng tên này) ⇒ chỉ ký
// trong response của đúng nhóm route trả nhận xét hội đồng / đề kiểm tra hội nghị (rà bảo mật
// H009). Đường dẫn so với req.path của middleware gắn ở /api/v1. Thêm route trả các trường này
// (vd nhận xét hội đồng xuất hiện ở module khác) ⇒ thêm vào đây.
const EMBED_ROUTES = [
	// /councils/my-progress (+ /my-tasks gọi lại getMyProgress): comment, general_comment
	{ path: /^\/(councils|my-tasks)(\/|$)/, keys: ['comment', 'general_comment'] },
	// /seminars/:id/tests...: chuỗi JSON test_questions (đề công khai tự ký qua signUploadPath)
	{ path: /^\/seminars(\/|$)/, keys: ['test_questions'] },
];
const NO_EMBED = new Set();
const embedKeysFor = (reqPath) => {
	const route = EMBED_ROUTES.find((r) => r.path.test(String(reqPath ?? '')));
	return route ? new Set(route.keys) : NO_EMBED;
};
const EMBED_PATH =
	/^\/uploads\/(topics\/[A-Za-z0-9_-]+\/comments|seminars\/[A-Za-z0-9_-]+\/test)\/[^/]+$/;

// JSON do NGƯỜI DÙNG nhập (mục tiêu / yêu cầu đầu vào của khóa học): không bao giờ ký,
// kể cả khi có object lồng mang khóa url/image — nếu không, gõ {"url":"/uploads/..."}
// rồi đọc lại là nhận link hợp lệ tới file bất kỳ (L-07). Thêm cột JSON tự do ⇒ thêm vào đây.
const USER_JSON_KEYS = new Set(['prerequisites', 'objectives']);

const signString = (s, key, embedKeys) => {
	if (FILE_KEYS.has(key)) {
		const m = WHOLE.exec(s);
		return m ? signPath(m[1]) : s;
	}
	if (embedKeys.has(key) && s.includes('/uploads/')) {
		return s.replace(IN_HTML, (all, q, p) => (EMBED_PATH.test(p) ? `${q}${signPath(p)}${q}` : all));
	}
	return s;
};

// Phần tử mảng mang tên trường của mảng cha (vd images: ['/uploads/...']).
// embedKeys: các trường HTML/JSON nhúng ảnh được ký ở response này (embedKeysFor(req.path));
// mặc định không ký trường nhúng nào.
const signDeep = (value, key = undefined, embedKeys = NO_EMBED) => {
	if (USER_JSON_KEYS.has(key)) return value;
	if (typeof value === 'string') return signString(value, key, embedKeys);
	if (Array.isArray(value)) return value.map((v) => signDeep(v, key, embedKeys));
	if (value && typeof value === 'object' && !(value instanceof Date) && !Buffer.isBuffer(value)) {
		const out = {};
		for (const k of Object.keys(value)) out[k] = signDeep(value[k], k, embedKeys);
		return out;
	}
	return value;
};

// Gắn trước các route API: ký mọi đường dẫn /uploads trong body JSON trả về.
// Phần lớn response không chứa đường dẫn file nào: stringify 1 lần, không thấy
// "/uploads/" thì gửi luôn chuỗi đó — khỏi sao chép sâu cả cây dữ liệu (danh sách
// hàng nghìn dòng) chỉ để không đổi gì. JSON.stringify không escape "/" nên kiểm
// tra chuỗi con là đủ, kể cả src="/uploads/..." nằm trong HTML.
const signUploadUrlsInJson = (req, res, next) => {
	const json = res.json.bind(res);
	res.json = (body) => {
		const raw = JSON.stringify(body);
		if (raw !== undefined && raw.includes('/uploads/'))
			return json(signDeep(body, undefined, embedKeysFor(req.path)));
		// Giống res.json của Express (app không đặt json replacer/spaces/escape)
		if (!res.get('Content-Type')) res.set('Content-Type', 'application/json');
		return res.send(raw);
	};
	next();
};

// Gắn trước express.static('/uploads'). req.path ở đây đã bỏ tiền tố mount.
const verifyUploadSignature = (req, res, next) => {
	const exp = Number(req.query.exp);
	const sig = typeof req.query.sig === 'string' ? req.query.sig : '';
	const now = Math.floor(Date.now() / 1000);
	// Ký trên đường dẫn đúng như lưu trong DB; trình duyệt có thể percent-encode.
	let pathname;
	try {
		pathname = `/uploads${decodeURIComponent(req.path)}`;
	} catch {
		return res.status(400).end();
	}
	if (
		!Number.isInteger(exp) ||
		exp < now ||
		exp > now + 2 * ttlFor(pathname) ||
		!sig ||
		NEVER_SERVED.test(pathname)
	) {
		return res
			.status(403)
			.json({ success: false, message: 'Link tải file không hợp lệ hoặc đã hết hạn' });
	}
	const expected = Buffer.from(hmac(pathname, exp));
	const given = Buffer.from(sig);
	if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
		return res
			.status(403)
			.json({ success: false, message: 'Link tải file không hợp lệ hoặc đã hết hạn' });
	}
	// Link có hạn — không để proxy/CDN dùng chung cache, trình duyệt cache tới lúc hết hạn.
	res.set('Cache-Control', `private, max-age=${exp - now}`);
	next();
};

// Bỏ chữ ký khỏi src="/uploads/...?exp=..&sig=.." trước khi lưu HTML vào DB.
const stripUploadSignatures = (html) =>
	html && html.replace(IN_HTML, (_all, q, p) => `${q}${p}${q}`);

/**
 * Ký 1 đường dẫn "/uploads/..." do SERVER tự sinh (không bao giờ dùng cho chuỗi người dùng
 * nhập). Chuỗi không đúng dạng thì trả nguyên.
 * @param {string} path
 */
const signUploadPath = (path) => {
	const m = WHOLE.exec(String(path ?? ''));
	return m ? signPath(m[1]) : path;
};

module.exports = {
	signDeep,
	signUploadPath,
	signUploadUrlsInJson,
	verifyUploadSignature,
	stripUploadSignatures,
};
