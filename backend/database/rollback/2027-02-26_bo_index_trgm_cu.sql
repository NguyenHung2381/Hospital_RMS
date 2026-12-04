-- Hoàn tác 2027-02-26_bo_index_trgm_cu: tạo lại index trigram trên cột gốc (như baseline/03_toi_uu.sql).
SET LOCAL lock_timeout = '10s';

CREATE INDEX IF NOT EXISTS ix_users_full_name_trgm ON users USING gin (full_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS ix_persons_full_name_trgm ON persons USING gin (full_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS ix_trainees_full_name_trgm ON trainees USING gin (full_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS ix_lecturers_full_name_trgm ON lecturers USING gin (full_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS ix_topics_title_trgm ON topics USING gin (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS ix_seminars_title_trgm ON seminars USING gin (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS ix_courses_name_trgm ON courses USING gin (name gin_trgm_ops);
