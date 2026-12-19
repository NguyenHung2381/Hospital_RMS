const fs = require('fs');
const tls = require('tls');
const { Pool, types: pgTypes } = require('pg');
const { config } = require('./env');
const logger = require('./logger');
const { TYPES, toPositional, TYPE_PARSERS, pgpassFile, pgpassLookup } = require('./pgParams');

// Lớp truy cập PostgreSQL. Giữ cách gọi kiểu mssql có từ thời dùng SQL Server
// (request / input / recordset), để service không phải viết lại:
//   const { recordset } = await pool.request().input('id', sql.VarChar(20), id)
//     .query('SELECT ... WHERE id = @id');
// Chỉ đổi cách gọi, KHÔNG dịch cú pháp: câu SQL phải là SQL của PostgreSQL.
// Điều cần biết khi viết SQL:
//   - Lỗi trong transaction làm hỏng cả transaction (mọi câu sau báo 25P02).
//     Đừng bắt lỗi rồi chạy tiếp trong cùng tx.
//   - Một lời gọi có tham số chỉ được 1 câu lệnh; nhiều câu (recordsets[1]...)
//     chỉ chạy được khi không có tham số.
//   - execute('sp_...') không hỗ trợ: chuyển stored procedure về JS.
//   - Tham số chuỗi chỉ được ép `::text` trước `IS [NOT] NULL` (pgParams.js).
//     Chỗ khác PG không tự suy được kiểu (`SELECT @x AS ten`) thì viết rõ `@x::text`.

// Kiểm tra chứng chỉ khi dùng SSL (biến DB_*):
//   DB_ENCRYPT=true → SSL; DB_CA_CERT_FILE → chỉ tin chứng chỉ trong file và
//   kiểm tra tên (DB_CERT_SERVER_NAME nếu tên trong chứng chỉ khác DB_SERVER).
const sslOptions = (cfg) => {
	if (!cfg.DB_ENCRYPT) return false;
	if (!cfg.DB_CA_CERT_FILE) return { rejectUnauthorized: !cfg.DB_TRUST_SERVER_CERT };
	return {
		rejectUnauthorized: true,
		ca: fs.readFileSync(cfg.DB_CA_CERT_FILE, 'utf8'),
		...(cfg.DB_CERT_SERVER_NAME
			? {
					checkServerIdentity: (_host, cert) =>
						tls.checkServerIdentity(cfg.DB_CERT_SERVER_NAME, cert),
				}
			: {}),
	};
};

const typeParsers = {
	getTypeParser: (oid, format) =>
		(format !== 'binary' && TYPE_PARSERS[oid]) || pgTypes.getTypeParser(oid, format),
};

// DB_PASSWORD trống: đọc file pgpass (hoặc PGPASSWORD) lúc mở kết nối.
const passwordFrom = (cfg) => {
	if (cfg.DB_PASSWORD) return cfg.DB_PASSWORD;
	if (process.env.PGPASSWORD) return process.env.PGPASSWORD;
	return async () => {
		let content = '';
		try {
			content = fs.readFileSync(pgpassFile(), 'utf8');
		} catch {
			/* không có file pgpass */
		}
		const key = {
			host: cfg.DB_SERVER,
			port: cfg.DB_PORT,
			database: cfg.DB_DATABASE,
			user: cfg.DB_USER,
		};
		return pgpassLookup(content, key) ?? '';
	};
};

const dbConfig = {
	host: config.DB_SERVER,
	port: config.DB_PORT,
	database: config.DB_DATABASE,
	user: config.DB_USER,
	password: passwordFrom(config),
	ssl: sslOptions(config),
	// Mỗi worker có pool riêng: tổng kết nối = WEB_CONCURRENCY × DB_POOL_MAX
	max: config.DB_POOL_MAX,
	// Giữ sẵn vài kết nối (env.js DB_POOL_MIN): kết nối dưới mức này không bị đóng khi rảnh
	min: Math.max(0, Math.min(config.DB_POOL_MIN, config.DB_POOL_MAX)),
	idleTimeoutMillis: config.DB_POOL_IDLE_SECONDS * 1000,
	// Kết nối giờ sống lâu (rảnh tới DB_POOL_IDLE_SECONDS) qua NAT của Docker — bật TCP
	// keepalive để kết nối bị cắt ngầm được phát hiện và bỏ khỏi pool thay vì treo câu lệnh.
	keepAlive: true,
	connectionTimeoutMillis: 30000,
	// Giống requestTimeout 30s của mssql (role rms_app còn có trần 60s ở DB)
	statement_timeout: 30000,
	application_name: 'hospital-rms',
	// Ghim múi giờ phiên: SQL không còn phụ thuộc cấu hình timezone của server / DB / role
	// (CURRENT_DATE, ép timestamptz → timestamp/date, chuỗi timestamptz trả về). Giá trị
	// trùng infra/postgresql/rms.conf nên hiện không đổi hành vi.
	options: '-c TimeZone=Asia/Ho_Chi_Minh',
	types: typeParsers,
};

// Kết quả theo dạng của mssql: recordset = tập kết quả đầu tiên, recordsets =
// mọi tập kết quả (câu có cột trả về), rowsAffected = số dòng từng câu.
const toMssqlResult = (res) => {
	const list = Array.isArray(res) ? res : [res];
	const recordsets = list.filter((r) => r.fields?.length).map((r) => r.rows);
	return {
		recordset: recordsets[0],
		recordsets,
		rowsAffected: list.map((r) => r.rowCount ?? 0),
	};
};

const unsupported = (what) =>
	new Error(`${what} chưa hỗ trợ trên PostgreSQL — không dùng stored procedure, viết bằng JS`);

class Request {
	/** @param {any} [parent] PoolFacade hoặc Transaction; bỏ trống = pool chung */
	constructor(parent) {
		this.parent = parent;
		this.params = new Map();
	}

	input(name, type, value) {
		if (arguments.length === 2) {
			value = type;
			type = undefined;
		}
		this.params.set(String(name).toLowerCase(), { name, type, value });
		return this;
	}

	output() {
		throw unsupported('output()');
	}

	async execute(proc) {
		throw unsupported(`execute('${proc}')`);
	}

	async query(text) {
		const parent = this.parent ?? (await getPool());
		const { text: pgText, values } = toPositional(String(text), this.params);
		return toMssqlResult(await parent.run(pgText, values));
	}

	// mssql: batch = chạy không chuẩn bị câu lệnh; ở PG giống query
	batch(text) {
		return this.query(text);
	}
}

class PoolFacade {
	constructor(pg) {
		this.pg = pg;
		this.connected = true;
	}

	request() {
		return new Request(this);
	}

	run(text, values) {
		return values.length ? this.pg.query(text, values) : this.pg.query(text);
	}

	on(event, fn) {
		this.pg.on(event, fn);
		return this;
	}

	async close() {
		this.connected = false;
		await this.pg.end();
	}
}

class Transaction {
	/** @param {PoolFacade} [pool] */
	constructor(pool) {
		this.pool = pool;
		this.client = null;
	}

	async begin() {
		const pool = this.pool ?? (await getPool());
		const client = await pool.pg.connect();
		try {
			await client.query('BEGIN');
		} catch (err) {
			client.release(err);
			throw err;
		}
		this.client = client;
		return this;
	}

	request() {
		return new Request(this);
	}

	run(text, values) {
		if (!this.client) throw new Error('Transaction has not begun');
		return values.length ? this.client.query(text, values) : this.client.query(text);
	}

	async end(command) {
		if (!this.client) throw new Error('Transaction has not begun');
		const client = this.client;
		this.client = null;
		try {
			await client.query(command);
			client.release();
		} catch (err) {
			client.release(err); // kết nối hỏng → bỏ khỏi pool
			throw err;
		}
	}

	commit() {
		return this.end('COMMIT');
	}

	rollback() {
		return this.end('ROLLBACK');
	}
}

/** @type {Record<string, any> & { MAX: number, Request: typeof Request, Transaction: typeof Transaction }} */
const sql = { ...TYPES, MAX: -1, Request, Transaction };

let poolPromise = null;

const connect = async () => {
	const pg = new Pool(dbConfig);
	// Lỗi của kết nối đang rảnh (PG restart, mạng rớt): pool tự bỏ kết nối đó
	// và tạo kết nối mới khi cần — chỉ ghi log.
	pg.on('error', (err) => logger.error('[DB] Pool error:', err.message));
	try {
		// Mở sẵn đủ số kết nối tối thiểu (ít nhất 1 để kiểm tra kết nối được)
		const clients = await Promise.all(
			Array.from({ length: Math.max(1, dbConfig.min) }, () => pg.connect()),
		);
		clients.forEach((c) => c.release());
	} catch (err) {
		await pg.end().catch(() => {});
		throw err;
	}
	logger.info('✅ Connected to PostgreSQL');
	return new PoolFacade(pg);
};

const getPool = async () => {
	if (poolPromise) {
		try {
			const pool = await poolPromise;
			if (pool.connected) return pool;
		} catch {
			/* lần trước lỗi — thử lại bên dưới */
		}
		poolPromise = null;
	}
	poolPromise = connect().catch((err) => {
		poolPromise = null;
		throw err;
	});
	return poolPromise;
};

// Commit khi xong, lỗi thì rollback rồi ném lại lỗi GỐC.
const withTransaction = async (fn, pool) => {
	const tx = new Transaction(pool ?? (await getPool()));
	await tx.begin();
	try {
		const result = await fn(tx);
		await tx.commit();
		return result;
	} catch (err) {
		await tx.rollback().catch(() => {});
		throw err;
	}
};

// Người thao tác cho trigger audit (database/baseline/04_trigger.sql đọc
// current_setting('app.current_user_id')). is_local = true: hết hiệu lực khi
// transaction kết thúc, không rò sang request khác dùng lại kết nối → PHẢI gọi
// trong transaction.
const withActor = (tx, actorId) => {
	if (!(tx instanceof Transaction)) {
		throw new Error('withActor() trên PostgreSQL phải gọi trong transaction (withTransaction)');
	}
	return tx
		.request()
		.input('actor_id', sql.VarChar(20), actorId ?? null)
		.query("SELECT set_config('app.current_user_id', coalesce(@actor_id, ''), true)");
};

// Khoá loại trừ theo tên, giữ tới khi transaction kết thúc (advisory lock). Trả false
// nếu chờ quá timeoutMs — khi đó transaction đã hỏng (lỗi lock_timeout), người
// gọi phải ném lỗi để rollback.
const lockResource = async (tx, resource, timeoutMs = 5000) => {
	if (!(tx instanceof Transaction)) {
		throw new Error('lockResource() trên PostgreSQL phải gọi trong transaction');
	}
	const old = (await tx.request().query("SELECT current_setting('lock_timeout') AS v")).recordset[0]
		.v;
	await tx
		.request()
		.input('t', sql.VarChar(20), `${Math.max(1, Math.trunc(timeoutMs))}ms`)
		.query("SELECT set_config('lock_timeout', @t, true)");
	try {
		await tx
			.request()
			.input('res', sql.NVarChar(255), resource)
			.query('SELECT pg_advisory_xact_lock(hashtextextended(@res, 0))');
	} catch (err) {
		if (/** @type {any} */ (err).code === '55P03') return false; // lock_not_available
		throw err;
	}
	await tx
		.request()
		.input('t', sql.VarChar(20), old)
		.query("SELECT set_config('lock_timeout', @t, true)");
	return true;
};

// Lấy `count` số kế tiếp của SEQUENCE `name` (1 câu lệnh). Thứ tự trả về không
// quan trọng. Dùng cho mã có hậu tố từ sequence (vd. thông báo NTF...).
const nextSequenceValues = async (txOrPool, name, count) => {
	if (!/^\w+$/.test(name)) throw new Error(`Tên sequence không hợp lệ: ${name}`);
	if (count < 1) return [];
	const r = await txOrPool
		.request()
		.input('name', sql.VarChar(128), name)
		.input('n', sql.Int, count)
		.query('SELECT nextval(CAST(@name AS regclass)) AS v FROM generate_series(1, @n)');
	return r.recordset.map((x) => Number(x.v));
};

// Cột kết quả kiểu boolean.
/** @param {string} cond */
const boolExpr = (cond) => `(CASE WHEN ${cond} THEN TRUE ELSE FALSE END)`;
/** @param {string} expr */
const castBool = (expr) => `CAST(${expr} AS BOOLEAN)`;

// Mảng JSON dùng như bảng. Kiểu viết theo SQL
// Server được đổi: NVARCHAR(MAX) → text, NVARCHAR(n) → varchar(n).
/** @param {string} t */
const pgType = (t) =>
	t.replace(/\bN?VARCHAR\s*\(\s*MAX\s*\)/gi, 'text').replace(/\bNVARCHAR\b/gi, 'varchar');
/**
 * @param {string} param
 * @param {{ type?: string, withIndex?: boolean }} [opts]
 */
const jsonValues = (param, { type = 'VARCHAR(50)', withIndex = false } = {}) =>
	`(SELECT CAST(j.value AS ${pgType(type)}) AS value${withIndex ? ', CAST(j.ord - 1 AS INT) AS idx' : ''} FROM jsonb_array_elements_text(CAST(${param} AS jsonb)) WITH ORDINALITY AS j(value, ord))`;
/**
 * @param {string} param
 * @param {string} alias
 * @param {Array<[string, string]>} cols
 */
const jsonRows = (param, alias, cols) =>
	`jsonb_to_recordset(CAST(${param} AS jsonb)) AS ${alias}(${cols.map(([c, t]) => `${c} ${pgType(t)}`).join(', ')})`;

// Mã ngẫu nhiên cho từng dòng (in hoa).
/**
 * @param {string} prefix
 * @param {number} n
 */
const newIdSql = (prefix, n) => {
	if (!/^\w*$/.test(prefix) || !Number.isInteger(n))
		throw new Error('newIdSql: tham số không hợp lệ');
	return `CONCAT('${prefix}', UPPER(LEFT(REPLACE(CAST(gen_random_uuid() AS VARCHAR(36)), '-', ''), ${n})))`;
};

// Thời điểm hiện tại, chèn thẳng vào SQL (định nghĩa ở utils/dbTime.js): nowSql / utcNowSql =
// now() cho cột timestamptz, vnTodaySql = ngày hôm nay theo giờ VN.
// PG: now() là lúc bắt đầu transaction (SQL Server: lúc chạy câu) — trong 1 transaction
// mọi dòng cùng 1 mốc.
// Subquery tương quan theo từng dòng: crossApply bỏ dòng khi
// subquery rỗng, outerApply giữ dòng (cột NULL). SQL Server: CROSS / OUTER APPLY; PG: JOIN LATERAL.
/**
 * @param {string} subquery câu SELECT (không có ngoặc ngoài)
 * @param {string} alias
 */
const crossApply = (subquery, alias) => `CROSS JOIN LATERAL (${subquery}) ${alias}`;
/** @param {string} subquery @param {string} alias */
const outerApply = (subquery, alias) => `LEFT JOIN LATERAL (${subquery}) ${alias} ON true`;

// string_agg chỉ nhận text → ép kiểu (cột số như trainee_type_id).
/** @param {string} sep */
const sqlSep = (sep) => {
	if (/['\\]/.test(sep)) throw new Error(`stringAgg: dấu phân cách không hợp lệ: ${sep}`);
	return `'${sep}'`;
};
/** @param {string} expr @param {string} sep @param {string} [orderBy] */
const stringAgg = (expr, sep, orderBy) =>
	`string_agg(CAST(${expr} AS TEXT), ${sqlSep(sep)}${orderBy ? ` ORDER BY ${orderBy}` : ''})`;

// Cộng / trừ thời gian và đếm khoảng cách. unit: SECOND | MINUTE | HOUR |
// DAY | MONTH | YEAR; n: số, tham số ('@days', '-@days') hoặc biểu thức SQL. dateDiff đếm số
// mốc ranh giới đi qua như DATEDIFF của SQL Server (DAY: 23:59 → 00:01 hôm sau = 1).
const DATE_UNITS = ['SECOND', 'MINUTE', 'HOUR', 'DAY', 'MONTH', 'YEAR'];
/** @param {string} unit */
const dateUnit = (unit) => {
	const u = String(unit).toUpperCase();
	if (!DATE_UNITS.includes(u)) throw new Error(`đơn vị thời gian không hợp lệ: ${unit}`);
	return u;
};
// PG: date + interval ra timestamp (SQL Server giữ date) — chỉ khác kiểu, so sánh với cột
// date / timestamp vẫn đúng.
/** @param {string} unit @param {string | number} n @param {string} expr */
const dateAdd = (unit, n, expr) =>
	`(${expr} + (${n}) * INTERVAL '1 ${dateUnit(unit).toLowerCase()}')`;
const DIFF_SECONDS = { SECOND: 1, MINUTE: 60, HOUR: 3600 };
/** @param {string} unit @param {string} from @param {string} to */
const dateDiff = (unit, from, to) => {
	const u = dateUnit(unit);
	if (u === 'DAY') return `(CAST(${to} AS DATE) - CAST(${from} AS DATE))`;
	const sec = DIFF_SECONDS[/** @type {keyof typeof DIFF_SECONDS} */ (u)];
	if (!sec) throw new Error(`dateDiff chưa hỗ trợ đơn vị ${u} trên PG`);
	const t = u.toLowerCase();
	return `CAST(EXTRACT(EPOCH FROM date_trunc('${t}', ${to}) - date_trunc('${t}', ${from})) / ${sec} AS INTEGER)`;
};

// Định dạng ngày / tách năm-tháng / ép số an toàn.
// formatDate(expr, mẫu) — mẫu: 'DD/MM/YYYY' | 'YYYY-MM-DD' | 'YYYY-MM' | 'YYYY-MM-DD HH:MI'.
// datePart('YEAR' | 'MONTH' | 'DAY', expr) → số nguyên. tryCastInt(expr) → INT hoặc NULL nếu
// không phải số nguyên (như TRY_CAST).
const DATE_FORMATS = {
	'DD/MM/YYYY': 'DD/MM/YYYY',
	'YYYY-MM-DD': 'YYYY-MM-DD',
	'YYYY-MM': 'YYYY-MM',
	'YYYY-MM-DD HH:MI': 'YYYY-MM-DD HH24:MI',
};
/** @param {string} expr @param {keyof typeof DATE_FORMATS} format */
const formatDate = (expr, format) => {
	const f = DATE_FORMATS[format];
	if (!f) throw new Error(`formatDate: mẫu không hỗ trợ ${format}`);
	return `to_char(${expr}, '${f}')`;
};
const DATE_PARTS = ['YEAR', 'MONTH', 'DAY'];
/** @param {string} part @param {string} expr */
const datePart = (part, expr) => {
	const p = String(part).toUpperCase();
	if (!DATE_PARTS.includes(p)) throw new Error(`datePart: không hỗ trợ ${part}`);
	return `CAST(EXTRACT(${p} FROM ${expr}) AS INTEGER)`;
};
// Tối đa 9 chữ số: không tràn integer (TRY_CAST cũng trả NULL khi tràn)
/** @param {string} expr */
const tryCastInt = (expr) =>
	`(CASE WHEN CAST(${expr} AS TEXT) ~ '^\\s*-?[0-9]{1,9}\\s*$' THEN CAST(TRIM(CAST(${expr} AS TEXT)) AS INTEGER) END)`;

const { nowSql, utcNowSql, vnTodaySql } = require('../utils/dbTime');

// PG ≥ 18 cho `RETURNING old.x, new.x, new.*`.
/**
 * @param {string} update
 * @param {string} where
 * @param {string | Array<[string, string, string]>} cols
 */
const updateReturning = (update, where, cols) =>
	`${update} WHERE ${where} RETURNING ${
		typeof cols === 'string' ? cols : cols.map(([e, n]) => `${e} AS ${n}`).join(', ')
	}`;
/** @param {string} insert @param {string} rest @param {string} cols */
const insertReturning = (insert, rest, cols) => `${insert} ${rest} RETURNING ${cols}`;
/** @param {string} del @param {string} where @param {string} cols */
const deleteReturning = (del, where, cols) => `${del} WHERE ${where} RETURNING ${cols}`;

// Thứ tự giữ bằng cột ROW_NUMBER tạm __ord (bỏ khỏi kết quả),
// jsonb_strip_nulls bỏ key NULL như FOR JSON PATH. Kết quả TEXT (driver không tự parse,
// code gọi JSON.parse như với SQL Server); nested → jsonb để lồng vào jsonArray ngoài.
/**
 * @param {string} select
 * @param {string} orderBy
 * @param {{ nested?: boolean }} [opts]
 */
const jsonArray = (select, orderBy, { nested = false } = {}) => {
	if (!/^\s*SELECT\s/i.test(select)) throw new Error('jsonArray: select phải bắt đầu bằng SELECT');
	const inner = select.replace(
		/^\s*SELECT\s/i,
		`SELECT ROW_NUMBER() OVER (ORDER BY ${orderBy}) AS __ord, `,
	);
	const agg = `jsonb_agg(jsonb_strip_nulls(to_jsonb(j) - '__ord') ORDER BY j.__ord)`;
	return `(SELECT ${nested ? agg : `CAST(${agg} AS TEXT)`} FROM (${inner}) j)`;
};

// Hằng chuỗi '...' (PG luôn UTF-8; không dùng N'...' vì là
// kiểu char, mất khoảng trắng cuối).
/** @param {string} text */
const nstr = (text) => `'${text.replace(/'/g, "''")}'`;

// Không dùng `COLLATE "default"` để
// gộp 2 hàm: đổi collation làm PG bỏ index trigram (03_toi_uu.sql) — đã thử EXPLAIN.
// ilike: không phân biệt hoa/thường LẪN dấu ("nguyen" khớp "Nguyễn", "duc" khớp "Đức") qua
// hàm f_unaccent (migration 2027-02-20_tim_khong_dau); index trigram dựng trên
// f_unaccent(cột) của các cột tên hay tìm. likeCi giữ nguyên (cột mã / username / email).
/** @param {string} expr @param {string} pattern */
const ilike = (expr, pattern) => `f_unaccent(${expr}) LIKE f_unaccent(${pattern}) ESCAPE ''`;
/** @param {string} expr @param {string} pattern */
const likeCi = (expr, pattern) => `${expr} LIKE ${pattern} ESCAPE ''`;

// strLen bỏ khoảng trắng cuối cho giống LEN của SQL Server.
/** @param {string} haystack @param {string} needle */
const strPos = (haystack, needle) => `strpos(${haystack}, ${needle})`;
/** @param {string} expr */
const strLen = (expr) => `length(rtrim(${expr}))`;
/** @param {string} name @param {...string} args */
const udf = (name, ...args) => `${name}(${args.join(', ')})`;

// INSERT … ON CONFLICT … DO UPDATE:
// `EXCLUDED.cột` giữ nguyên nghĩa của PG; khoá có cột NULL cần UNIQUE NULLS NOT DISTINCT.
/**
 * @param {{ table: string, key: string[], values: Record<string, string>,
 *   update: Record<string, string>, source?: string, nullable?: string[],
 *   conflictWhere?: string, returning?: string, action?: boolean }} o
 */
const upsert = ({ table, key, values, update, source, conflictWhere, returning, action }) => {
	const cols = Object.keys(values);
	const vals = cols.map((c) => values[c]).join(', ');
	const ret = [
		returning,
		action && `CASE WHEN old.${key[0]} IS NULL THEN 'INSERT' ELSE 'UPDATE' END AS merge_action`,
	].filter(Boolean);
	return `INSERT INTO ${table} AS tgt (${cols.join(', ')})
${source ? `SELECT ${vals} FROM (${source}) AS src` : `VALUES (${vals})`}
ON CONFLICT (${key.join(', ')})${conflictWhere ? ` WHERE ${conflictWhere}` : ''}
DO UPDATE SET ${Object.entries(update)
		.map(([c, e]) => `${c} = ${e}`)
		.join(', ')}${ret.length ? `\nRETURNING ${ret.join(', ')}` : ''}`;
};

// Mỗi câu 1 lời gọi, cùng tham số của `req`. Trong
// transaction thì chạy lần lượt (1 kết nối); ngoài transaction chạy song song.
/**
 * @param {Request} req
 * @param {string[]} statements
 * @returns {Promise<any[][]>}
 */
const queryAll = async (req, statements) => {
	const run = (text) => {
		const r = new Request(req.parent);
		r.params = new Map(req.params);
		// Câu SQL viết sẵn trong code, giá trị người dùng đi qua tham số (r.params) → Semgrep báo nhầm
		// nosemgrep: ajinabraham.njsscan.database.sql_injection.node_sqli_injection
		return r.query(text.replace(/;\s*$/, '')).then((x) => x.recordset ?? []);
	};
	if (!(req.parent instanceof Transaction)) return Promise.all(statements.map(run));
	const out = [];
	for (const s of statements) out.push(await run(s));
	return out;
};

// Các câu chạy lần lượt (kể cả ngoài transaction), mỗi
// câu 1 lời gọi với tham số của `req`; gộp kết quả như mssql trả cho 1 lô nhiều câu.
/**
 * @param {Request} req
 * @param {string[]} statements
 */
const queryBatch = async (req, statements) => {
	const parent = req.parent ?? (await getPool());
	const list = [];
	for (const text of statements) {
		const { text: pgText, values } = toPositional(String(text).replace(/;\s*$/, ''), req.params);
		list.push(await parent.run(pgText, values));
	}
	return toMssqlResult(list);
};

module.exports = {
	queryBatch,
	getPool,
	sql,
	dbConfig,
	withTransaction,
	withActor,
	lockResource,
	nextSequenceValues,
	boolExpr,
	castBool,
	jsonValues,
	jsonRows,
	newIdSql,
	crossApply,
	outerApply,
	stringAgg,
	dateAdd,
	dateDiff,
	formatDate,
	datePart,
	tryCastInt,
	nowSql,
	utcNowSql,
	vnTodaySql,
	queryAll,
	updateReturning,
	insertReturning,
	deleteReturning,
	upsert,
	jsonArray,
	nstr,
	ilike,
	likeCi,
	strPos,
	strLen,
	udf,
	sslOptions,
	toMssqlResult,
};
