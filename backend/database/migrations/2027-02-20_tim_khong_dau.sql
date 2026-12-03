/* ============================================================================
 * 2027-02-20_tim_khong_dau
 * ----------------------------------------------------------------------------
 *   Tìm kiếm không phân biệt dấu (kế hoạch CSDL 2027–2030, giai
 *   đoạn 1): gõ "nguyen van duc" ra "Nguyễn Văn Đức".
 *
 *   f_unaccent(text) = unaccent(lower(x)). Hàm unaccent() của extension chỉ là
 *   STABLE (phụ thuộc search_path để tìm từ điển) nên không dùng được trong
 *   index; bọc lại với từ điển ghi rõ schema thì khai báo IMMUTABLE được.
 *   Helper ilike() (config/db.pg.js) đổi thành
 *     f_unaccent(cột) LIKE f_unaccent(@mẫu) ESCAPE ''
 *   và các cột tên hay tìm có index trigram trên f_unaccent(cột).
 *
 *   Index trigram cũ trên cột gốc (baseline/03_toi_uu.sql) GIỮ LẠI: code bản
 *   trước (nếu deploy phải quay lại) vẫn tìm bằng ILIKE trên cột gốc. Bỏ ở bản
 *   phát hành sau.
 * ==========================================================================*/

CREATE OR REPLACE FUNCTION f_unaccent(text) RETURNS text
	LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
	AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, lower($1)) $$;

CREATE INDEX IF NOT EXISTS ix_users_full_name_unaccent_trgm
	ON users USING gin (f_unaccent(full_name) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS ix_persons_full_name_unaccent_trgm
	ON persons USING gin (f_unaccent(full_name) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS ix_trainees_full_name_unaccent_trgm
	ON trainees USING gin (f_unaccent(full_name) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS ix_lecturers_full_name_unaccent_trgm
	ON lecturers USING gin (f_unaccent(full_name) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS ix_topics_title_unaccent_trgm
	ON topics USING gin (f_unaccent(title) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS ix_seminars_title_unaccent_trgm
	ON seminars USING gin (f_unaccent(title) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS ix_courses_name_unaccent_trgm
	ON courses USING gin (f_unaccent(name) gin_trgm_ops);
