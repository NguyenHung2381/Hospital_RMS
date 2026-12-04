-- Hoàn tác 2027-02-27_bo_cot_kiem_tra_cu_hoi_thao: thêm lại cột test_* cũ đúng kiểu / mặc định
-- (kiểu giờ timestamptz như sau migration 2027-02-25), đổ dữ liệu từ bảng lưu trữ rồi bỏ bảng đó.
SET LOCAL lock_timeout = '10s';

ALTER TABLE seminars
	ADD COLUMN IF NOT EXISTS test_questions text,
	ADD COLUMN IF NOT EXISTS test_open boolean NOT NULL DEFAULT false,
	ADD COLUMN IF NOT EXISTS test_date date,
	ADD COLUMN IF NOT EXISTS test_start_time varchar(5),
	ADD COLUMN IF NOT EXISTS test_end_time varchar(5),
	ADD COLUMN IF NOT EXISTS test_end_date date,
	ADD COLUMN IF NOT EXISTS test_duration_minutes integer,
	ADD COLUMN IF NOT EXISTS test_pass_score numeric(7,2),
	ADD COLUMN IF NOT EXISTS test_shuffle_questions boolean NOT NULL DEFAULT false,
	ADD COLUMN IF NOT EXISTS test_shuffle_options boolean NOT NULL DEFAULT false,
	ADD COLUMN IF NOT EXISTS test_score_scale numeric(7,2);

ALTER TABLE seminar_participants
	ADD COLUMN IF NOT EXISTS test_answers text,
	ADD COLUMN IF NOT EXISTS test_correct integer,
	ADD COLUMN IF NOT EXISTS test_total integer,
	ADD COLUMN IF NOT EXISTS test_submitted_at timestamptz(3),
	ADD COLUMN IF NOT EXISTS test_started_at timestamptz(3),
	ADD COLUMN IF NOT EXISTS test_score numeric(7,2),
	ADD COLUMN IF NOT EXISTS test_max_score numeric(7,2);

DO $$
BEGIN
	IF to_regclass('seminar_legacy_test_archive') IS NOT NULL THEN
		UPDATE seminars s SET
			test_questions = r.test_questions, test_open = COALESCE(r.test_open, false),
			test_date = r.test_date, test_start_time = r.test_start_time,
			test_end_date = r.test_end_date, test_end_time = r.test_end_time,
			test_duration_minutes = r.test_duration_minutes, test_pass_score = r.test_pass_score,
			test_score_scale = r.test_score_scale,
			test_shuffle_questions = COALESCE(r.test_shuffle_questions, false),
			test_shuffle_options = COALESCE(r.test_shuffle_options, false)
		FROM seminar_legacy_test_archive a
		CROSS JOIN LATERAL jsonb_populate_record(NULL::seminars, a.data) r
		WHERE s.id = a.seminar_id;
	END IF;
	IF to_regclass('seminar_participant_legacy_test_archive') IS NOT NULL THEN
		UPDATE seminar_participants p SET
			test_answers = r.test_answers, test_correct = r.test_correct,
			test_total = r.test_total, test_score = r.test_score,
			test_max_score = r.test_max_score, test_started_at = r.test_started_at,
			test_submitted_at = r.test_submitted_at
		FROM seminar_participant_legacy_test_archive a
		CROSS JOIN LATERAL jsonb_populate_record(NULL::seminar_participants, a.data) r
		WHERE p.id = a.participant_id;
	END IF;
END $$;

DROP TABLE IF EXISTS seminar_legacy_test_archive, seminar_participant_legacy_test_archive;
