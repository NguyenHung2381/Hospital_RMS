// Che dữ liệu nhạy cảm trước khi ghi log — dùng chung cho nhật ký hoạt động
// (middlewares/activityLogger.js), log lỗi (middlewares/errorHandler.js) và
// script che lại log cũ (scripts/redact-activity-logs.js).
//
// Hai loại cần che:
//   - Bí mật xác thực: mật khẩu, token, mã OTP / mã 2FA / mã khôi phục, vé SSE,
//     chữ ký link file, mã vé / link QR hội nghị (nằm ngay trên đường dẫn).
//   - Dữ liệu cá nhân (Nghị định 13/2023/NĐ-CP): số CCCD/CMND, ngày sinh, số
//     điện thoại, thông tin liên hệ dùng để tra cứu.
// Log vẫn giữ tên trường (biết request có gửi gì) nhưng không giữ giá trị.

const HIDDEN = '[hidden]';

// Khớp ở BẤT KỲ đâu trong tên trường (vd new_password, pre_auth_token,
// mentor_phone, national_id_number, date_of_birth).
const SENSITIVE_PART =
	/pass|token|secret|api_?key|otp|authorization|cookie|ticket|national_id|cccd|cmnd|phone|birth/i;
// Khớp CẢ tên trường — chữ chung chung, so khớp một phần sẽ che nhầm (course_code,
// role_code, contact_person...).
const SENSITIVE_EXACT = /^(code|backup_code|recovery_code|dob|contact|sig)$/i;

const isSensitiveKey = (key) => SENSITIVE_PART.test(key) || SENSITIVE_EXACT.test(key);

const MAX_DEPTH = 6;

// Chuỗi là JSON object/array (vd field `data` của multipart đăng ký công khai —
// khi upload bị từ chối, parseDataField không chạy nên req.body vẫn là
// { data: '<chuỗi JSON có CCCD, ngày sinh, SĐT>' }) ⇒ trả object đã parse.
const parseJsonString = (v) => {
	if (typeof v !== 'string' || !/^\s*[{[]/.test(v)) return undefined;
	try {
		const o = JSON.parse(v);
		return o && typeof o === 'object' ? o : undefined;
	} catch {
		return undefined;
	}
};

const redact = (value, depth = 0, isHidden = isSensitiveKey) => {
	if (typeof value === 'string') {
		// Che cả trường nhạy cảm nằm trong chuỗi JSON lồng; giữ nguyên kiểu chuỗi.
		// Không có gì phải che ⇒ trả đúng chuỗi gốc (log cũ không bị ghi lại vô cớ).
		const parsed = parseJsonString(value);
		if (parsed === undefined) return value;
		if (depth >= MAX_DEPTH) return '[…]';
		const clean = redact(parsed, depth + 1, isHidden);
		const json = JSON.stringify(clean);
		return json === JSON.stringify(parsed) ? value : json;
	}
	if (value == null || typeof value !== 'object') return value;
	if (depth >= MAX_DEPTH) return '[…]';
	if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1, isHidden));
	const clean = {};
	for (const [key, v] of Object.entries(value)) {
		clean[key] = isHidden(key) ? HIDDEN : redact(v, depth + 1, isHidden);
	}
	return clean;
};

// PUT /system-settings/<KEY> gửi giá trị trong trường chung `value` — tên trường
// không nói lên gì nên redact() không che. Khóa cấu hình là bí mật (SMTP_PASS,
// RECAPTCHA_SECRET_KEY... — tên khóa khớp isSensitiveKey) thì che luôn `value`:
// người đọc nhật ký (activity_logs:read) không có quyền xem cấu hình bí mật.
const SETTING_PATH = /\/system-settings\/([^/?#]+)/i;
const isSecretSettingPath = (pathname) => {
	const m = typeof pathname === 'string' ? SETTING_PATH.exec(pathname) : null;
	if (!m) return false;
	let key = m[1];
	try {
		key = decodeURIComponent(key);
	} catch {
		// giữ nguyên khóa hỏng mã hóa
	}
	return isSensitiveKey(key);
};

// Cổng công khai: mọi tham số tra cứu đều là dữ liệu người dân tự nhập (CCCD,
// họ tên, ngày sinh, SĐT/email...) ⇒ che hết, chỉ giữ tên tham số.
const isPublicPortal = (pathname) =>
	typeof pathname === 'string' && /\/api\/v1\/public\//.test(pathname);

// Body ở cổng công khai: email là yếu tố thứ hai để tra cứu / tải đơn / nộp hồ sơ
// theo mã đăng ký ĐTLT (cùng mã đăng ký là đủ quyền) ⇒ che thêm mọi trường email.
const PUBLIC_SENSITIVE_PART = /email/i;
const isPublicSensitiveKey = (key) => isSensitiveKey(key) || PUBLIC_SENSITIVE_PART.test(key);
const keyTesterFor = (pathname) =>
	isPublicPortal(pathname) ? isPublicSensitiveKey : isSensitiveKey;

// Body của 1 request: redact() theo tên trường (cổng công khai che thêm email)
// + che `value` của cấu hình bí mật.
const redactBody = (body, pathname) => {
	const clean = redact(body, 0, keyTesterFor(pathname));
	if (clean && typeof clean === 'object' && !Array.isArray(clean) && 'value' in clean) {
		if (isSecretSettingPath(pathname)) clean.value = HIDDEN;
	}
	return clean;
};

// Đoạn đường dẫn là mã bí mật: mã vé / token QR hội nghị (32 hex), link đăng
// ký theo đợt (/topic-rounds/by-token/<token>), mã đăng ký ĐTLT
// (/public/course-registration/<mã>/status|application|files). Biết mã là xem /
// làm bài / tải đơn thay được, nên không để lại trong log.
const SECRET_SEGMENT = /^[a-f0-9]{32,}$/i;
// Mã đăng ký ĐTLT: DK + 10 ký tự (người dùng có thể gõ thường / có gạch — normalizeCode)
const REG_CODE = /^dk[a-z0-9-]{10,}$/i;
const SECRET_AFTER = new Set(['by-token', 'course-registration']);
// Route con cố định dưới /course-registration/ — không phải mã
const NOT_SECRET_AFTER = new Set(['draft', 'staff-check', 'email-otp', 'rules']);

const isSecretSegment = (seg, prev) =>
	SECRET_SEGMENT.test(seg) ||
	REG_CODE.test(seg) ||
	Boolean(seg && SECRET_AFTER.has(prev) && !NOT_SECRET_AFTER.has(seg));

const redactPathname = (pathname) =>
	pathname
		.split('/')
		.map((seg, i, all) => (isSecretSegment(seg, i > 0 ? all[i - 1] : undefined) ? HIDDEN : seg))
		.join('/');

// Giá trị tham số là mã đăng ký ĐTLT (vd referer /tra-cuu-don-dang-ky?ma=DK...)
const isRegCodeValue = (raw) => {
	let v = raw;
	try {
		v = decodeURIComponent(raw.replace(/\+/g, ' '));
	} catch {
		// giữ nguyên giá trị hỏng mã hóa
	}
	return REG_CODE.test(v.replace(/\s/g, ''));
};

// Query string của route nội bộ: từ khóa tìm kiếm là chữ người dùng gõ tự do — hay chính là
// số CCCD, SĐT, họ tên người bệnh/học viên đang tìm. Che giá trị của tham số tìm kiếm, và mọi
// giá trị là dãy 9–12 chữ số (CCCD/CMND/SĐT) dù tên tham số là gì. ID, trang, năm... giữ nguyên.
const SEARCH_KEY = /^(q|search|keyword|keywords|kw|term|query|s)$|_search$|^search_/i;
const ID_NUMBER_VALUE = /^\+?\d{9,12}$/;
const decodeValue = (raw) => {
	try {
		return decodeURIComponent(raw.replace(/\+/g, ' ')).trim();
	} catch {
		return raw;
	}
};
const isSensitiveQuery = (key, rawValue) =>
	isSensitiveKey(key) ||
	SEARCH_KEY.test(key) ||
	isRegCodeValue(rawValue) ||
	ID_NUMBER_VALUE.test(decodeValue(rawValue).replace(/[\s.-]/g, ''));

const redactQuery = (query, hideAll) => {
	if (!query) return '';
	const parts = query.split('&').map((pair) => {
		if (!pair) return pair;
		const eq = pair.indexOf('=');
		const rawKey = eq < 0 ? pair : pair.slice(0, eq);
		let key = rawKey;
		try {
			key = decodeURIComponent(rawKey.replace(/\+/g, ' '));
		} catch {
			// giữ nguyên tên trường hỏng mã hóa
		}
		if (eq < 0) return pair;
		return hideAll || isSensitiveQuery(key, pair.slice(eq + 1)) ? `${rawKey}=${HIDDEN}` : pair;
	});
	return `?${parts.join('&')}`;
};

// URL tương đối (/api/v1/...?a=b) hoặc tuyệt đối (http://host/...) — che đoạn
// đường dẫn là mã bí mật và giá trị tham số nhạy cảm. Không phải chuỗi thì trả nguyên.
const redactUrl = (url) => {
	if (typeof url !== 'string' || !url) return url;
	const hashAt = url.indexOf('#');
	const noHash = hashAt < 0 ? url : url.slice(0, hashAt);
	const qAt = noHash.indexOf('?');
	const head = qAt < 0 ? noHash : noHash.slice(0, qAt);
	const query = qAt < 0 ? '' : noHash.slice(qAt + 1);
	// Giữ nguyên scheme://host của URL tuyệt đối (referer)
	const m = /^([a-z][a-z0-9+.-]*:\/\/[^/]*)(.*)$/i.exec(head);
	const origin = m ? m[1] : '';
	const pathname = m ? m[2] : head;
	return `${origin}${redactPathname(pathname)}${redactQuery(query, isPublicPortal(pathname))}`;
};

// req.params: che tham số có tên nhạy cảm (:token, :code) hoặc giá trị là mã bí mật.
const redactParams = (params) => {
	if (!params || typeof params !== 'object') return params;
	const out = {};
	for (const [k, v] of Object.entries(params)) {
		out[k] = isSensitiveKey(k) || (typeof v === 'string' && SECRET_SEGMENT.test(v)) ? HIDDEN : v;
	}
	return out;
};

// Che lại 1 dòng nhật ký hoạt động đã ghi (định dạng của activityLogger):
// path, referer, params, body (chuỗi JSON). Trả bản sao đã che.
const redactActivityRecord = (record) => {
	if (!record || typeof record !== 'object') return record;
	const out = { ...record };
	if (typeof out.path === 'string') out.path = redactUrl(out.path);
	if (typeof out.referer === 'string') out.referer = redactUrl(out.referer);
	if (out.params && typeof out.params === 'object') out.params = redactParams(out.params);
	if (typeof out.body === 'string' && out.body) {
		// Dùng path GỐC (trước khi che) để nhận ra khóa cấu hình bí mật
		const secretSetting = isSecretSettingPath(record.path);
		const isHidden = keyTesterFor(record.path);
		try {
			out.body = JSON.stringify(redactBody(JSON.parse(out.body), record.path));
		} catch {
			// body bị cắt ngắn (…) nên không parse được — che theo mẫu "khóa":"giá trị"
			out.body = out.body
				.replace(/"([^"\\]{1,100})":("(?:[^"\\]|\\.)*"|-?[\d.]+)/g, (all, k) =>
					isHidden(k) || (secretSetting && k === 'value') ? `"${k}":"${HIDDEN}"` : all,
				)
				// Khóa nằm trong chuỗi JSON lồng (vd {"data":"{\"national_id\":\"0010...\"}"})
				.replace(/\\"([^"\\]{1,100})\\":(\\"(?:[^"\\]|\\\\.)*?\\"|-?[\d.]+)/g, (all, k) =>
					isHidden(k) ? `\\"${k}\\":\\"${HIDDEN}\\"` : all,
				);
		}
	}
	return out;
};

module.exports = {
	isSensitiveKey,
	redact,
	redactBody,
	redactUrl,
	redactParams,
	redactActivityRecord,
};
