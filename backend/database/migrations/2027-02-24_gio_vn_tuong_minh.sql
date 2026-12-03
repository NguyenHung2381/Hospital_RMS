/* ============================================================================
 * 2027-02-24_gio_vn_tuong_minh
 * ----------------------------------------------------------------------------
 *   Bước 2/4 chuyển sang timestamptz (docs/ke-hoach-timestamptz-2026-12-03.md): SQL
 *   không còn phụ thuộc múi giờ của phiên (TimeZone).
 *
 *   LOCALTIMESTAMP / CURRENT_TIMESTAMP / CURRENT_DATE trả giờ theo múi giờ phiên — đúng
 *   giờ VN chỉ vì server đặt timezone = 'Asia/Ho_Chi_Minh' (infra/postgresql/rms.conf).
 *   Một phiên khác múi giờ (psql trên máy khác, công cụ quản trị, PGTZ) sẽ ghi lệch 7 giờ.
 *   File này đổi sang biểu thức tường minh, cùng kết quả với cấu hình hiện tại:
 *     - mặc định cột timestamp / date: (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')
 *       (date: CAST(... AS date)) — cột giờ UTC đã dùng (now() AT TIME ZONE 'UTC') từ trước;
 *     - hàm trong schema (trigger audit rms_audit_updated, job partition
 *       rms_maintain_monthly_partitions): thay trong thân hàm, giữ nguyên phần còn lại
 *       (SECURITY DEFINER, search_path, quyền EXECUTE).
 *
 *   Không đổi hành vi, không cần file hoàn tác (code cũ chạy đúng với schema mới).
 *   test-integration-pg/schemaHealth.test.js + npm run db:health chặn mặc định / hàm mới
 *   dùng lại các hàm phụ thuộc phiên.
 *
 *   ALTER COLUMN SET DEFAULT chỉ đổi catalog (không ghi lại bảng) nhưng giữ khoá ACCESS
 *   EXCLUSIVE tới hết transaction: lock_timeout để deploy dừng (bản cũ vẫn chạy) thay vì
 *   treo sau một truy vấn dài — chạy lại là được.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

DO $$
DECLARE
	r record;
BEGIN
	FOR r IN
		SELECT c.relname AS tbl, a.attname AS col, pg_get_expr(d.adbin, d.adrelid) AS expr,
		       a.atttypid = 'date'::regtype AS is_date
		FROM pg_attrdef d
		JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
		JOIN pg_class c ON c.oid = d.adrelid
		WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND NOT c.relispartition
		  AND a.atttypid IN ('timestamp'::regtype, 'date'::regtype)
		  AND pg_get_expr(d.adbin, d.adrelid) ~* '^\(?(localtimestamp|current_timestamp|now\(\)|current_date)(\(\d\))?\)?$'
		ORDER BY 1, 2
	LOOP
		-- Không ONLY: bảng partition đổi luôn mặc định của các partition con
		EXECUTE format('ALTER TABLE %I ALTER COLUMN %I SET DEFAULT %s', r.tbl, r.col,
			CASE WHEN r.is_date
				THEN $q$CAST(now() AT TIME ZONE 'Asia/Ho_Chi_Minh' AS date)$q$
				ELSE $q$(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')$q$
			END);
	END LOOP;
END $$;

DO $$
DECLARE
	f regprocedure;
	def text;
BEGIN
	FOR f IN
		SELECT p.oid::regprocedure
		FROM pg_proc p
		WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
		  AND NOT EXISTS (SELECT 1 FROM pg_depend e WHERE e.objid = p.oid AND e.deptype = 'e')
		  AND p.prosrc ~* '\m(localtimestamp|current_date)\M'
	LOOP
		def := pg_get_functiondef(f);
		def := regexp_replace(def, '\mLOCALTIMESTAMP\M', $q$(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')$q$, 'gi');
		def := regexp_replace(def, '\mCURRENT_DATE\M', $q$CAST(now() AT TIME ZONE 'Asia/Ho_Chi_Minh' AS date)$q$, 'gi');
		EXECUTE def;
	END LOOP;
END $$;
