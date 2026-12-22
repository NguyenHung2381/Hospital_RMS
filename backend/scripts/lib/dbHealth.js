// Kiểm tra sức khoẻ schema / dữ liệu PostgreSQL — dùng chung cho:
//   - npm run db:health          (scripts/db-health.js): báo cáo đọc cho người vận hành
//   - npm run test:pg            (test-integration-pg/schemaHealth.test.js): chặn hồi quy
//                                 schema trong CI (FK thiếu index, index trùng / hỏng...)
// Chỉ đọc catalog và view thống kê — chạy được bằng rms_app. Mỗi hàm nhận `q(text)`
// trả mảng dòng (xem makeQuery).

// Khoá ngoại CHẤP NHẬN không có index — kèm lý do. Khoá: '<bảng>.<cột>[,<cột>...]'.
// Thêm khoá ngoại mới mà không index thì test:pg báo lỗi: hoặc tạo index trong migration,
// hoặc ghi vào đây vì sao không cần. Tiêu chí cần index: bảng con sẽ lớn VÀ (dòng cha bị
// xoá cứng / đổi khoá, hoặc có truy vấn lọc / JOIN theo cột từ phía cha).
const FILES_SOFT_DELETE = 'training_files chỉ xoá mềm (is_deleted), không xoá cứng';
const USER_DELETE_RARE =
	'xoá cứng tài khoản rất hiếm và userService.remove chặn khi còn liên kết; bảng con nhỏ';
const SMALL_CATALOG = 'trỏ tới danh mục nhỏ, gần như không xoá; bảng con nhỏ';
const DEVICE_DELETE_RARE = 'xoá máy chấm công rất hiếm';
const UNINDEXED_FK_OK = {
	'course_registrations.dossier_file_id': FILES_SOFT_DELETE,
	'tuition_payments.proof_file_id': FILES_SOFT_DELETE,
	'trainee_fingerprints.source_device_id': `${DEVICE_DELETE_RARE}; bảng nhỏ`,
	'staff_attendance.check_in_device_id': `${DEVICE_DELETE_RARE}; index trên bảng chấm công (lớn nhất) làm chậm mọi lần ghi`,
	'staff_attendance.check_out_device_id': `${DEVICE_DELETE_RARE}; index trên bảng chấm công (lớn nhất) làm chậm mọi lần ghi`,
	'file_batches.created_by': USER_DELETE_RARE,
	'councils.created_by': USER_DELETE_RARE,
	'files.created_by': USER_DELETE_RARE,
	'round_deadlines.created_by': USER_DELETE_RARE,
	'research_rounds.created_by': USER_DELETE_RARE,
	'topic_progress.created_by': USER_DELETE_RARE,
	'departments.head_user_id': `${USER_DELETE_RARE} (departments vài chục dòng)`,
	'departments.dept_account_id': `${USER_DELETE_RARE} (departments vài chục dòng)`,
	'signing_accounts.user_id':
		"vài dòng (tài khoản ký số); đã có uq_signacc_personal_user (user_id) WHERE kind = 'personal'",
	'course_programs.lecturer_id': 'course_programs nhỏ (lớp × chương trình × khoá)',
	'course_programs.zalo_qr_file_id': `${FILES_SOFT_DELETE}; course_programs nhỏ`,
	'cme_credit_categories.group_id': SMALL_CATALOG,
	'cme_requirements.department_id': SMALL_CATALOG,
	'courses.training_form_id': SMALL_CATALOG,
	'courses.shift_pattern_id': SMALL_CATALOG,
	'seminars.event_type': SMALL_CATALOG,
	'trainees.trainee_type_id': SMALL_CATALOG,
	'trainee_documents.doc_type': SMALL_CATALOG,
	'training_programs.department_id': SMALL_CATALOG,
	'training_programs.practice_form_id': SMALL_CATALOG,
	'training_programs.professional_field_id': SMALL_CATALOG,
	'training_programs.trainee_type_id': SMALL_CATALOG,
};

// Index trùng được giữ tạm — kèm lý do, ví dụ: '<tên index>': 'giữ 1 bản phát hành, bỏ ở ...'.
// Tên index không nằm trong code nên bỏ index trùng không phá tương thích ngược; thường
// bỏ luôn trong migration tạo index phủ nó.
const REDUNDANT_INDEX_OK = {};

/** Bọc pool của config/db thành q(text) → rows */
const makeQuery = (pool) => async (text) => (await pool.request().query(text)).recordset;

const APP_TABLES = `c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND NOT c.relispartition`;

/**
 * Khoá ngoại không có index nào mà các cột đầu trùng đúng tập cột khoá ngoại.
 * Partial index chỉ tính khi điều kiện là "<cột> IS NOT NULL" (vẫn phục vụ kiểm tra FK).
 * @returns {Promise<{ key: string, table: string, columns: string, constraint: string, references: string }[]>}
 */
const unindexedForeignKeys = async (q) => {
	const rows = await q(`
		SELECT c.conrelid::regclass::text AS "table", c.conname AS "constraint",
		       c.confrelid::regclass::text AS "references",
		       (SELECT string_agg(a.attname, ',' ORDER BY k.ord)
		          FROM unnest(c.conkey) WITH ORDINALITY k(attnum, ord)
		          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum) AS columns
		FROM pg_constraint c
		JOIN pg_class t ON t.oid = c.conrelid
		WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
		  AND c.conparentid = 0 AND NOT t.relispartition
		  AND NOT EXISTS (
		    SELECT 1 FROM pg_index i
		    WHERE i.indrelid = c.conrelid
		      AND (i.indkey::int2[])[0:cardinality(c.conkey) - 1] @> c.conkey
		      AND (i.indkey::int2[])[0:cardinality(c.conkey) - 1] <@ c.conkey
		      AND (i.indpred IS NULL OR (cardinality(c.conkey) = 1 AND pg_get_expr(i.indpred, i.indrelid) =
		           format('(%I IS NOT NULL)', (SELECT attname FROM pg_attribute
		                                        WHERE attrelid = c.conrelid AND attnum = c.conkey[1])))))
		ORDER BY 1, 4`);
	return rows.map((r) => ({ key: `${r.table}.${r.columns}`, ...r }));
};

/**
 * Index btree không UNIQUE mà cột của nó là tiền tố của 1 index btree khác cùng bảng,
 * cùng điều kiện lọc (index kia đã dùng được cho mọi câu index này phục vụ). Bỏ để
 * mỗi lần ghi bớt 1 index phải cập nhật.
 */
const redundantIndexes = async (q) =>
	q(`
		WITH ix AS (
		  SELECT i.indexrelid, i.indrelid, i.indisunique,
		         string_to_array(i.indkey::text, ' ') AS k, i.indoption::text AS opt,
		         coalesce(pg_get_expr(i.indpred, i.indrelid), '') AS pred,
		         i.indexprs IS NOT NULL AS has_expr, am.amname
		  FROM pg_index i
		  JOIN pg_class ic ON ic.oid = i.indexrelid
		  JOIN pg_am am ON am.oid = ic.relam
		  JOIN pg_class c ON c.oid = i.indrelid
		  WHERE ${APP_TABLES}
		)
		SELECT a.indrelid::regclass::text AS "table", a.indexrelid::regclass::text AS redundant,
		       b.indexrelid::regclass::text AS covered_by, pg_get_indexdef(a.indexrelid) AS definition
		FROM ix a
		JOIN ix b ON b.indrelid = a.indrelid AND b.indexrelid <> a.indexrelid
		WHERE NOT a.indisunique AND a.amname = 'btree' AND b.amname = 'btree'
		  AND NOT a.has_expr AND NOT b.has_expr AND a.pred = b.pred
		  AND cardinality(a.k) <= cardinality(b.k) AND b.k[1:cardinality(a.k)] = a.k
		  AND (string_to_array(b.opt, ' '))[1:cardinality(a.k)] = string_to_array(a.opt, ' ')
		  AND (cardinality(a.k) < cardinality(b.k) OR b.indisunique OR a.indexrelid > b.indexrelid)
		ORDER BY 1, 2`).then((rows) => rows.filter((r) => !REDUNDANT_INDEX_OK[r.redundant]));

/** Index hỏng (CREATE INDEX CONCURRENTLY lỗi giữa chừng): chiếm chỗ, làm chậm ghi, không được dùng */
const invalidIndexes = async (q) =>
	q(`
		SELECT i.indrelid::regclass::text AS "table", i.indexrelid::regclass::text AS index
		FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid
		WHERE c.relnamespace = 'public'::regnamespace AND (NOT i.indisvalid OR NOT i.indisready)
		ORDER BY 1, 2`);

const tablesWithoutPrimaryKey = async (q) =>
	q(`
		SELECT c.relname AS "table" FROM pg_class c
		WHERE ${APP_TABLES}
		  AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'p')
		ORDER BY 1`);

// Hàm giờ trả giá trị theo múi giờ của PHIÊN (TimeZone): LOCALTIMESTAMP, CURRENT_DATE...
// và now() / CURRENT_TIMESTAMP gán vào cột timestamp / date (PG ép timestamptz theo múi
// giờ phiên). Viết giờ tường minh: (now() AT TIME ZONE 'Asia/Ho_Chi_Minh') cho cột giờ VN,
// (now() AT TIME ZONE 'UTC') cho cột giờ UTC; cột timestamptz dùng now().
const SESSION_TZ_FUNCS = String.raw`\m(localtimestamp|localtime|current_date|current_time)\M`;
const SESSION_TZ_NOW = String.raw`(\mnow\(\)|\mcurrent_timestamp\M)(?!\s*AT TIME ZONE)`;

/** Giá trị mặc định cột / hàm (trigger, job) phụ thuộc múi giờ phiên */
const sessionTimeZoneDependents = async (q) =>
	q(`
		SELECT 'mặc định ' || c.relname || '.' || a.attname AS object, pg_get_expr(d.adbin, d.adrelid) AS expr
		FROM pg_attrdef d
		JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
		JOIN pg_class c ON c.oid = d.adrelid
		WHERE ${APP_TABLES}
		  AND (pg_get_expr(d.adbin, d.adrelid) ~* '${SESSION_TZ_FUNCS}'
		       OR (a.atttypid <> 'timestamptz'::regtype AND pg_get_expr(d.adbin, d.adrelid) ~* '${SESSION_TZ_NOW}'))
		UNION ALL
		SELECT 'hàm ' || p.proname, NULL
		FROM pg_proc p
		WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
		  AND NOT EXISTS (SELECT 1 FROM pg_depend e WHERE e.objid = p.oid AND e.deptype = 'e')
		  AND p.prosrc ~* '${SESSION_TZ_FUNCS}'
		ORDER BY 1`);

/** Mọi cột timestamp / timestamptz của bảng ứng dụng: { table, column, type } */
const timeColumns = async (q) =>
	q(`
		SELECT c.relname AS "table", a.attname AS "column", format_type(a.atttypid, a.atttypmod) AS type
		FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
		WHERE ${APP_TABLES} AND a.attnum > 0 AND NOT a.attisdropped
		  AND a.atttypid IN ('timestamp'::regtype, 'timestamptz'::regtype)
		ORDER BY 1, 2`);

/**
 * Bảng vai trò có person_id (docs/thiet-ke-db-3-4-nam-2026-12-03.md, giai đoạn 2). Bước 2 —
 * person_id NOT NULL — chỉ làm khi production 0 dòng thiếu (cột recent_missing = 0 suốt ≥ 1 tuần).
 * seminar_participants được phép thiếu (khách vãng lai chưa định danh) nên chỉ để tham khảo.
 */
const PERSON_TABLES = [
	'users',
	'trainees',
	'lecturers',
	'external_reviewers',
	'topic_members',
	'seminar_participants',
];
/** Số dòng chưa gắn persons theo bảng; recent_missing = dòng tạo trong 7 ngày gần nhất */
const personLinkGaps = async (q) =>
	q(
		PERSON_TABLES.map(
			(t) => `SELECT '${t}' AS "table", count(*)::int AS total,
			        count(*) FILTER (WHERE person_id IS NULL)::int AS missing,
			        count(*) FILTER (WHERE person_id IS NULL AND created_at > now() - interval '7 days')::int
			          AS recent_missing
			 FROM ${t}`,
		).join('\nUNION ALL\n'),
	);

// ── Phần chỉ để báo cáo (số liệu phụ thuộc dữ liệu, không dùng trong test) ──

/** Bảng lớn nhất (gộp partition vào bảng cha) */
const largestTables = async (q, limit = 15) =>
	q(`
		WITH t AS (
		  SELECT coalesce(p.relname, c.relname) AS "table", c.oid, c.reltuples
		  FROM pg_class c
		  LEFT JOIN pg_inherits inh ON inh.inhrelid = c.oid
		  LEFT JOIN pg_class p ON p.oid = inh.inhparent
		  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
		)
		SELECT t."table",
		       sum(greatest(s.n_live_tup, 0))::bigint AS live_rows,
		       sum(s.n_dead_tup)::bigint AS dead_rows,
		       pg_size_pretty(sum(pg_total_relation_size(t.oid))) AS total,
		       pg_size_pretty(sum(pg_relation_size(t.oid))) AS heap,
		       pg_size_pretty(sum(pg_indexes_size(t.oid))) AS indexes,
		       max(greatest(s.last_autovacuum, s.last_vacuum)) AS last_vacuum
		FROM t JOIN pg_stat_user_tables s ON s.relid = t.oid
		GROUP BY t."table"
		ORDER BY sum(pg_total_relation_size(t.oid)) DESC
		LIMIT ${Number(limit)}`);

/**
 * Index phình: tổng index > 4 lần heap và > 8 MB — thường do xoá/rollback hàng loạt.
 * Thu hồi bằng REINDEX TABLE CONCURRENTLY <bảng> (rms_migrate, ngoài giờ cao điểm).
 */
const bloatedIndexes = async (q) =>
	q(`
		SELECT c.relname AS "table", pg_size_pretty(pg_relation_size(c.oid)) AS heap,
		       pg_size_pretty(pg_indexes_size(c.oid)) AS indexes
		FROM pg_class c
		WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
		  AND pg_indexes_size(c.oid) > 8 * 1024 * 1024
		  AND pg_indexes_size(c.oid) > 4 * greatest(pg_relation_size(c.oid), 8192)
		ORDER BY pg_indexes_size(c.oid) DESC`);

/**
 * Index không UNIQUE chưa được dùng lần nào kể từ lần reset thống kê. Chỉ có ý nghĩa
 * trên production sau ≥ 1 tháng chạy (stats_reset); trên dev là gợi ý.
 */
const unusedIndexes = async (q) =>
	q(`
		SELECT s.relname AS "table", s.indexrelname AS index,
		       pg_size_pretty(pg_relation_size(s.indexrelid)) AS size,
		       (SELECT stats_reset FROM pg_stat_database WHERE datname = current_database()) AS stats_since
		FROM pg_stat_user_indexes s
		JOIN pg_index i ON i.indexrelid = s.indexrelid
		JOIN pg_class c ON c.oid = s.relid
		WHERE s.idx_scan = 0 AND NOT i.indisunique AND NOT c.relispartition
		ORDER BY pg_relation_size(s.indexrelid) DESC, 1, 2`);

/** Tỉ lệ đọc trúng bộ nhớ đệm (heap + index). < 99% trên production: thiếu RAM / thiếu index */
const cacheHitRatio = async (q) =>
	(
		await q(`
		SELECT round(100.0 * sum(heap_blks_hit + coalesce(idx_blks_hit, 0))
		             / nullif(sum(heap_blks_hit + heap_blks_read + coalesce(idx_blks_hit, 0) + coalesce(idx_blks_read, 0)), 0), 2)::float AS pct
		FROM pg_statio_user_tables`)
	)[0]?.pct ?? null;

/**
 * Bảng chia partition theo tháng: còn bao nhiêu tháng phía trước đã có partition, và
 * partition DEFAULT có dòng không (có = job rms_maintain_monthly_partitions ngừng chạy).
 */
const partitionStatus = async (q) =>
	q(`
		SELECT p.relname AS "table",
		       count(*) FILTER (WHERE pg_get_expr(c.relpartbound, c.oid) <> 'DEFAULT')::int AS partitions,
		       max(substring(c.relname FROM '_(\\d{4}_\\d{2})$')) AS newest,
		       coalesce(sum(s.n_live_tup) FILTER (WHERE pg_get_expr(c.relpartbound, c.oid) = 'DEFAULT'), 0)::bigint AS default_rows
		FROM pg_partitioned_table pt
		JOIN pg_class p ON p.oid = pt.partrelid
		JOIN pg_inherits i ON i.inhparent = p.oid
		JOIN pg_class c ON c.oid = i.inhrelid
		LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
		WHERE p.relnamespace = 'public'::regnamespace
		GROUP BY p.relname ORDER BY 1`);

/**
 * Truy vấn tốn thời gian nhất (pg_stat_statements). null nếu extension chưa nạp
 * (shared_preload_libraries — infra/postgresql/rms.conf đã bật cho production).
 */
const topStatements = async (q, limit = 15) => {
	try {
		return await q(`
			SELECT calls, round(total_exec_time)::bigint AS total_ms,
			       round(mean_exec_time::numeric, 1)::float AS mean_ms, rows,
			       round(100.0 * shared_blks_hit / nullif(shared_blks_hit + shared_blks_read, 0), 1)::float AS hit_pct,
			       left(regexp_replace(query, '\\s+', ' ', 'g'), 160) AS query
			FROM pg_stat_statements
			WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
			ORDER BY total_exec_time DESC LIMIT ${Number(limit)}`);
	} catch {
		return null;
	}
};

module.exports = {
	PERSON_TABLES,
	personLinkGaps,
	UNINDEXED_FK_OK,
	REDUNDANT_INDEX_OK,
	makeQuery,
	unindexedForeignKeys,
	redundantIndexes,
	invalidIndexes,
	tablesWithoutPrimaryKey,
	sessionTimeZoneDependents,
	timeColumns,
	largestTables,
	bloatedIndexes,
	unusedIndexes,
	cacheHitRatio,
	partitionStatus,
	topStatements,
};
