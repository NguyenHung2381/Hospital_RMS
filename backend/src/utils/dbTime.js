/**
 * dbTime.js — nơi DUY NHẤT đổi giữa thời điểm thật và giờ Việt Nam (UTC+7, không có giờ
 * mùa hè). Luật lint (eslint.config.mjs) cấm tự cộng / trừ 7 giờ, chuỗi '+07:00',
 * interval '7 hours', timeZone: 'UTC' ở file khác.
 *
 * Từ bản 4 (migration 2027-02-25_cot_gio_timestamptz): cột thời gian là timestamptz, MỌI
 * Date có giờ đọc từ DB là thời điểm thật (cả timestamp còn lại như security_events: driver
 * hiểu là giờ VN — pgParams.js); cột date vẫn là Date 00:00 UTC. Ba nhóm:
 *
 * 1. Thời điểm thật ↔ giờ VN — KHÔNG đổi ở bản 4.
 *    "Giờ VN dạng Date" (wall) = Date có các trường UTC bằng giờ đồng hồ VN, đọc bằng
 *    getUTC* / toISOString(). Dùng cho: ngày hôm nay, giờ máy chấm công, mã theo ngày...
 *
 * 2. Cột giờ VN trong DB (sổ quy ước database/time-columns.json: "vn"). Trước bản 4 cột lưu
 *    giờ VN, driver trả "giờ VN gắn nhãn Z"; từ bản 4 là thời điểm thật nên các hàm nhóm này
 *    chỉ còn giữ chỗ (dbVnWall = vnWall) — code đọc giá trị cột vẫn gọi chúng cho rõ ý.
 *
 * 3. SQL. Phiên ghim TimeZone=Asia/Ho_Chi_Minh (db.pg.js) nên CAST(cột AS date),
 *    to_char(cột, ...) trên timestamptz cho ngày giờ VN; các hàm dưới viết tường minh.
 */
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const VN_TZ = 'Asia/Ho_Chi_Minh';

/** @param {Date | number | string} v */
const ms = (v) => (v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(v));

// ── 1. Thời điểm thật ↔ giờ VN ────────────────────────────────────────────────

/** Thời điểm thật → giờ VN dạng Date (đọc bằng getUTC*). @param {Date | number} [instant] */
const vnWall = (instant = Date.now()) => new Date(ms(instant) + VN_OFFSET_MS);

/** Giờ VN dạng Date → thời điểm thật. @param {Date | number} wall */
const fromVnWall = (wall) => new Date(ms(wall) - VN_OFFSET_MS);

/**
 * 'YYYY-MM-DD' + 'HH:mm[:ss]' giờ VN → thời điểm thật (NaN nếu sai định dạng).
 * @param {string} dateKey @param {string} [time]
 */
const parseVnWall = (dateKey, time = '00:00') => {
	const t = /^\d{1,2}:\d{2}$/.test(time) ? `${time}:00` : time;
	return new Date(Date.parse(`${dateKey}T${t}Z`) - VN_OFFSET_MS);
};

/**
 * Thời điểm thật → chuỗi giờ VN 'YYYY-MM-DDTHH:mm:ss.sss' cắt còn `len` ký tự
 * (10 = ngày, 16 = tới phút, 19 = tới giây).
 * @param {Date | number} [instant] @param {number} [len]
 */
const vnIso = (instant = Date.now(), len = 19) => vnWall(instant).toISOString().slice(0, len);

/** Ngày giờ VN 'YYYY-MM-DD' của thời điểm thật (mặc định: bây giờ). @param {Date | number} [instant] */
const vnDateKey = (instant = Date.now()) => vnIso(instant, 10);

/** { date: 'YYYY-MM-DD', minute: phút trong ngày } giờ VN. @param {Date | number} instant */
const vnParts = (instant) => {
	const iso = vnIso(instant, 16);
	return {
		date: iso.slice(0, 10),
		minute: Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16)),
	};
};

// ── 2. Cột giờ VN trong DB (bản 4 lật) ─────────────────────────────────────────

/** Giá trị đọc từ cột giờ VN → thời điểm thật. @param {Date} v */
const dbVnToInstant = (v) => new Date(ms(v));

/** Thời điểm thật → tham số ghi / so sánh với cột giờ VN. @param {Date | number} instant */
const instantToDbVn = (instant) => new Date(ms(instant));

/** Giá trị đọc từ cột giờ VN → giờ VN dạng Date (đọc bằng getUTC*). @param {Date} v */
const dbVnWall = (v) => vnWall(v);

// ── 3. SQL (bản 4 lật) ─────────────────────────────────────────────────────────

// Thời điểm hiện tại chèn thẳng vào SQL (db.pg.js export lại). now() là lúc bắt đầu
// transaction — trong 1 transaction mọi dòng cùng 1 mốc.
/** Bây giờ (timestamptz). Gán vào cột timestamp còn lại (security_events) ⇒ giờ VN theo phiên. */
const nowSql = 'now()';
/** Như nowSql — giữ tên cho các cột trước bản 4 lưu giờ UTC (registry "utc") */
const utcNowSql = 'now()';
/** Hôm nay theo giờ VN (date) — không đổi ở bản 4 */
const vnTodaySql = "CAST(now() AT TIME ZONE 'Asia/Ho_Chi_Minh' AS DATE)";

/** Biểu thức timestamptz (cột jsonb_to_recordset kiểu timestamptz...) → giá trị cho cột thời gian. @param {string} expr */
const instantToUtcColSql = (expr) => `(${expr})`;

/** Cột thời gian → biểu thức timestamp giờ VN (CAST AS date, to_char...). @param {string} col */
const utcColVnWallSql = (col) => `(${col} AT TIME ZONE 'Asia/Ho_Chi_Minh')`;

/**
 * Biểu thức giờ VN (date / timestamp, như CAST(@from AS timestamp)) → giá trị so sánh
 * được với cột giờ UTC. @param {string} expr
 */
const vnWallToUtcColSql = (expr) => `(CAST(${expr} AS timestamp) AT TIME ZONE 'Asia/Ho_Chi_Minh')`;

/**
 * Điều kiện "cột giờ UTC rơi vào ngày VN từ @from tới hết ngày @to" (tham số kiểu Date).
 * @param {string} col @param {string} from @param {string} to
 */
const utcColInVnDaysSql = (col, from, to) =>
	[
		from && `${col} >= ${vnWallToUtcColSql(from)}`,
		to && `${col} < ${vnWallToUtcColSql(`CAST(${to} AS timestamp) + interval '1 day'`)}`,
	].filter(Boolean);

module.exports = {
	VN_OFFSET_MS,
	VN_TZ,
	vnWall,
	fromVnWall,
	parseVnWall,
	vnIso,
	vnDateKey,
	vnParts,
	dbVnToInstant,
	instantToDbVn,
	dbVnWall,
	nowSql,
	utcNowSql,
	vnTodaySql,
	instantToUtcColSql,
	utcColVnWallSql,
	vnWallToUtcColSql,
	utcColInVnDaysSql,
};
